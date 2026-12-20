import { getIsNewWindow } from "./limit-window.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";
import type { PatternPoint } from "./usage-patterns.ts";

// Forecasts from the plan: the recent pace, projected forward and compared with the reset. The 5-hour limit uses
// the last 30 minutes; weekly limits use the last 24 hours, since a busy half hour says little about a week.
// Shown only after at least 10 minutes of readings in the current window

const MINUTE = 60 * 1000;
const SESSION_WINDOW = 30 * MINUTE;
const WEEKLY_WINDOW = 24 * 60 * MINUTE;
const SESSION_LENGTH = 5 * 60 * MINUTE;
const MIN_SPAN = 10 * MINUTE;

// A weekly pace measured over less than this is too jumpy to warn about
const STEADY_SPAN = 6 * 60 * MINUTE;

// The 5-hour limit must have risen this much before its link to the weekly limit is trusted
const MIN_SESSION_GROWTH = 10;

// Stops the window-by-window projection after about three months
const MAX_WINDOWS = 450;

export type Forecast = {
    runsOutAt: number | null;
    isBeforeReset: boolean;
};

// ********** Pace **********

// How far back the pace is measured for this limit
export function getForecastWindow(limit: LimitReading): number {
    let window: number = WEEKLY_WINDOW;

    if (limit.kind == LimitKind.Session) {
        window = SESSION_WINDOW;
    }

    return window;
}

function getIsSameWindow(point: PatternPoint, limit: LimitReading): boolean {
    return !getIsNewWindow(point.percent, point.resetsAt, limit.percent, limit.resetsAt);
}

// The earliest reading that counts toward the pace: recent enough, and since the last reset
function findPaceStart(limit: LimitReading, points: PatternPoint[], now: number): PatternPoint | null {
    let earliest: PatternPoint | null = null;

    for (let i = 0; i < points.length; i++) {
        let point: PatternPoint = points[i]!;
        let isInWindow: boolean = point.takenAt >= (now - getForecastWindow(limit)) && getIsSameWindow(point, limit);

        if (earliest == null && isInWindow) {
            earliest = point;
        }
    }

    return earliest;
}

// Whether a weekly limit's pace covers long enough to warn about
export function getIsPaceSteady(limit: LimitReading, points: PatternPoint[], now: number): boolean {
    let earliest: PatternPoint | null = findPaceStart(limit, points, now);

    return earliest != null && (now - earliest.takenAt) >= STEADY_SPAN;
}

// Points per millisecond since the earliest reading in the pace window; null without 10 minutes of readings
function getPace(limit: LimitReading, points: PatternPoint[], now: number): number | null {
    let earliest: PatternPoint | null = findPaceStart(limit, points, now);
    let pace: number | null = null;

    if (earliest != null && (now - earliest.takenAt) >= MIN_SPAN) {
        pace = (limit.percent - earliest.percent) / (now - earliest.takenAt);
    }

    return pace;
}

function buildForecast(limit: LimitReading, runsOutAt: number | null): Forecast {
    return {
        runsOutAt: runsOutAt,
        isBeforeReset: runsOutAt != null && (limit.resetsAt == null || runsOutAt < limit.resetsAt)
    };
}

// Null when there isn't enough history yet; runsOutAt is null when usage isn't rising
export function forecastRunOut(limit: LimitReading, points: PatternPoint[], now: number): Forecast | null {
    let pace: number | null = getPace(limit, points, now);
    let forecast: Forecast | null = null;

    if (pace != null && pace > 0 && limit.percent < 100) {
        forecast = buildForecast(limit, now + ((100 - limit.percent) / pace));
    }
    else if (pace != null) {
        forecast = buildForecast(limit, null);
    }

    return forecast;
}

// ********** Weekly Forecast **********

