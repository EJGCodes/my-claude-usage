import type { AlertDecision, LimitAlertResult } from "./alert-rules.ts";
import { formatDuration } from "./forecast.ts";
import type { Forecast } from "./forecast.ts";
import { getLimitName } from "./toast-rules.ts";
import type { LimitReading } from "./types.ts";
import { formatTime, formatUsageLine } from "./usage-line.ts";
import type { PhrasingPicker } from "./usage-line.ts";
import { formatSplit } from "./usage-split.ts";
import type { UsageSplit } from "./usage-split.ts";

// What mcu_get_usage returns: the pieces separately, plus one example line Claude rewrites in its own words.
// Kept small, since Claude reads it after every Desktop chat response

const GUIDANCE_LEVEL = 75;
const MINUTE = 60 * 1000;

// runsOut is the forecast in words; null until there are 10 minutes of readings to go on. usedBy says which Claude
// apps used the limit, and is left out of routine checks to keep them small
export type LimitUsage = {
    name: string;
    percent: number;
    resets: string | null;
    runsOut: string | null;
    usedBy?: string;
    // Only when true, so the routine reply stays small
    isWrappingUp?: boolean;
};

export type TaskRise = {
    name: string;
    percent: number;
    isQuickNote: boolean;
};

export type ChatUsage = {
    shouldShowLine: boolean;
    isHeadsUp: boolean;
    isQuickNote: boolean;
    taskRises: TaskRise[];
    limits: LimitUsage[];
    isStale: boolean;
    lastCheck: string | null;
    exampleLine: string | null;
    guidance: string | null;
};

export type ChatUsageInput = {
    picker: PhrasingPicker;
    limits: LimitReading[];
    forecasts: Map<string, Forecast>;
    splits: Map<string, UsageSplit>;
    decision: AlertDecision | null;
    isLineEnabled: boolean;
    isStale: boolean;
    lastCheckAt: number | null;
    now: number;
};

function describeForecast(forecast: Forecast | undefined, now: number): string | null {
    let text: string | null = null;

    if (forecast != null && forecast.runsOutAt == null) {
        text = "not rising right now";
    }
    else if (forecast != null && forecast.isBeforeReset) {
        text = `in ${formatDuration(forecast.runsOutAt! - now)}, around ${formatTime(forecast.runsOutAt!, now)}`;
    }
    else if (forecast != null) {
        text = "not before it resets, at the current pace";
    }

    return text;
}

function toLimitUsage(limit: LimitReading, forecast: Forecast | undefined, split: UsageSplit | undefined,
                      now: number): LimitUsage {
    let resets: string | null = null;

    if (limit.resetsAt != null) {
        resets = formatTime(limit.resetsAt, now);
    }

    let usage: LimitUsage = {
        name: getLimitName(limit),
        percent: Math.round(limit.percent * 10) / 10,
        resets: resets,
        runsOut: describeForecast(forecast, now)
    };

    if (split != null) {
        usage.usedBy = formatSplit(split);
    }

    if (limit.isWrappingUp === true) {
        usage.isWrappingUp = true;
    }

    return usage;
}

function getTaskRises(limits: LimitReading[], decision: AlertDecision | null): TaskRise[] {
    let rises: TaskRise[] = [];

    if (decision != null) {
        for (let i = 0; i < decision.results.length; i++) {
            let result: LimitAlertResult = decision.results[i]!;
            let limit: LimitReading | undefined = limits.find((other) => other.key == result.key);

            if (result.jump != null && limit != null) {
                rises.push({
                    name: getLimitName(limit),
                    percent: Math.round(result.jump),
                    isQuickNote: result.isQuickNote
                });
            }
        }
    }

    return rises;
}

// A short hint for Claude when a limit is getting close, such as "prefer smaller tasks"
function getGuidance(limits: LimitReading[], now: number): string | null {
    let guidance: string | null = null;

    for (let i = 0; i < limits.length; i++) {
        let limit: LimitReading = limits[i]!;

        if (guidance == null && limit.percent >= GUIDANCE_LEVEL) {
            let resetText: string = "";

            if (limit.resetsAt != null) {
                let minutes: number = Math.max(Math.round((limit.resetsAt - now) / MINUTE), 0);
                resetText = `, resets in ${minutes} min`;

                if (minutes >= 120) {
                    resetText = `, resets ${formatTime(limit.resetsAt, now)}`;
                }
            }

            guidance = `${Math.round(limit.percent)}% of the ${getLimitName(limit)} limit used${resetText}; prefer `
                + "smaller tasks and fewer subagents.";
        }
    }

    return guidance;
}

export function buildChatUsage(input: ChatUsageInput): ChatUsage {
    let limits: LimitUsage[] = [];
    let lastCheck: string | null = null;
    let shouldShowLine: boolean = input.isLineEnabled && input.decision != null && input.decision.shouldShow;
    let exampleLine: string | null = null;

    for (let i = 0; i < input.limits.length; i++) {
        let limit: LimitReading = input.limits[i]!;
        limits.push(toLimitUsage(limit, input.forecasts.get(limit.key), input.splits.get(limit.key), input.now));
    }

    if (input.lastCheckAt != null) {
        lastCheck = formatTime(input.lastCheckAt, input.now);
    }

    if (shouldShowLine) {
        exampleLine = formatUsageLine({
            subject: "That task",
            picker: input.picker,
            limits: input.limits,
            forecasts: input.forecasts,
            decision: input.decision,
            warning: null,
            lastCheckAt: input.lastCheckAt,
            isStale: input.isStale,
            now: input.now
        });
    }

    return {
        shouldShowLine: shouldShowLine,
        isHeadsUp: shouldShowLine && input.decision!.isHeadsUp,
        isQuickNote: shouldShowLine && input.decision!.isQuickNote,
        taskRises: getTaskRises(input.limits, input.decision),
        limits: limits,
        isStale: input.isStale,
        lastCheck: lastCheck,
        exampleLine: exampleLine,
        guidance: getGuidance(input.limits, input.now)
    };
}
