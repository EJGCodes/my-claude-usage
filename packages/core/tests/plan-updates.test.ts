import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { createAlertState, evaluateLimit } from "../src/alert-rules.ts";
import type { AlertSettings, LimitAlertResult } from "../src/alert-rules.ts";
import { BACKGROUND_NAME, getBackgroundRise, moveBackgroundShare } from "../src/background-work.ts";
import { HistoryStore } from "../src/history-store.ts";
import { capPercent, getIsEarlyReset } from "../src/limit-window.ts";
import { findPromotion, KNOWN_PROMOTIONS } from "../src/promotions.ts";
import { mergeSettings } from "../src/settings.ts";
import { buildResetAlert, getLimitName } from "../src/toast-rules.ts";
import type { LimitReading, UsageReading } from "../src/types.ts";
import { formatCopyText, formatLimitPercent } from "../src/usage-line.ts";
import { getLimitLabel } from "../src/usage-schema.ts";

// The changes from PLAN.md section 21: limit resets, the wrap-up allowance, team limits, background work, & promotions

const HOUR = 60 * 60 * 1000;
const NOW = 1_000 * HOUR;

function makeLimit(kind: string, label: string, percent: number, resetsAt: number | null): LimitReading {
    return {
        key: kind,
        kind: kind,
        group: null,
        label: label,
        percent: percent,
        resetsAt: resetsAt,
        scopeModel: null,
        isActive: true
    };
}

