/**
 * Shared state manager for the yt-dlp plugin.
 * 
 * Central state store backed by the AppOS Cache API (hybrid memory + SQLite).
 * All modules read/write through this manager. State changes are broadcast
 * to webview panels via postToWebPanel().
 * 
 * Design: Pub/sub pattern — modules subscribe to state slices,
 * state manager handles persistence and panel synchronization.
 */

import { PluginState, QueueEntry, LibraryEntry, DownloadProgress } from '../types';
import { generateId } from '@appos.space/plugin-utils';
import { CACHE_NAMESPACE } from '../constants';

/** State change listener */
type StateListener = (state: PluginState) => void;

let ctx: any = null;
const listeners: StateListener[] = [];

let currentState: PluginState = {
    queue: [],
    library: [],
    activeDownloadId: null,
};

/** Initialize state manager with plugin context */
export async function initState(context: any): Promise<void> {
    ctx = context;
    // Restore persisted state from cache
    const cached = await ctx.cache.get(`${CACHE_NAMESPACE}:state`);
    if (cached) {
        try {
            currentState = JSON.parse(cached);
            // Reset any in-progress downloads to pending (app was restarted)
            currentState.queue = currentState.queue.map(entry =>
                entry.status === 'downloading' || entry.status === 'probing'
                    ? { ...entry, status: 'pending' as const }
                    : entry
            );
            currentState.activeDownloadId = null;
        } catch {
            // Corrupted cache — start fresh
        }
    }
}

/** Get current state (read-only snapshot) */
export function getState(): Readonly<PluginState> {
    return currentState;
}

/** Update state, persist, and notify listeners */
export async function updateState(partial: Partial<PluginState>): Promise<void> {
    currentState = { ...currentState, ...partial };
    await persistState();
    notifyListeners();
}

/** Generate a unique ID for a new queue entry using SDK utility */
export function createEntryId(): string {
    return generateId();
}

/** Add an entry to the download queue */
export async function enqueue(entry: QueueEntry): Promise<void> {
    currentState.queue = [...currentState.queue, entry];
    await persistState();
    notifyListeners();
}

/** Update a queue entry by ID */
export async function updateQueueEntry(id: string, patch: Partial<QueueEntry>): Promise<void> {
    currentState.queue = currentState.queue.map(e =>
        e.id === id ? { ...e, ...patch } : e
    );
    await persistState();
    notifyListeners();
}

/** Move a completed download to the library */
export async function addToLibrary(entry: LibraryEntry): Promise<void> {
    currentState.library = [entry, ...currentState.library];
    await persistState();
    notifyListeners();
}

/** Toggle favorite status for a library entry */
export async function toggleFavorite(id: string): Promise<void> {
    currentState.library = currentState.library.map(e =>
        e.id === id ? { ...e, favorite: !e.favorite } : e
    );
    await persistState();
    notifyListeners();
}

/** Subscribe to state changes */
export function subscribe(listener: StateListener): () => void {
    listeners.push(listener);
    return () => {
        const idx = listeners.indexOf(listener);
        if (idx >= 0) listeners.splice(idx, 1);
    };
}

/** Persist current state to Cache API */
async function persistState(): Promise<void> {
    if (!ctx) return;
    await ctx.cache.set(`${CACHE_NAMESPACE}:state`, JSON.stringify(currentState));
}

/** Notify all registered listeners */
function notifyListeners(): void {
    for (const listener of listeners) {
        try { listener(currentState); } catch { /* don't let one listener break others */ }
    }
}
