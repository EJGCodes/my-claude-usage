import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { StatementSync } from "node:sqlite";

import { GLOBAL_ACCOUNT, HistoryStore } from "../src/history-store.ts";
import type { UsageReading } from "../src/types.ts";

const TEMP_DIR: string = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-repair-"));
const READING_COUNT = 3000;

function makeReading(takenAt: number): UsageReading {
    return {
        takenAt: takenAt,
        source: "oauth",
        limits: [{
            key: "session",
            kind: "session",
            group: "session",
            label: "5-hour",
            percent: takenAt % 100,
            resetsAt: null,
            scopeModel: null,
            isActive: true
        }],
        surfaces: null,
        surfacesAsOf: null,
        credits: null
    };
}

// A closed history file with many pages of readings and one setting
function createHistory(name: string): string {
    let filePath: string = path.join(TEMP_DIR, name);
    let store: HistoryStore = new HistoryStore(filePath);

    store.saveSettingValue(GLOBAL_ACCOUNT, "theme", "dark");
    store.close();

    // One transaction, since saving thousands of readings one by one takes seconds
    let database: DatabaseSync = new DatabaseSync(filePath);
    let insert: StatementSync = database.prepare(`
        INSERT INTO readings (account_id, taken_at, source, limit_key, percent)
        VALUES ('account', ?, 'oauth', 'session', ?);
    `);

    database.exec("BEGIN;");

    for (let i = 1; i <= READING_COUNT; i++) {
        insert.run(i, i % 100);
    }

    database.exec("COMMIT;");
    database.close();
    return filePath;
}

function getPageSize(filePath: string): number {
    return fs.readFileSync(filePath).readUInt16BE(16);
}

// The page after a table's root holds its rows; readings fill enough pages that the root only points to others
function findReadingPages(filePath: string): number[] {
    let database: DatabaseSync = new DatabaseSync(filePath);
    let root: number = Number(database.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'readings';").get()!
        .rootpage);
    let file: Buffer = fs.readFileSync(filePath);
    let start: number = (root - 1) * getPageSize(filePath);
    let pages: number[] = [];

    database.close();

    // An interior page lists its children after a 12-byte header
    for (let i = 0; i < file.readUInt16BE(start + 3); i++) {
        pages.push(file.readUInt32BE(start + file.readUInt16BE(start + 12 + (i * 2))));
    }

    return pages;
}

function overwritePage(filePath: string, page: number): void {
    let size: number = getPageSize(filePath);
    let file: number = fs.openSync(filePath, "r+");

    fs.writeSync(file, Buffer.alloc(size, 0x5a), 0, size, (page - 1) * size);
    fs.closeSync(file);
}

function listBackups(name: string): string[] {
    return fs.readdirSync(TEMP_DIR).filter((file) => file.startsWith(`${name}.damaged-`));
}

after(() => {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

describe("history repair", () => {
    it("shouldLeaveAHealthyFileAlone", () => {
        let store: HistoryStore = new HistoryStore(createHistory("healthy.sqlite"));

        assert.equal(store.getRepair(), null);
        assert.equal(store.getLimitHistory("account", "session", 0).length, READING_COUNT);
        assert.deepEqual(listBackups("healthy.sqlite"), []);
        store.close();
    });

    it("shouldRecoverEveryRowOutsideTheDamagedPage", () => {
        let filePath: string = createHistory("middle.sqlite");
        let pages: number[] = findReadingPages(filePath);

        overwritePage(filePath, pages[Math.floor(pages.length / 2)]!);

        let store: HistoryStore = new HistoryStore(filePath);
        let history: number[] = store.getLimitHistory("account", "session", 0).map((point) => point.takenAt);
        let expectedLoss: number = Math.ceil(READING_COUNT / pages.length) * 2;

        assert.notEqual(store.getRepair(), null);
        assert.ok(history.length < READING_COUNT && history.length >= READING_COUNT - expectedLoss);
        assert.ok(history.includes(1) && history.includes(READING_COUNT));
        assert.equal(store.getSettingValues(GLOBAL_ACCOUNT).theme, "dark");
        assert.equal(listBackups("middle.sqlite").length, 1);

        // The new file works, and the next start finds nothing to repair
        store.saveReading("account", makeReading(READING_COUNT + 1));
        store.close();
        store = new HistoryStore(filePath);
        assert.equal(store.getRepair(), null);
        store.close();
    });

    it("shouldStartFreshWhenNothingIsReadable", () => {
        let filePath: string = path.join(TEMP_DIR, "garbage.sqlite");
        fs.writeFileSync(filePath, Buffer.alloc(20000, 0x41));

        let store: HistoryStore = new HistoryStore(filePath);

        assert.equal(store.getRepair()?.recoveredRows, 0);
        assert.equal(fs.statSync(store.getRepair()!.backupPath).size, 20000);
        store.clearHistory();
        assert.deepEqual(listBackups("garbage.sqlite"), []);
        store.saveReading("account", makeReading(1));
        assert.equal(store.getLimitHistory("account", "session", 0).length, 1);
        store.close();
    });

    it("shouldNotTreatALockedFileAsDamaged", () => {
        let filePath: string = createHistory("locked.sqlite");
        let other: DatabaseSync = new DatabaseSync(filePath);

        other.exec("PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE; DELETE FROM settings;");
        assert.throws(() => new HistoryStore(filePath), /locked/);
        other.exec("ROLLBACK;");
        other.close();
        assert.deepEqual(listBackups("locked.sqlite"), []);
    });
});
