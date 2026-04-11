/**
 * Library panel webview application.
 *
 * Displays completed downloads with metadata, thumbnails, and actions.
 * Supports grid/list view toggle, search (debounced 250ms), sort, and
 * favorites-only filtering.
 *
 * Virtualization scope (v1):
 *   Both grid and list modes use CSS `content-visibility: auto` on
 *   items as a soft virtualization strategy. This avoids any dynamic
 *   style writes (inline or otherwise) while providing browser-native
 *   rendering optimization for off-screen items. If either mode
 *   exceeds 500 items in practice, add dedicated windowed
 *   virtualization in v1.1.
 *
 * Thumbnails: Remote HTTPS URLs load directly via <img src>. file://
 * thumbnails may be blocked by CSP -- the UI falls back to a placeholder.
 * Host-side caching via cache.set('ytdlp:thumb:...') is a v1.1 optimization.
 *
 * CSP: All JS loaded as <script type="module"> -- no inline scripts.
 * All styling via CSS classes -- no runtime style writes of any kind.
 *
 * @module webview/library/app
 */

import { bridge } from '../shared/bridge.js';
import { msg, validateInbound } from '../shared/messages.js';
import { renderDegradedBanner } from '../shared/degraded-banner.js';
import { debouncedInput, renderList, escapeHtml } from '../shared/ui-helpers.js';

// ── Constants ─────────────────────────────────────────────────────

const SEARCH_DEBOUNCE_MS = 250;

// ── DOM refs ──────────────────────────────────────────────────────

const bannerSlot = document.getElementById('degraded-banner');
const searchInput = /** @type {HTMLInputElement} */ (document.getElementById('search-input'));
const sortSelect = /** @type {HTMLSelectElement} */ (document.getElementById('sort-select'));
const viewBtns = /** @type {NodeListOf<HTMLButtonElement>} */ (
    document.querySelectorAll('[data-view]')
);
const favsCheckbox = /** @type {HTMLInputElement} */ (document.getElementById('favs-checkbox'));
const container = /** @type {HTMLElement} */ (document.getElementById('library-container'));
const emptyState = /** @type {HTMLElement} */ (document.getElementById('empty-state'));
const deleteDialog = /** @type {HTMLDialogElement} */ (document.getElementById('delete-confirm-dialog'));
const deleteMsg = document.getElementById('delete-confirm-msg');
const deleteCancelBtn = document.getElementById('delete-confirm-cancel');
const deleteOkBtn = document.getElementById('delete-confirm-ok');

// ── State ─────────────────────────────────────────────────────────

/** @type {Array<object>} */
let items = [];
let view = 'grid';
let sort = 'newest';
let search = '';
let favsOnly = false;

/** Pending delete-from-disk item ID */
let pendingDeleteId = null;

// ── Helpers ───────────────────────────────────────────────────────

/**
 * Format seconds to mm:ss or hh:mm:ss.
 * @param {number|undefined} secs
 * @returns {string}
 */
function formatDuration(secs) {
    if (secs == null || secs <= 0) return '';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = Math.floor(secs % 60);
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/**
 * Format bytes to human-readable size.
 * @param {number} bytes
 * @returns {string}
 */
function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
}

/**
 * Format ISO date string to short display.
 * @param {string} iso
 * @returns {string}
 */
function formatDate(iso) {
    if (!iso) return '';
    try {
        return new Date(iso).toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        });
    } catch {
        return '';
    }
}

// ── Filter + Sort ─────────────────────────────────────────────────

/**
 * Filter and sort library items based on current UI state.
 * @returns {Array<object>}
 */
function getFilteredItems() {
    let result = items;

    // Favorites filter
    if (favsOnly) {
        result = result.filter((item) => item.favorite);
    }

    // Search filter (case-insensitive on title + uploader)
    if (search) {
        const q = search.toLowerCase();
        result = result.filter((item) => {
            const title = (item.title || '').toLowerCase();
            const uploader = (item.uploader || '').toLowerCase();
            return title.includes(q) || uploader.includes(q);
        });
    }

    // Sort
    result = [...result];
    switch (sort) {
        case 'newest':
            result.sort((a, b) => (b.downloadedAt || '').localeCompare(a.downloadedAt || ''));
            break;
        case 'title':
            result.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
            break;
        case 'size':
            result.sort((a, b) => (b.fileSize || 0) - (a.fileSize || 0));
            break;
        case 'duration':
            result.sort((a, b) => (b.duration || 0) - (a.duration || 0));
            break;
    }

    return result;
}

