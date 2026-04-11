/**
 * WebView ↔ Plugin bridge utilities.
 * 
 * Wraps the window.twopanez message bridge provided by AppOS (fn-48).
 * All webview panels import this for standardized communication.
 * 
 * Usage:
 *   import { sendMessage, onMessage } from '../shared/bridge.js';
 *   sendMessage({ type: 'submit-url', url: '...' });
 *   onMessage('state-update', (data) => { ... });
 */

/**
 * Send a message from webview to the plugin's core JS.
 * @param {object} message - Message conforming to WebPanelMessage type
 */
export function sendMessage(message) {
    if (window.twopanez?.postMessage) {
        window.twopanez.postMessage(message);
    } else {
        console.warn('[yt-dlp] Bridge not available — running outside AppOS?');
    }
}

/**
 * Register a handler for messages from the plugin core to this webview.
 * @param {string} type - Message type to filter on
 * @param {function} handler - Callback receiving the message data
 * @returns {function} Unsubscribe function
 */
export function onMessage(type, handler) {
    const listener = (event) => {
        const data = event.data || event.detail;
        if (data && data.type === type) {
            handler(data);
        }
    };

    if (window.twopanez?.onMessage) {
        return window.twopanez.onMessage(listener);
    } else {
        // Fallback: listen on window message events
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
    }
}

/**
 * Send a request and wait for a response (for onWebPanelRequest pattern).
 * @param {object} request - Request message
 * @returns {Promise<any>} Response from the plugin core
 */
export async function sendRequest(request) {
    if (window.twopanez?.sendRequest) {
        return window.twopanez.sendRequest(request);
    }
    throw new Error('Bridge request not available');
}
