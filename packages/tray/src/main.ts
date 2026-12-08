import { app, powerMonitor } from "electron";

import { getDefaultDataDir, LocalAPI, readClaudeCodeLogin, UsageCore } from "@mcu/core";
import type { ClaudeCodeLogin } from "@mcu/core";

import { WebSignIn } from "./web-sign-in.ts";

// The tray app's main process; for now it hosts the core and the claude.ai sign-in (the tray itself is step 6)

async function startApp(): Promise<void> {
    let dataDir: string = getDefaultDataDir();
    let core: UsageCore = new UsageCore(dataDir);
    let api: LocalAPI = new LocalAPI(core, dataDir);
    let webSignIn: WebSignIn = new WebSignIn();
    let login: ClaudeCodeLogin | null = await readClaudeCodeLogin();
    let isSignInRequested: boolean = process.argv.includes("--sign-in");

    await webSignIn.tryRefreshSignIn();
    core.setWebSource(webSignIn);

    if (await api.start()) {
        await core.start();
        powerMonitor.on("resume", () => core.onWake());

        // The sign-in window shows only without a Claude Code login, or when the user asks for it
        if ((login == null || isSignInRequested) && !webSignIn.getIsSignedIn()) {
            if (await webSignIn.openSignInWindow()) {
                await core.pollNow();
            }
        }

        app.on("before-quit", () => {
            api.stop();
            core.stop();
        });
    }
    else {
        core.stop();
        app.quit();
    }
}

// One copy at a time, so two cores never poll with the same login
if (app.requestSingleInstanceLock()) {
    // The core keeps running in the background with no windows open
    app.on("window-all-closed", () => {});
    app.whenReady().then(() => startApp());
}
else {
    app.quit();
}