// ── Context menu ──────────────────────────────────────────────────

/**
 * Create a context menu (details/summary disclosure widget) for a library item.
 * Menu items reachable via Tab; closes on blur/outside-click.
 *
 * @param {object} item
 * @returns {HTMLDetailsElement}
 */
function createContextMenu(item) {
    const details = document.createElement('details');
    details.className = 'yt-ctx-menu';

    const summary = document.createElement('summary');
    summary.textContent = '\u22EF'; // horizontal ellipsis
    summary.setAttribute('aria-label', 'Actions for ' + (item.title || 'item'));
    details.appendChild(summary);

    const list = document.createElement('ul');
    list.className = 'yt-ctx-menu__list';
    list.setAttribute('role', 'menu');

    const actions = [
        { label: 'Play', type: 'play-file' },
        { label: 'Show in Files pane', type: 'reveal-file' },
        { label: 'Copy source URL', type: 'copy-url' },
        { label: 'Download again', type: 'redownload' },
        { label: item.favorite ? 'Remove from favorites' : 'Add to favorites', type: 'toggle-favorite' },
        { divider: true },
        { label: 'Remove from library', type: 'delete-item', destructive: false },
        { label: 'Delete from disk', type: 'delete-item-disk', destructive: true },
    ];

    for (const action of actions) {
        if (action.divider) {
            const div = document.createElement('li');
            div.className = 'yt-ctx-menu__divider';
            div.setAttribute('role', 'separator');
            list.appendChild(div);
            continue;
        }

        const li = document.createElement('li');
        li.className = 'yt-ctx-menu__item' + (action.destructive ? ' yt-ctx-menu__item--danger' : '');
        li.setAttribute('role', 'menuitem');
        li.setAttribute('tabindex', '0');
        li.textContent = action.label;

        const handleAction = (e) => {
            e.stopPropagation();
            details.open = false;

            if (action.type === 'delete-item-disk') {
                // Show in-panel confirmation dialog
                showDeleteConfirm(item);
            } else if (action.type === 'delete-item') {
                bridge.send(msg('delete-item', { id: item.id }));
            } else {
                bridge.send(msg(action.type, { id: item.id }));
            }
        };

        li.addEventListener('click', handleAction);
        li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleAction(e);
            }
        });

        list.appendChild(li);
    }

    details.appendChild(list);

    // Close on outside click, focusout, and Escape
    const closeOnOutside = (e) => {
        if (!details.contains(e.target)) {
            details.open = false;
        }
    };

    const closeOnFocusOut = (e) => {
        // relatedTarget is the element receiving focus; if it's outside
        // the details, close the menu. Deferred to let focus settle.
        requestAnimationFrame(() => {
            if (!details.contains(document.activeElement)) {
                details.open = false;
            }
        });
    };

    const closeOnEscape = (e) => {
        if (e.key === 'Escape') {
            details.open = false;
            // Return focus to the summary trigger
            summary.focus();
        }
    };

    details.addEventListener('toggle', () => {
        if (details.open) {
            // Defer to avoid catching the opening click
            requestAnimationFrame(() => {
                document.addEventListener('click', closeOnOutside, { capture: true });
            });
            details.addEventListener('focusout', closeOnFocusOut);
            details.addEventListener('keydown', closeOnEscape);
        } else {
            document.removeEventListener('click', closeOnOutside, { capture: true });
            details.removeEventListener('focusout', closeOnFocusOut);
            details.removeEventListener('keydown', closeOnEscape);
        }
    });

    return details;
}

// ── Delete confirmation dialog ────────────────────────────────────

/**
 * Show the native dialog to confirm "delete from disk".
 * @param {object} item
 */
function showDeleteConfirm(item) {
    pendingDeleteId = item.id;
    deleteMsg.textContent = 'Permanently delete "' + (item.title || 'this file') + '" from disk?';
    deleteDialog.showModal();
}

deleteCancelBtn.addEventListener('click', () => {
    pendingDeleteId = null;
    deleteDialog.close();
});

