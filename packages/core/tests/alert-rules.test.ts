import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createAlertState, evaluateAlerts, evaluateLimit } from "../src/alert-rules.ts";
import type {
    AlertDecision,
    AlertSettings,
    LimitAlertInput,
    LimitAlertResult,
    LimitAlertState
} from "../src/alert-rules.ts";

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

const NOW = Date.parse("2026-12-07T12:00:00Z");
const RESET = Date.parse("2026-12-07T15:00:00Z");

function makeInput(percent: number, rise: number | null): LimitAlertInput {
    return { key: "session", percent: percent, resetsAt: RESET, jumpRise: rise, quickNoteRise: rise };
}

// Feed a series of percentages through one limit, returning each result
function runSeries(percents: number[], rises: (number | null)[]): LimitAlertResult[] {
    let state: LimitAlertState = createAlertState();
    let results: LimitAlertResult[] = [];

    for (let i = 0; i < percents.length; i++) {
        let result: LimitAlertResult = evaluateLimit(makeInput(percents[i]!, rises[i] ?? null), state, SETTINGS, NOW);
        results.push(result);
        state = result.state;
    }

    return results;
}

describe("alert rules", () => {
    it("shouldStayQuietBelowForty", () => {
        let results: LimitAlertResult[] = runSeries([5, 20, 39.9], []);

        for (let i = 0; i < results.length; i++) {
            assert.equal(results[i]!.shouldShow, false);
        }
    });

    it("shouldShowOnceWhenCrossingForty", () => {
        let results: LimitAlertResult[] = runSeries([30, 41, 45], []);

        assert.equal(results[1]!.shouldShow, true);
        assert.equal(results[1]!.isHeadsUp, false);
        assert.equal(results[2]!.shouldShow, false);
    });

    it("shouldShowOnceWhenCrossingSixty", () => {
        let results: LimitAlertResult[] = runSeries([45, 61, 62], []);

        assert.equal(results[1]!.shouldShow, true);
        assert.equal(results[2]!.shouldShow, false);
    });

    it("shouldShowJumpOfFifteenBetweenSixtyAndNinety", () => {
        let results: LimitAlertResult[] = runSeries([62, 70, 72], [null, 8, 16]);

        assert.equal(results[1]!.shouldShow, false);
        assert.equal(results[2]!.shouldShow, true);
        assert.equal(results[2]!.jump, 16);
    });

    it("shouldNotCountJumpBelowSixty", () => {
        let results: LimitAlertResult[] = runSeries([41, 55], [null, 14]);

        assert.equal(results[1]!.shouldShow, false);
        assert.equal(results[1]!.jump, null);
    });

    it("shouldSayHeadsUpOnceAtSeventyFive", () => {
        let results: LimitAlertResult[] = runSeries([70, 76, 78], []);

        assert.equal(results[1]!.isHeadsUp, true);
        assert.equal(results[2]!.shouldShow, false);
    });

    it("shouldCombineJumpAndHeadsUpInOneLine", () => {
        let results: LimitAlertResult[] = runSeries([62, 79], [null, 17]);

        assert.equal(results[1]!.shouldShow, true);
        assert.equal(results[1]!.isHeadsUp, true);
        assert.equal(results[1]!.jump, 17);
    });

    it("shouldShowEveryMessageFromNinetyWithHeadsUpOnlyFirst", () => {
        let results: LimitAlertResult[] = runSeries([85, 91, 92, 93], []);

        assert.equal(results[1]!.isHeadsUp, true);
        assert.equal(results[2]!.shouldShow, true);
        assert.equal(results[2]!.isHeadsUp, false);
        assert.equal(results[3]!.shouldShow, true);
    });

    it("shouldStartOverWhenWindowResets", () => {
        let state: LimitAlertState = createAlertState();
        let first: LimitAlertResult = evaluateLimit(makeInput(80, null), state, SETTINGS, NOW);
        let nextReset: number = RESET + (5 * 60 * 60 * 1000);
        let resetInput: LimitAlertInput = makeInput(3, null);
        resetInput.resetsAt = nextReset;
        let afterReset: LimitAlertResult = evaluateLimit(resetInput, first.state, SETTINGS, RESET + 1000);
        let crossInput: LimitAlertInput = { ...resetInput, percent: 76 };
        let crossedAgain: LimitAlertResult = evaluateLimit(crossInput, afterReset.state, SETTINGS, RESET + 2000);

        assert.equal(first.isHeadsUp, true);
        assert.deepEqual(afterReset.state.firedLevels, []);
        assert.equal(crossedAgain.isHeadsUp, true);
    });

    it("shouldRespectDisabledHeadsUpLevels", () => {
        let settings: AlertSettings = { ...SETTINGS, headsUpLevels: [90] };
        let result: LimitAlertResult = evaluateLimit(makeInput(76, null), createAlertState(), settings, NOW);
        let silentStart: LimitAlertState = { ...createAlertState(), firedLevels: [40, 60], lastPercent: 70,
                                             windowResetsAt: RESET };
        let crossing: LimitAlertResult = evaluateLimit(makeInput(76, null), silentStart, settings, NOW);

        assert.equal(result.isHeadsUp, false);
        assert.equal(crossing.shouldShow, false);
    });

    it("shouldShowQuickNoteForBigTaskBelowForty", () => {
        let results: LimitAlertResult[] = runSeries([5, 27], [null, 22]);

        assert.equal(results[1]!.shouldShow, true);
        assert.equal(results[1]!.isQuickNote, true);
        assert.equal(results[1]!.jump, 22);
    });

    it("shouldNotShowQuickNoteUnderItsSize", () => {
        let results: LimitAlertResult[] = runSeries([5, 24], [null, 19]);

        assert.equal(results[1]!.shouldShow, false);
        assert.equal(results[1]!.isQuickNote, false);
    });

    it("shouldCombineQuickNoteAndHeadsUpInOneMessage", () => {
        let results: LimitAlertResult[] = runSeries([60, 82], [null, 22]);

        assert.equal(results[1]!.isQuickNote, true);
        assert.equal(results[1]!.isHeadsUp, true);
    });

    it("shouldHonorQuickNoteSettings", () => {
        let settings: AlertSettings = { ...SETTINGS, quickNoteSize: 30 };
        let disabled: AlertSettings = { ...SETTINGS, isQuickNoteEnabled: false };

        assert.equal(evaluateLimit(makeInput(25, 25), createAlertState(), settings, NOW).isQuickNote, false);
        assert.equal(evaluateLimit(makeInput(25, 25), createAlertState(), disabled, NOW).shouldShow, false);
    });

    it("shouldUseChangedLevels", () => {
        let settings: AlertSettings = { ...SETTINGS, lineLevels: [30], headsUpLevels: [70], everyMessageLevel: 95 };
        let results: LimitAlertResult[] = [];
        let state: LimitAlertState = createAlertState();
        let percents: number[] = [25, 31, 45, 71, 92, 96];

        for (let i = 0; i < percents.length; i++) {
            let result: LimitAlertResult = evaluateLimit(makeInput(percents[i]!, null), state, settings, NOW);
            results.push(result);
            state = result.state;
        }

        assert.deepEqual(results.map((result) => result.shouldShow), [false, true, false, true, false, true]);
        assert.equal(results[3]!.isHeadsUp, true);
    });

    it("shouldTurnOffJumpLinesAndMoveTheirFloor", () => {
        let off: AlertSettings = { ...SETTINGS, isJumpLineEnabled: false };
        let lower: AlertSettings = { ...SETTINGS, jumpFloor: 30 };
        let quiet: LimitAlertState = { ...createAlertState(), firedLevels: [40, 60], lastPercent: 50,
                                       windowResetsAt: RESET };

        assert.equal(evaluateLimit(makeInput(65, 16), quiet, off, NOW).shouldShow, false);
        assert.equal(evaluateLimit(makeInput(45, 16), quiet, lower, NOW).jump, 16);
        assert.equal(evaluateLimit(makeInput(45, 16), quiet, SETTINGS, NOW).jump, null);
    });

    it("shouldCheckEachLimitSeparatelyAndCombineTheLine", () => {
        let states: Map<string, LimitAlertState> = new Map();
        let inputs: LimitAlertInput[] = [
            makeInput(20, 2),
            { ...makeInput(76, 1), key: "weekly_all", resetsAt: RESET * 2 }
        ];
        let decision: AlertDecision = evaluateAlerts(inputs, states, SETTINGS, NOW);

        assert.equal(decision.shouldShow, true);
        assert.equal(decision.isHeadsUp, true);
        assert.equal(decision.results[0]!.shouldShow, false);
    });
});
