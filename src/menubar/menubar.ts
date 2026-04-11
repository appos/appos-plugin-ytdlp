/**
 * MenuBar integration.
 * 
 * Shows download status icon + badge count in the macOS menu bar.
 * Active downloads continue when the main window is closed/minimized.
 * Clicking the menubar item opens 2Panez to the yt-dlp workspace.
 */

import { MENUBAR_ITEM_ID, WORKSPACE_TEMPLATE_ID } from '../constants';
import { getState, subscribe } from '../core/state';

/**
 * Register menubar item and subscribe to state changes for badge updates.
 * @param ctx - Plugin context
 */
export function registerMenuBar(ctx: any): void {
    ctx.menubar.register({
        id: MENUBAR_ITEM_ID,
        icon: 'arrow.down.circle',
        tooltip: 'yt-dlp Media Downloader',
        onClick: () => {
            // Open the yt-dlp workspace in 2Panez
            ctx.workspaces.open(WORKSPACE_TEMPLATE_ID);
        },
    });

    // Update badge count when queue changes
    subscribe((state) => {
        const activeCount = state.queue.filter(
            e => e.status === 'downloading' || e.status === 'pending'
        ).length;

        ctx.menubar.setBadge(MENUBAR_ITEM_ID, activeCount > 0 ? String(activeCount) : null);
        ctx.menubar.setIcon(MENUBAR_ITEM_ID,
            activeCount > 0 ? 'arrow.down.circle.fill' : 'arrow.down.circle'
        );
    });
}
