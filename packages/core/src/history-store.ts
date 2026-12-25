import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { StatementSync } from "node:sqlite";

import { createAlertState } from "./alert-rules.ts";
import type { LimitAlertState } from "./alert-rules.ts";
import { deleteBackups, repairIfDamaged } from "./history-repair.ts";
import type { HistoryRepair } from "./history-repair.ts";
import type { SessionState } from "./session-measure.ts";
import { createPaceState } from "./pace-alert.ts";
import type { PaceState } from "./pace-alert.ts";
import { findPromotion, KNOWN_PROMOTIONS } from "./promotions.ts";
import type { Promotion } from "./promotions.ts";
import { createToastState } from "./toast-rules.ts";
import type { ToastLevelState } from "./toast-rules.ts";
import type { PatternPoint } from "./usage-patterns.ts";
import type { SplitSnapshot } from "./usage-split.ts";
import { LimitKind } from "./types.ts";
import type { Account, LimitReading, SurfaceShare, UsageReading } from "./types.ts";

// Settings that apply to every account use this account id
export const GLOBAL_ACCOUNT = "";

const SCHEMA_VERSION = 2;
const READING_RETENTION = 90 * 24 * 60 * 60 * 1000;
const HOURLY_RETENTION = 365 * 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

// The server's split can be a little older than the reading it came with
const SPLIT_READING_SLACK = 2 * 60 * 1000;
const SESSION_RETENTION = 14 * 24 * HOUR;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
    account_id TEXT PRIMARY KEY,
    email TEXT,
    plan TEXT,
    rate_limit_tier TEXT,
    organization_id TEXT,
    organization_name TEXT,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL,
    taken_at INTEGER NOT NULL,
    source TEXT NOT NULL,
    limit_key TEXT NOT NULL,
    percent REAL NOT NULL,
    resets_at INTEGER,
    promo_multiplier REAL
);

CREATE INDEX IF NOT EXISTS readings_by_limit ON readings (account_id, limit_key, taken_at);

