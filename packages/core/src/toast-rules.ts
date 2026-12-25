import { getIsNewWindow } from "./limit-window.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";
import { formatResetPhrase } from "./usage-line.ts";

// Tray toasts when a limit crosses one of the chosen levels (75% and 90% by default, 50% optional), once per window

// Team-wide limits are labeled "Team daily" and "Team weekly"
const TEAM_PREFIX = "Team ";

export type ToastLevelState = {
    windowResetsAt: number | null;
    lastPercent: number | null;
    firedLevels: number[];
};

export type ToastCheck = {
    level: number | null;
    state: ToastLevelState;
};

// originPids are the process the last task ran under and everything above it, up to the Claude app or terminal; the
// tray skips the toast while one of them is in front. Empty when unknown
export type UsageAlert = {
    kind: string;
    title: string;
    body: string;
    originPids: number[];
};

export const AlertKind = {
    Level: "level",
    Pace: "pace",
    QuickNote: "quickNote",
    HistoryRepaired: "historyRepaired",
    LimitReset: "limitReset"
} as const;

const HEADS_UP_LEVEL = 75;

export function createToastState(): ToastLevelState {
    return { windowResetsAt: null, lastPercent: null, firedLevels: [] };
}

// Returns the highest level newly crossed; a reset starts the levels over
export function checkToastLevels(limit: LimitReading, previous: ToastLevelState, levels: number[]): ToastCheck {
    let state: ToastLevelState = {
        windowResetsAt: limit.resetsAt ?? previous.windowResetsAt,
        lastPercent: limit.percent,
        firedLevels: previous.firedLevels.slice()
    };
    let crossed: number | null = null;

    if (previous.lastPercent != null
        && getIsNewWindow(previous.lastPercent, previous.windowResetsAt, limit.percent, limit.resetsAt)) {
        state.firedLevels = [];
    }

    for (let i = 0; i < levels.length; i++) {
        let level: number = levels[i]!;

        if (limit.percent >= level && !state.firedLevels.includes(level)) {
            state.firedLevels.push(level);
            crossed = Math.max(crossed ?? 0, level);
        }
    }

    return { level: crossed, state: state };
}

// "5-hour", "weekly", "Fable": the name used in "your ___ limit"
// How a limit is named after "your": "5-hour", "weekly", "Fable", or "team's weekly" for a limit the team shares
export function getLimitName(limit: LimitReading): string {
    let name: string = limit.label;

    if (limit.kind == LimitKind.WeeklyAll) {
        name = "weekly";
    }
    else if (limit.label.startsWith(TEAM_PREFIX)) {
        name = `team's ${limit.label.slice(TEAM_PREFIX.length)}`;
    }

    return name;
}

// A limit dropped back before its reset time, such as after a free "limit reset"
export function buildResetAlert(limit: LimitReading): UsageAlert {
    let name: string = getLimitName(limit);

    return {
        kind: AlertKind.LimitReset,
        title: "My Claude Usage",
        body: `Your ${name} limit was reset.`,
        originPids: []
    };
}

export function buildLevelAlert(limit: LimitReading, level: number, now: number): UsageAlert {
    let title: string = "My Claude Usage";
    let body: string = `You've used ${Math.round(limit.percent)}% of your ${getLimitName(limit)} limit.`;

    if (level >= HEADS_UP_LEVEL) {
        title = "Heads up!";
    }

    if (limit.resetsAt != null) {
        body = `${body} It resets ${formatResetPhrase(limit.resetsAt, now)}.`;
    }

    return { kind: AlertKind.Level, title: title, body: body, originPids: [] };
}
