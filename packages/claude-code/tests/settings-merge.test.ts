import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addOurEntries, buildCommands, removeOurEntries } from "../src/settings-merge.ts";
import type { Commands, MergeResult } from "../src/settings-merge.ts";

const COMMANDS: Commands = buildCommands("C:\\Program Files\\nodejs\\node.exe", "C:\\Apps\\mcu\\dist");

type JSONObject = Record<string, unknown>;

describe("settings merge", () => {
    it("shouldQuotePathsWithForwardSlashes", () => {
        assert.equal(COMMANDS.stop, "\"C:/Program Files/nodejs/node.exe\" \"C:/Apps/mcu/dist/mcu-hook.js\" stop");
    });

    it("shouldKeepOtherSettingsAndHooks", () => {
        let current: JSONObject = {
            env: { A: "1" },
            hooks: { Stop: [{ hooks: [{ type: "command", command: "their-stop" }] }] }
        };
        let result: MergeResult = addOurEntries(current, COMMANDS, null);
        let stopGroups: unknown[] = (result.settings.hooks as JSONObject).Stop as unknown[];

        assert.deepEqual(result.settings.env, { A: "1" });
        assert.equal(stopGroups.length, 2);
        assert.equal(result.originalStatusLine, null);
    });

    it("shouldSaveTheirStatusLineAndRestoreIt", () => {
        let theirs: JSONObject = { type: "command", command: "their-status", padding: 0 };
        let installed: MergeResult = addOurEntries({ statusLine: theirs }, COMMANDS, null);
        let reinstalled: MergeResult = addOurEntries(installed.settings, COMMANDS, installed.originalStatusLine);
        let removed: JSONObject = removeOurEntries(reinstalled.settings, reinstalled.originalStatusLine);

        assert.deepEqual(installed.originalStatusLine, theirs);
        assert.deepEqual(reinstalled.originalStatusLine, theirs);
        assert.deepEqual(removed.statusLine, theirs);
        assert.equal(removed.hooks, undefined);
    });

    it("shouldNotDuplicateOurHooksWhenInstalledTwice", () => {
        let once: MergeResult = addOurEntries({}, COMMANDS, null);
        let twice: MergeResult = addOurEntries(once.settings, COMMANDS, null);

        assert.equal(((twice.settings.hooks as JSONObject).SessionStart as unknown[]).length, 1);
    });

    it("shouldRemoveOurStatusLineWhenTheyHadNone", () => {
        let installed: MergeResult = addOurEntries({ env: {} }, COMMANDS, null);
        let removed: JSONObject = removeOurEntries(installed.settings, null);

        assert.deepEqual(removed, { env: {} });
    });
});
