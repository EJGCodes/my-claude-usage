import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAlertState, evaluateAlerts } from "../src/alert-rules.ts";
import type { AlertDecision, AlertSettings } from "../src/alert-rules.ts";
import { buildChatUsage } from "../src/chat-usage.ts";
import type { ChatUsage } from "../src/chat-usage.ts";
import type { LimitReading } from "../src/types.ts";
import { buildLimitPattern } from "../src/usage-patterns.ts";
import type { LimitPattern, PatternPoint } from "../src/usage-patterns.ts";

const NOW = new Date(2026, 11, 7, 20, 0).getTime();
const RESET = new Date(2026, 11, 7, 23, 40).getTime();
const HOUR = 60 * 60 * 1000;

const SETTINGS: AlertSettings = {
    lineLevels: [40, 60],
    headsUpLevels: [75, 90],
    isEveryMessageEnabled: true,
    everyMessageLevel: 90,
    isJumpLineEnabled: true,
    jumpSize: 15,
    jumpFloor: 60,
    isQuickNoteEnabled: true,
    quickNoteSize: 20
};

const LIMITS: LimitReading[] = [{
    key: "session",
    kind: "session",
    group: "session",
    label: "5-hour",
    percent: 78.4,
    resetsAt: RESET,
    scopeModel: null,
    isActive: true
}];

function makeDecision(rise: number): AlertDecision {
    let states: Map<string, ReturnType<typeof createAlertState>> = new Map([["session", {
        ...createAlertState(),
        firedLevels: [40, 60],
        lastPercent: 60,
        windowResetsAt: RESET
    }]]);

    return evaluateAlerts([{ key: "session", percent: 78.4, resetsAt: RESET, jumpRise: rise, quickNoteRise: rise }],
                          states, SETTINGS, NOW);
}

describe("chat usage", () => {
    it("shouldGiveLineWithThatTaskWording", () => {
        let usage: ChatUsage = buildChatUsage({
            picker: () => 0,
            forecasts: new Map(),
            splits: new Map(),
            limits: LIMITS,
            decision: makeDecision(18),
            isLineEnabled: true,
            isStale: false,
            lastCheckAt: NOW,
            now: NOW
        });

        assert.equal(usage.shouldShowLine, true);
        assert.equal(usage.isHeadsUp, true);
        assert.deepEqual(usage.taskRises, [{ name: "5-hour", percent: 18, isQuickNote: false }]);
        assert.ok(usage.exampleLine!.startsWith("Heads up! That task used 18% of your 5-hour limit. You've used 78%"));
        assert.ok(usage.guidance!.startsWith("78% of the 5-hour limit used, resets 11:40 pm"));
    });

    it("shouldGiveNoLineWithoutDecision", () => {
        let usage: ChatUsage = buildChatUsage({
            picker: () => 0,
            forecasts: new Map(),
            splits: new Map(),
            limits: LIMITS,
            decision: null,
            isLineEnabled: true,
            isStale: true,
            lastCheckAt: NOW - HOUR,
            now: NOW
        });

        assert.equal(usage.shouldShowLine, false);
        assert.equal(usage.exampleLine, null);
        assert.equal(usage.isStale, true);
        assert.equal(usage.limits[0]!.resets, "11:40 pm");
        assert.equal(usage.limits[0]!.runsOut, null);
    });
});

describe("usage patterns", () => {
    it("shouldFindBusiestHourAndWindowPeaks", () => {
        let start: number = new Date(2026, 11, 7, 9, 0).getTime();
        let points: PatternPoint[] = [
            { takenAt: start, percent: 0, resetsAt: RESET },
            { takenAt: start + HOUR, percent: 30, resetsAt: RESET },
            { takenAt: start + (2 * HOUR), percent: 35, resetsAt: RESET },
            { takenAt: start + (6 * HOUR), percent: 10, resetsAt: RESET + (5 * HOUR) }
        ];
        let pattern: LimitPattern = buildLimitPattern("5-hour", points);

        assert.equal(pattern.daysCovered, 1);
        assert.deepEqual(pattern.busiestHours[0], { hour: 10, averageUse: 30 });
        assert.deepEqual(pattern.peaksPerWindow, [35, 10]);
        assert.deepEqual(pattern.byWeekday, [{ weekday: "Monday", averageUse: 45 }]);
    });
});
