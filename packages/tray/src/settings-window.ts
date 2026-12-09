import path from "node:path";

import { app, BrowserWindow, dialog, ipcMain } from "electron";
import type { IpcMainInvokeEvent, MessageBoxReturnValue } from "electron";

import type { LimitView, Settings, UsageCore } from "@mcu/core";

import { applyTaskbarIcon, getAppIconPath } from "./app-identity.ts";
import { applySettingChanges } from "./app-settings.ts";

// The settings window: every setting with a proper control, plus About

const WIDTH = 560;
const HEIGHT = 720;

export type SettingsData = {
    settings: Settings;
    limits: { key: string; label: string }[];
    version: string;
};

export class SettingsWindow {
    private core: UsageCore;
    private window: BrowserWindow | null = null;
    private preloadPath: string;
    private pagePath: string;

    public constructor(core: UsageCore, appDir: string, onRunSetup: () => void) {
        this.core = core;
        this.preloadPath = path.join(appDir, "dist", "preload.cjs");
        this.pagePath = path.join(appDir, "ui", "settings.html");

        ipcMain.handle("mcu:settings:get", (event) => this.getDataFor(event));
        ipcMain.handle("mcu:settings:update", (event, changes: unknown) => this.update(event, changes));
        ipcMain.handle("mcu:history:clear", (event) => this.confirmClearHistory(event));
        ipcMain.handle("mcu:settings:run-setup", (event) => {
            if (this.getIsFromThisWindow(event)) {
                onRunSetup();
            }
        });
    }

    // ********** Data **********

    private getIsFromThisWindow(event: IpcMainInvokeEvent): boolean {
        return this.window != null && !this.window.isDestroyed() && event.sender == this.window.webContents;
    }

    private buildData(): SettingsData {
        let limits: LimitView[] = this.core.getView().limits;

        return {
            settings: this.core.getSettings(),
            limits: limits.map((limit) => ({ key: limit.key, label: `${limit.label} limit` })),
            version: app.getVersion()
        };
    }

    private getDataFor(event: IpcMainInvokeEvent): SettingsData | null {
        let data: SettingsData | null = null;

        if (this.getIsFromThisWindow(event)) {
            data = this.buildData();
        }

        return data;
    }

    // Only plain objects reach the core, which ignores unknown keys and values of the wrong type
    private update(event: IpcMainInvokeEvent, changes: unknown): Settings | null {
        let settings: Settings | null = null;
        let isObject: boolean = changes != null && typeof changes === "object" && !Array.isArray(changes);

        if (this.getIsFromThisWindow(event) && isObject) {
            settings = applySettingChanges(this.core, changes as Partial<Settings>);
        }

        return settings;
    }

    // Deleting history can't be undone, so the app asks first, with Cancel as the default
    private async confirmClearHistory(event: IpcMainInvokeEvent): Promise<boolean> {
        let isCleared: boolean = false;

        if (this.getIsFromThisWindow(event)) {
            let answer: MessageBoxReturnValue = await dialog.showMessageBox(this.window!, {
                type: "warning",
                title: "Clear usage history",
                message: "Clear all stored usage history?",
                detail: "This deletes every past reading on this computer, so habits and forecasts start over. "
                    + "It can't be undone. Your settings and current numbers stay.",
                buttons: ["Cancel", "Clear history"],
                defaultId: 0,
                cancelId: 0,
                noLink: true
            });

            if (answer.response == 1) {
                this.core.clearHistory();
                isCleared = true;
            }
        }

        return isCleared;
    }

    // Keeps the window in step with changes made from the tray menu or elsewhere
    public sendData(): void {
        if (this.window != null && !this.window.isDestroyed()) {
            this.window.webContents.send("mcu:settings:changed", this.buildData());
        }
    }

    // ********** Window **********

    public show(): void {
        if (this.window == null || this.window.isDestroyed()) {
            this.window = new BrowserWindow({
                width: WIDTH,
                height: HEIGHT,
                minWidth: 420,
                minHeight: 400,
                show: false,
                title: "My Claude Usage - Settings",
                icon: getAppIconPath(),
                autoHideMenuBar: true,
                backgroundColor: "#ffffff",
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
            this.window.once("ready-to-show", () => this.window?.show());
            this.window.loadFile(this.pagePath);
        }
        else {
            this.window.show();
            this.window.focus();
        }
    }
}
