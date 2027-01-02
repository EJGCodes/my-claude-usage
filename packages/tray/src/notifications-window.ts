import path from "node:path";

import { BrowserWindow, ipcMain, screen } from "electron";
import type { IpcMainInvokeEvent, Rectangle } from "electron";

import type { LevelSlot, Settings, UsageCore } from "@mcu/core";

import { applyTaskbarIcon, getAppIconPath } from "./app-identity.ts";
import { applySettingChanges } from "./app-settings.ts";
import { describePause, getIsPauseLength, getPauseEnd } from "./pause-time.ts";
import { getThemeBackground, loadThemedPage } from "./window-theme.ts";

// A small window for quick notification changes, opened from the tray menu: switching notifications and their
// levels on or off, pace alerts, quiet hours, and pausing. Settings keeps the full set, such as changing the levels

// The page's own size, without the title bar. The width keeps the pause buttons on one row. The height is only a
// start, before the window opens as tall as its content (see open); it's taller than that, since a scrollbar would
// narrow the page while it measures itself
const WIDTH = 480;
const START_HEIGHT = 720;

// Room for the title bar and a little space around it, when a small screen can't fit it all
const SCREEN_MARGIN = 80;

// Shown after this long even if the page never reports its height
const OPEN_WAIT = 1000;

// The only settings this window may change
const ALLOWED_KEYS: string[] = ["isTrayToastEnabled", "toastSlots", "isPaceAlertEnabled", "quietHoursStart",
                                "quietHoursEnd"];

export type NotificationsData = {
    isTrayToastEnabled: boolean;
    toastSlots: LevelSlot[];
    isPaceAlertEnabled: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    pauseText: string | null;
    theme: string;
};

export class NotificationsWindow {
    private core: UsageCore;
    private window: BrowserWindow | null = null;
    private preloadPath: string;
    private pagePath: string;

    public constructor(core: UsageCore, appDir: string, onOpenSettings: () => void) {
        this.core = core;
        this.preloadPath = path.join(appDir, "dist", "preload.cjs");
        this.pagePath = path.join(appDir, "ui", "notifications.html");

        ipcMain.handle("mcu:notifications:get", (event) => this.getDataFor(event));
        ipcMain.handle("mcu:notifications:update", (event, changes: unknown) => this.update(event, changes));
        ipcMain.handle("mcu:notifications:pause", (event, length: unknown) => this.pause(event, length));
        ipcMain.handle("mcu:notifications:open-settings", (event) => {
            if (this.getIsFromThisWindow(event)) {
                onOpenSettings();
            }
        });
        ipcMain.handle("mcu:notifications:ready", (event, height: unknown) => {
            if (this.getIsFromThisWindow(event) && typeof height === "number" && height > 0) {
                this.open(this.window!, Math.ceil(height));
            }
        });
    }

    // ********** Data **********

    private getIsFromThisWindow(event: IpcMainInvokeEvent): boolean {
        return this.window != null && !this.window.isDestroyed() && event.sender == this.window.webContents;
    }

    private buildData(): NotificationsData {
        let settings: Settings = this.core.getSettings();

        return {
            isTrayToastEnabled: settings.isTrayToastEnabled,
            toastSlots: settings.toastSlots,
            isPaceAlertEnabled: settings.isPaceAlertEnabled,
            quietHoursStart: settings.quietHoursStart,
            quietHoursEnd: settings.quietHoursEnd,
            pauseText: describePause(settings.pausedUntil, Date.now()),
            theme: settings.theme
        };
    }

    private getDataFor(event: IpcMainInvokeEvent): NotificationsData | null {
        let data: NotificationsData | null = null;

        if (this.getIsFromThisWindow(event)) {
            data = this.buildData();
        }

        return data;
    }

    // Only this window's own settings get through; the core checks every value
    private update(event: IpcMainInvokeEvent, changes: unknown): NotificationsData | null {
        let data: NotificationsData | null = null;
        let isObject: boolean = changes != null && typeof changes === "object" && !Array.isArray(changes);

        if (this.getIsFromThisWindow(event) && isObject) {
            let allowed: Record<string, unknown> = {};
            let entries: [string, unknown][] = Object.entries(changes as Record<string, unknown>);

            for (let i = 0; i < entries.length; i++) {
                if (ALLOWED_KEYS.includes(entries[i]![0])) {
                    allowed[entries[i]![0]] = entries[i]![1];
                }
            }

            applySettingChanges(this.core, allowed as Partial<Settings>);
            data = this.buildData();
        }

        return data;
    }

    // "hour", "tomorrow", or "forever" pauses; null resumes
    private pause(event: IpcMainInvokeEvent, length: unknown): NotificationsData | null {
        let data: NotificationsData | null = null;

        if (this.getIsFromThisWindow(event) && (length === null || getIsPauseLength(length))) {
            let pausedUntil: number | null = null;

            if (length !== null) {
                pausedUntil = getPauseEnd(length, Date.now());
            }

            applySettingChanges(this.core, { pausedUntil: pausedUntil });
            data = this.buildData();
        }

        return data;
    }

    public sendData(): void {
        if (this.window != null && !this.window.isDestroyed()) {
            this.window.setBackgroundColor(getThemeBackground(this.core.getSettings().theme));
            this.window.webContents.send("mcu:notifications:changed", this.buildData());
        }
    }

    // ********** Window **********

    // Tall enough to show every option without scrolling, and in the middle of the screen
    private open(window: BrowserWindow, height: number): void {
        if (!window.isDestroyed() && !window.isVisible()) {
            let area: Rectangle = screen.getDisplayMatching(window.getBounds()).workArea;

            window.setContentSize(WIDTH, Math.min(height, area.height - SCREEN_MARGIN));
            window.center();
            window.show();
        }
        else if (!window.isDestroyed()) {
            this.growTo(window, height);
        }
    }

    // Resuming brings back the pause buttons, which take more room than the one they replace
    private growTo(window: BrowserWindow, height: number): void {
        let content: Rectangle = window.getContentBounds();
        let area: Rectangle = screen.getDisplayMatching(window.getBounds()).workArea;
        let needed: number = Math.min(height, area.height - SCREEN_MARGIN);

        if (content.height < needed) {
            window.setContentSize(content.width, needed);
        }
    }

    public show(): void {
        if (this.window == null || this.window.isDestroyed()) {
            this.window = new BrowserWindow({
                width: WIDTH,
                height: START_HEIGHT,
                useContentSize: true,
                minWidth: 340,
                minHeight: 300,
                show: false,
                title: "My Claude Usage - Notification Settings",
                icon: getAppIconPath(),
                autoHideMenuBar: true,
                backgroundColor: getThemeBackground(this.core.getSettings().theme),
                webPreferences: {
                    preload: this.preloadPath,
                    contextIsolation: true,
                    sandbox: true,
                    nodeIntegration: false
                }
            });
            this.window.setMenu(null);
            applyTaskbarIcon(this.window);
            this.window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
            this.window.webContents.on("will-navigate", (event) => event.preventDefault());
            loadThemedPage(this.window, this.pagePath, this.core.getSettings().theme);

            let window: BrowserWindow = this.window;

            setTimeout(() => {
                if (!window.isDestroyed() && !window.isVisible()) {
                    this.open(window, START_HEIGHT);
                }
            }, OPEN_WAIT);
        }
        else {
            this.window.show();
            this.window.focus();
        }
    }
}
