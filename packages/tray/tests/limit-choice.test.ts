import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { LimitView } from "@mcu/core";

import { chooseAutomaticLimit, getHasFableLimit } from "../src/limit-choice.ts";

function makeLimit(key: string, kind: string, label: string, percent: number): LimitView {
    return {
        key: key,
        kind: kind,
        label: label,
        percent: percent,
        resetsAt: null,
        isActive: false,
        isWrappingUp: false
    };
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

describe("Fable switch", () => {
    const WEEKLY: LimitView = makeLimit("weekly_all", "weekly_all", "Weekly", 30);

    it("shouldShowOnlyWhenThePlanHasAFableLimit", () => {
        // Pro uses Fable only through usage credits, so it has no Fable limit to show or hide
        assert.equal(getHasFableLimit([FIVE_HOUR, WEEKLY]), false);
        assert.equal(getHasFableLimit([FIVE_HOUR, WEEKLY, FABLE]), true);
        assert.equal(getHasFableLimit([]), false);
    });

    it("shouldShowDuringAPromotionThatGivesEveryPlanFable", () => {
        // The plan is the same; the service simply lists a Fable limit while the promotion runs
        let promotion: LimitView = makeLimit("weekly_scoped:fable", "weekly_scoped", "Fable", 0);

        assert.equal(getHasFableLimit([FIVE_HOUR, WEEKLY, promotion]), true);
    });

    it("shouldIgnoreOtherModelLimits", () => {
        assert.equal(getHasFableLimit([makeLimit("weekly_scoped:opus", "weekly_scoped", "Opus", 10)]), false);
    });
});
