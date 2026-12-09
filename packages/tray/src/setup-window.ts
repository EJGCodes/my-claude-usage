import { spawn } from "node:child_process";
import path from "node:path";

import { BrowserWindow, ipcMain, shell } from "electron";
import type { IpcMainInvokeEvent } from "electron";

import { readClaudeCodeAccount, readClaudeCodeLogin } from "@mcu/core";
import type { Account, ClaudeCodeLogin, Settings, UsageCore } from "@mcu/core";
import { applyInstall, previewInstall, uninstall } from "@mcu/claude-code/install";
import type { InstallPreview } from "@mcu/claude-code/install";
import {
    addCliEntry,
    addDesktopEntry,
    describeDesktopEntry,
    getDesktopEntryStatus,
    getIsCliEntryInstalled,
    removeCliEntry,
    removeDesktopEntry
} from "@mcu/mcp/install";
import type { DesktopEntryStatus } from "@mcu/mcp/install";

import { applyTaskbarIcon, getAppIconPath } from "./app-identity.ts";
import { applySettingChanges } from "./app-settings.ts";
import { getScriptRuntime } from "./script-runtime.ts";
import { SignInResult } from "./web-sign-in.ts";
import type { SignInResultValue, WebSignIn } from "./web-sign-in.ts";

// First-run setup: one screen per step. It shows every file change before making it, and can be run again later

const WIDTH = 620;
const HEIGHT = 720;
const CLAUDE_CODE_DOCS = "https://code.claude.com/docs/en/setup";

export type SetupState = {
    login: {
        isFound: boolean;
        email: string | null;
        plan: string | null;
    };
    isWebSignedIn: boolean;
    claudeCode: {
        isReadable: boolean;
        isInstalled: boolean;
        hasOtherStatusLine: boolean;
        settingsPath: string;
        changes: string;
    };
    desktop: {
        isReadable: boolean;
        isInstalled: boolean;
        configPath: string;
        changes: string;
    };
    cli: {
        isAvailable: boolean;
        isInstalled: boolean;
    };
    settings: Settings;
};

export type SetupChoices = {
    isClaudeCodeWanted: boolean;
    isDesktopWanted: boolean;
    isCliWanted: boolean;
};

export class SetupWindow {
    private core: UsageCore;
    private webSignIn: WebSignIn;
    private dataDir: string;
    private window: BrowserWindow | null = null;
    private preloadPath: string;
    private pagePath: string;

    public constructor(core: UsageCore, webSignIn: WebSignIn, appDir: string, dataDir: string) {
        this.core = core;
        this.webSignIn = webSignIn;
        this.dataDir = dataDir;
        this.preloadPath = path.join(appDir, "dist", "preload.cjs");
        this.pagePath = path.join(appDir, "ui", "setup.html");

        ipcMain.handle("mcu:setup:state", (event) => this.ifFromWindow(event, () => this.getState()));
        ipcMain.handle("mcu:setup:sign-in-browser", (event) => {
            return this.ifFromWindow(event, () => this.signInInBrowser());
        });
        ipcMain.handle("mcu:setup:sign-in-here", (event) => this.ifFromWindow(event, () => this.signInHere()));
        ipcMain.handle("mcu:setup:apply", (event, choices: unknown) => {
            return this.ifFromWindow(event, () => this.applyChoices(choices));
        });
        ipcMain.handle("mcu:setup:settings", (event, changes: unknown) => {
            return this.ifFromWindow(event, () => this.updateSettings(changes));
        });
        ipcMain.handle("mcu:setup:finish", (event) => this.ifFromWindow(event, () => this.finish()));
    }

    // Only this window's page may run these
    private async ifFromWindow<T>(event: IpcMainInvokeEvent, action: () => T | Promise<T>): Promise<T | null> {
        let result: T | null = null;
        let isFromWindow: boolean = this.window != null && !this.window.isDestroyed()
            && event.sender == this.window.webContents;

        if (isFromWindow) {
            result = await action();
        }

        return result;
    }

    // ********** State **********

