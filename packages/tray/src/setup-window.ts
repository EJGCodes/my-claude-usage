import { spawn } from "node:child_process";
import path from "node:path";

import { app, BrowserWindow, ipcMain, shell } from "electron";
import type { IpcMainInvokeEvent } from "electron";

import { readClaudeCodeAccount, readClaudeCodeLogin } from "@mcu/core";
import type { Account, ClaudeCodeLogin, Settings, UsageCore } from "@mcu/core";
import type { ScriptRuntime } from "@mcu/core/paths";
import { applyInstall, previewInstall, uninstall } from "@mcu/claude-code/install";
import type { InstallPreview } from "@mcu/claude-code/install";
import {
    addCliEntry,
    addDesktopEntry,
    getDesktopEntryStatus,
    getCliEntryStatus,
    removeCliEntry,
    removeDesktopEntry
} from "@mcu/mcp/install";
import type { CliEntryStatus, DesktopEntryStatus } from "@mcu/mcp/install";

import { applyTaskbarIcon, getAppIconPath } from "./app-identity.ts";
import { applySettingChanges } from "./app-settings.ts";
import { applyModChoices, getModDir, getModStatuses, ModName } from "./mod-install.ts";
import type { ModStatus } from "./mod-install.ts";
import { getScriptRuntime } from "./script-runtime.ts";
import { SignInResult } from "./web-sign-in.ts";
import type { SignInResultValue, WebSignIn } from "./web-sign-in.ts";
import { getThemeBackground, loadThemedPage } from "./window-theme.ts";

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
        isCurrent: boolean;
    };
    cli: CliEntryStatus;
    mod: ModStatus;
    contextMod: ModStatus;
    settings: Settings;
};

export type SetupChoices = {
    isClaudeCodeWanted: boolean;
    isDesktopWanted: boolean;
    isCliWanted: boolean;
    isModWanted: boolean;
    isContextModWanted: boolean;
};

export class SetupWindow {
    private core: UsageCore;
    private webSignIn: WebSignIn;
    private appDir: string;
    private window: BrowserWindow | null = null;
    private preloadPath: string;
    private pagePath: string;

    public constructor(core: UsageCore, webSignIn: WebSignIn, appDir: string) {
        this.core = core;
        this.webSignIn = webSignIn;
        this.appDir = appDir;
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
        let runtime: ScriptRuntime = getScriptRuntime(this.appDir);
        let preview: InstallPreview = previewInstall(runtime);
        let desktop: DesktopEntryStatus = getDesktopEntryStatus(runtime);
        let [cli, mods]: [CliEntryStatus, Map<string, ModStatus>] = await Promise.all([
            getCliEntryStatus(runtime),
            getModStatuses(getModDir(this.appDir))
        ]);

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
                isCurrent: desktop.isCurrent
            },
            cli: cli,
            mod: mods.get(ModName.Limits)!,
            contextMod: mods.get(ModName.Context)!,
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
        let runtime: ScriptRuntime = getScriptRuntime(this.appDir);
        let state: SetupState = await this.getState();

        // Anything already set up exactly as it would be is left alone, so files aren't rewritten for nothing
        if (choices.isClaudeCodeWanted === true && state.claudeCode.isReadable && state.claudeCode.changes != "") {
            applyInstall(previewInstall(runtime));
        }
        else if (choices.isClaudeCodeWanted === false && state.claudeCode.isInstalled) {
            uninstall();
        }

        if (choices.isDesktopWanted === true && state.desktop.isReadable && !state.desktop.isCurrent) {
            addDesktopEntry(runtime);
        }
        else if (choices.isDesktopWanted === false && state.desktop.isInstalled) {
            removeDesktopEntry();
        }

        if (choices.isCliWanted === true && state.cli.isAvailable && !state.cli.isCurrent) {
            await addCliEntry(runtime);
        }
        else if (choices.isCliWanted === false && state.cli.isInstalled) {
            await removeCliEntry();
        }

        let isLimitsChanging: boolean = (choices.isModWanted === true) != state.mod.isCurrent;
        let isContextChanging: boolean = (choices.isContextModWanted === true) != state.contextMod.isCurrent;

        if (state.mod.isAvailable && (isLimitsChanging || isContextChanging)) {
            await applyModChoices(getModDir(this.appDir), [
                { name: ModName.Limits, isWanted: choices.isModWanted === true },
                { name: ModName.Context, isWanted: choices.isContextModWanted === true }
            ], new Map([[ModName.Limits, state.mod], [ModName.Context, state.contextMod]]));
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
        applySettingChanges(this.core, { setupCompletedAt: Date.now(), setupAppPath: this.appDir });
        this.window?.close();
        return true;
    }

    // ********** Window **********

    // Setup connects Claude to one copy of the app, so an installed app whose data came from another copy, or that
    // has moved, needs it again
    public getIsDone(): boolean {
        let settings: Settings = this.core.getSettings();
        let isThisCopy: boolean = !app.isPackaged || settings.setupAppPath == this.appDir;

        return settings.setupCompletedAt != null && isThisCopy;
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
            this.window.once("ready-to-show", () => this.window?.show());
            loadThemedPage(this.window, this.pagePath, this.core.getSettings().theme);
        }
        else {
            this.window.show();
            this.window.focus();
        }
    }
}
