import { formatDuration } from "./forecast.ts";
import type { Forecast } from "./forecast.ts";
import type { Settings } from "./settings.ts";
import { getLimitName } from "./toast-rules.ts";
import type { LimitReading } from "./types.ts";
import { formatResetPhrase, formatTime } from "./usage-line.ts";

// What the Claude Code mod draws above the prompt. The core decides everything here, so the mod only has to draw it
// and settings apply without reloading anything

const MOD_VIEW_VERSION = 1;

export const ModTone = {
    Normal: "normal",
    Warning: "warning",
    Urgent: "urgent"
} as const;

export type ModToneValue = (typeof ModTone)[keyof typeof ModTone];

// Which limit this is, so the mod can choose one to show where there's room for only one
export const ModLimitKind = {
    Session: "session",
    Weekly: "weekly",
    Fable: "fable",
    Other: "other"
} as const;

export type ModLimitKindValue = (typeof ModLimitKind)[keyof typeof ModLimitKind];

export type ModLimit = {
    kind: ModLimitKindValue;
    label: string;
    percent: number;
    tone: ModToneValue;
    resets: string | null;
    isWrappingUp: boolean;
};

export type ModView = {
    version: number;
    updatedAt: number;
    isShown: boolean;
    isLimitsOn: boolean;
    isFull: boolean;
    isContextShown: boolean;
    weeklySwitchLevel: number;
    limits: ModLimit[];
    note: string | null;
};

export type ModViewInput = {
    limits: LimitReading[];
    forecasts: Map<string, Forecast>;
    settings: Settings;
    isStale: boolean;
    lastCheckAt: number | null;
    now: number;
};

function getTone(percent: number, settings: Settings): ModToneValue {
    let tone: ModToneValue = ModTone.Normal;

    if (percent >= settings.modUrgentLevel) {
        tone = ModTone.Urgent;
    }
    else if (percent >= settings.modWarnLevel) {
        tone = ModTone.Warning;
    }

    return tone;
}

function getKind(limit: LimitReading): ModLimitKindValue {
    let kind: ModLimitKindValue = ModLimitKind.Other;

    if (limit.kind == "session") {
        kind = ModLimitKind.Session;
    }
    else if (limit.kind == "weekly_all") {
        kind = ModLimitKind.Weekly;
    }
    else if (limit.kind == "weekly_scoped" && limit.label.toLowerCase() == "fable") {
        kind = ModLimitKind.Fable;
    }

    return kind;
}

// The limit that runs out soonest, when one will before it resets
function formatPaceNote(limits: LimitReading[], forecasts: Map<string, Forecast>, now: number): string | null {
    let soonest: number | null = null;
    let note: string | null = null;

    for (let i = 0; i < limits.length; i++) {
        let forecast: Forecast | undefined = forecasts.get(limits[i]!.key);
        let runsOutAt: number | null = forecast?.runsOutAt ?? null;

        if (forecast?.isBeforeReset === true && runsOutAt != null && (soonest == null || runsOutAt < soonest)) {
            soonest = runsOutAt;
            note = `At this pace, your ${getLimitName(limits[i]!)} limit runs out in `
                + `${formatDuration(runsOutAt - now)}, around ${formatTime(runsOutAt, now)}`;
        }
    }

    return note;
}

export function buildModView(input: ModViewInput): ModView {
    let limits: ModLimit[] = [];
    let highest: number = 0;
    let note: string | null = formatPaceNote(input.limits, input.forecasts, input.now);

    for (let i = 0; i < input.limits.length; i++) {
        let limit: LimitReading = input.limits[i]!;
        let resets: string | null = null;

        if (limit.resetsAt != null) {
            resets = `resets ${formatResetPhrase(limit.resetsAt, input.now)}`;
        }

        highest = Math.max(highest, limit.percent);
        limits.push({
            kind: getKind(limit),
            label: limit.label,
            percent: Math.round(limit.percent),
            tone: getTone(limit.percent, input.settings),
            resets: resets,
            isWrappingUp: limit.isWrappingUp === true
        });
    }

    // Old numbers matter more than a pace worked out from them
    if (input.isStale && input.lastCheckAt != null) {
        note = `Last checked at ${formatTime(input.lastCheckAt, input.now)}, so it may be higher now`;
    }

    return {
        version: MOD_VIEW_VERSION,
        updatedAt: input.now,
        isShown: input.settings.isModEnabled && highest >= input.settings.modShowLevel,
        isLimitsOn: input.settings.isModEnabled,
        isFull: input.settings.isModFull,
        isContextShown: input.settings.isModContextShown,
        weeklySwitchLevel: input.settings.menuWeeklySwitchLevel,
        limits: limits,
        note: note
    };
}
