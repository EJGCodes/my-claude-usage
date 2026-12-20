import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue, StatementSync } from "node:sqlite";

// Checks the history file before it's used. A damaged one is rebuilt from every row that can still be read, and kept
// as a backup next to the new file

// SQLite's codes for a damaged file and for one that isn't a database at all
const CORRUPT_CODE = 11;
const NOT_DATABASE_CODE = 26;

// How far past the last readable row to look when a table's end can't be found
const BLIND_SEARCH_ROWS = 10000;

const ROW_ID = "mcu_row_id";
const BACKUP_MARK = ".damaged-";

export type HistoryRepair = {
    backupPath: string;
    recoveredRows: number;
};

type Row = Record<string, SQLInputValue>;

// Extended codes keep the main code in the low byte. Anything else, such as a locked file, isn't damage
function getIsDamageError(error: unknown): boolean {
    let code: unknown = (error as Record<string, unknown>).errcode;
    let mainCode: number = -1;

    if (typeof code === "number") {
        mainCode = code & 0xff;
    }

    return mainCode == CORRUPT_CODE || mainCode == NOT_DATABASE_CODE;
}

function getIsDamaged(filePath: string): boolean {
    let database: DatabaseSync = new DatabaseSync(filePath);
    let isDamaged: boolean = false;

    try {
        let row: Record<string, unknown> | undefined = database.prepare("PRAGMA integrity_check(1);").get();
        isDamaged = row?.integrity_check !== "ok";
    }
    catch (error) {
        if (!getIsDamageError(error)) {
            throw error;
        }

        isDamaged = true;
    }
    finally {
        database.close();
    }

    return isDamaged;
}

// ********** Reading What's Left **********

// The highest row number, or a guess past the last one read when that part of the table is damaged
function findLastRowID(source: DatabaseSync, table: string, lastRead: number): number {
    let lastRowID: number = lastRead + BLIND_SEARCH_ROWS;

    try {
        let row: Record<string, unknown> | undefined = source.prepare(
            `SELECT rowid AS ${ROW_ID} FROM ${table} NOT INDEXED ORDER BY rowid DESC LIMIT 1;`).get();
        lastRowID = Number(row?.[ROW_ID] ?? lastRead);
    }
    catch (error) {
        lastRowID = lastRead + BLIND_SEARCH_ROWS;
    }

    return lastRowID;
}

// Reads in order until the damage, then tries one row at a time until reading works again
function copyReadableRows(source: DatabaseSync, table: string, onRow: (row: Row) => void): void {
    let readOn: StatementSync = source.prepare(
        `SELECT rowid AS ${ROW_ID}, * FROM ${table} NOT INDEXED WHERE rowid > ? ORDER BY rowid;`);
    let readOne: StatementSync = source.prepare(
        `SELECT rowid AS ${ROW_ID}, * FROM ${table} NOT INDEXED WHERE rowid = ?;`);
    let lastRead: number = 0;
    let lastRowID: number | null = null;
    let isDone: boolean = false;

    while (!isDone) {
        try {
            for (let row of readOn.iterate(lastRead)) {
                lastRead = Number(row[ROW_ID]);
                onRow(row as Row);
            }

            isDone = true;
        }
        catch (error) {
            let isReadable: boolean = false;

            lastRowID = lastRowID ?? findLastRowID(source, table, lastRead);

            while (!isReadable && lastRead < lastRowID) {
                lastRead += 1;

                try {
                    let row: Record<string, unknown> | undefined = readOne.get(lastRead);

                    if (row != null) {
                        onRow(row as Row);
                        isReadable = true;
                    }
                }
                catch (rowError) {
                    isReadable = false;
                }
            }

            isDone = !isReadable;
        }
    }
}

