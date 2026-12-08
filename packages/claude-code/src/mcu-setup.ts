import fs from "node:fs";
import path from "node:path";

import { getClaudeConfigDir } from "@mcu/core/paths";

import { getInstallStatePath, readInstallState } from "./core-client.ts";
import type { InstallState } from "./core-client.ts";
import { addOurEntries, buildCommands, removeOurEntries } from "./settings-merge.ts";
import type { MergeResult } from "./settings-merge.ts";

// Usage: mcu-setup.js preview | install | uninstall
// preview shows exactly what install would change in Claude Code's settings.json, and changes nothing

type JSONObject = Record<string, unknown>;

function getSettingsPath(): string {
    return path.join(getClaudeConfigDir(), "settings.json");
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
function describeChanges(before: JSONObject, after: JSONObject): string {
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

function buildInstall(settings: JSONObject): MergeResult {
    let scriptDir: string = import.meta.dirname;
    let state: InstallState = readInstallState();

    return addOurEntries(settings, buildCommands(process.execPath, scriptDir), state.originalStatusLine);
}

function runSetup(): void {
    let action: string | undefined = process.argv[2];
    let settingsPath: string = getSettingsPath();
    let settings: JSONObject | null = readSettings(settingsPath);

    if (settings == null) {
        console.error(`mcu-setup: ${settingsPath} isn't valid JSON, so it was left alone; fix it and try again`);
        process.exitCode = 1;
    }
    else if (action == "preview" || action == "install") {
        let result: MergeResult = buildInstall(settings);
        let changes: string = describeChanges(settings, result.settings);

        console.log(`Changes to ${settingsPath}:\n\n${changes}`);

        if (result.originalStatusLine != null) {
            console.log("Your existing status line is saved and keeps showing; My Claude Usage's stays hidden until "
                + "you turn on \"Show My Claude Usage status line\".");
        }

        if (action == "install") {
            if (fs.existsSync(settingsPath)) {
                fs.copyFileSync(settingsPath, `${settingsPath}.bak-mcu`);
            }

            writeJSON(getInstallStatePath(), { originalStatusLine: result.originalStatusLine });
            writeJSON(settingsPath, result.settings);
            console.log(`Done. A copy of the old file is at ${settingsPath}.bak-mcu`);
        }
    }
    else if (action == "uninstall") {
        let state: InstallState = readInstallState();
        let restored: JSONObject = removeOurEntries(settings, state.originalStatusLine);

        console.log(`Changes to ${settingsPath}:\n\n${describeChanges(settings, restored)}`);
        writeJSON(settingsPath, restored);
        fs.rmSync(getInstallStatePath(), { force: true });
        console.log("Done. My Claude Usage is removed from Claude Code.");
    }
    else {
        console.error("mcu-setup: Use preview, install, or uninstall");
        process.exitCode = 1;
    }
}

runSetup();
