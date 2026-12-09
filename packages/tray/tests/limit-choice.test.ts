import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LimitView } from "@mcu/core";

import { chooseAutomaticLimit } from "../src/limit-choice.ts";

function makeLimit(key: string, kind: string, label: string, percent: number): LimitView {
    return { key: key, kind: kind, label: label, percent: percent, resetsAt: null, isActive: false };
}

function choose(limits: LimitView[], hasUsedFable: boolean): string | null {
    return chooseAutomaticLimit(limits, hasUsedFable, 90)?.key ?? null;
}

const FIVE_HOUR = makeLimit("session", "session", "5-hour", 40);
const FABLE = makeLimit("weekly_scoped:fable", "weekly_scoped", "Fable", 12);

describe("automatic menu limit", () => {
    it("shouldShowFiveHourByDefault", () => {
        assert.equal(choose([FIVE_HOUR, makeLimit("weekly_all", "weekly_all", "Weekly", 60), FABLE], true), "session");
    });

    it("shouldSwitchToWeeklyNearItsLimit", () => {
        assert.equal(choose([FIVE_HOUR, makeLimit("weekly_all", "weekly_all", "Weekly", 90)], false), "weekly_all");
        assert.equal(choose([FIVE_HOUR, makeLimit("weekly_all", "weekly_all", "Weekly", 89.9)], false), "session");
    });

    it("shouldShowFableForVerifiedUltraWhoUsedIt", () => {
        let limits: LimitView[] = [makeLimit("weekly_all", "weekly_all", "Weekly", 30), FABLE];

        assert.equal(choose(limits, true), "weekly_scoped:fable");
    });

    it("shouldShowWeeklyForVerifiedUltraWithoutFable", () => {
        let limits: LimitView[] = [makeLimit("weekly_all", "weekly_all", "Weekly", 30), FABLE];

        assert.equal(choose(limits, false), "weekly_all");
    });

    it("shouldSwitchToWeeklyOnceFableIsUsedUp", () => {
        let usedUp: LimitView = makeLimit("weekly_scoped:fable", "weekly_scoped", "Fable", 100);

        assert.equal(choose([makeLimit("weekly_all", "weekly_all", "Weekly", 70), usedUp], true), "weekly_all");
    });

    it("shouldUseChangedSwitchLevel", () => {
        let limits: LimitView[] = [FIVE_HOUR, makeLimit("weekly_all", "weekly_all", "Weekly", 80)];

        assert.equal(chooseAutomaticLimit(limits, false, 75)?.key, "weekly_all");
    });

    it("shouldShowNothingWithoutLimits", () => {
        assert.equal(choose([], false), null);
    });
});