deleteOkBtn.addEventListener('click', () => {
    if (pendingDeleteId) {
        bridge.send(msg('delete-item', { id: pendingDeleteId, deleteFromDisk: true }));
        pendingDeleteId = null;
    }
    deleteDialog.close();
});

// Close dialog on ESC (native behavior for <dialog>)
deleteDialog.addEventListener('cancel', () => {
    pendingDeleteId = null;
});

// ── Grid card rendering ───────────────────────────────────────────

/**
 * Create a grid card element for a library item.
 * @param {object} item
 * @returns {HTMLElement}
 */
function createGridCard(item) {
    const card = document.createElement('div');
    card.className = 'yt-lib-card';
    card.setAttribute('data-key', item.id);
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', item.title || 'Library item');

    // Thumbnail
    const thumbDiv = document.createElement('div');
    thumbDiv.className = 'yt-lib-card__thumb';

    if (item.thumbnailUrl) {
        const img = document.createElement('img');
        img.src = item.thumbnailUrl;
        img.alt = '';
        img.loading = 'lazy';
        img.addEventListener('error', () => {
            img.remove();
            const ph = document.createElement('div');
            ph.className = 'yt-lib-card__thumb-placeholder';
            ph.textContent = '\uD83C\uDFA5'; // film camera emoji
            thumbDiv.appendChild(ph);
        });
        thumbDiv.appendChild(img);
    } else {
        const ph = document.createElement('div');
        ph.className = 'yt-lib-card__thumb-placeholder';
        ph.textContent = '\uD83C\uDFA5';
        thumbDiv.appendChild(ph);
    }

    // Duration badge
    const dur = formatDuration(item.duration);
    if (dur) {
        const badge = document.createElement('span');
        badge.className = 'yt-lib-card__duration';
        badge.textContent = dur;
        thumbDiv.appendChild(badge);
    }

    card.appendChild(thumbDiv);

    // Body: title
    const body = document.createElement('div');
    body.className = 'yt-lib-card__body';

    const titleEl = document.createElement('div');
    titleEl.className = 'yt-lib-card__title';
    titleEl.textContent = item.title || 'Untitled';
    body.appendChild(titleEl);

    card.appendChild(body);

    // Footer: favorite + menu
    const footer = document.createElement('div');
    footer.className = 'yt-lib-card__footer';

    const favBtn = document.createElement('button');
    favBtn.className = 'yt-lib-card__fav' + (item.favorite ? ' yt-lib-card__fav--active' : '');
    favBtn.type = 'button';
    favBtn.setAttribute('aria-label', item.favorite ? 'Remove from favorites' : 'Add to favorites');
    favBtn.textContent = item.favorite ? '\u2605' : '\u2606'; // filled/empty star
    favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        bridge.send(msg('toggle-favorite', { id: item.id }));
    });
    footer.appendChild(favBtn);

    const menu = createContextMenu(item);
    footer.appendChild(menu);

    card.appendChild(footer);

    // Card click -> play
    card.addEventListener('click', (e) => {
        // Don't trigger play if user clicked a button or the context menu
        if (e.target.closest('button') || e.target.closest('.yt-ctx-menu')) return;
        bridge.send(msg('play-file', { id: item.id }));
    });

    // Keyboard: Enter/Space on card -> play
    card.addEventListener('keydown', (e) => {
        if (e.target !== card) return; // only when card itself is focused
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            bridge.send(msg('play-file', { id: item.id }));
        }
    });

    return card;
}

/**
 * Update an existing grid card in place with new item data.
 * Updates text content and favorite state without recreating
 * the DOM tree, preserving thumbnail load state and focus.
 *
 * @param {object} item
 * @param {HTMLElement} existing
 * @returns {HTMLElement}
 */
function updateGridCard(item, existing) {
    // Update title
    const titleEl = existing.querySelector('.yt-lib-card__title');
    if (titleEl) titleEl.textContent = item.title || 'Untitled';

    // Update favorite button
    const favBtn = existing.querySelector('.yt-lib-card__fav');
    if (favBtn) {
        favBtn.className = 'yt-lib-card__fav' + (item.favorite ? ' yt-lib-card__fav--active' : '');
        favBtn.textContent = item.favorite ? '\u2605' : '\u2606';
        favBtn.setAttribute('aria-label', item.favorite ? 'Remove from favorites' : 'Add to favorites');
    }

    // Update aria-label on card
    existing.setAttribute('aria-label', item.title || 'Library item');

    return existing;
}

