/**
 * Library Browser panel (WebView).
 * 
 * Displays downloaded media with metadata, thumbnails, and actions.
 * Supports basic/full metadata toggle, favorites, smart folder filtering,
 * and cross-pane interactions (click to play, drag to file browser,
 * right-click to reveal in Finder).
 */

import type { WebPanelOptions, WebPanelMessage } from '@appos.space/plugin-types';
import { PANELS } from '../constants';

/**
 * Register the library browser webview panel.
 * @param ctx - Plugin context
 */
export function registerLibraryBrowser(ctx: any): void {
    const panelOptions: WebPanelOptions = {
        title: 'Library',
        icon: 'play.rectangle.on.rectangle',
        htmlPath: 'webview/library-browser/index.html',
    };
    ctx.ui.registerWebPanel(PANELS.LIBRARY_BROWSER, panelOptions);

    ctx.ui.onWebPanelMessage(PANELS.LIBRARY_BROWSER, async (message: WebPanelMessage) => {
        // TODO: Route messages
        // - play-file → open in .fileViewer pane
        // - reveal-in-browser → navigate file browser pane to file location
        // - toggle-favorite → update library entry
        // - drag-start → initiate cross-pane file drag
    });
}
