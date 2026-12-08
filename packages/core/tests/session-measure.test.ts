import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createSessionState, measureSession } from "../src/session-measure.ts";
import type { SessionRise, SessionState } from "../src/session-measure.ts";
import type { AlertDecision } from "../src/alert-rules.ts";
import type { LimitReading } from "../src/types.ts";
import { formatStatusLine, formatUsageLine } from "../src/usage-line.ts";

const NOW = new Date(2026, 11, 7, 20, 0).getTime();
const RESET = new Date(2026, 11, 7, 23, 40).getTime();

function makeLimit(key: string, kind: string, label: string, percent: number, resetsAt: number | null): LimitReading {
    return {
        key: key,
        kind: kind,
        group: null,
        label: label,
        percent: percent,
        resetsAt: resetsAt,
        scopeModel: null,
        isActive: false
    };
}

function makeSession(percent: number): SessionState {
    return createSessionState("session", "account", [makeLimit("session", "session", "5-hour", percent, RESET)], NOW);
}

function measure(state: SessionState, percent: number, resetsAt: number): SessionRise {
    return measureSession(state, [makeLimit("session", "session", "5-hour", percent, resetsAt)], 15, 20)[0]!;
}

describe("session measuring", () => {
    it("shouldMeasureRiseSinceSessionStart", () => {
        let state: SessionState = makeSession(4);

        assert.equal(measure(state, 33, RESET).rise, 29);
    });

    it("shouldGiveQuickNoteAtEveryTwentyPercentStep", () => {
        let state: SessionState = makeSession(4);

        assert.equal(measure(state, 20, RESET).quickNoteRise, null);
        assert.equal(measure(state, 25, RESET).quickNoteRise, 21);
        assert.equal(measure(state, 30, RESET).quickNoteRise, null);
        assert.equal(measure(state, 45, RESET).quickNoteRise, 41);
    });

    it("shouldGiveJumpAtEveryFifteenPercentStep", () => {
        let state: SessionState = makeSession(50);

        assert.equal(measure(state, 66, RESET).jumpRise, 16);
        assert.equal(measure(state, 70, RESET).jumpRise, null);
        assert.equal(measure(state, 81, RESET).jumpRise, 31);
    });

    it("shouldNotResetOnRoundingDip", () => {
        let state: SessionState = makeSession(62);

        assert.equal(measure(state, 61.8, RESET).rise, 0);
        assert.equal(measure(state, 70, RESET).rise, 8);
    });

    it("shouldStartOverWhenLimitResetsMidSession", () => {
        let state: SessionState = makeSession(80);
        let nextReset: number = RESET + (5 * 60 * 60 * 1000);

        assert.equal(measure(state, 3, nextReset).rise, 3);
        assert.equal(measure(state, 24, nextReset).quickNoteRise, 24);
    });
});

describe("usage line text", () => {
    let limits: LimitReading[] = [
        makeLimit("weekly_all", "weekly_all", "Weekly", 44, RESET + (4 * 24 * 60 * 60 * 1000)),
        makeLimit("session", "session", "5-hour", 71.4, RESET),
        makeLimit("weekly_scoped:fable", "weekly_scoped", "Fable", 12, null)
    ];

    function makeDecision(isQuickNote: boolean, isHeadsUp: boolean, jump: number | null): AlertDecision {
        return {
            shouldShow: true,
            isHeadsUp: isHeadsUp,
            isQuickNote: isQuickNote,
            results: [{
                key: "session",
                shouldShow: true,
                isHeadsUp: isHeadsUp,
                isQuickNote: isQuickNote,
                jump: jump,
                state: { windowResetsAt: null, lastPercent: null, firedLevels: [], lastJumpAt: null }
            }]
        };
    }

    function makeLine(decision: AlertDecision | null, warning: string | null, isStale: boolean): string {
        return formatUsageLine({
            subject: "This session",
            picker: () => 0,
            forecasts: new Map(),
            limits: limits,
            decision: decision,
            warning: warning,
            lastCheckAt: NOW - (30 * 60 * 1000),
            isStale: isStale,
            now: NOW
        });
    }

    it("shouldMatchPlanSentenceFormat", () => {
        let expected: string = "Heads up! This session used 16% of your 5-hour limit. You've used 71% of your "
            + "5-hour limit & 44% of your weekly limit. Of your weekly Fable limit, you have used 12%. Your "
            + "5-hour limit resets at 11:40 pm.";

        assert.equal(makeLine(makeDecision(false, true, 16), null, false), expected);
    });

    it("shouldPutQuickNoteFirstInPlaceOfSessionSentence", () => {
        let warning: string = "Claude was warned your 5-hour limit was at 82% before launching subagents.";
        let line: string = makeLine(makeDecision(true, true, 21), warning, false);

        assert.ok(line.startsWith("Quick Note: This session took up 21% of your 5-hour limit. Heads up! You've"));
        assert.ok(!line.includes("This session used"));
        assert.ok(line.endsWith(`resets at 11:40 pm. ${warning}`));
    });

    it("shouldKeepOrderInEveryPhrasing", () => {
        let decision: AlertDecision = makeDecision(true, true, 21);

        let openers: string[] = ["Quick Note: This session ", "Just so you know, this session ",
                                 "Worth noting: this session ", "For reference, this session ",
                                 "A quick note: this session "];

        for (let variant = 0; variant < 5; variant++) {
            let line: string = formatUsageLine({
                subject: "This session",
                picker: (count: number) => variant % count,
                forecasts: new Map(),
                limits: limits,
                decision: decision,
                warning: null,
                lastCheckAt: NOW,
                isStale: true,
                now: NOW
            });
            let headsUpAt: number = line.indexOf("Heads up!");
            let fableAt: number = line.indexOf("Fable limit");
            let resetAt: number = line.indexOf("5-hour limit", fableAt);
            let noteAt: number = line.indexOf("Note that");

            assert.ok(line.startsWith(openers[variant]!), line);
            assert.ok(headsUpAt > 0 && headsUpAt < fableAt && fableAt < resetAt && resetAt < noteAt, line);
        }
    });

    it("shouldAddNoteWhenStale", () => {
        let line: string = makeLine(null, null, true);

        assert.ok(line.endsWith("Note that these numbers may be higher now, since My Claude Usage last checked "
            + "them at 7:30 pm."));
    });

    it("shouldNameWeeklyResetDayWithoutFiveHourLimit", () => {
        let line: string = formatUsageLine({
            subject: "This session",
            picker: () => 0,
            forecasts: new Map(),
            limits: limits.filter((limit) => limit.kind != "session"),
            decision: null,
            warning: null,
            lastCheckAt: NOW,
            isStale: false,
            now: NOW
        });

        assert.ok(line.startsWith("You've used 44% of your weekly limit. Of your weekly Fable limit"));
        assert.ok(line.includes("Your weekly limit resets on Friday at 11:40 pm."));
    });

    it("shouldLeadWithWeeklyWithoutFiveHourLimit", () => {
        let line: string = formatStatusLine(limits.filter((limit) => limit.kind != "session"), false, NOW, NOW);

        assert.ok(line.startsWith("Weekly 44% · resets "));
        assert.ok(line.endsWith("| Fable 12%"));
    });
});
