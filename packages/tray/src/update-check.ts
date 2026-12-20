import { app, net } from "electron";

import type { UsageCore } from "@mcu/core";

import { getIsNewerVersion, parseVersion } from "./version.ts";

// Looks at the app's GitHub releases once a day. It never downloads or installs anything; the tray menu links to the
// download page when there's a newer version

const LATEST_RELEASE_URL = "https://api.github.com/repos/EJGCodes/my-claude-usage/releases/latest";
const REQUEST_TIMEOUT = 15000;
const CHECK_INTERVAL = 24 * 60 * 60 * 1000;

// Timers stop while the computer sleeps, so an hourly look at the clock keeps the check daily
const CLOCK_INTERVAL = 60 * 60 * 1000;

export const DOWNLOAD_URL = "https://github.com/EJGCodes/my-claude-usage/releases/latest";

// The newest release's version, or null when offline, refused, or nothing is released yet
async function fetchLatestVersion(): Promise<string | null> {
    let version: string | null = null;

    try {
        let response: Response = await net.fetch(LATEST_RELEASE_URL, {
            headers: { "Accept": "application/vnd.github+json" },
            credentials: "omit",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT)
        });

        if (response.ok) {
            let release: unknown = await response.json();

            if (release != null && typeof release === "object") {
                version = parseVersion((release as Record<string, unknown>).tag_name);
            }
        }
    }
    catch (error) {
        version = null;
    }

    return version;
}

export class UpdateCheck {
    private core: UsageCore;
    private onFound: () => void;
    private newVersion: string | null = null;
    private lastCheckAt: number = 0;
    private timer: NodeJS.Timeout | null = null;

    public constructor(core: UsageCore, onFound: () => void) {
        this.core = core;
        this.onFound = onFound;
    }

    // The newer version, or null when up to date, not checked yet, or the setting is off
    public getNewVersion(): string | null {
        let version: string | null = null;

        if (this.core.getSettings().isUpdateCheckEnabled) {
            version = this.newVersion;
        }

        return version;
    }

    private async checkIfDue(): Promise<void> {
        let isDue: boolean = (Date.now() - this.lastCheckAt) >= CHECK_INTERVAL;

        if (isDue && this.core.getSettings().isUpdateCheckEnabled) {
            this.lastCheckAt = Date.now();

            let latest: string | null = await fetchLatestVersion();

            if (latest != null && getIsNewerVersion(latest, app.getVersion())) {
                this.newVersion = latest;
                this.onFound();
            }
        }
    }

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
