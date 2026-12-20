import { app, dialog, net, shell } from "electron";
import type { MessageBoxReturnValue } from "electron";

import type { UsageCore } from "@mcu/core";

import { getAppIconPath } from "./app-identity.ts";
import { getUpdateMessage, UpdateOutcome } from "./update-result.ts";
import type { UpdateMessage, UpdateResult } from "./update-result.ts";
import { getIsNewerVersion, parseVersion } from "./version.ts";

// Looks at the app's GitHub releases once a day, or when the user asks. It never downloads or installs anything; it
// links to the download page when there's a newer version

const LATEST_RELEASE_URL = "https://api.github.com/repos/EJGCodes/my-claude-usage/releases/latest";
const DOWNLOAD_URL = "https://github.com/EJGCodes/my-claude-usage/releases/latest";
const REQUEST_TIMEOUT = 15000;
const CHECK_INTERVAL = 24 * 60 * 60 * 1000;

// Timers stop while the computer sleeps, so an hourly look at the clock keeps the check daily
const CLOCK_INTERVAL = 60 * 60 * 1000;

// GitHub answers this when nothing has been released yet
const NOT_FOUND_STATUS = 404;

async function fetchUpdate(): Promise<UpdateResult> {
    let result: UpdateResult = { outcome: UpdateOutcome.Failed, newVersion: null };

    try {
        let response: Response = await net.fetch(LATEST_RELEASE_URL, {
            headers: { "Accept": "application/vnd.github+json" },
            credentials: "omit",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT)
        });

        if (response.ok) {
            let release: unknown = await response.json();

            if (release != null && typeof release === "object") {
                let latest: string | null = parseVersion((release as Record<string, unknown>).tag_name);

                result.outcome = UpdateOutcome.UpToDate;

                if (latest != null && getIsNewerVersion(latest, app.getVersion())) {
                    result = { outcome: UpdateOutcome.NewVersion, newVersion: latest };
                }
            }
        }
        else if (response.status == NOT_FOUND_STATUS) {
            result.outcome = UpdateOutcome.UpToDate;
        }
    }
    catch (error) {
        result = { outcome: UpdateOutcome.Failed, newVersion: null };
    }

    return result;
}

export class UpdateCheck {
    private core: UsageCore;
    private onChanged: () => void;
    private newVersion: string | null = null;
    private lastCheckAt: number = 0;
    private timer: NodeJS.Timeout | null = null;

    // onChanged runs when the menu should show something new
    public constructor(core: UsageCore, onChanged: () => void) {
        this.core = core;
        this.onChanged = onChanged;
    }

    // ********** Checking **********

    // The newer version, or null when up to date or not checked yet
    public getNewVersion(): string | null {
        return this.newVersion;
    }

    private async check(): Promise<UpdateResult> {
        let result: UpdateResult = await fetchUpdate();

        this.lastCheckAt = Date.now();

        if (result.outcome != UpdateOutcome.Failed) {
            this.newVersion = result.newVersion;
            this.onChanged();
        }

        return result;
    }

    private async checkIfDue(): Promise<void> {
        let isDue: boolean = (Date.now() - this.lastCheckAt) >= CHECK_INTERVAL;

        if (isDue && this.core.getSettings().isUpdateCheckEnabled) {
            await this.check();
        }
    }

    // ********** Asked For **********

    private isAsking: boolean = false;

    public getIsAsking(): boolean {
        return this.isAsking;
    }

    public openDownload(): void {
        shell.openExternal(DOWNLOAD_URL);
    }

    // Checks right away, even with the daily check off, and always says what it found
    public async checkNow(): Promise<void> {
        if (!this.isAsking) {
            this.isAsking = true;
            this.onChanged();

            let message: UpdateMessage = getUpdateMessage(await this.check(), app.getVersion());

            this.isAsking = false;
            this.onChanged();
            await this.showMessage(message);
        }
    }

    private async showMessage(message: UpdateMessage): Promise<void> {
        let buttons: string[] = ["OK"];

        if (message.hasDownload) {
            buttons = ["Open download page", "Not now"];
        }

        let answer: MessageBoxReturnValue = await dialog.showMessageBox({
            title: "My Claude Usage",
            message: message.title,
            detail: message.details,
            icon: getAppIconPath(),
            buttons: buttons,
            defaultId: 0,
            cancelId: buttons.length - 1,
            noLink: true
        });

        if (message.hasDownload && answer.response == 0) {
            this.openDownload();
        }
    }

    // ********** Lifecycle **********

    public start(): void {
        this.checkIfDue();
        this.timer = setInterval(() => this.checkIfDue(), CLOCK_INTERVAL);
    }

    public stop(): void {
        if (this.timer != null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }
}
