import type { BrowserWindow, LoadFileOptions } from "electron";

// Windows start in the user's theme: the color behind the page, and the theme ui/theme-start.js reads

const DARK_BACKGROUND = "#191919";
const LIGHT_BACKGROUND = "#ffffff";

export function getThemeBackground(theme: string): string {
    let color: string = LIGHT_BACKGROUND;

    if (theme == "dark") {
        color = DARK_BACKGROUND;
    }

    return color;
}

export function loadThemedPage(window: BrowserWindow, pagePath: string, theme: string): void {
    // The page needs the system too: a few things work differently on a Mac
    let options: LoadFileOptions = { query: { theme: theme, system: process.platform } };

    // A zoom left over from the usage panel, which used to share this session, would stick to the other pages
    window.webContents.on("dom-ready", () => window.webContents.setZoomFactor(1));
    window.loadFile(pagePath, options);
}