CREATE TABLE IF NOT EXISTS background_rises (
    account_id TEXT NOT NULL,
    taken_at INTEGER NOT NULL,
    points REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS promotions (
    name TEXT PRIMARY KEY,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    multiplier REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS hourly_averages (
    account_id TEXT NOT NULL,
    limit_key TEXT NOT NULL,
    hour_start INTEGER NOT NULL,
    average_percent REAL NOT NULL,
    max_percent REAL NOT NULL,
    reading_count INTEGER NOT NULL,
    PRIMARY KEY (account_id, limit_key, hour_start)
);

CREATE TABLE IF NOT EXISTS surface_shares (
    account_id TEXT NOT NULL,
    as_of INTEGER NOT NULL,
    surface_key TEXT NOT NULL,
    percent REAL NOT NULL,
    percent_of_limit REAL NOT NULL,
    PRIMARY KEY (account_id, as_of, surface_key)
);

CREATE TABLE IF NOT EXISTS latest_readings (
    account_id TEXT PRIMARY KEY,
    reading_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_states (
    account_id TEXT NOT NULL,
    limit_key TEXT NOT NULL,
    state_json TEXT NOT NULL,
    PRIMARY KEY (account_id, limit_key)
);

CREATE TABLE IF NOT EXISTS claude_code_sessions (
    session_id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    account_id TEXT NOT NULL,
    setting_key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    PRIMARY KEY (account_id, setting_key)
);
`;

export type PercentPoint = {
    takenAt: number;
    percent: number;
};

type Row = Record<string, unknown>;

// SQLite history of every reading, plus accounts, alert state, & settings
export class HistoryStore {
    private filePath: string;
    private database: DatabaseSync;
    private repair: HistoryRepair | null;

    // ********** Setup **********

    public constructor(filePath: string) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        this.filePath = filePath;
        this.repair = repairIfDamaged(filePath, SCHEMA_SQL);
        this.database = new DatabaseSync(filePath);
        this.database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
        this.database.exec(SCHEMA_SQL);
        this.addPromotionColumn();
        this.saveKnownPromotions();
        this.database.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    }

    // History made before promotions were tracked has no column to mark them
    private addPromotionColumn(): void {
        let columns: Row[] = this.database.prepare("PRAGMA table_info(readings);").all();
        let hasColumn: boolean = columns.some((column) => column.name == "promo_multiplier");

        if (!hasColumn) {
            this.database.exec("ALTER TABLE readings ADD COLUMN promo_multiplier REAL;");
        }
    }

    private saveKnownPromotions(): void {
        let insert: StatementSync = this.database.prepare(`
            INSERT OR REPLACE INTO promotions (name, starts_at, ends_at, multiplier) VALUES (?, ?, ?, ?);
        `);

        for (let i = 0; i < KNOWN_PROMOTIONS.length; i++) {
            let promotion: Promotion = KNOWN_PROMOTIONS[i]!;
            insert.run(promotion.name, promotion.startsAt, promotion.endsAt, promotion.multiplier);
        }
    }

    public getPromotions(): Promotion[] {
        let rows: Row[] = this.prepare("SELECT name, starts_at, ends_at, multiplier FROM promotions;").all();

        return rows.map((row) => ({
            name: String(row.name),
            startsAt: Number(row.starts_at),
            endsAt: Number(row.ends_at),
            multiplier: Number(row.multiplier)
        }));
    }

    // What was repaired when the file was opened, or null when it was healthy
    public getRepair(): HistoryRepair | null {
        return this.repair;
    }

    public close(): void {
        this.database.close();
    }

    private prepare(sql: string): StatementSync {
        return this.database.prepare(sql);
    }

    // ********** Accounts **********

    public saveAccount(account: Account, now: number): void {
        this.prepare(`
            INSERT INTO accounts
                (account_id, email, plan, rate_limit_tier, organization_id, organization_name, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (account_id) DO UPDATE SET
                email = excluded.email,
                plan = excluded.plan,
                rate_limit_tier = excluded.rate_limit_tier,
                organization_id = excluded.organization_id,
                organization_name = excluded.organization_name,
                updated_at = excluded.updated_at;
        `).run(account.accountID, account.email, account.plan, account.rateLimitTier, account.organizationID,
               account.organizationName, now);
    }

    public getAccounts(): Account[] {
        let rows: Row[] = this.prepare("SELECT * FROM accounts ORDER BY updated_at DESC;").all();
        let accounts: Account[] = [];

        for (let i = 0; i < rows.length; i++) {
            accounts.push({
                accountID: String(rows[i]!.account_id),
                email: rows[i]!.email as string | null,
                plan: rows[i]!.plan as string | null,
                rateLimitTier: rows[i]!.rate_limit_tier as string | null,
                organizationID: rows[i]!.organization_id as string | null,
                organizationName: rows[i]!.organization_name as string | null
            });
        }

        return accounts;
    }

    // ********** Readings **********

    public saveReading(accountID: string, reading: UsageReading): void {
        let insertLimit: StatementSync = this.prepare(`
            INSERT INTO readings (account_id, taken_at, source, limit_key, percent, resets_at, promo_multiplier)
            VALUES (?, ?, ?, ?, ?, ?, ?);
        `);
        let promotion: Promotion | null = findPromotion(this.getPromotions(), reading.takenAt);
        let multiplier: number | null = promotion?.multiplier ?? null;

        for (let i = 0; i < reading.limits.length; i++) {
            let limit: LimitReading = reading.limits[i]!;
            insertLimit.run(accountID, reading.takenAt, reading.source, limit.key, limit.percent, limit.resetsAt,
                            multiplier);
        }

        if (reading.surfaces != null && reading.surfacesAsOf != null) {
            let insertSurface: StatementSync = this.prepare(`
                INSERT OR REPLACE INTO surface_shares (account_id, as_of, surface_key, percent, percent_of_limit)
                VALUES (?, ?, ?, ?, ?);
            `);

            for (let i = 0; i < reading.surfaces.length; i++) {
                let surface: SurfaceShare = reading.surfaces[i]!;
                insertSurface.run(accountID, reading.surfacesAsOf, surface.key, surface.percent,
                                  surface.percentOfLimit);
            }
        }
    }

    // The last good reading survives restarts, so stale numbers can still be shown
    public saveLatestReading(accountID: string, reading: UsageReading): void {
        this.prepare(`
            INSERT OR REPLACE INTO latest_readings (account_id, reading_json, updated_at) VALUES (?, ?, ?);
        `).run(accountID, JSON.stringify(reading), reading.takenAt);
    }

    public getLatestReading(accountID: string): UsageReading | null {
        let row: Row | undefined = this.prepare("SELECT reading_json FROM latest_readings WHERE account_id = ?;")
            .get(accountID);
        let reading: UsageReading | null = null;

        if (row != null) {
            try {
                reading = JSON.parse(String(row.reading_json)) as UsageReading;
            }
            catch (error) {
                reading = null;
            }
        }

        return reading;
    }

    public getLimitHistory(accountID: string, limitKey: string, since: number): PercentPoint[] {
        let rows: Row[] = this.prepare(`
            SELECT taken_at, percent FROM readings
            WHERE account_id = ? AND limit_key = ? AND taken_at >= ?
            ORDER BY taken_at;
        `).all(accountID, limitKey, since);
        let points: PercentPoint[] = [];

        for (let i = 0; i < rows.length; i++) {
            points.push({ takenAt: Number(rows[i]!.taken_at), percent: Number(rows[i]!.percent) });
        }

        return points;
    }

    // Whether the limit ever showed any use, in raw readings or the hourly averages kept after 90 days
    public getHasUsedLimit(accountID: string, limitKey: string): boolean {
        let row: Row | undefined = this.prepare(`
            SELECT 1 AS used FROM readings WHERE account_id = ? AND limit_key = ? AND percent > 0
            UNION ALL
            SELECT 1 AS used FROM hourly_averages WHERE account_id = ? AND limit_key = ? AND max_percent > 0
            LIMIT 1;
        `).get(accountID, limitKey, accountID, limitKey);

        return row != null;
    }

    // ********** Background Work **********

    // A weekly rise only background work explains, such as Claude Duet's check-ins
    public saveBackgroundRise(accountID: string, takenAt: number, points: number): void {
        this.prepare("INSERT INTO background_rises (account_id, taken_at, points) VALUES (?, ?, ?);")
            .run(accountID, takenAt, points);
    }

    public getBackgroundPoints(accountID: string, since: number): number {
        let row: Row | undefined = this.prepare(`
            SELECT SUM(points) AS points FROM background_rises WHERE account_id = ? AND taken_at >= ?;
        `).get(accountID, since);

        return Number(row?.points ?? 0);
    }

    // Every reading since then, promotions included, for forecasts that follow the current pace
    public getPatternHistory(accountID: string, limitKey: string, since: number): PatternPoint[] {
        return this.toPatternPoints(this.prepare(`
            SELECT taken_at, percent, resets_at FROM readings
            WHERE account_id = ? AND limit_key = ? AND taken_at >= ?
            ORDER BY taken_at;
        `).all(accountID, limitKey, since));
    }

    // The readings habits are learned from: none taken during a promotion, when the bars filled more slowly
    public getHabitHistory(accountID: string, limitKey: string, since: number): PatternPoint[] {
        return this.toPatternPoints(this.prepare(`
            SELECT taken_at, percent, resets_at FROM readings
            WHERE account_id = ? AND limit_key = ? AND taken_at >= ? AND promo_multiplier IS NULL
            ORDER BY taken_at;
        `).all(accountID, limitKey, since));
    }

    private toPatternPoints(rows: Row[]): PatternPoint[] {
        let points: PatternPoint[] = [];

        for (let i = 0; i < rows.length; i++) {
            let resetsAt: number | null = null;

            if (rows[i]!.resets_at != null) {
                resetsAt = Number(rows[i]!.resets_at);
            }

            points.push({ takenAt: Number(rows[i]!.taken_at), percent: Number(rows[i]!.percent), resetsAt: resetsAt });
        }

        return points;
    }

    // Each server split since then, with the weekly limit as it was at that moment, oldest first
    public getSplitHistory(accountID: string, since: number): SplitSnapshot[] {
        let rows: Row[] = this.prepare(`
            SELECT s.as_of, s.surface_key, s.percent, (
                SELECT r.id FROM readings AS r
                WHERE r.account_id = s.account_id
                    AND r.limit_key = '${LimitKind.WeeklyAll}'
                    AND r.taken_at <= s.as_of + ${SPLIT_READING_SLACK}
                ORDER BY r.taken_at DESC
                LIMIT 1
            ) AS reading_id
            FROM surface_shares AS s
            WHERE s.account_id = ?
                AND s.as_of >= ?
            ORDER BY s.as_of;
        `).all(accountID, since);
        let findReading: StatementSync = this.prepare("SELECT percent, resets_at FROM readings WHERE id = ?;");
        let snapshots: SplitSnapshot[] = [];

        for (let i = 0; i < rows.length; i++) {
            let last: SplitSnapshot | undefined = snapshots[snapshots.length - 1];
            let surface: { key: string; percent: number } = {
                key: String(rows[i]!.surface_key),
                percent: Number(rows[i]!.percent)
            };

            if (last != null && last.takenAt == Number(rows[i]!.as_of)) {
                last.surfaces.push(surface);
            }
            else if (rows[i]!.reading_id != null) {
                let reading: Row = findReading.get(Number(rows[i]!.reading_id))!;
                let resetsAt: number | null = null;

                if (reading.resets_at != null) {
                    resetsAt = Number(reading.resets_at);
                }

                snapshots.push({
                    takenAt: Number(rows[i]!.as_of),
                    weeklyPercent: Number(reading.percent),
                    weeklyResetsAt: resetsAt,
                    surfaces: [surface]
                });
            }
        }

        return snapshots;
    }

    // ********** Retention **********

    // Every reading for 90 days, then hourly averages for a year, then nothing
    public pruneHistory(now: number): void {
        let readingCutoff: number = now - READING_RETENTION;

        this.database.exec("BEGIN;");

        try {
            this.prepare(`
                INSERT OR REPLACE INTO hourly_averages
                    (account_id, limit_key, hour_start, average_percent, max_percent, reading_count)
                SELECT account_id, limit_key, (taken_at / ${HOUR}) * ${HOUR}, AVG(percent), MAX(percent), COUNT(*)
                FROM readings
                WHERE taken_at < ?
                GROUP BY account_id, limit_key, taken_at / ${HOUR};
            `).run(readingCutoff);
            this.prepare("DELETE FROM readings WHERE taken_at < ?;").run(readingCutoff);
            this.prepare("DELETE FROM background_rises WHERE taken_at < ?;").run(readingCutoff);
            this.prepare("DELETE FROM hourly_averages WHERE hour_start < ?;").run(now - HOURLY_RETENTION);
            this.prepare("DELETE FROM surface_shares WHERE as_of < ?;").run(now - HOURLY_RETENTION);
            this.prepare("DELETE FROM claude_code_sessions WHERE updated_at < ?;").run(now - SESSION_RETENTION);
            this.database.exec("COMMIT;");
        }
        catch (error) {
            this.database.exec("ROLLBACK;");
            console.error(`HistoryStore: Couldn't prune history: ${(error as Error).message}`);
        }
    }

    // "Clear history" in Settings; accounts and settings stay
    public clearHistory(): void {
        this.database.exec(`
            DELETE FROM readings;
            DELETE FROM hourly_averages;
            DELETE FROM surface_shares;
        `);
        deleteBackups(this.filePath);
    }

    // ********** Alert State **********

    public getAlertStates(accountID: string): Map<string, LimitAlertState> {
        let rows: Row[] = this.prepare("SELECT limit_key, state_json FROM alert_states WHERE account_id = ?;")
            .all(accountID);
        let states: Map<string, LimitAlertState> = new Map();

        for (let i = 0; i < rows.length; i++) {
            let state: LimitAlertState = createAlertState();

            try {
                state = { ...state, ...(JSON.parse(String(rows[i]!.state_json)) as LimitAlertState) };
            }
            catch (error) {
                console.warn("HistoryStore: Unreadable alert state; starting that limit over");
            }

            states.set(String(rows[i]!.limit_key), state);
        }

        return states;
    }

    public saveAlertState(accountID: string, limitKey: string, state: LimitAlertState): void {
        this.prepare("INSERT OR REPLACE INTO alert_states (account_id, limit_key, state_json) VALUES (?, ?, ?);")
            .run(accountID, limitKey, JSON.stringify(state));
    }

    // Toast levels share the alert table under a "toast:" prefix, so they don't mix with the chat line's levels
    public getToastState(accountID: string, limitKey: string): ToastLevelState {
        let row: Row | undefined = this.prepare(`
            SELECT state_json FROM alert_states WHERE account_id = ? AND limit_key = ?;
        `).get(accountID, `toast:${limitKey}`);
        let state: ToastLevelState = createToastState();

        if (row != null) {
            try {
                state = { ...state, ...(JSON.parse(String(row.state_json)) as ToastLevelState) };
            }
            catch (error) {
                state = createToastState();
            }
        }

        return state;
    }

    public saveToastState(accountID: string, limitKey: string, state: ToastLevelState): void {
        this.prepare("INSERT OR REPLACE INTO alert_states (account_id, limit_key, state_json) VALUES (?, ?, ?);")
            .run(accountID, `toast:${limitKey}`, JSON.stringify(state));
    }

    // Pace alerts share the table too, under "pace:"
    public getPaceState(accountID: string, limitKey: string): PaceState {
        let row: Row | undefined = this.prepare(`
            SELECT state_json FROM alert_states WHERE account_id = ? AND limit_key = ?;
        `).get(accountID, `pace:${limitKey}`);
        let state: PaceState = createPaceState();

        if (row != null) {
            try {
                state = { ...state, ...(JSON.parse(String(row.state_json)) as PaceState) };
            }
            catch (error) {
                state = createPaceState();
            }
        }

        return state;
    }

    public savePaceState(accountID: string, limitKey: string, state: PaceState): void {
        this.prepare("INSERT OR REPLACE INTO alert_states (account_id, limit_key, state_json) VALUES (?, ?, ?);")
            .run(accountID, `pace:${limitKey}`, JSON.stringify(state));
    }

    // ********** Claude Code Sessions **********

    public getSession(sessionID: string): SessionState | null {
        let row: Row | undefined = this.prepare("SELECT state_json FROM claude_code_sessions WHERE session_id = ?;")
            .get(sessionID);
        let state: SessionState | null = null;

        if (row != null) {
            try {
                state = JSON.parse(String(row.state_json)) as SessionState;
            }
            catch (error) {
                state = null;
            }
        }

        return state;
    }

    public saveSession(state: SessionState, now: number): void {
        this.prepare(`
            INSERT OR REPLACE INTO claude_code_sessions (session_id, account_id, state_json, updated_at)
            VALUES (?, ?, ?, ?);
        `).run(state.sessionID, state.accountID, JSON.stringify(state), now);
    }

    // ********** Settings **********

    public getSettingValues(accountID: string): Record<string, unknown> {
        let rows: Row[] = this.prepare("SELECT setting_key, value_json FROM settings WHERE account_id = ?;")
            .all(accountID);
        let values: Record<string, unknown> = {};

        for (let i = 0; i < rows.length; i++) {
            try {
                values[String(rows[i]!.setting_key)] = JSON.parse(String(rows[i]!.value_json));
            }
            catch (error) {
                console.warn(`HistoryStore: Unreadable setting ${String(rows[i]!.setting_key)}; using its default`);
            }
        }

        return values;
    }

    public saveSettingValue(accountID: string, key: string, value: unknown): void {
        this.prepare("INSERT OR REPLACE INTO settings (account_id, setting_key, value_json) VALUES (?, ?, ?);")
            .run(accountID, key, JSON.stringify(value));
    }
}