// Damage can repeat a row, so the later copy wins; a row that breaks the table's rules is left out
function recoverTable(source: DatabaseSync, target: DatabaseSync, table: string): number {
    let columns: string[] = target.prepare(`PRAGMA table_info(${table});`).all().map((column) => String(column.name));
    let insert: StatementSync = target.prepare(`
        INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")});
    `);

    try {
        copyReadableRows(source, table, (row) => {
            try {
                insert.run(...columns.map((column) => row[column] ?? null));
            }
            catch (error) {
                console.warn(`HistoryRepair: Skipped an unusable row in ${table}`);
            }
        });
    }
    catch (error) {
        console.warn(`HistoryRepair: Couldn't read ${table}; starting it empty`);
    }

    return Number(target.prepare(`SELECT COUNT(*) AS count FROM ${table};`).get()!.count);
}

function recoverInto(source: DatabaseSync, target: DatabaseSync, schemaSQL: string): number {
    let recoveredRows: number = 0;

    target.exec(schemaSQL);

    let tables: string[] = target.prepare("SELECT name FROM sqlite_master WHERE type = 'table';").all()
        .map((table) => String(table.name));

    target.exec("BEGIN;");

    for (let i = 0; i < tables.length; i++) {
        recoveredRows += recoverTable(source, target, tables[i]!);
    }

    target.exec("COMMIT;");
    return recoveredRows;
}

// ********** Repairing **********

// "history.sqlite.damaged-2026-12-20", with a number added when that day already has one
function getBackupPath(filePath: string, now: Date): string {
    let basePath: string = `${filePath}${BACKUP_MARK}${now.toISOString().slice(0, 10)}`;
    let backupPath: string = basePath;

    for (let i = 2; fs.existsSync(backupPath); i++) {
        backupPath = `${basePath}-${i}`;
    }

    return backupPath;
}

// SQLite keeps recent changes in -wal and -shm files, which belong with their database
function moveDatabase(fromPath: string, toPath: string): void {
    let suffixes: string[] = ["-wal", "-shm", ""];

    for (let i = 0; i < suffixes.length; i++) {
        if (fs.existsSync(`${fromPath}${suffixes[i]!}`)) {
            fs.renameSync(`${fromPath}${suffixes[i]!}`, `${toPath}${suffixes[i]!}`);
        }
    }
}

function repair(filePath: string, schemaSQL: string): HistoryRepair {
    let newPath: string = `${filePath}.repairing`;
    let backupPath: string = getBackupPath(filePath, new Date());
    let recoveredRows: number = 0;

    // Left over when an earlier repair was cut short
    fs.rmSync(newPath, { force: true });

    let source: DatabaseSync = new DatabaseSync(filePath);
    let target: DatabaseSync = new DatabaseSync(newPath);

    try {
        recoveredRows = recoverInto(source, target, schemaSQL);
    }
    finally {
        source.close();
        target.close();
    }

    // The damaged file is only moved once its replacement is complete
    moveDatabase(filePath, backupPath);
    moveDatabase(newPath, filePath);
    return { backupPath: backupPath, recoveredRows: recoveredRows };
}

// Clearing the history clears it from the backups too; a file that's in use stays until next time
export function deleteBackups(filePath: string): void {
    let folder: string = path.dirname(filePath);
    let prefix: string = `${path.basename(filePath)}${BACKUP_MARK}`;
    let names: string[] = fs.readdirSync(folder).filter((name) => name.startsWith(prefix));

    for (let i = 0; i < names.length; i++) {
        try {
            fs.rmSync(path.join(folder, names[i]!), { force: true });
        }
        catch (error) {
            console.warn(`HistoryRepair: Couldn't delete ${names[i]!}`);
        }
    }
}

// Returns what was repaired, or null when the file is healthy or new
export function repairIfDamaged(filePath: string, schemaSQL: string): HistoryRepair | null {
    let result: HistoryRepair | null = null;

    if (fs.existsSync(filePath) && getIsDamaged(filePath)) {
        result = repair(filePath, schemaSQL);
        console.warn(`HistoryRepair: The history file was damaged; recovered ${result.recoveredRows} rows`);
    }

    return result;
}
