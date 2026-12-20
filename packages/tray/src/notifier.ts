import { Notification } from "electron";

import type { Settings, UsageAlert } from "@mcu/core";

import { getIsOriginFocused } from "./focus-check.ts";

// Desktop toasts from the core's alerts, held back when the user turned them off, paused them, it's quiet hours,
// or the Claude window the task ran in is in front

const MINUTES_PER_DAY = 24 * 60;

// "23:00" becomes 1380; null when the text isn't a valid time
function parseClock(text: string | null): number | null {
    let minutes: number | null = null;
    let match: RegExpMatchArray | null = text?.match(/^(\d{1,2}):(\d{2})$/) ?? null;

    if (match != null && Number(match[1]) < 24 && Number(match[2]) < 60) {
        minutes = (Number(match[1]) * 60) + Number(match[2]);
    }

    return minutes;
}

// Quiet hours may cross midnight, like 11 pm to 8 am
export function getIsQuietTime(settings: Settings, now: Date): boolean {
    let start: number | null = parseClock(settings.quietHoursStart);
    let end: number | null = parseClock(settings.quietHoursEnd);
    let current: number = (now.getHours() * 60) + now.getMinutes();
    let isQuiet: boolean = false;

    if (start != null && end != null && start <= end) {
        isQuiet = current >= start && current < end;
    }
    else if (start != null && end != null) {
        isQuiet = current >= start || current < (end % MINUTES_PER_DAY);
    }

    return isQuiet;
}

export function getIsPaused(settings: Settings, now: number): boolean {
    return settings.pausedUntil != null && now < settings.pausedUntil;
}

export class Notifier {
    private iconPath: string;

    public constructor(iconPath: string) {
        this.iconPath = iconPath;
    }

    // Returns whether the toast was shown. While the Claude window the task ran in is in front, the usage line
    // shows right there, so the toast is skipped
    public async tryShow(alert: UsageAlert, settings: Settings): Promise<boolean> {
        let now: Date = new Date();
        let isAllowed: boolean = settings.isTrayToastEnabled && !getIsPaused(settings, now.getTime())
            && !getIsQuietTime(settings, now) && Notification.isSupported();

        if (isAllowed && alert.originPids.length > 0) {
            isAllowed = (await getIsOriginFocused(alert.originPids)) !== true;
        }

        if (isAllowed) {
            new Notification({ title: alert.title, body: alert.body, icon: this.iconPath, silent: false }).show();
        }

        return isAllowed;
    }
}
