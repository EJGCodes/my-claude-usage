import { getIsPaceSteady } from "./forecast.ts";
import type { Forecast } from "./forecast.ts";
import { getIsNewWindow } from "./limit-window.ts";
import { AlertKind, getLimitName } from "./toast-rules.ts";
import type { UsageAlert } from "./toast-rules.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";
import { formatResetPhrase, formatTime } from "./usage-line.ts";
import type { PatternPoint } from "./usage-patterns.ts";

// Warns once per window when the current pace will use a limit up before it resets

export type PaceState = {
    windowResetsAt: number | null;
    lastPercent: number | null;
    hasWarned: boolean;
};

// Both in milliseconds: how soon the 5-hour limit runs out, and how long before its reset a weekly one does
export type PaceLeads = {
    session: number;
    weekly: number;
};

export type PaceCheck = {
    isWarning: boolean;
    state: PaceState;
};

export function createPaceState(): PaceState {
    return { windowResetsAt: null, lastPercent: null, hasWarned: false };
}

// The 5-hour limit warns close to running out; a weekly one warns when it'll be gone well before its reset, and only
// once there's enough of a pace to judge a week by
function getIsOnPace(limit: LimitReading, forecast: Forecast | null, points: PatternPoint[], leads: PaceLeads,
                     now: number): boolean {
    let isOnPace: boolean = false;

    if (forecast != null && forecast.runsOutAt != null && forecast.isBeforeReset) {
        if (limit.kind == LimitKind.Session) {
            isOnPace = (forecast.runsOutAt - now) <= leads.session;
        }
        else {
            isOnPace = limit.resetsAt != null && (limit.resetsAt - forecast.runsOutAt) >= leads.weekly
                && getIsPaceSteady(limit, points, now);
        }
    }

    return isOnPace;
}

export function checkPace(limit: LimitReading, forecast: Forecast | null, points: PatternPoint[], previous: PaceState,
                          leads: PaceLeads, now: number): PaceCheck {
    let isNewWindow: boolean = previous.lastPercent != null
        && getIsNewWindow(previous.lastPercent, previous.windowResetsAt, limit.percent, limit.resetsAt);
    let hasWarned: boolean = previous.hasWarned && !isNewWindow;
    let isWarning: boolean = !hasWarned && getIsOnPace(limit, forecast, points, leads, now);

    return {
        isWarning: isWarning,
        state: {
            windowResetsAt: limit.resetsAt ?? previous.windowResetsAt,
            lastPercent: limit.percent,
            hasWarned: hasWarned || isWarning
        }
    };
}

// "At your current pace, you'll hit your 5-hour limit around 1:10 pm, before it resets at 1:40 pm."
export function buildPaceAlert(limit: LimitReading, runsOutAt: number, now: number): UsageAlert {
    let body: string = `At your current pace, you'll hit your ${getLimitName(limit)} limit around `
        + formatTime(runsOutAt, now);

    if (limit.resetsAt != null) {
        body = `${body}, before it resets ${formatResetPhrase(limit.resetsAt, now)}`;
    }

    return { kind: AlertKind.Pace, title: "Heads up!", body: `${body}.`, originPids: [] };
}
