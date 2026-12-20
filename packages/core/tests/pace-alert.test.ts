import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { forecastRunOut } from "../src/forecast.ts";
import type { Forecast } from "../src/forecast.ts";
import { buildPaceAlert, checkPace, createPaceState } from "../src/pace-alert.ts";
import type { PaceCheck, PaceLeads } from "../src/pace-alert.ts";
import type { LimitReading } from "../src/types.ts";
import type { PatternPoint } from "../src/usage-patterns.ts";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW: number = new Date(2026, 11, 8, 12, 0).getTime();
const LEADS: PaceLeads = { session: 30 * MINUTE, weekly: 12 * HOUR };

function makeLimit(kind: string, percent: number, resetsAt: number): LimitReading {
    return {
        key: kind,
        kind: kind,
        group: null,
        label: "5-hour",
        percent: percent,
        resetsAt: resetsAt,
        scopeModel: null,
        isActive: true
    };
}

// One earlier reading, so the pace is the rise since then
function makePoints(limit: LimitReading, age: number, percent: number): PatternPoint[] {
    return [{ takenAt: NOW - age, percent: percent, resetsAt: limit.resetsAt }];
}

function check(limit: LimitReading, points: PatternPoint[]): PaceCheck {
    return checkPace(limit, forecastRunOut(limit, points, NOW), points, createPaceState(), LEADS, NOW);
}

describe("pace alerts", () => {
    it("shouldWarnWhenTheSessionLimitRunsOutWithinTheLead", () => {
        let limit: LimitReading = makeLimit("session", 80, NOW + (2 * HOUR));

        // 1 point a minute leaves 20 minutes; a third of that leaves an hour
        assert.equal(check(limit, makePoints(limit, 20 * MINUTE, 60)).isWarning, true);
        assert.equal(check(limit, makePoints(limit, 21 * MINUTE, 73)).isWarning, false);
    });

    it("shouldNotWarnWhenTheResetComesFirst", () => {
        let limit: LimitReading = makeLimit("session", 80, NOW + (10 * MINUTE));

        assert.equal(check(limit, makePoints(limit, 20 * MINUTE, 60)).isWarning, false);
    });

    it("shouldWarnAboutAWeeklyLimitOnlyWellBeforeItsResetAndWithEnoughPace", () => {
        let limit: LimitReading = makeLimit("weekly_all", 70, NOW + (48 * HOUR));

        // 2.5 points an hour runs out in 12 hours; 1 point an hour takes 30; 10 minutes of pace isn't enough
        assert.equal(check(limit, makePoints(limit, 12 * HOUR, 40)).isWarning, true);
        assert.equal(check(limit, makePoints(limit, 12 * HOUR, 60)).isWarning, true);
        assert.equal(check(limit, makePoints(limit, 12 * HOUR, 62)).isWarning, false);
        assert.equal(check(limit, makePoints(limit, 10 * MINUTE, 65)).isWarning, false);
    });

    it("shouldWarnOncePerWindow", () => {
        let limit: LimitReading = makeLimit("session", 80, NOW + (2 * HOUR));
        let points: PatternPoint[] = makePoints(limit, 20 * MINUTE, 60);
        let forecast: Forecast | null = forecastRunOut(limit, points, NOW);
        let first: PaceCheck = checkPace(limit, forecast, points, createPaceState(), LEADS, NOW);
        let second: PaceCheck = checkPace(limit, forecast, points, first.state, LEADS, NOW);
        let nextWindow: LimitReading = { ...limit, resetsAt: NOW + (7 * HOUR) };
        let third: PaceCheck = checkPace(nextWindow, forecast, points, second.state, LEADS, NOW);

        assert.equal(first.isWarning, true);
        assert.equal(second.isWarning, false);
        assert.equal(third.isWarning, true);
    });

    it("shouldSayWhenItRunsOutAndResets", () => {
        let limit: LimitReading = makeLimit("session", 80, NOW + (100 * MINUTE));

        assert.equal(buildPaceAlert(limit, NOW + (70 * MINUTE), NOW).body,
                     "At your current pace, you'll hit your 5-hour limit around 1:10 pm, before it resets at "
                     + "1:40 pm.");
    });
});
