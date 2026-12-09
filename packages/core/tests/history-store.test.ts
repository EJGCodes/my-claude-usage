import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { createAlertState } from "../src/alert-rules.ts";
import { GLOBAL_ACCOUNT, HistoryStore } from "../src/history-store.ts";
import { mergeSettings } from "../src/settings.ts";
import type { Settings } from "../src/settings.ts";
import type { UsageReading } from "../src/types.ts";

const TEMP_DIR: string = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-history-"));
const DAY = 24 * 60 * 60 * 1000;

function makeReading(takenAt: number, percent: number): UsageReading {
    return {
        takenAt: takenAt,
        source: "oauth",
        limits: [{
            key: "session",
            kind: "session",
            group: "session",
            label: "5-hour",
            percent: percent,
            resetsAt: null,
            scopeModel: null,
            isActive: true
        }],
        surfaces: null,
        surfacesAsOf: null,
        credits: null
    };
}

after(() => {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

describe("history store", () => {
    it("shouldKeepLatestReadingAcrossRestarts", () => {
        let filePath: string = path.join(TEMP_DIR, "restart.sqlite");
        let store: HistoryStore = new HistoryStore(filePath);

        store.saveLatestReading("account", makeReading(1000, 42));
        store.close();
        store = new HistoryStore(filePath);

        assert.equal(store.getLatestReading("account")!.limits[0]!.percent, 42);
        store.close();
    });

    it("shouldRollOldReadingsIntoHourlyAverages", () => {
        let store: HistoryStore = new HistoryStore(path.join(TEMP_DIR, "prune.sqlite"));
        let now: number = Date.parse("2026-12-07T12:00:00Z");
        let old: number = now - (100 * DAY);

        store.saveReading("account", makeReading(old, 10));
        store.saveReading("account", makeReading(old + 1000, 20));
        store.saveReading("account", makeReading(now - 1000, 30));
        store.pruneHistory(now);

        assert.deepEqual(store.getLimitHistory("account", "session", 0).map((point) => point.percent), [30]);
        store.close();
    });

    it("shouldKnowWhetherLimitWasEverUsed", () => {
        let store: HistoryStore = new HistoryStore(path.join(TEMP_DIR, "used.sqlite"));

        store.saveReading("account", makeReading(1000, 0));
        assert.equal(store.getHasUsedLimit("account", "session"), false);
        store.saveReading("account", makeReading(2000, 3));
        assert.equal(store.getHasUsedLimit("account", "session"), true);
        assert.equal(store.getHasUsedLimit("account", "weekly_scoped:fable"), false);
        store.close();
    });

    it("shouldRejectInvalidLevelSettings", () => {
        let settings: Settings = mergeSettings({
            jumpSize: 0,
            everyMessageLevel: 140,
            jumpFloor: 0,
            lineSlots: [{ level: 35, isEnabled: false }, { level: 55, isEnabled: true }],
            headsUpSlots: [{ level: 75, isEnabled: true }],
            toastSlots: [75, 90, 50]
        });

        assert.equal(settings.jumpSize, 15);
        assert.equal(settings.everyMessageLevel, 90);
        assert.equal(settings.jumpFloor, 0);
        assert.deepEqual(settings.lineSlots, [{ level: 35, isEnabled: false }, { level: 55, isEnabled: true }]);
        assert.equal(settings.headsUpSlots.length, 2);
        assert.equal(settings.toastSlots[0]!.level, 50);
    });

    it("shouldStoreAlertStatePerLimit", () => {
        let store: HistoryStore = new HistoryStore(path.join(TEMP_DIR, "alerts.sqlite"));

        store.saveAlertState("account", "session", { ...createAlertState(), firedLevels: [40, 60] });

        assert.deepEqual(store.getAlertStates("account").get("session")!.firedLevels, [40, 60]);
        assert.equal(store.getAlertStates("other").size, 0);
        store.close();
    });

    it("shouldIgnoreStoredSettingsOfWrongType", () => {
        let store: HistoryStore = new HistoryStore(path.join(TEMP_DIR, "settings.sqlite"));

        store.saveSettingValue(GLOBAL_ACCOUNT, "jumpSize", "huge");
        store.saveSettingValue(GLOBAL_ACCOUNT, "isFableShown", false);

        let settings: Settings = mergeSettings(store.getSettingValues(GLOBAL_ACCOUNT));

        assert.equal(settings.jumpSize, 15);
        assert.equal(settings.isFableShown, false);
        store.close();
    });
});
