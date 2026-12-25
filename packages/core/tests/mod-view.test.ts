import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Forecast } from "../src/forecast.ts";
import { buildModView } from "../src/mod-view.ts";
import type { ModView } from "../src/mod-view.ts";
import { DEFAULT_SETTINGS } from "../src/settings.ts";
import type { Settings } from "../src/settings.ts";
import type { LimitReading } from "../src/types.ts";

const MINUTE = 60 * 1000;
const NOW: number = new Date(2026, 11, 20, 12, 0).getTime();

function makeLimit(kind: string, label: string, percent: number): LimitReading {
    return {
        key: kind,
        kind: kind,
        group: null,
        label: label,
        percent: percent,
        resetsAt: NOW + (90 * MINUTE),
        scopeModel: null,
        isActive: true
    };
}

function build(changes: Partial<Settings>, isStale: boolean): ModView {
    let forecast: Forecast = { runsOutAt: NOW + (40 * MINUTE), isBeforeReset: true };

    return buildModView({
        limits: [makeLimit("session", "5-hour", 76.4), makeLimit("weekly_all", "Weekly", 12)],
        forecasts: new Map([["session", forecast]]),
        settings: { ...DEFAULT_SETTINGS, ...changes },
        isStale: isStale,
        lastCheckAt: NOW - (30 * MINUTE),
        now: NOW
    });
}

describe("mod view", () => {
    it("shouldColorEachLimitByItsLevel", () => {
        assert.deepEqual(build({}, false).limits.map((limit) => limit.tone), ["warning", "normal"]);
        assert.equal(build({ modUrgentLevel: 76 }, false).limits[0]!.tone, "urgent");
        assert.equal(build({}, false).limits[0]!.resets, "resets at 1:30 pm");
    });

    it("shouldShowOnlyWhenOnAndAboveTheChosenLevel", () => {
        assert.equal(build({}, false).isShown, true);
        assert.equal(build({ modShowLevel: 80 }, false).isShown, false);
        assert.equal(build({ isModEnabled: false }, false).isShown, false);
    });

    it("shouldSayWhenNumbersAreOldInsteadOfThePace", () => {
        assert.equal(build({}, false).note,
                     "At this pace, your 5-hour limit runs out in about 40 minutes, around 12:40 pm");
        assert.equal(build({}, true).note, "Last checked at 11:30 am, so it may be higher now");
    });

    it("shouldNameEachLimitsKindAndTheWeeklySwitchLevel", () => {
        let view: ModView = buildModView({
            limits: [makeLimit("session", "5-hour", 10), makeLimit("weekly_all", "Weekly", 20),
                     makeLimit("weekly_scoped", "Fable", 30)],
            forecasts: new Map(),
            settings: { ...DEFAULT_SETTINGS, menuWeeklySwitchLevel: 85 },
            isStale: false,
            lastCheckAt: null,
            now: NOW
        });

        assert.deepEqual(view.limits.map((limit) => limit.kind), ["session", "weekly", "fable"]);
        assert.equal(view.weeklySwitchLevel, 85);
    });
});
