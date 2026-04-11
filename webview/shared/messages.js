/**
 * WebView message helpers — plain JS consumed by webview panels.
 *
 * Provides typed JSDoc references to the canonical message contract defined in
 * `../../src/types/webview-messages.ts` and runtime envelope utilities for
 * building outbound messages and validating inbound ones.
 *
 * @module webview/shared/messages
 */

/**
 * @typedef {import('../../src/types/webview-messages').PanelOutboundMessage} PanelOutboundMessage
 * @typedef {import('../../src/types/webview-messages').PanelInboundMessage} PanelInboundMessage
 */

/**
 * Build an outbound message (webview → plugin) with the v:1 envelope.
 *
 * @param {string} type - Message type discriminant (e.g. 'probe-url', 'queue-download')
 * @param {Record<string, unknown>} [payload={}] - Message payload fields
 * @returns {{ v: 1, type: string } & Record<string, unknown>}
 */
export function msg(type, payload = {}) {
    return { v: 1, type, ...payload };
}

/**
 * Validate an inbound message envelope (plugin → webview).
 *
 * Performs envelope-only validation: checks for `v: 1` and a string `type`.
 * Does NOT validate individual payload shapes — that is the responsibility
 * of each panel's message handler.
 *
 * @param {unknown} raw - Raw message data (typically `event.data` from the host)
 * @returns {PanelOutboundMessage | null} The validated message, or null if malformed
 */
export function validateInbound(raw) {
    if (
        typeof raw === 'object' &&
        raw !== null &&
        raw.v === 1 &&
        typeof raw.type === 'string'
    ) {
        return /** @type {PanelOutboundMessage} */ (raw);
    }

    console.warn('[yt-dlp webview] Dropped malformed inbound message:', raw);
    return null;
}
