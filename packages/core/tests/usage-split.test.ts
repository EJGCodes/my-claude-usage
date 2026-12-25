import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LimitReading, SurfaceShare } from "../src/types.ts";
import { estimateSessionSplit, formatSplit, getWeeklySplit } from "../src/usage-split.ts";
import type { SplitSnapshot, UsageSplit } from "../src/usage-split.ts";

const HOUR = 60 * 60 * 1000;
const RESETS_AT = 100 * HOUR;
const WINDOW_START = RESETS_AT - (5 * HOUR);
const WEEK_END = 200 * HOUR;

const SESSION: LimitReading = {
    key: "session",
    kind: "session",
    group: null,
    label: "5-hour",
    percent: 40,
    resetsAt: RESETS_AT,
    scopeModel: null,
    isActive: true
};

const SURFACES: SurfaceShare[] = [
    { key: "claude_code", displayName: "Claude Code", percent: 30, percentOfLimit: 17 },
    { key: "chat", displayName: "Chats", percent: 70, percentOfLimit: 41 },
    { key: "cowork", displayName: "Cowork", percent: 0, percentOfLimit: 0 }
];

function makeSnapshot(takenAt: number, weeklyPercent: number, code: number, chat: number,
                      weeklyResetsAt: number): SplitSnapshot {
    return {
        takenAt: takenAt,
        weeklyPercent: weeklyPercent,
        weeklyResetsAt: weeklyResetsAt,
        surfaces: [{ key: "claude_code", percent: code }, { key: "chat", percent: chat }]
    };
}

function getPercent(split: UsageSplit | null, name: string): number {
    return Math.round(split?.shares.find((share) => share.name == name)?.percent ?? 0);
}

describe("usage split", () => {
    it("shouldUseTheServersWeeklySplitLargestFirst", () => {
        assert.equal(formatSplit(getWeeklySplit(SURFACES)!), "41% Chats, 17% Claude Code");
        assert.equal(formatSplit(getWeeklySplit([SURFACES[0]!])!), "All from Claude Code");
        assert.equal(getWeeklySplit(null), null);
    });

    it("shouldEstimateTheSessionFromWeeklyGrowthInItsWindow", () => {
        // Claude Code went from 10 to 16 weekly points and chats from 40 to 42, so three quarters is Claude Code
        let split: UsageSplit | null = estimateSessionSplit(SESSION, SURFACES, [
            makeSnapshot(WINDOW_START - (4 * HOUR), 30, 10, 90, WEEK_END),
            makeSnapshot(WINDOW_START - (HOUR / 6), 50, 20, 80, WEEK_END),
            makeSnapshot(WINDOW_START + (3 * HOUR), 58, (16 / 58) * 100, (42 / 58) * 100, WEEK_END)
        ], 0);

        assert.equal(getPercent(split, "Claude Code"), 30);
        assert.equal(getPercent(split, "Chats"), 10);
        assert.equal(formatSplit(split!), "Roughly 30% Claude Code, 10% Chats");
    });

    it("shouldCountBothSidesOfAWeeklyReset", () => {
        let split: UsageSplit | null = estimateSessionSplit(SESSION, SURFACES, [
            makeSnapshot(WINDOW_START, 90, 50, 50, WINDOW_START + HOUR),
            makeSnapshot(WINDOW_START + (HOUR / 2), 93, (48 / 93) * 100, (45 / 93) * 100, WINDOW_START + HOUR),
            makeSnapshot(WINDOW_START + (2 * HOUR), 3, 0, 100, WEEK_END)
        ], 0);

        assert.equal(getPercent(split, "Claude Code"), 20);
        assert.equal(getPercent(split, "Chats"), 20);
    });

    it("shouldStayQuietWhenTheWeeklyLimitBarelyMoved", () => {
        assert.equal(estimateSessionSplit(SESSION, SURFACES, [
            makeSnapshot(WINDOW_START, 50, 20, 80, WEEK_END),
            makeSnapshot(WINDOW_START + HOUR, 51, 21, 79, WEEK_END)
        ], 0), null);
        assert.equal(estimateSessionSplit(SESSION, SURFACES, [], 0), null);
    });

    it("shouldTakeBackgroundWorkOffTheChatsGrowth", () => {
        // Chats grew 2 points, all of it background work, so the session is all Claude Code
        let split: UsageSplit | null = estimateSessionSplit(SESSION, SURFACES, [
            makeSnapshot(WINDOW_START - (HOUR / 6), 50, 20, 80, WEEK_END),
            makeSnapshot(WINDOW_START + (3 * HOUR), 58, (16 / 58) * 100, (42 / 58) * 100, WEEK_END)
        ], 2);

        assert.equal(formatSplit(split!), "Nearly all from Claude Code");
    });
});
