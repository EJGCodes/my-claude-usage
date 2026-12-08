import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
    formatDuration,
    forecastLimit,
    forecastRunOut,
    forecastWeeklyRunOut,
    getWeeklyPerSession,
    sumGrowth
} from "../src/forecast.ts";
import type { Forecast } from "../src/forecast.ts";
import type { LimitReading } from "../src/types.ts";
import type { PatternPoint } from "../src/usage-patterns.ts";

const MINUTE = 60 * 1000;
const NOW = new Date(2026, 11, 7, 21, 0).getTime();
const RESET = NOW + (160 * MINUTE);

function makeLimit(percent: number): LimitReading {
    return {
        key: "session",
        kind: "session",
        group: null,
        label: "5-hour",
        percent: percent,
        resetsAt: RESET,
        scopeModel: null,
        isActive: true
    };
}

function makePoint(minutesAgo: number, percent: number): PatternPoint {
    return { takenAt: NOW - (minutesAgo * MINUTE), percent: percent, resetsAt: RESET };
}

describe("forecast", () => {
    it("shouldProjectPaceOfLastThirtyMinutes", () => {
        let forecast: Forecast | null = forecastRunOut(makeLimit(83), [makePoint(30, 77), makePoint(10, 81)], NOW);

        // 6 points in 30 minutes leaves 17 points, so 85 minutes
        assert.equal(forecast!.runsOutAt, NOW + (85 * MINUTE));
        assert.equal(forecast!.isBeforeReset, true);
    });

    it("shouldWaitForTenMinutesOfReadings", () => {
        assert.equal(forecastRunOut(makeLimit(83), [makePoint(5, 80)], NOW), null);
    });

    it("shouldSayWhenItWontRunOutBeforeReset", () => {
        let forecast: Forecast | null = forecastRunOut(makeLimit(50), [makePoint(30, 49)], NOW);

        assert.equal(forecast!.isBeforeReset, false);
    });

    it("shouldIgnoreReadingsFromBeforeReset", () => {
        let oldWindow: PatternPoint = { takenAt: NOW - (20 * MINUTE), percent: 90, resetsAt: NOW - MINUTE };

        assert.equal(forecastRunOut(makeLimit(3), [oldWindow], NOW), null);
    });

    it("shouldReportNoRiseAsNoRunOut", () => {
        let forecast: Forecast | null = forecastRunOut(makeLimit(83), [makePoint(20, 83)], NOW);

        assert.equal(forecast!.runsOutAt, null);
        assert.equal(forecast!.isBeforeReset, false);
    });

    it("shouldUseLastDayForWeeklyLimit", () => {
        let weekReset: number = NOW + (5 * 24 * 60 * MINUTE);
        let weekly: LimitReading = { ...makeLimit(38), key: "weekly_all", kind: "weekly_all", resetsAt: weekReset };
        let points: PatternPoint[] = [{ takenAt: NOW - (24 * 60 * MINUTE), percent: 26, resetsAt: weekly.resetsAt },
                                      { takenAt: NOW - (20 * MINUTE), percent: 36, resetsAt: weekly.resetsAt }];
        let forecast: Forecast | null = forecastRunOut(weekly, points, NOW);

        // 12 points a day leaves about 5.2 days for the last 62 points, past the reset in 5 days
        assert.equal(forecast!.isBeforeReset, false);
        assert.equal(Math.round((forecast!.runsOutAt! - NOW) / (60 * MINUTE)), 124);
    });

    it("shouldCapWeeklyByFiveHourWindows", () => {
        let hour: number = 60 * MINUTE;
        let session: LimitReading = { ...makeLimit(90), resetsAt: NOW + hour };
        let weekReset: number = NOW + (5 * 24 * hour);
        let weekly: LimitReading = { ...makeLimit(50), key: "weekly_all", kind: "weekly_all", resetsAt: weekReset };
        let points: PatternPoint[] = [{ takenAt: NOW - hour, percent: 40, resetsAt: weekReset }];
        let uncapped: Forecast | null = forecastRunOut(weekly, points, NOW);
        let capped: Forecast | null = forecastWeeklyRunOut(weekly, points, session, 0.1, NOW);

        // 10 points an hour would take 5 hours; 1 point is left this window, then 10 per window: 21.9 hours
        assert.equal(Math.round((uncapped!.runsOutAt! - NOW) / hour), 5);
        assert.equal(Math.round(((capped!.runsOutAt! - NOW) / hour) * 10) / 10, 21.9);
    });

    it("shouldLearnWeeklyCostOfFiveHourWindow", () => {
        let sessionPoints: PatternPoint[] = [makePoint(300, 4), makePoint(150, 50), makePoint(0, 94)];
        let weeklyPoints: PatternPoint[] = [makePoint(300, 26.5), makePoint(0, 38.9)];

        assert.equal(Math.round(getWeeklyPerSession(sessionPoints, weeklyPoints)! * 1000) / 1000, 0.138);
        assert.equal(getWeeklyPerSession([makePoint(30, 40), makePoint(0, 45)], weeklyPoints), null);
    });

    it("shouldUsePlainPaceWithoutFiveHourLimit", () => {
        let hour: number = 60 * MINUTE;
        let weekReset: number = NOW + (5 * 24 * hour);
        let weekly: LimitReading = { ...makeLimit(50), key: "weekly_all", kind: "weekly_all", resetsAt: weekReset };
        let points: PatternPoint[] = [{ takenAt: NOW - hour, percent: 40, resetsAt: weekReset }];
        let oldSessionPoints: PatternPoint[] = [makePoint(300, 4), makePoint(60, 94)];

        // A verified Ultra account: the server lists no 5-hour limit, so old 5-hour readings are ignored
        let forecast: Forecast | null = forecastLimit(weekly, points, null, oldSessionPoints, NOW);

        assert.deepEqual(forecast, forecastRunOut(weekly, points, NOW));
    });

    it("shouldCapThroughForecastLimitWhenFiveHourLimitExists", () => {
        let hour: number = 60 * MINUTE;
        let weekReset: number = NOW + (5 * 24 * hour);
        let session: LimitReading = { ...makeLimit(90), resetsAt: NOW + hour };
        let weekly: LimitReading = { ...makeLimit(50), key: "weekly_all", kind: "weekly_all", resetsAt: weekReset };
        let points: PatternPoint[] = [{ takenAt: NOW - hour, percent: 40, resetsAt: weekReset },
                                      { takenAt: NOW - MINUTE, percent: 50, resetsAt: weekReset }];
        let sessionPoints: PatternPoint[] = [makePoint(60, 0), makePoint(1, 100)];
        let capped: Forecast | null = forecastLimit(weekly, points, session, sessionPoints, NOW);

        assert.ok(capped!.runsOutAt! > forecastRunOut(weekly, points, NOW)!.runsOutAt!);
    });

    it("shouldNotCountRoundingDipsAsResets", () => {
        let points: PatternPoint[] = [makePoint(20, 61.3), makePoint(15, 62), makePoint(10, 61.8), makePoint(5, 63)];
        let noResetTimes: PatternPoint[] = points.map((point) => ({ ...point, resetsAt: null }));

        assert.equal(Math.round(sumGrowth(points) * 10) / 10, 1.9);
        assert.equal(Math.round(sumGrowth(noResetTimes) * 10) / 10, 1.9);
    });

    it("shouldWriteDurationsInWords", () => {
        assert.equal(formatDuration(85 * MINUTE), "about 1 hour 25 minutes");
        assert.equal(formatDuration(45 * MINUTE), "about 45 minutes");
        assert.equal(formatDuration(120 * MINUTE), "about 2 hours");
        assert.equal(formatDuration(3 * 24 * 60 * MINUTE), "about 3 days");
    });
});