// Total rise across the readings; after a reset, the new window's whole value counts
export function sumGrowth(points: PatternPoint[]): number {
    let total: number = 0;

    for (let i = 1; i < points.length; i++) {
        let previous: PatternPoint = points[i - 1]!;
        let next: PatternPoint = points[i]!;
        // A small dip within a window is rounding, not usage, so it adds nothing
        if (getIsNewWindow(previous.percent, previous.resetsAt, next.percent, next.resetsAt)) {
            total += next.percent;
        }
        else {
            total += Math.max(next.percent - previous.percent, 0);
        }
    }

    return total;
}

// How many weekly points one point of the 5-hour limit costs, from the same stretch of readings
export function getWeeklyPerSession(sessionPoints: PatternPoint[], weeklyPoints: PatternPoint[]): number | null {
    let sessionGrowth: number = sumGrowth(sessionPoints);
    let ratio: number | null = null;

    if (sessionGrowth >= MIN_SESSION_GROWTH) {
        ratio = sumGrowth(weeklyPoints) / sessionGrowth;
    }

    return ratio;
}

// The weekly limit can only rise as far as the 5-hour windows let it: what's left of the current window, then at
// most one full window's worth every 5 hours, at the weekly pace in between
export function forecastWeeklyRunOut(weekly: LimitReading, weeklyPoints: PatternPoint[], session: LimitReading,
                                     weeklyPerSession: number, now: number): Forecast | null {
    let pace: number | null = getPace(weekly, weeklyPoints, now);
    let forecast: Forecast | null = null;

    if (pace != null && pace > 0 && weekly.percent < 100) {
        let remaining: number = 100 - weekly.percent;
        let time: number = now;
        let windowEnd: number = session.resetsAt ?? (now + SESSION_LENGTH);
        let allowance: number = weeklyPerSession * Math.max(100 - session.percent, 0);
        let runsOutAt: number | null = null;

        for (let i = 0; i < MAX_WINDOWS && runsOutAt == null; i++) {
            let reachable: number = Math.min(allowance, pace * (windowEnd - time));

            if (remaining <= reachable) {
                runsOutAt = time + (remaining / pace);
            }
            else {
                remaining -= reachable;
                time = windowEnd;
                windowEnd = time + SESSION_LENGTH;
                allowance = weeklyPerSession * 100;
            }
        }

        forecast = buildForecast(weekly, runsOutAt);
    }
    else if (pace != null) {
        forecast = buildForecast(weekly, null);
    }

    return forecast;
}

// Picks the right forecast for a limit. The cap applies only while the server lists a 5-hour limit; verified Ultra
// accounts have none, so their weekly and Fable limits use the plain pace even if old 5-hour readings exist
export function forecastLimit(limit: LimitReading, points: PatternPoint[], session: LimitReading | null,
                              sessionPoints: PatternPoint[], now: number): Forecast | null {
    let forecast: Forecast | null = forecastRunOut(limit, points, now);

    if (session != null && limit.kind != LimitKind.Session) {
        let ratio: number | null = getWeeklyPerSession(sessionPoints, points);

        // No weekly rise alongside the 5-hour one means there's nothing to scale by, so the plain pace stands
        if (ratio != null && ratio > 0) {
            forecast = forecastWeeklyRunOut(limit, points, session, ratio, now);
        }
    }

    return forecast;
}

// ********** Wording **********

function getPlural(count: number): string {
    let suffix: string = "s";

    if (count == 1) {
        suffix = "";
    }

    return suffix;
}

// "about 1 hour 20 minutes", "about 45 minutes", "about 3 days"
export function formatDuration(milliseconds: number): string {
    let minutes: number = Math.max(Math.round(milliseconds / MINUTE), 1);
    let hours: number = Math.floor(minutes / 60);
    let days: number = Math.floor(hours / 24);
    let text: string = `about ${minutes} minute${getPlural(minutes)}`;

    if (days >= 2) {
        text = `about ${days} days`;
    }
    else if (hours >= 1 && minutes % 60 == 0) {
        text = `about ${hours} hour${getPlural(hours)}`;
    }
    else if (hours >= 1) {
        text = `about ${hours} hour${getPlural(hours)} ${minutes % 60} minute${getPlural(minutes % 60)}`;
    }

    return text;
}
