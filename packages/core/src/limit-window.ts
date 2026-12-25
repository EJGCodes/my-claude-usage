import type { LimitReading } from "./types.ts";

// Whether two readings of a limit belong to different windows (the limit reset between them)

const RESET_TOLERANCE = 5 * 60 * 1000;
const RESET_DROP = 10;

// A new window means the reset time moved. Without a reset time on both readings, only a drop of 10 points or more
// counts: smaller dips come from the status line rounding up (62%) next to the endpoint's decimals (61.8%)
export function getIsNewWindow(previousPercent: number, previousResetsAt: number | null, nextPercent: number,
                               nextResetsAt: number | null): boolean {
    let isNew: boolean = (previousPercent - nextPercent) >= RESET_DROP;

    if (previousResetsAt != null && nextResetsAt != null) {
        isNew = Math.abs(nextResetsAt - previousResetsAt) > RESET_TOLERANCE;
    }

    return isNew;
}

// A limit whose reset time has passed starts over at 0%, even before the app can check it again. Its next reset isn't
// known until then
export function applyPassedResets(limits: LimitReading[], now: number): LimitReading[] {
    return limits.map((limit) => {
        let current: LimitReading = limit;

        if (limit.resetsAt != null && limit.resetsAt <= now) {
            current = { ...limit, percent: 0, resetsAt: null };
        }

        return current;
    });
}

// The soonest reset still ahead, or null when none is known
export function getNextReset(limits: LimitReading[], now: number): number | null {
    let next: number | null = null;

    for (let i = 0; i < limits.length; i++) {
        let resetsAt: number | null = limits[i]!.resetsAt;

        if (resetsAt != null && resetsAt > now && (next == null || resetsAt < next)) {
            next = resetsAt;
        }
    }

    return next;
}
