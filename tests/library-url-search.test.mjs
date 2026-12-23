import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, Script } from 'node:vm';

// Run with node tests/library-url-search.test.mjs against either revision.
// The scripts use the checkout's real helpers, validator, and library handlers.
const scripts = [
    'webview/shared/messages.js',
    'webview/shared/ui-helpers.js',
    'webview/library/app.js',
].map((filename) => {
    const source = readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8');
    const script = source.replace(/^import [^\r\n]+/gm, '').replace(/^export (?=function )/gm, '');
    return new Script(`'use strict';\n${script}`, { filename });
});

const sourceHost = 'example.invalid';
const sourceBase = `https://${sourceHost}/media`;

function* descendants(element) {
    for (const child of element.children) {
        yield child;
        yield* descendants(child);
    }
}

const selectorMatches = {
    '[data-view]': (node) => node.getAttribute('data-view') !== null,
    'details.yt-ctx-menu[open]': (node) => (
        node.tagName === 'details' && node.classList.contains('yt-ctx-menu') && node.open
    ),
    '.yt-list-spacer': (node) => node.classList.contains('yt-list-spacer'),
};

class Element extends EventTarget {
    #text = '';
    #style = new Map();

    attributes = new Map();
    children = [];
    parentNode = null;
    mutations = 0;
    detachments = 0;
    className = '';
    hidden = false;
    open = false;
    #offset = 0;

    get scrollTop() {
        // Reading scrollTop forces layout. Spacer removal can shrink the scroll range.
        let height = 0;
        for (const child of this.children) {
            if (child.classList.contains('yt-list-spacer')) {
                const side = child.classList.contains('yt-list-spacer--top') ? 'top' : 'bottom';
                height += parseInt(this.style.getPropertyValue('--yt-spacer-' + side), 10) || 0;
            } else {
                height += 49;
            }
        }
        this.#offset = Math.min(this.#offset, Math.max(0, height - this.clientHeight));
        return this.#offset;
    }

    set scrollTop(value) {
        this.#offset = value;
    }

    clientHeight = 98;

    classList = {
        contains: (name) => this.className.split(/\s+/).includes(name),
        toggle: (name, force) => {
            const names = new Set(this.className.split(/\s+/).filter(Boolean));
            const add = force ?? !names.has(name);
            if (add) names.add(name);
            else names.delete(name);
            this.className = [...names].join(' ');
            return add;
        },
    };

    style = {
        setProperty: (name, value) => this.#style.set(name, value),
        removeProperty: (name) => this.#style.delete(name),
        getPropertyValue: (name) => this.#style.get(name) ?? '',
    };

    constructor(tagName) {
        super();
        this.tagName = tagName;
    }

    get firstChild() {
        return this.children[0] ?? null;
    }

    get textContent() {
        return this.#text + this.children.map((child) => child.textContent).join('');
    }

    set textContent(value) {
        this.replaceChildren();
        this.#text = String(value);
    }

