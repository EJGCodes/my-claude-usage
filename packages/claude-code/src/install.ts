import fs from "node:fs";
import path from "node:path";

import { getClaudeConfigDir } from "@mcu/core/paths";
import type { ScriptRuntime } from "@mcu/core/paths";

import { getInstallStatePath, readInstallState } from "./core-client.ts";
import type { InstallState } from "./core-client.ts";
import { addOurEntries, buildCommands, HOOK_SCRIPT, removeOurEntries, STATUS_LINE_SCRIPT } from "./settings-merge.ts";
import type { MergeResult } from "./settings-merge.ts";

// Adds My Claude Usage to Claude Code's settings.json, or removes it. Used by mcu-setup.js and the app's setup;
// both show the exact changes before making them

type JSONObject = Record<string, unknown>;

export type InstallPreview = {
    settingsPath: string;
    isReadable: boolean;
    isInstalled: boolean;
    hasOtherStatusLine: boolean;
    changes: string;
    before: JSONObject;
    after: JSONObject;
    originalStatusLine: JSONObject | null;
};

export function getSettingsPath(): string {
    return path.join(getClaudeConfigDir(), "settings.json");
}

// The folder holding the hook and status line scripts, wherever this package is installed
export function getScriptDir(): string {
    return import.meta.dirname;
}

// Returns null when the file exists but isn't valid JSON, so nothing gets overwritten by mistake
function readSettings(settingsPath: string): JSONObject | null {
    let settings: JSONObject | null = {};

    if (fs.existsSync(settingsPath)) {
        try {
            settings = JSON.parse(fs.readFileSync(settingsPath, "utf8")) as JSONObject;
        }
        catch (error) {
            settings = null;
        }
    }

    return settings;
}

function writeJSON(filePath: string, value: unknown): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(`${filePath}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(`${filePath}.tmp`, filePath);
}

// Lists each top-level key that changes, with its value before and after
export function describeChanges(before: JSONObject, after: JSONObject): string {
    let keys: Set<string> = new Set([...Object.keys(before), ...Object.keys(after)]);
    let lines: string[] = [];

    for (let key of keys) {
        let oldText: string = JSON.stringify(before[key] ?? null, null, 2);
        let newText: string = JSON.stringify(after[key] ?? null, null, 2);

        if (oldText != newText) {
            lines.push(`"${key}" now:\n${oldText}\n"${key}" after:\n${newText}\n`);
        }
    }

    return lines.join("\n");
}

function getIsInstalled(settings: JSONObject): boolean {
    let text: string = JSON.stringify(settings);

    return text.includes(HOOK_SCRIPT) && text.includes(STATUS_LINE_SCRIPT);
}

// Shows what installing would change, and changes nothing
export function previewInstall(runtime: ScriptRuntime): InstallPreview {
    let settingsPath: string = getSettingsPath();
    let settings: JSONObject | null = readSettings(settingsPath);
    let preview: InstallPreview = {
        settingsPath: settingsPath,
        isReadable: settings != null,
        isInstalled: false,
        hasOtherStatusLine: false,
        changes: "",
        before: settings ?? {},
        after: settings ?? {},
        originalStatusLine: null
    };

    if (settings != null) {
        let state: InstallState = readInstallState();
        let result: MergeResult = addOurEntries(settings, buildCommands(runtime, getScriptDir()),
                                                state.originalStatusLine);

        preview.isInstalled = getIsInstalled(settings);
        preview.hasOtherStatusLine = result.originalStatusLine != null;
        preview.changes = describeChanges(settings, result.settings);
        preview.after = result.settings;
        preview.originalStatusLine = result.originalStatusLine;
    }

    return preview;
}

// Everything the app adds to settings.json, whether or not it's there yet
export function describeInstall(runtime: ScriptRuntime): string {
    let added: MergeResult = addOurEntries({}, buildCommands(runtime, getScriptDir()), null);

    return `settings.json gets:\n${JSON.stringify(added.settings, null, 2)}`;
}

// The first copy is the one from before My Claude Usage changed anything, so it's never replaced
function backUpOnce(filePath: string): void {
    let backupPath: string = `${filePath}.bak-mcu`;

    if (fs.existsSync(filePath) && !fs.existsSync(backupPath)) {
        fs.copyFileSync(filePath, backupPath);
    }
}

// Applies a preview, after keeping a copy of the original file next to it
export function applyInstall(preview: InstallPreview): boolean {
    let isApplied: boolean = false;

    if (preview.isReadable) {
        backUpOnce(preview.settingsPath);

        writeJSON(getInstallStatePath(), { originalStatusLine: preview.originalStatusLine });
        writeJSON(preview.settingsPath, preview.after);
        isApplied = true;
    }

    return isApplied;
}

// Removes the hooks and status line, and puts back the user's own status line if they had one
export function uninstall(): string | null {
    let settingsPath: string = getSettingsPath();
    let settings: JSONObject | null = readSettings(settingsPath);
    let changes: string | null = null;

    if (settings != null) {
        let restored: JSONObject = removeOurEntries(settings, readInstallState().originalStatusLine);

        changes = describeChanges(settings, restored);
        writeJSON(settingsPath, restored);
        fs.rmSync(getInstallStatePath(), { force: true });
    }

    return changes;
}
