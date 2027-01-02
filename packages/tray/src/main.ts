import path from "node:path";

import { app, powerMonitor } from "electron";

import { getDefaultDataDir, LocalAPI, readClaudeCodeLogin, UsageCore } from "@mcu/core";
import type { ClaudeCodeLogin, Settings } from "@mcu/core";

import { APP_ID } from "./app-identity.ts";
import { applySettingChanges } from "./app-settings.ts";
import { CopyUsage } from "./copy-usage.ts";
import { ejectDownload } from "./download-eject.ts";
import { findAncestors } from "./focus-check.ts";
import { removeIntegrations } from "./remove-integrations.ts";
import { renewClaudeCodeLogin } from "./login-renewer.ts";
import { NotificationsWindow } from "./notifications-window.ts";
import { Notifier } from "./notifier.ts";
import { TrayMenu } from "./tray-menu.ts";
import { SettingsWindow } from "./settings-window.ts";
import { SetupWindow } from "./setup-window.ts";
import { UpdateCheck } from "./update-check.ts";
import { UsageWindow } from "./usage-window.ts";
import { SignInResult, WebSignIn } from "./web-sign-in.ts";

// The tray app's main process: it hosts the core, the claude.ai sign-in, the tray menu, & toasts

const APP_DIR = path.join(import.meta.dirname, "..");
const ASSET_DIR = path.join(APP_DIR, "assets");

// The installed app registers itself to start at login when the setting is on; development runs don't
function applyLoginItem(settings: Settings): void {
    if (app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: settings.isStartAtLoginEnabled });
    }
}

// Windows picks the right size for the display from the .ico; other systems use the PNG and its @ scale versions
function getTrayIconPath(): string {
    let fileName: string = "tray.png";

    if (process.platform == "win32") {
        fileName = "tray.ico";
    }

    return path.join(ASSET_DIR, fileName);
}

// Development aid: a sample notification, to check that Windows delivers them
function showTestToast(notifier: Notifier, core: UsageCore): void {
    notifier.tryShow({ kind: "test", title: "My Claude Usage", body: "This is a test notification.", originPids: [] },
                     core.getSettings());
}

async function startApp(): Promise<void> {
    let dataDir: string = getDefaultDataDir();
    let core: UsageCore = new UsageCore(dataDir);
    let api: LocalAPI = new LocalAPI(core, dataDir);
    let webSignIn: WebSignIn = new WebSignIn();
    let notifier: Notifier = new Notifier(path.join(ASSET_DIR, "icon-64.png"));
    let login: ClaudeCodeLogin | null = await readClaudeCodeLogin();
    let isSignInRequested: boolean = process.argv.includes("--sign-in");

    await webSignIn.tryRefreshSignIn();
    core.setWebSource(webSignIn);
    core.setOriginResolver((originPid) => findAncestors(originPid));
    core.setLoginRenewer(() => renewClaudeCodeLogin());

    if (await api.start()) {
        let setupWindow: SetupWindow = new SetupWindow(core, webSignIn, APP_DIR);
        let settingsWindow: SettingsWindow = new SettingsWindow(core, APP_DIR, () => setupWindow.show());
        let notificationsWindow: NotificationsWindow = new NotificationsWindow(core, APP_DIR,
                                                                               () => settingsWindow.show());
        let copyUsage: CopyUsage = new CopyUsage(core);
        // Settings opened from the usage panel brings the panel back when it's closed
        let usageWindow: UsageWindow = new UsageWindow(core, APP_DIR,
                                                       () => settingsWindow.showThen(() => {
                                                           usageWindow.reopen(menu.getBounds());
                                                       }),
                                                       () => copyUsage.tryCopy());
        let updateCheck: UpdateCheck = new UpdateCheck(core, () => menu.refresh());
        let menu: TrayMenu = new TrayMenu(core, webSignIn, getTrayIconPath(), {
            onLeftClick: (bounds) => usageWindow.toggle(bounds),
            onOpenSettings: () => settingsWindow.show(),
            onOpenNotifications: () => notificationsWindow.show(),
            updateCheck: updateCheck
        });

        core.subscribe(() => {
            menu.refresh();
            usageWindow.sendData();
            settingsWindow.sendData();
            notificationsWindow.sendData();
        });
        core.subscribeAlerts((alert) => notifier.tryShow(alert, core.getSettings()));

        // Pinning lasts until the app quits, so every start, updates included, begins with the panel unpinned
        if (core.getSettings().isPanelPinned) {
            applySettingChanges(core, { isPanelPinned: false });
        }

        menu.refresh();
        applyLoginItem(core.getSettings());
        ejectDownload();

        // A shortcut another app took since it was saved is left off; Settings says so when it's set again
        copyUsage.trySetShortcut(core.getSettings().copyUsageShortcut);
        settingsWindow.setShortcutSetter((accelerator) => copyUsage.trySetShortcut(accelerator));

        await core.start();
        menu.refresh();
        updateCheck.start();

        // Development aids: open the usage panel, settings, or setup right away
        if (process.argv.includes("--show-usage")) {
            usageWindow.toggle(menu.getBounds());
        }

        if (process.argv.includes("--show-settings")) {
            settingsWindow.show();
        }

        if (process.argv.includes("--show-setup")) {
            setupWindow.show();
        }

        if (process.argv.includes("--test-toast")) {
            showTestToast(notifier, core);
        }

        if (process.argv.includes("--show-menu")) {
            menu.openMenu();
        }

        if (process.argv.includes("--check-updates")) {
            updateCheck.checkNow();
        }

        // Starting the app again, such as from the Start Menu, opens Settings in the copy that's running
        app.on("second-instance", (_event, argv) => {
            if (argv.includes("--test-toast")) {
                showTestToast(notifier, core);
            }
            else {
                settingsWindow.show();
            }
        });
        powerMonitor.on("resume", () => core.onWake());

        // The first launch opens setup, which handles signing in; later, the sign-in window shows only without a
        // Claude Code login, or when the user asks for it
        if (!setupWindow.getIsDone()) {
            setupWindow.show();
        }
        else if ((login == null || isSignInRequested) && !webSignIn.getIsSignedIn()) {
            if ((await webSignIn.openSignInWindow()) == SignInResult.SignedIn) {
                await core.pollNow();
            }
        }

        app.on("before-quit", () => {
            updateCheck.stop();
            api.stop();
            core.stop();
        });
    }
    else {
        core.stop();
        app.quit();
    }
}

// The uninstaller runs the app this way, with no window or tray icon; otherwise it's one copy at a time, so two
// cores never poll with the same login
if (process.argv.includes("--remove-integrations")) {
    app.whenReady().then(() => removeIntegrations()).finally(() => app.exit());
}
else if (app.requestSingleInstanceLock()) {
    // The installed app needs its ID for notifications. A development run leaves it out: Windows would match the ID
    // to Electron's own program and show Electron's icon on the taskbar instead of the app's
    if (app.isPackaged) {
        app.setAppUserModelId(APP_ID);
    }

    // The core keeps running in the background with no windows open
    app.on("window-all-closed", () => {});
    app.whenReady().then(() => startApp());
}
else {
    app.quit();
}
