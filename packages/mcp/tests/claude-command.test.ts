import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { findInFolders } from "../src/claude-command.ts";

const TEMP_DIR: string = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-command-"));

function addFile(folder: string, name: string): string {
    let filePath: string = path.join(TEMP_DIR, folder, name);

    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, "", { mode: 0o755 });
    return filePath;
}

after(() => {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

describe("claude command", () => {
    it("shouldBeNullWhenNotInstalled", () => {
        assert.equal(findInFolders([path.join(TEMP_DIR, "missing"), TEMP_DIR]), null);
    });

    it("shouldFindNpmsCommandAndSkipStoreShortcuts", { skip: process.platform != "win32" }, () => {
        addFile("WindowsApps", "claude.exe");
        addFile("npm", "claude");
        let expected: string = addFile("npm", "claude.cmd");

        assert.equal(findInFolders([path.join(TEMP_DIR, "WindowsApps"), path.join(TEMP_DIR, "npm")]), expected);
    });
});
