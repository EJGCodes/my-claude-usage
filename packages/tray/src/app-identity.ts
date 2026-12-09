import path from "node:path";

import { app } from "electron";
import type { BrowserWindow } from "electron";

// The app's identity on Windows: its ID, and the icon its windows show on the taskbar

export const APP_ID = "com.myclaudeusage.app";
export const APP_NAME = "My Claude Usage";

const APP_DIR = path.join(import.meta.dirname, "..");

// Windows reads the multi-size .ico; other systems use a PNG
export function getAppIconPath(): string {
    let fileName: string = "icon-256.png";

    if (process.platform == "win32") {
        fileName = "icon.ico";
    }

    return path.join(APP_DIR, "assets", fileName);
}

// The installed app's windows carry its ID and icon for the taskbar; a development run has no ID (see main.ts),
// so its windows show their own icon
export function applyTaskbarIcon(window: BrowserWindow): void {
    if (process.platform == "win32" && app.isPackaged) {
        window.setAppDetails({
            appId: APP_ID,
            appIconPath: getAppIconPath(),
            appIconIndex: 0,
            relaunchDisplayName: APP_NAME
        });
    }
}
