import type { LimitReading, SurfaceShare } from "./types.ts";

// Which Claude apps used each limit. The server splits the weekly limit itself. It doesn't split the 5-hour limit, but
// both limits rise together, so how the weekly split grew during the 5-hour window gives a close estimate

const MINUTE = 60 * 1000;
const SESSION_LENGTH = 5 * 60 * MINUTE;

// A snapshot this close before the window started still counts as its start
const START_SLACK = 30 * MINUTE;

// The server rounds each share, so a smaller weekly rise than this says nothing about who caused it
const MIN_WEEKLY_GROWTH = 1.5;

// Below this, a 5-hour share is more likely rounding than use
const MIN_SHARE = 0.05;

export type AppShare = {
    name: string;
    percent: number;
};

// Shares are in points of the limit, so they add up to what's used
export type UsageSplit = {
    shares: AppShare[];
    isEstimate: boolean;
};

// One server split and the weekly limit at that moment
export type SplitSnapshot = {
    takenAt: number;
    weeklyPercent: number;
    weeklyResetsAt: number | null;
    surfaces: { key: string; percent: number }[];
};

// How far back the snapshots for the current 5-hour window go
export function getSplitSince(resetsAt: number): number {
    return resetsAt - SESSION_LENGTH - START_SLACK;
}

// ********** Weekly **********

export function getWeeklySplit(surfaces: SurfaceShare[] | null): UsageSplit | null {
    let split: UsageSplit | null = null;
    let used: SurfaceShare[] = (surfaces ?? []).filter((surface) => surface.percentOfLimit > 0);

    if (used.length > 0) {
        used.sort((a, b) => b.percentOfLimit - a.percentOfLimit);
        split = {
            shares: used.map((surface) => ({ name: surface.displayName, percent: surface.percentOfLimit })),
            isEstimate: false
        };
    }

    return split;
}

// ********** 5-Hour **********

// The share is finer than the server's whole points of the limit, so it's scaled by the exact weekly number
function getPoints(snapshot: SplitSnapshot, key: string): number {
    let share: number = snapshot.surfaces.find((surface) => surface.key == key)?.percent ?? 0;

    return (share / 100) * snapshot.weeklyPercent;
}

function getIsSameWeek(first: SplitSnapshot, second: SplitSnapshot): boolean {
    return first.weeklyResetsAt == null || second.weeklyResetsAt == null
        || Math.abs(first.weeklyResetsAt - second.weeklyResetsAt) < (5 * MINUTE);
}

// The last snapshot just before the window, or the first one in it when the app wasn't running yet
function findStartIndex(snapshots: SplitSnapshot[], windowStart: number): number {
    let startIndex: number = -1;

    for (let i = 0; i < snapshots.length; i++) {
        let isJustBefore: boolean = snapshots[i]!.takenAt <= windowStart
            && snapshots[i]!.takenAt >= (windowStart - START_SLACK);

        if (isJustBefore || (startIndex < 0 && snapshots[i]!.takenAt > windowStart)) {
            startIndex = i;
        }
    }

    return startIndex;
}

// Compares only the ends of the stretch, so rounding between snapshots doesn't add up; when the week reset partway
// through, everything used since then counts too
function getGrowth(snapshots: SplitSnapshot[], startIndex: number, key: string): number {
    let start: SplitSnapshot = snapshots[startIndex]!;
    let end: SplitSnapshot = snapshots[snapshots.length - 1]!;
    let growth: number = Math.max(getPoints(end, key) - getPoints(start, key), 0);

    if (!getIsSameWeek(start, end)) {
        let beforeReset: SplitSnapshot = start;

        for (let i = startIndex; i < snapshots.length; i++) {
            if (getIsSameWeek(start, snapshots[i]!)) {
                beforeReset = snapshots[i]!;
            }
        }

        growth = Math.max(getPoints(beforeReset, key) - getPoints(start, key), 0) + getPoints(end, key);
    }

    return growth;
}

// Null until the weekly limit has risen enough during this window to tell the apps apart. Snapshots are oldest first.
// Background work in the window raised only the weekly limit, so its points come off the chats growth first
export function estimateSessionSplit(session: LimitReading, surfaces: SurfaceShare[] | null,
                                     snapshots: SplitSnapshot[], backgroundPoints: number): UsageSplit | null {
    let split: UsageSplit | null = null;
    let startIndex: number = -1;

    if (session.resetsAt != null && surfaces != null) {
        startIndex = findStartIndex(snapshots, session.resetsAt - SESSION_LENGTH);
    }

    if (startIndex >= 0) {
        let growths: AppShare[] = surfaces!.map((surface) => {
            let growth: number = getGrowth(snapshots, startIndex, surface.key);

            if (surface.displayName.toLowerCase().includes("chat")) {
                growth = Math.max(growth - backgroundPoints, 0);
            }

            return { name: surface.displayName, percent: growth };
        });
        let total: number = growths.reduce((sum, growth) => sum + growth.percent, 0);

        if (total >= MIN_WEEKLY_GROWTH) {
            let kept: AppShare[] = growths.filter((growth) => (growth.percent / total) >= MIN_SHARE);
            let keptTotal: number = kept.reduce((sum, growth) => sum + growth.percent, 0);

            kept.sort((a, b) => b.percent - a.percent);
            split = {
                shares: kept.map((growth) => {
                    return { name: growth.name, percent: (growth.percent / keptTotal) * session.percent };
                }),
                isEstimate: true
            };
        }
    }

    return split;
}

// ********** Wording **********

// "41% Chats, 17% Claude Code", "Roughly 22% Claude Code, 7% Chats", or "All from Claude Code"
export function formatSplit(split: UsageSplit): string {
    let parts: string[] = [];
    let text: string = "";

    for (let i = 0; i < split.shares.length; i++) {
        parts.push(`${Math.max(Math.round(split.shares[i]!.percent), 1)}% ${split.shares[i]!.name}`);
    }

    if (parts.length == 1 && split.isEstimate) {
        text = `Nearly all from ${split.shares[0]!.name}`;
    }
    else if (parts.length == 1) {
        text = `All from ${split.shares[0]!.name}`;
    }
    else if (split.isEstimate) {
        text = `Roughly ${parts.join(", ")}`;
    }
    else {
        text = parts.join(", ");
    }

    return text;
}