// ── List row rendering ────────────────────────────────────────────

/**
 * Create a list row element for a library item.
 * @param {object} item
 * @returns {HTMLElement}
 */
function createListRow(item) {
    const row = document.createElement('div');
    row.className = 'yt-lib-row';
    row.setAttribute('data-key', item.id);
    row.setAttribute('tabindex', '0');
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', item.title || 'Library item');

    // Thumbnail
    const thumbDiv = document.createElement('div');
    thumbDiv.className = 'yt-lib-row__thumb';

    if (item.thumbnailUrl) {
        const img = document.createElement('img');
        img.src = item.thumbnailUrl;
        img.alt = '';
        img.loading = 'lazy';
        img.addEventListener('error', () => { img.remove(); });
        thumbDiv.appendChild(img);
    }

    row.appendChild(thumbDiv);

    // Info
    const info = document.createElement('div');
    info.className = 'yt-lib-row__info';

    const titleEl = document.createElement('div');
    titleEl.className = 'yt-lib-row__title';
    titleEl.textContent = item.title || 'Untitled';
    info.appendChild(titleEl);

    const parts = [];
    if (item.uploader) parts.push(item.uploader);
    if (item.fileSize) parts.push(formatSize(item.fileSize));
    if (item.downloadedAt) parts.push(formatDate(item.downloadedAt));
    if (parts.length > 0) {
        const metaEl = document.createElement('div');
        metaEl.className = 'yt-lib-row__meta';
        metaEl.textContent = parts.join(' \u00B7 ');
        info.appendChild(metaEl);
    }

    row.appendChild(info);

    // Actions
    const actions = document.createElement('div');
    actions.className = 'yt-lib-row__actions';

    const favBtn = document.createElement('button');
    favBtn.className = 'yt-lib-card__fav' + (item.favorite ? ' yt-lib-card__fav--active' : '');
    favBtn.type = 'button';
    favBtn.setAttribute('aria-label', item.favorite ? 'Remove from favorites' : 'Add to favorites');
    favBtn.textContent = item.favorite ? '\u2605' : '\u2606';
    favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        bridge.send(msg('toggle-favorite', { id: item.id }));
    });
    actions.appendChild(favBtn);

    const menu = createContextMenu(item);
    actions.appendChild(menu);

    row.appendChild(actions);

    // Row click -> play (same guard as grid)
    row.addEventListener('click', (e) => {
        if (e.target.closest('button') || e.target.closest('.yt-ctx-menu')) return;
        bridge.send(msg('play-file', { id: item.id }));
    });

    row.addEventListener('keydown', (e) => {
        if (e.target !== row) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            bridge.send(msg('play-file', { id: item.id }));
        }
    });

    return row;
}

/**
 * Update an existing list row in place with new item data.
 * Updates text content and favorite state without recreating
 * the DOM tree, preserving thumbnail load state and focus.
 *
 * @param {object} item
 * @param {HTMLElement} existing
 * @returns {HTMLElement}
 */
function updateListRow(item, existing) {
    // Update title
    const titleEl = existing.querySelector('.yt-lib-row__title');
    if (titleEl) titleEl.textContent = item.title || 'Untitled';

    // Update meta line
    const metaEl = existing.querySelector('.yt-lib-row__meta');
    if (metaEl) {
        const parts = [];
        if (item.uploader) parts.push(item.uploader);
        if (item.fileSize) parts.push(formatSize(item.fileSize));
        if (item.downloadedAt) parts.push(formatDate(item.downloadedAt));
        metaEl.textContent = parts.join(' \u00B7 ');
    }

    // Update favorite button
    const favBtn = existing.querySelector('.yt-lib-card__fav');
    if (favBtn) {
        favBtn.className = 'yt-lib-card__fav' + (item.favorite ? ' yt-lib-card__fav--active' : '');
        favBtn.textContent = item.favorite ? '\u2605' : '\u2606';
        favBtn.setAttribute('aria-label', item.favorite ? 'Remove from favorites' : 'Add to favorites');
    }

    // Update aria-label on row
    existing.setAttribute('aria-label', item.title || 'Library item');

    return existing;
}

