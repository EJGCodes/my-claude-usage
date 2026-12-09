import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildLevelAlert, checkToastLevels, createToastState } from "../src/toast-rules.ts";
import type { ToastCheck, ToastLevelState, UsageAlert } from "../src/toast-rules.ts";
import type { LimitReading } from "../src/types.ts";

const NOW = new Date(2026, 11, 8, 20, 0).getTime();
const RESET = new Date(2026, 11, 8, 23, 40).getTime();

function makeLimit(percent: number, resetsAt: number): LimitReading {
    return {
        key: "session",
        kind: "session",
        group: null,
        label: "5-hour",
        percent: percent,
        resetsAt: resetsAt,
        scopeModel: null,
        isActive: true
    };
}

describe("toast levels", () => {
    it("shouldToastOnceAtEachLevelPerWindow", () => {
        let state: ToastLevelState = createToastState();
        let first: ToastCheck = checkToastLevels(makeLimit(76, RESET), state, [75, 90]);
        let again: ToastCheck = checkToastLevels(makeLimit(80, RESET), first.state, [75, 90]);
        let higher: ToastCheck = checkToastLevels(makeLimit(91, RESET), again.state, [75, 90]);

        assert.equal(first.level, 75);
        assert.equal(again.level, null);
        assert.equal(higher.level, 90);
    });

    it("shouldStartOverAfterReset", () => {
        let fired: ToastCheck = checkToastLevels(makeLimit(91, RESET), createToastState(), [75, 90]);
        let reset: ToastCheck = checkToastLevels(makeLimit(2, RESET + (5 * 60 * 60 * 1000)), fired.state, [75, 90]);

        assert.deepEqual(reset.state.firedLevels, []);
    });

    it("shouldOnlySayHeadsUpFromSeventyFive", () => {
        let half: UsageAlert = buildLevelAlert(makeLimit(51, RESET), 50, NOW);
        let high: UsageAlert = buildLevelAlert(makeLimit(76, RESET), 75, NOW);

        assert.equal(half.title, "My Claude Usage");
        assert.equal(high.title, "Heads up!");
        assert.equal(high.body, "You've used 76% of your 5-hour limit. It resets at 11:40 pm.");
    });
});
