import { getIsNewWindow } from "./limit-window.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";
import type { AppShare, UsageSplit } from "./usage-split.ts";

// Work Claude does on its own, such as Claude Duet's morning brief and check-ins, counts toward the weekly limit but
// not the 5-hour one. A weekly rise with no 5-hour change and no Claude Code activity is that, not a chat

export const BACKGROUND_NAME = "Other (background work)";

// The 5-hour figure can wobble by rounding while the weekly one creeps up, so a change this small counts as none
const STILL_CHANGE = 0.5;

// Below this, a share is more likely rounding than work
const MIN_POINTS = 0.5;

function findKind(limits: LimitReading[], kind: string): LimitReading | null {
    return limits.find((limit) => limit.kind == kind) ?? null;
}

// The weekly rise between two readings when only background work explains it; null when it doesn't apply, such as on
// a plan without a 5-hour limit
export function getBackgroundRise(previous: LimitReading[], next: LimitReading[],
                                  isCodeActive: boolean): number | null {
    let previousWeekly: LimitReading | null = findKind(previous, LimitKind.WeeklyAll);
    let nextWeekly: LimitReading | null = findKind(next, LimitKind.WeeklyAll);
    let previousSession: LimitReading | null = findKind(previous, LimitKind.Session);
    let nextSession: LimitReading | null = findKind(next, LimitKind.Session);
    let rise: number | null = null;

    let hasAllLimits: boolean = previousWeekly != null && nextWeekly != null && previousSession != null
        && nextSession != null;

    if (hasAllLimits && !isCodeActive) {
        let isSameWeek: boolean = !getIsNewWindow(previousWeekly!.percent, previousWeekly!.resetsAt,
                                                  nextWeekly!.percent, nextWeekly!.resetsAt);
        let isSameSession: boolean = !getIsNewWindow(previousSession!.percent, previousSession!.resetsAt,
                                                     nextSession!.percent, nextSession!.resetsAt);
        let weeklyRise: number = nextWeekly!.percent - previousWeekly!.percent;
        let sessionChange: number = Math.abs(nextSession!.percent - previousSession!.percent);

        if (isSameWeek && isSameSession && weeklyRise > 0 && sessionChange < STILL_CHANGE) {
            rise = weeklyRise;
        }
    }

    return rise;
}

function getIsChats(share: AppShare): boolean {
    return share.name.toLowerCase().includes("chat");
}

// The server counts background work under chats, so that much of the chats share moves to its own entry
export function moveBackgroundShare(split: UsageSplit, points: number): UsageSplit {
    let shares: AppShare[] = split.shares.map((share) => ({ name: share.name, percent: share.percent }));
    let chats: AppShare | undefined = shares.find((share) => getIsChats(share));
    let result: UsageSplit = { shares: shares, isEstimate: split.isEstimate };

    if (chats != null && points >= MIN_POINTS) {
        let moved: number = Math.min(points, chats.percent);

        chats.percent = chats.percent - moved;
        shares.push({ name: BACKGROUND_NAME, percent: moved });
        result.shares = shares.filter((share) => share.percent >= MIN_POINTS);
        result.shares.sort((a, b) => b.percent - a.percent);
    }

    return result;
}