    private async getState(): Promise<SetupState> {
        let login: ClaudeCodeLogin | null = await readClaudeCodeLogin();
        let account: Account | null = await readClaudeCodeAccount(login);
        let runtime: string = getScriptRuntime(this.dataDir);
        let preview: InstallPreview = previewInstall(runtime);
        let desktop: DesktopEntryStatus = getDesktopEntryStatus();
        let isCliInstalled: boolean | null = await getIsCliEntryInstalled();

        return {
            login: { isFound: login != null, email: account?.email ?? null, plan: login?.subscriptionType ?? null },
            isWebSignedIn: this.webSignIn.getIsSignedIn(),
            claudeCode: {
                isReadable: preview.isReadable,
                isInstalled: preview.isInstalled,
                hasOtherStatusLine: preview.hasOtherStatusLine,
                settingsPath: preview.settingsPath,
                changes: preview.changes
            },
            desktop: {
                isReadable: desktop.isReadable,
                isInstalled: desktop.isInstalled,
                configPath: desktop.configPath,
                changes: describeDesktopEntry(runtime)
            },
            cli: { isAvailable: isCliInstalled != null, isInstalled: isCliInstalled === true },
            settings: this.core.getSettings()
        };
    }

    // ********** Signing In **********

    // Google and Apple work in the browser: Claude Code's own sign-in opens there, in a console window the user sees
    private signInInBrowser(): boolean {
        let isStarted: boolean = true;

        try {
            if (process.platform == "win32") {
                spawn("cmd.exe", ["/c", "start", "\"Sign in to Claude Code\"", "cmd", "/k", "claude auth login"],
                      { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).unref();
            }
            else {
                spawn("claude", ["auth", "login"], { detached: true, stdio: "ignore" }).unref();
            }
        }
        catch (error) {
            isStarted = false;
            shell.openExternal(CLAUDE_CODE_DOCS);
        }

        return isStarted;
    }

    private async signInHere(): Promise<SignInResultValue> {
        let result: SignInResultValue = await this.webSignIn.openSignInWindow();

        if (result == SignInResult.SignedIn) {
            await this.core.pollNow();
        }

        this.window?.focus();
        return result;
    }

    // ********** Integrations **********

    private async applyChoices(rawChoices: unknown): Promise<SetupState> {
        let choices: SetupChoices = rawChoices as SetupChoices;
        let runtime: string = getScriptRuntime(this.dataDir);
        let state: SetupState = await this.getState();

        // Anything already set up exactly as it would be is left alone, so files aren't rewritten for nothing
        if (choices.isClaudeCodeWanted === true && state.claudeCode.isReadable && state.claudeCode.changes != "") {
            applyInstall(previewInstall(runtime));
        }
        else if (choices.isClaudeCodeWanted === false && state.claudeCode.isInstalled) {
            uninstall();
        }

        if (choices.isDesktopWanted === true && !state.desktop.isInstalled) {
            addDesktopEntry(runtime);
        }
        else if (choices.isDesktopWanted === false && state.desktop.isInstalled) {
            removeDesktopEntry();
        }

        if (choices.isCliWanted === true && state.cli.isAvailable && !state.cli.isInstalled) {
            await addCliEntry(runtime);
        }
        else if (choices.isCliWanted === false && state.cli.isInstalled) {
            await removeCliEntry();
        }

        return this.getState();
    }

    private updateSettings(changes: unknown): Settings | null {
        let settings: Settings | null = null;

        if (changes != null && typeof changes === "object" && !Array.isArray(changes)) {
            settings = applySettingChanges(this.core, changes as Partial<Settings>);
        }

        return settings;
    }

    private finish(): boolean {
        applySettingChanges(this.core, { setupCompletedAt: Date.now() });
        this.window?.close();
        return true;
    }

    // ********** Window **********

    public getIsDone(): boolean {
        return this.core.getSettings().setupCompletedAt != null;
    }

    public show(): void {
        if (this.window == null || this.window.isDestroyed()) {
            this.window = new BrowserWindow({
                width: WIDTH,
                height: HEIGHT,
                minWidth: 480,
                minHeight: 560,
                show: false,
                title: "My Claude Usage - Setup",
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