// ── Render ────────────────────────────────────────────────────────

/**
 * Main render function -- updates the library container.
 * Called on data changes (state-update, library-update) without
 * resetting scroll position to preserve the user's place.
 *
 * Both grid and list modes use `content-visibility: auto` on items
 * as a soft virtualization strategy with no dynamic style writes.
 * If either mode exceeds 500 items in practice, add dedicated
 * windowed virtualization in v1.1.
 */
function render() {
    const filtered = getFilteredItems();

    // Empty state
    if (filtered.length === 0) {
        container.hidden = true;
        emptyState.hidden = false;
        return;
    }

    container.hidden = false;
    emptyState.hidden = true;

    if (view === 'grid') {
        renderGrid(filtered);
    } else {
        renderListMode(filtered);
    }
}

/**
 * Render with scroll reset -- called when the user changes search,
 * sort, view mode, or favorites filter. Passive data updates (e.g.
 * toggling a favorite, background library-update) call render()
 * without reset so the user's scroll position is preserved.
 */
function renderWithReset() {
    container.scrollTop = 0;
    render();
}

/**
 * Render grid view using keyed renderList for in-place updates.
 * Cards use CSS `content-visibility: auto` for soft virtualization.
 * @param {Array<object>} filtered
 */
function renderGrid(filtered) {
    container.className = 'yt-library-container yt-library-container--grid';

    renderList(container, filtered, {
        getKey: (item) => item.id,
        render: (item, existing) => {
            if (existing) {
                return updateGridCard(item, existing);
            }
            return createGridCard(item);
        },
    });
}

/**
 * Render list view using keyed renderList for in-place updates.
 * Rows use CSS `content-visibility: auto` for soft virtualization.
 * @param {Array<object>} filtered
 */
function renderListMode(filtered) {
    container.className = 'yt-library-container yt-library-container--list';

    renderList(container, filtered, {
        getKey: (item) => item.id,
        render: (item, existing) => {
            if (existing) {
                return updateListRow(item, existing);
            }
            return createListRow(item);
        },
    });
}

// ── View toggle ───────────────────────────────────────────────────

for (const btn of viewBtns) {
    btn.addEventListener('click', () => {
        const newView = btn.getAttribute('data-view');
        if (newView === view) return;
        view = newView;

        for (const b of viewBtns) {
            const isActive = b.getAttribute('data-view') === view;
            b.classList.toggle('yt-view-btn--active', isActive);
            b.setAttribute('aria-checked', String(isActive));
        }

        renderWithReset();
    });
}

// ── Sort ──────────────────────────────────────────────────────────

sortSelect.addEventListener('change', () => {
    sort = sortSelect.value;
    renderWithReset();
});

// ── Search (debounced 250ms) ──────────────────────────────────────

debouncedInput(searchInput, SEARCH_DEBOUNCE_MS, (value) => {
    search = value;
    renderWithReset();
});

// ── Favorites toggle ──────────────────────────────────────────────

favsCheckbox.addEventListener('change', () => {
    favsOnly = favsCheckbox.checked;
    renderWithReset();
});

// ── Message handling ──────────────────────────────────────────────

bridge.onMessage((raw) => {
    const validated = validateInbound(raw);
    if (!validated) return;

    switch (validated.type) {
        case 'state-update':
            items = validated.library || [];
            render();
            // Render degraded banner from dependency statuses
            if (validated.dependencyStatuses) {
                renderDegradedBanner(bannerSlot, validated.dependencyStatuses, {
                    onRecheck: () => bridge.send(msg('recheck-dependencies')),
                });
            }
            break;

        case 'library-update':
            items = validated.entries || [];
            render();
            break;

        case 'dependency-status':
        case 'dependency-banner':
            if (validated.statuses) {
                renderDegradedBanner(bannerSlot, validated.statuses, {
                    onRecheck: () => bridge.send(msg('recheck-dependencies')),
                });
            }
            break;
    }
});

// ── Init: request state on DOM-ready ──────────────────────────────

bridge.send(msg('request-state'));
