/**
 * Queue Dashboard panel (WebView).
 * 
 * Displays active, queued, and completed downloads with real-time
 * streaming progress. Receives progress updates via postToWebPanel()
 * from the downloader service, which uses pipeShellToWebPanel() for
 * direct CLI-to-WebView streaming.
 * 
 * Features: progress bars, speed/ETA display, pause/cancel/retry,
 * playlist group collapse/expand.
 */

import type { WebPanelOptions, WebPanelMessage } from '@appos.space/plugin-types';
import { PANELS } from '../constants';

/**
 * Register the queue dashboard webview panel.
 * @param ctx - Plugin context
 */
export function registerQueueDashboard(ctx: any): void {
    const panelOptions: WebPanelOptions = {
        title: 'Queue',
        icon: 'list.bullet',
        htmlPath: 'webview/queue-dashboard/index.html',
    };
    ctx.ui.registerWebPanel(PANELS.QUEUE_DASHBOARD, panelOptions);

    ctx.ui.onWebPanelMessage(PANELS.QUEUE_DASHBOARD, async (message: WebPanelMessage) => {
        // TODO: Route messages
        // - cancel-download → kill process, update state
        // - retry-download → reset to pending, trigger queue processing
        // - remove-from-queue → remove entry from state
    });
}
