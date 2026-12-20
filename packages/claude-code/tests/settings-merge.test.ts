import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { addOurEntries, buildCommands, formatProgram, removeOurEntries } from "../src/settings-merge.ts";
import type { Commands, MergeResult } from "../src/settings-merge.ts";

const COMMANDS: Commands = buildCommands({ path: "C:\\Program Files\\nodejs\\node.exe", isLauncher: false },
                                         "C:\\Apps\\mcu\\dist");

type JSONObject = Record<string, unknown>;

describe("settings merge", () => {
    it("shouldQuotePathsWithForwardSlashes", () => {
        assert.equal(COMMANDS.stop, "\"C:/Program Files/nodejs/node.exe\" \"C:/Apps/mcu/dist/mcu-hook.js\" stop");
    });

    it("shouldNotQuoteTheLauncherOrItsScripts", () => {
        let commands: Commands = buildCommands({ path: "C:\\Apps\\mcu\\bin\\mcu-node.cmd", isLauncher: true },
                                               "C:\\Apps\\mcu\\dist");

        assert.equal(commands.stop, "C:/Apps/mcu/bin/mcu-node.cmd mcu-hook.js stop");
    });

    it("shouldStartFromHomeWhenTheUserNameHasASpace", () => {
        let home: string = "C:\\Users\\Ana Lee";

        assert.equal(formatProgram(`${home}\\Apps\\mcu-node.cmd`, home), "~/Apps/mcu-node.cmd");
        assert.equal(formatProgram(`${home}\\My Apps\\mcu-node.cmd`, home),
                     "\"C:/Users/Ana Lee/My Apps/mcu-node.cmd\"");
    });

    it("shouldLetClaudeCarryOnWhenAHookFails", () => {
        let result: MergeResult = addOurEntries({}, COMMANDS, null);
        let groups: { hooks: JSONObject[] }[] = (result.settings.hooks as JSONObject).PreToolUse as
            { hooks: JSONObject[] }[];

        assert.equal(groups[0]!.hooks[0]!.onFailure, "continue");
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
