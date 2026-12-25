import type { LimitReading } from "./types.ts";

// Whether two readings of a limit belong to different windows (the limit reset between them)

const RESET_TOLERANCE = 5 * 60 * 1000;
const RESET_DROP = 10;

// A free "limit reset" can drop a limit that was barely used, so a fall to almost nothing also counts; the floor keeps
// the status line's rounding (1% next to 0.6%) from looking like one
const EMPTY_LEVEL = 0.5;
const EMPTY_DROP_FLOOR = 2;

// Claude Code may finish a response after a limit is hit, so a reading can pass 100%
const FULL = 100;

// A drop big enough to be a reset rather than rounding
export function getIsResetDrop(previousPercent: number, nextPercent: number): boolean {
    let isLargeDrop: boolean = (previousPercent - nextPercent) >= RESET_DROP;
    let isEmptied: boolean = previousPercent >= EMPTY_DROP_FLOOR && nextPercent < EMPTY_LEVEL;

    return isLargeDrop || isEmptied;
}

// A reset before the limit's reset time, such as a free "limit reset": never a negative jump, and it starts the
// limit's levels over like any reset
export function getIsEarlyReset(previous: LimitReading, next: LimitReading, now: number): boolean {
    let isBeforeReset: boolean = previous.resetsAt == null || now < (previous.resetsAt - RESET_TOLERANCE);

    return previous.key == next.key && isBeforeReset && getIsResetDrop(previous.percent, next.percent);
}

// Anything over 100% shows as 100%, marked as wrapping up, so it never counts as a jump
export function capPercent(percent: number): { percent: number; isWrappingUp: boolean } {
    return { percent: Math.min(percent, FULL), isWrappingUp: percent > FULL };
}

// A new window means the reset time moved, or a drop of 10 points or more (or to almost nothing) when it didn't, as a
// free "limit reset" does. Smaller dips come from the status line rounding up (62%) next to the endpoint's decimals
export function getIsNewWindow(previousPercent: number, previousResetsAt: number | null, nextPercent: number,
                               nextResetsAt: number | null): boolean {
    let isNew: boolean = getIsResetDrop(previousPercent, nextPercent);

    if (previousResetsAt != null && nextResetsAt != null
        && Math.abs(nextResetsAt - previousResetsAt) > RESET_TOLERANCE) {
        isNew = true;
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
