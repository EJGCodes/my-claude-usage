import { z } from "zod";

import { capPercent } from "./limit-window.ts";
import { LimitKind, UsageSource } from "./types.ts";
import type { LimitReading, UsageReading } from "./types.ts";
import { getLimitKey, getLimitLabel } from "./usage-schema.ts";

// Claude Code's status line stdin: whole-number percentages and reset times in epoch seconds; no Fable
const windowSchema = z.object({
    used_percentage: z.number(),
    resets_at: z.number().nullable().optional()
});

const statusLineSchema = z.object({
    session_id: z.string().optional(),
    rate_limits: z.object({
        five_hour: windowSchema.nullable().optional(),
        seven_day: windowSchema.nullable().optional()
    }).nullable().optional()
});

type StatusLineWindow = z.infer<typeof windowSchema>;
type StatusLineRateLimits = NonNullable<z.infer<typeof statusLineSchema>["rate_limits"]>;

export type StatusLineLimit = {
    kind: string;
    percent: number;
    resetsAt: number | null;
};

function convertWindow(kind: string, window: StatusLineWindow): StatusLineLimit {
    let resetsAt: number | null = null;

    if (window.resets_at != null) {
        resetsAt = window.resets_at * 1000;
    }

    return { kind: kind, percent: window.used_percentage, resetsAt: resetsAt };
}

// Returns the limits in a status line payload; empty before Claude Code's first reply
export function parseStatusLineLimits(payload: unknown): StatusLineLimit[] {
    let result: z.ZodSafeParseResult<z.infer<typeof statusLineSchema>> = statusLineSchema.safeParse(payload);
    let limits: StatusLineLimit[] = [];

    if (result.success && result.data.rate_limits != null) {
        let rateLimits: StatusLineRateLimits = result.data.rate_limits;

        if (rateLimits.five_hour != null) {
            limits.push(convertWindow(LimitKind.Session, rateLimits.five_hour));
        }

        if (rateLimits.seven_day != null) {
            limits.push(convertWindow(LimitKind.WeeklyAll, rateLimits.seven_day));
        }
    }

    return limits;
}

// The status line rounds up; keep the precise value when both agree on the rounded number
function mergePercent(existing: number, pushed: number): number {
    let percent: number = pushed;

    if (Math.ceil(existing) == pushed || Math.round(existing) == pushed) {
        percent = existing;
    }

    return percent;
}

function copyLimits(limits: LimitReading[]): LimitReading[] {
    let copies: LimitReading[] = [];

    for (let i = 0; i < limits.length; i++) {
        copies.push({ ...limits[i]! });
    }

    return copies;
}

// Folds pushed numbers into the latest reading; a limit the server doesn't list (verified Ultra) is never added
export function mergeStatusLine(latest: UsageReading | null, pushed: StatusLineLimit[], now: number): UsageReading {
    let reading: UsageReading = {
        takenAt: now,
        source: UsageSource.StatusLine,
        limits: [],
        surfaces: null,
        surfacesAsOf: null,
        credits: null
    };

    if (latest != null) {
        reading.limits = copyLimits(latest.limits);
        reading.surfaces = latest.surfaces;
        reading.surfacesAsOf = latest.surfacesAsOf;
        reading.credits = latest.credits;
    }

    for (let i = 0; i < pushed.length; i++) {
        let push: StatusLineLimit = pushed[i]!;
        let key: string = getLimitKey(push.kind, null);
        let existing: LimitReading | undefined = reading.limits.find((limit) => limit.key == key);
        let capped: { percent: number; isWrappingUp: boolean } = capPercent(push.percent);

        if (existing != null) {
            existing.percent = mergePercent(existing.percent, capped.percent);
            existing.isWrappingUp = capped.isWrappingUp;
            existing.resetsAt = push.resetsAt ?? existing.resetsAt;
        }
        else if (latest == null) {
            reading.limits.push({
                key: key,
                kind: push.kind,
                group: null,
                label: getLimitLabel(push.kind, null, null),
                percent: capped.percent,
                resetsAt: push.resetsAt,
                scopeModel: null,
                isActive: false,
                isWrappingUp: capped.isWrappingUp
            });
        }
    }

    return reading;
}
