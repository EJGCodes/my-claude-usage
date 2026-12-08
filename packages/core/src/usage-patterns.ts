import type { PercentPoint } from "./history-store.ts";
import { getIsNewWindow } from "./limit-window.ts";

// Usage habits from stored readings: when in the day and week each limit tends to fill. Shown only when asked

const DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS: string[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const BUSIEST_COUNT = 3;

export type HourShare = {
    hour: number;
    averageUse: number;
};

export type WeekdayShare = {
    weekday: string;
    averageUse: number;
};

export type LimitPattern = {
    name: string;
    daysCovered: number;
    busiestHours: HourShare[];
    byWeekday: WeekdayShare[];
    peaksPerWindow: number[];
};

export type PatternPoint = PercentPoint & {
    resetsAt: number | null;
};

type Growth = {
    takenAt: number;
    amount: number;
};

function getIsSameWindow(previous: PatternPoint, next: PatternPoint): boolean {
    return !getIsNewWindow(previous.percent, previous.resetsAt, next.percent, next.resetsAt);
}

// How much each reading added; after a reset, the new window's whole value counts as growth
function getGrowth(points: PatternPoint[]): Growth[] {
    let growth: Growth[] = [];

    for (let i = 1; i < points.length; i++) {
        let previous: PatternPoint = points[i - 1]!;
        let next: PatternPoint = points[i]!;
        let amount: number = next.percent;

        if (getIsSameWindow(previous, next)) {
            amount = next.percent - previous.percent;
        }

        if (amount > 0) {
            growth.push({ takenAt: next.takenAt, amount: amount });
        }
    }

    return growth;
}

function getDayKey(time: number): string {
    return new Date(time).toDateString();
}

function getBusiestHours(growth: Growth[], dayCount: number): HourShare[] {
    let totals: number[] = new Array(24).fill(0);
    let hours: HourShare[] = [];

    for (let i = 0; i < growth.length; i++) {
        let hour: number = new Date(growth[i]!.takenAt).getHours();
        totals[hour] = totals[hour]! + growth[i]!.amount;
    }

    for (let i = 0; i < totals.length; i++) {
        hours.push({ hour: i, averageUse: Math.round((totals[i]! / Math.max(dayCount, 1)) * 10) / 10 });
    }

    hours.sort((a, b) => b.averageUse - a.averageUse);
    return hours.slice(0, BUSIEST_COUNT).filter((share) => share.averageUse > 0);
}

// Average use on each weekday, counting only weekdays that have readings
function getByWeekday(growth: Growth[], days: Set<string>): WeekdayShare[] {
    let totals: number[] = new Array(7).fill(0);
    let counts: number[] = new Array(7).fill(0);
    let shares: WeekdayShare[] = [];

    for (let day of days) {
        let weekday: number = new Date(day).getDay();
        counts[weekday] = counts[weekday]! + 1;
    }

    for (let i = 0; i < growth.length; i++) {
        let weekday: number = new Date(growth[i]!.takenAt).getDay();
        totals[weekday] = totals[weekday]! + growth[i]!.amount;
    }

    for (let i = 0; i < WEEKDAYS.length; i++) {
        if (counts[i]! > 0) {
            shares.push({ weekday: WEEKDAYS[i]!, averageUse: Math.round((totals[i]! / counts[i]!) * 10) / 10 });
        }
    }

    return shares;
}

// The highest value each window reached, oldest first
function getPeaksPerWindow(points: PatternPoint[]): number[] {
    let peaks: number[] = [];
    let currentPeak: number = 0;

    for (let i = 0; i < points.length; i++) {
        let isNewWindow: boolean = i > 0 && !getIsSameWindow(points[i - 1]!, points[i]!);

        if (isNewWindow) {
            peaks.push(Math.round(currentPeak));
            currentPeak = 0;
        }

        currentPeak = Math.max(currentPeak, points[i]!.percent);
    }

    if (points.length > 0) {
        peaks.push(Math.round(currentPeak));
    }

    return peaks;
}

export function buildLimitPattern(name: string, points: PatternPoint[]): LimitPattern {
    let growth: Growth[] = getGrowth(points);
    let days: Set<string> = new Set();

    for (let i = 0; i < points.length; i++) {
        days.add(getDayKey(points[i]!.takenAt));
    }

    return {
        name: name,
        daysCovered: days.size,
        busiestHours: getBusiestHours(growth, days.size),
        byWeekday: getByWeekday(growth, days),
        peaksPerWindow: getPeaksPerWindow(points)
    };
}

export function getPatternSince(now: number, days: number): number {
    return now - (days * DAY);
}
