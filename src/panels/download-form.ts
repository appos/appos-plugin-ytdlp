/**
 * Download Form panel (WebView).
 * 
 * Primary user interface for submitting URLs. Registers a pluginWebView
 * panel with a React-based form for URL input, format/quality selection,
 * probe results display, advanced options (proxy, geo-bypass), and
 * CLI command preview.
 * 
 * Communication: Receives form submissions via onWebPanelMessage(),
 * sends probe results and state updates via postToWebPanel().
 */

import type { WebPanelOptions, WebPanelMessage } from '@appos.space/plugin-types';
import { createActionRouter } from '@appos.space/plugin-utils';
import { PANELS } from '../constants';

/**
 * Register the download form webview panel.
 * @param ctx - Plugin context
 */
export function registerDownloadForm(ctx: any): void {
    const panelOptions: WebPanelOptions = {
        title: 'Download',
        icon: 'arrow.down.circle',
        htmlPath: 'webview/download-form/index.html',
    };
    ctx.ui.registerWebPanel(PANELS.DOWNLOAD_FORM, panelOptions);

    // Route webview messages using SDK action router
    const routeMessage = createActionRouter({
        'submit-url': async (_arg) => {
            // TODO: probe + enqueue
        },
        'probe-url': async (_arg) => {
            // TODO: metadata probe only
        },
        'open-settings': async () => {
            // TODO: show settings sheet
        },
    });

    ctx.ui.onWebPanelMessage(PANELS.DOWNLOAD_FORM, async (message: WebPanelMessage) => {
        await routeMessage((message as any).type ?? '');
    });
}
