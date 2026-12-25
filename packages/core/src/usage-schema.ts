import { z } from "zod";

import { capPercent } from "./limit-window.ts";
import { LimitKind } from "./types.ts";
import type { Credits, LimitReading, SurfaceShare, UsageReading, UsageSourceValue } from "./types.ts";

// ********** Schema **********

// Strict on the fields the app reads; unknown keys pass, since the endpoint adds new ones often
const limitSchema = z.object({
    kind: z.string(),
    group: z.string().nullable().optional(),
    percent: z.number(),
    percent_precise: z.number().nullable().optional(),
    resets_at: z.string().nullable(),
    scope: z.object({
        model: z.object({
            id: z.string().nullable().optional(),
            display_name: z.string().nullable().optional()
        }).nullable().optional()
    }).nullable().optional(),
    is_active: z.boolean().optional()
});

const extraUsageSchema = z.object({
    is_enabled: z.boolean().nullable().optional(),
    monthly_limit: z.number().nullable().optional(),
    used_credits: z.number().nullable().optional(),
    currency: z.string().nullable().optional()
});

const breakdownSchema = z.object({
    as_of: z.string().nullable().optional(),
    rows: z.array(z.object({
        key: z.string(),
        display_name: z.string(),
        percent: z.number(),
        percent_of_limit: z.number()
    }))
});

export const oauthUsageSchema = z.object({
    limits: z.array(limitSchema),
    extra_usage: extraUsageSchema.nullable().optional(),
    seven_day_breakdown: breakdownSchema.nullable().optional()
});

type OAuthLimit = z.infer<typeof limitSchema>;
type OAuthUsage = z.infer<typeof oauthUsageSchema>;
type OAuthBreakdownRow = z.infer<typeof breakdownSchema>["rows"][number];

// ********** Conversion **********

// Returns epoch milliseconds, or null when the time is missing or unreadable
export function parseTime(text: string | null | undefined): number | null {
    let time: number | null = null;

    if (text != null) {
        let parsed: number = Date.parse(text);

        if (!Number.isNaN(parsed)) {
            time = parsed;
        }
    }

    return time;
}

function getScopeModel(limit: OAuthLimit): string | null {
    let model: string | null = null;

    if (limit.scope != null && limit.scope.model != null) {
        model = limit.scope.model.display_name ?? limit.scope.model.id ?? null;
    }

    return model;
}

export function getLimitKey(kind: string, scopeModel: string | null): string {
    let key: string = kind;

    if (scopeModel != null) {
        key = `${kind}:${scopeModel.toLowerCase()}`;
    }

    return key;
}

// Some Team plans share daily and weekly limits across the team; the endpoint's names for them aren't known yet, so
// any kind or group that mentions the team and a day or week counts
function getTeamLabel(kind: string, group: string | null): string | null {
    let name: string = `${kind} ${group ?? ""}`.toLowerCase();
    let label: string | null = null;

    if (name.includes("team") && (name.includes("day") || name.includes("daily"))) {
        label = "Team daily";
    }
    else if (name.includes("team") && name.includes("week")) {
        label = "Team weekly";
    }

    return label;
}

// The session limit shows as "5-hour"; on an unverified Ultra plan it's the temporary limit, shown the same way
export function getLimitLabel(kind: string, scopeModel: string | null, group: string | null): string {
    let label: string = kind;
    let teamLabel: string | null = getTeamLabel(kind, group);

    if (teamLabel != null) {
        label = teamLabel;
    }
    else if (scopeModel != null) {
        label = scopeModel;
    }
    else if (kind == LimitKind.Session) {
        label = "5-hour";
    }
    else if (kind == LimitKind.WeeklyAll) {
        label = "Weekly";
    }

    return label;
}

function convertLimit(limit: OAuthLimit): LimitReading {
    let scopeModel: string | null = getScopeModel(limit);
    let percent: number = limit.percent;

    if (limit.percent_precise != null) {
        percent = limit.percent_precise;
    }

    let capped: { percent: number; isWrappingUp: boolean } = capPercent(percent);

    return {
        key: getLimitKey(limit.kind, scopeModel),
        kind: limit.kind,
        group: limit.group ?? null,
        label: getLimitLabel(limit.kind, scopeModel, limit.group ?? null),
        percent: capped.percent,
        resetsAt: parseTime(limit.resets_at),
        scopeModel: scopeModel,
        isActive: limit.is_active === true,
        isWrappingUp: capped.isWrappingUp
    };
}

function convertCredits(usage: OAuthUsage): Credits | null {
    let credits: Credits | null = null;

    if (usage.extra_usage != null) {
        credits = {
            isEnabled: usage.extra_usage.is_enabled === true,
            usedCredits: usage.extra_usage.used_credits ?? null,
            monthlyLimit: usage.extra_usage.monthly_limit ?? null,
            currency: usage.extra_usage.currency ?? null
        };
    }

    return credits;
}

function convertSurfaces(usage: OAuthUsage): SurfaceShare[] | null {
    let surfaces: SurfaceShare[] | null = null;

    if (usage.seven_day_breakdown != null) {
        let rows: OAuthBreakdownRow[] = usage.seven_day_breakdown.rows;
        surfaces = [];

        for (let i = 0; i < rows.length; i++) {
            surfaces.push({
                key: rows[i]!.key,
                displayName: rows[i]!.display_name,
                percent: rows[i]!.percent,
                percentOfLimit: rows[i]!.percent_of_limit
            });
        }
    }

    return surfaces;
}

// Validates a usage response; returns null when its shape no longer matches
export function tryParseOAuthUsage(body: unknown, takenAt: number,
                                   source: UsageSourceValue): UsageReading | null {
    let result: z.ZodSafeParseResult<OAuthUsage> = oauthUsageSchema.safeParse(body);
    let reading: UsageReading | null = null;

    if (result.success) {
        let limits: LimitReading[] = [];

        for (let i = 0; i < result.data.limits.length; i++) {
            limits.push(convertLimit(result.data.limits[i]!));
        }

        reading = {
            takenAt: takenAt,
            source: source,
            limits: limits,
            surfaces: convertSurfaces(result.data),
            surfacesAsOf: parseTime(result.data.seven_day_breakdown?.as_of),
            credits: convertCredits(result.data)
        };
    }

    return reading;
}
