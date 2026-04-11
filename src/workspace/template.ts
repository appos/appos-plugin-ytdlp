/**
 * Workspace template registration.
 * 
 * Registers the yt-dlp workspace layout that opens automatically on
 * first run. This template demonstrates mixing custom webview panels
 * with native panes — a key teaching artifact for plugin developers.
 * 
 * Layout:
 *   Left pane:  [Download Form] [Web Browser] 
 *   Right pane: [Queue Dashboard] [Library] [Media Player] [Terminal]
 *   Sidebar:    Custom smart folders (Videos, Audio, Favorites, Recent)
 */

import { WORKSPACE_TEMPLATE_ID, PANELS } from '../constants';

/**
 * Register the workspace template with AppOS.
 * @param ctx - Plugin context
 */
export function registerWorkspaceTemplate(ctx: any): void {
    ctx.workspaces.register({
        id: WORKSPACE_TEMPLATE_ID,
        name: 'yt-dlp Media Downloader',
        icon: 'arrow.down.circle.fill',
        description: 'Full media download workspace with queue, library, and player.',
        layout: {
            sidebar: {
                visible: true,
                width: 220,
            },
            leftPane: {
                tabs: [
                    {
                        type: 'pluginWebView',
                        pluginId: 'space.appos.ytdlp',
                        panelId: PANELS.DOWNLOAD_FORM,
                        title: 'Download',
                    },
                    {
                        type: 'webBrowser',
                        url: 'https://www.youtube.com',
                        title: 'Browse',
                    },
                ],
                activeTab: 0,
            },
            rightPane: {
                tabs: [
                    {
                        type: 'pluginWebView',
                        pluginId: 'space.appos.ytdlp',
                        panelId: PANELS.QUEUE_DASHBOARD,
                        title: 'Queue',
                    },
                    {
                        type: 'pluginWebView',
                        pluginId: 'space.appos.ytdlp',
                        panelId: PANELS.LIBRARY_BROWSER,
                        title: 'Library',
                    },
                    {
                        type: 'fileBrowser',
                        path: '~/Downloads/yt-dlp/',
                        title: 'Files',
                    },
                    // Terminal tab conditionally added based on settings
                ],
                activeTab: 0,
            },
            activityBar: {
                items: ['download', 'library', 'queue'],
            },
        },
    });
}