const ALERT_SETTINGS: AlertSettings = {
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

describe("limit resets", () => {
    it("shouldCountADropBeforeTheResetTimeAsAnEarlyReset", () => {
        let before: LimitReading = makeLimit("weekly_all", "Weekly", 64, NOW + (48 * HOUR));

        assert.equal(getIsEarlyReset(before, { ...before, percent: 0 }, NOW), true);
        assert.equal(getIsEarlyReset(before, { ...before, percent: 63.4 }, NOW), false);
        assert.equal(getIsEarlyReset({ ...before, percent: 3 }, { ...before, percent: 0 }, NOW), true);
    });

    it("shouldStartTheLevelsOverAfterAnEarlyReset", () => {
        let input = { key: "weekly_all", percent: 80, resetsAt: NOW + HOUR, jumpRise: null, quickNoteRise: null };
        let first: LimitAlertResult = evaluateLimit(input, createAlertState(), ALERT_SETTINGS, NOW);
        let afterReset: LimitAlertResult = evaluateLimit({ ...input, percent: 0 }, first.state, ALERT_SETTINGS, NOW);
        let again: LimitAlertResult = evaluateLimit({ ...input, percent: 41 }, afterReset.state, ALERT_SETTINGS, NOW);

        assert.deepEqual(afterReset.state.firedLevels, []);
        assert.equal(again.shouldShow, true);
    });

    it("shouldSayWhichLimitWasReset", () => {
        assert.equal(buildResetAlert(makeLimit("weekly_all", "Weekly", 0, null)).body, "Your weekly limit was reset.");
    });
});

describe("wrap-up allowance", () => {
    it("shouldShowAnythingOverAHundredAsAHundredWrappingUp", () => {
        let capped = capPercent(103.5);
        let limit: LimitReading = { ...makeLimit("session", "5-hour", capped.percent, null),
                                    isWrappingUp: capped.isWrappingUp };

        assert.deepEqual(capped, { percent: 100, isWrappingUp: true });
        assert.deepEqual(capPercent(99), { percent: 99, isWrappingUp: false });
        assert.equal(formatLimitPercent(limit), "100% (wrapping up)");
    });
});

describe("team limits", () => {
    it("shouldLabelSharedTeamLimitsAndNameThemAsTheTeams", () => {
        let label: string = getLimitLabel("team_weekly", null, null);

        assert.equal(label, "Team weekly");
        assert.equal(getLimitLabel("daily", null, "team"), "Team daily");
        assert.equal(getLimitName(makeLimit("team_weekly", label, 50, null)), "team's weekly");
    });
});

describe("background work", () => {
    let week: number = NOW + (100 * HOUR);
    let session: number = NOW + (2 * HOUR);
    let before: LimitReading[] = [makeLimit("session", "5-hour", 20, session),
                                  makeLimit("weekly_all", "Weekly", 30, week)];

    it("shouldCountAWeeklyOnlyRiseWithoutClaudeCodeAsBackgroundWork", () => {
        let after: LimitReading[] = [makeLimit("session", "5-hour", 20.2, session),
                                     makeLimit("weekly_all", "Weekly", 31, week)];

        assert.equal(getBackgroundRise(before, after, false), 1);
        assert.equal(getBackgroundRise(before, after, true), null);
        assert.equal(getBackgroundRise(before, [after[0]!, { ...after[1]!, percent: 30 }], false), null);
    });

    it("shouldMoveBackgroundWorkOutOfTheChatsShare", () => {
        let shares = [{ name: "Chats", percent: 10 }, { name: "Claude Code", percent: 5 }];
        let split = moveBackgroundShare({ shares: shares, isEstimate: false }, 4);

        assert.deepEqual(split.shares, [
            { name: "Chats", percent: 6 },
            { name: "Claude Code", percent: 5 },
            { name: BACKGROUND_NAME, percent: 4 }
        ]);
    });
});

describe("promotions", () => {
    it("shouldKnowTheHolidayPromotion", () => {
        assert.equal(findPromotion(KNOWN_PROMOTIONS, Date.parse("2026-12-25T12:00:00Z"))?.multiplier, 0.5);
        assert.equal(findPromotion(KNOWN_PROMOTIONS, Date.parse("2027-01-04T00:00:00Z")), null);
    });

    it("shouldLeavePromotionReadingsOutOfHabitsButNotForecasts", () => {
        let folder: string = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-promo-"));
        let store: HistoryStore = new HistoryStore(path.join(folder, "history.sqlite"));
        let during: number = Date.parse("2026-12-25T12:00:00Z");
        let after: number = Date.parse("2027-01-05T12:00:00Z");
        let reading = (takenAt: number): UsageReading => ({
            takenAt: takenAt,
            source: "oauth",
            limits: [makeLimit("weekly_all", "Weekly", 10, null)],
            surfaces: null,
            surfacesAsOf: null,
            credits: null
        });

        store.saveReading("a", reading(during));
        store.saveReading("a", reading(after));
        assert.equal(store.getPatternHistory("a", "weekly_all", 0).length, 2);
        assert.equal(store.getHabitHistory("a", "weekly_all", 0).length, 1);
        store.close();
        fs.rmSync(folder, { recursive: true, force: true });
    });
});

describe("copy usage", () => {
    it("shouldCopyTheSummaryInTheChatFormatWithTheReadingTime", () => {
        let now: number = new Date(2026, 11, 25, 13, 20).getTime();
        let resetsAt: number = new Date(2026, 11, 25, 13, 40).getTime();
        let limits: LimitReading[] = [
            makeLimit("weekly_all", "Weekly", 31, null),
            makeLimit("session", "5-hour", 48, resetsAt),
            { ...makeLimit("weekly_scoped", "Fable", 12, null), key: "weekly_scoped:fable" }
        ];

        assert.equal(formatCopyText(limits, now, false, now),
                     "My Claude usage as of 1:20 pm: I've used 48% of my 5-hour limit and 31% of my weekly limit. "
                     + "I've also used 12% of my weekly Fable limit. My 5-hour limit resets at 1:40 pm.");
        assert.match(formatCopyText(limits, now - (55 * 60 * 1000), true, now)!,
                     /^My Claude usage as of 12:25 pm, when it last updated: /);
        assert.equal(formatCopyText([], now, false, now), null);
    });
});

describe("pinned panel settings", () => {
    it("shouldKeepOnlyAPositionWithTwoNumbers", () => {
        assert.deepEqual(mergeSettings({ panelPosition: { x: 120, y: -40 } }).panelPosition, { x: 120, y: -40 });
        assert.equal(mergeSettings({ panelPosition: { x: "a", y: 3 } }).panelPosition, null);
        assert.equal(mergeSettings({ panelPosition: 5 }).panelPosition, null);
        assert.equal(mergeSettings({}).isPanelPinned, false);
        assert.equal(mergeSettings({}).isPanelOnTop, true);
        assert.equal(mergeSettings({ panelWidth: 420 }).panelWidth, 420);
        assert.equal(mergeSettings({ panelWidth: 2000 }).panelWidth, 340);
        assert.deepEqual(mergeSettings({ panelPresets: [300, 440] }).panelPresets, [300, 440]);
        assert.deepEqual(mergeSettings({ panelPresets: [300, 9000] }).panelPresets, []);
        assert.deepEqual(mergeSettings({ panelPresets: "300" }).panelPresets, []);
        assert.equal(mergeSettings({ panelMaxWidth: 500 }).panelMaxWidth, 500);
        assert.equal(mergeSettings({}).isPanelSizeLocked, false);
    });
});