    getAttribute(name) {
        return this.attributes.get(name) ?? null;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    querySelectorAll(selector) {
        const matches = selectorMatches[selector];
        assert.ok(matches, 'Unexpected selector in the library DOM fixture');
        return [...descendants(this)].filter(matches);
    }

    appendChild(node) {
        return this.insertBefore(node, null);
    }

    insertBefore(node, reference) {
        if (reference !== null && reference.parentNode !== this) {
            throw new DOMException('Reference must be a child of this parent', 'NotFoundError');
        }
        if (node === reference) return node;
        if (node.tagName === null) {
            for (const child of [...node.children]) this.insertBefore(child, reference);
            return node;
        }

        // Insertion moves this node only. Distinct nodes can share a data-key.
        node.remove();
        const index = reference === null ? this.children.length : this.children.indexOf(reference);
        this.children.splice(index, 0, node);
        node.parentNode = this;
        this.mutations++;
        return node;
    }

    remove() {
        const parent = this.parentNode;
        if (parent === null) return;
        this.detachments++;
        parent.children.splice(parent.children.indexOf(this), 1);
        parent.mutations++;
        this.parentNode = null;
    }

    replaceChildren() {
        for (const child of [...this.children]) child.remove();
        this.#text = '';
    }
}

function createPanel(view) {
    const document = new Element('#document');
    document.createElement = (tagName) => new Element(tagName);
    document.createDocumentFragment = () => new Element(null);
    document.getElementById = (id) => (
        document.children.find((element) => element.getAttribute('id') === id) ?? null
    );

    const mount = (tag, id) => {
        const element = document.createElement(tag);
        element.setAttribute('id', id);
        return document.appendChild(element);
    };
    const searchInput = mount('input', 'search-input');
    const sortSelect = mount('select', 'sort-select');
    const favsCheckbox = mount('input', 'favs-checkbox');
    const container = mount('div', 'library-container');
    const emptyState = mount('div', 'empty-state');
    mount('div', 'degraded-banner');
    const dialog = mount('dialog', 'delete-confirm-dialog');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    mount('p', 'delete-confirm-msg');
    mount('button', 'delete-confirm-cancel');
    mount('button', 'delete-confirm-ok');

    const buttons = new Map();
    for (const mode of ['grid', 'list']) {
        const button = document.createElement('button');
        button.setAttribute('data-view', mode);
        document.appendChild(button);
        buttons.set(mode, button);
    }

    let nextId = 0;
    const timers = new Map();
    const frames = new Map();
    const schedule = (queue, callback) => {
        const id = ++nextId;
        queue.set(id, callback);
        return id;
    };
    const flush = (queue) => {
        for (const [id, callback] of [...queue]) {
            if (queue.delete(id)) callback();
        }
    };

    const sent = [];
    let receive;
    const context = createContext({
        document,
        window: {
            setTimeout(callback, delay) {
                assert.equal(delay, 250);
                return schedule(timers, callback);
            },
        },
        clearTimeout: (id) => timers.delete(id),
        requestAnimationFrame: (callback) => schedule(frames, callback),
        cancelAnimationFrame: (id) => frames.delete(id),
        bridge: {
            onMessage: (handler) => { receive = handler; },
            send: (message) => sent.push(message),
        },
        renderDegradedBanner() {},
    });
    for (const script of scripts) script.runInContext(context);

    const panel = {
        container,
        emptyState,
        document,
        sent,
        update(type, entries) {
            const payload = type === 'state-update'
                ? { v: 1, type, library: entries }
                : { instanceId: 'fixture', data: { v: 1, type, entries } };
            receive(structuredClone(payload));
        },
        selectView(mode) {
            buttons.get(mode).dispatchEvent(new Event('click'));
        },
        search(value) {
            searchInput.value = value;
            searchInput.dispatchEvent(new Event('input'));
            flush(timers);
        },
        sort(value) {
            sortSelect.value = value;
            sortSelect.dispatchEvent(new Event('change'));
        },
        favorites(checked) {
            favsCheckbox.checked = checked;
            favsCheckbox.dispatchEvent(new Event('change'));
        },
        flushFrames() {
            flush(frames);
        },
    };
    if (view === 'list') panel.selectView(view);
    return panel;
}

function assertRows(panel, expected) {
    const keys = panel.container.children.map((child) => child.getAttribute('data-key'));
    assert.deepEqual(keys, expected);
    assert.equal(panel.container.hidden, expected.length === 0);
    assert.equal(panel.emptyState.hidden, expected.length !== 0);
}

const searchEntries = [
    {
        id: 'title', title: 'Alpha Archive', uploader: 'Studio',
        downloadedAt: '2024-01-02', fileSize: 1024, duration: 80,
    },
    {
        id: 'url', title: 'Zeta Clip', uploader: 'Camera Crew', favorite: true,
        downloadedAt: '2024-01-03', fileSize: 3072, duration: 20,
        sourceUrl: `${sourceBase}/ALPHA-Clip`,
    },
    {
        id: 'uploader', title: 'Beta Recording', uploader: 'Alpha Publisher', favorite: true,
        downloadedAt: '2024-01-01', fileSize: 2048, duration: 90,
    },
    { id: 'other', title: 'Gamma Cut', downloadedAt: '2024-01-04', fileSize: 512, duration: 40 },
];

for (const mode of ['grid', 'list']) {
    test(`${mode} narrows, widens, clears and restores ordered results`, () => {
        const panel = createPanel(mode);
        panel.update('library-update', searchEntries);
        assertRows(panel, ['other', 'url', 'title', 'uploader']);

        panel.search('pUbLiSh');
        assertRows(panel, ['uploader']);
        panel.search('aRcHiV');
        assertRows(panel, ['title']);
        panel.search('aLpHa');
        assertRows(panel, ['url', 'title', 'uploader']);
        panel.search('no match');
        assertRows(panel, []);
        panel.search('Ha-cL');
        assertRows(panel, ['url']);

        const cardOrRow = panel.container.firstChild;
        assert.equal(cardOrRow.textContent.includes(sourceHost), false);
        for (const node of [cardOrRow, ...descendants(cardOrRow)]) {
            assert.ok([...node.attributes.values()].every((value) => !value.includes(sourceHost)));
        }
        const copyButton = [...descendants(cardOrRow)].find((node) => (
            node.tagName === 'button' && node.textContent === 'Copy source URL'
        ));
        assert.ok(copyButton);
        const sentBefore = panel.sent.length;
        copyButton.dispatchEvent(new Event('click'));
        assert.equal(panel.sent.length, sentBefore + 1);
        const action = panel.sent.at(-1);
        assert.ok(
            action.v === 1 && action.type === 'copy-url' && action.id === 'url'
                && Object.keys(action).sort().join(',') === 'id,type,v',
            'The copy action carries the item ID and message envelope only',
        );

        panel.search('alpha');
        panel.favorites(true);
        assertRows(panel, ['url', 'uploader']);
        panel.sort('title');
        assertRows(panel, ['uploader', 'url']);
        panel.favorites(false);
        assertRows(panel, ['title', 'uploader', 'url']);
        panel.search('');
        assertRows(panel, ['title', 'uploader', 'other', 'url']);
        panel.sort('size');
        assertRows(panel, ['url', 'uploader', 'title', 'other']);
        panel.sort('duration');
        assertRows(panel, ['uploader', 'title', 'other', 'url']);

        const revised = searchEntries.map((item) => (
            item.id === 'uploader' ? { ...item, title: 'Revised Recording' } : item
        ));
        panel.update('library-update', revised);
        assertRows(panel, ['uploader', 'title', 'other', 'url']);
        assert.equal(panel.container.firstChild.getAttribute('aria-label'), 'Revised Recording');
    });

    test(`${mode} treats missing and non-string source URLs as absent`, () => {
        const panel = createPanel(mode);
        const cases = [
            { id: 'missing', fields: {}, query: 'undefined' },
            { id: 'absent', fields: { sourceUrl: null }, query: 'null' },
            { id: 'number', fields: { sourceUrl: 493820 }, query: '493820' },
            { id: 'boolean', fields: { sourceUrl: true }, query: 'true' },
            { id: 'object', fields: { sourceUrl: { marker: 'object-token' } }, query: '[object object]' },
            { id: 'array', fields: { sourceUrl: ['array-token'] }, query: 'array-token' },
        ];
        panel.update('state-update', cases.map(({ id, fields }) => ({
            id,
            title: `Fixture ${id}`,
            ...fields,
        })));
        assertRows(panel, cases.map(({ id }) => id));

        for (const { id, query } of cases) {
            panel.search(query);
            assertRows(panel, []);
            panel.search(`fixture ${id}`);
            assertRows(panel, [id]);
        }
    });

    for (const type of ['state-update', 'library-update']) {
        test(`${mode} preserves a menu on ${type} until its row is removed`, () => {
            const panel = createPanel(mode);
            const item = { id: 'clip', title: 'Clip', sourceUrl: sourceBase + '/match' };
            panel.search('match');
            panel.update(type, [item]);
            assertRows(panel, ['clip']);
            const node = panel.container.firstChild;
            const menu = [...descendants(node)].find((child) => child.tagName === 'details');
            menu.open = true;
            menu.dispatchEvent(new Event('toggle'));
            panel.flushFrames();

            panel.update(type, [{ ...item, sourceUrl: sourceBase + '/match-two' }]);
            assertRows(panel, ['clip']);
            assert.ok(panel.container.firstChild === node);
            assert.equal(menu.open, true);

            panel.update(type, [{ ...item, sourceUrl: sourceBase + '/other' }]);
            assertRows(panel, []);
            assert.equal(menu.open, false);
        });

        test(`${mode} shows each matching ID once on ${type}`, () => {
            const panel = createPanel(mode);
            const item = { id: 'clip', title: 'Clip', sourceUrl: sourceBase + '/target' };
            const other = { id: 'other', title: 'Another target' };
            panel.search('target');
            panel.sort('title');
            const first = { ...item, title: 'Zed', filePath: 'first' };
            const later = { ...item, sourceUrl: sourceBase + '/target-later', filePath: 'second' };
            const snapshot = [first, other, later, later];
            panel.update(type, snapshot);
            assertRows(panel, ['other', 'clip']);
            const row = panel.container.children[1];
            assert.equal(row.getAttribute('aria-label'), first.title);
            const click = (label) => [...descendants(row)].find((node) => (
                node.tagName === 'button' && node.textContent === label
            )).dispatchEvent(new Event('click'));

            // library-panel.ts uses the first storage match for both actions.
            const target = (action) => snapshot.find((entry) => entry.id === action.id);
            click('Copy source URL');
            const copy = panel.sent.at(-1);
            assert.equal(copy.type, 'copy-url');
            assert.ok(target(copy).sourceUrl === first.sourceUrl);
            click('Delete from disk');
            const dialog = panel.document.getElementById('delete-confirm-dialog');
            assert.equal(dialog.open, true);
            assert.ok(panel.document.getElementById('delete-confirm-msg').textContent.includes(first.title));
            panel.document.getElementById('delete-confirm-ok').dispatchEvent(new Event('click'));
            const deletion = panel.sent.at(-1);
            assert.equal(deletion.type, 'delete-item');
            assert.equal(deletion.deleteFromDisk, true);
            assert.equal(target(deletion).filePath, 'first');
            assert.equal(dialog.open, false);

            panel.search('target-later');
            assertRows(panel, []);
            panel.search('target');
            panel.update(type, [other, { ...item, sourceUrl: sourceBase + '/other' }, item]);
            assertRows(panel, ['other']);
            panel.update(type, [other, item, later]);
            assertRows(panel, ['other', 'clip']);
            assert.equal(panel.container.children[1].getAttribute('aria-label'), 'Clip');
        });

        test(`${mode} refreshes URL-only changes on ${type} and skips identical updates`, () => {
            const panel = createPanel(mode);
            const entries = [
                {
                    id: 'moving', title: 'Second Clip', downloadedAt: '2024-01-01',
                    sourceUrl: `${sourceBase}/MARKER`,
                },
                { id: 'anchor', title: 'Marker Notes', downloadedAt: '2024-01-02' },
            ];
            const changed = [{ ...entries[0], sourceUrl: `${sourceBase}/different` }, entries[1]];

            panel.search('mArKeR');
            panel.update(type, entries);
            assertRows(panel, ['anchor', 'moving']);

            const anchor = panel.container.firstChild;
            const detachments = anchor.detachments;
            panel.update(type, changed);
            assertRows(panel, ['anchor']);
            assert.ok(panel.container.firstChild === anchor);
            assert.equal(anchor.detachments, detachments);
            panel.update(type, entries);
            assertRows(panel, ['anchor', 'moving']);
            assert.ok(panel.container.firstChild === anchor);
            assert.equal(anchor.detachments, detachments);

            const nodes = [...panel.container.children];
            const mutations = panel.container.mutations;
            panel.update(type, entries);
            assertRows(panel, ['anchor', 'moving']);
            assert.equal(panel.container.mutations, mutations);
            for (const [index, node] of nodes.entries()) {
                assert.ok(panel.container.children[index] === node, 'Identical input preserves each node');
            }
        });
    }
}

test('windowed list preserves passive scroll and tears down spacers and pending frames', () => {
    const panel = createPanel('list');
    const entries = Array.from({ length: 201 }, (_, index) => ({
        id: `row-${index}`,
        title: index === 100 ? 'Needle' : 'Clip',
    }));
    const windowKeys = () => panel.container.children
        .map((child) => child.getAttribute('data-key'))
        .filter((key) => key !== null);
    const keysInRange = (start, end) => entries.slice(start, end).map(({ id }) => id);

    panel.update('library-update', entries);
    assert.deepEqual(windowKeys(), keysInRange(0, 12));
    panel.container.scrollTop = 49 * 100;
    panel.container.dispatchEvent(new Event('scroll'));
    panel.flushFrames();
    assert.deepEqual(windowKeys(), keysInRange(90, 112));
    assert.equal(panel.container.querySelectorAll('.yt-list-spacer').length, 2);

    const visible = panel.container.children[1];
    const revised = [{ ...entries[0], sourceUrl: `${sourceBase}/updated` }, ...entries.slice(1)];
    panel.update('library-update', revised);
    assert.equal(panel.container.scrollTop, 49 * 100);
    assert.ok(panel.container.children[1] === visible);
    assert.deepEqual(windowKeys(), keysInRange(90, 112));

    panel.container.dispatchEvent(new Event('scroll'));
    panel.search('needle');
    assert.equal(panel.container.scrollTop, 0);
    assertRows(panel, ['row-100']);
    assert.equal(panel.container.style.getPropertyValue('--yt-spacer-top'), '');
    assert.equal(panel.container.style.getPropertyValue('--yt-spacer-bottom'), '');
    panel.flushFrames();
    assertRows(panel, ['row-100']);

    panel.search('');
    assert.deepEqual(windowKeys(), keysInRange(0, 12));
    panel.selectView('grid');
    assertRows(panel, keysInRange(0, 201));
});
