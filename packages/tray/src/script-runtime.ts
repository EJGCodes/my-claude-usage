import { execFileSync } from "node:child_process";
import path from "node:path";

import { app } from "electron";

import type { ScriptRuntime } from "@mcu/core/paths";

// What runs the hook, status line, and MCP server scripts. The installed app ships a small launcher that uses its own
// runtime (see scripts/build-app.mjs), so nobody needs Node installed; a development run uses the Node on the PATH

const LAUNCHER_NAME = "mcu-node";

function findNodeOnPath(): string {
    let found: string | null = null;

    try {
        let command: string = "which";

        if (process.platform == "win32") {
            command = "where";
        }

        let output: string = execFileSync(command, ["node"], { encoding: "utf8", windowsHide: true });
        found = output.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? null;
    }
    catch (error) {
        found = null;
    }

    return found ?? "node";
}

function getLauncherPath(appDir: string): string {
    let fileName: string = LAUNCHER_NAME;

    if (process.platform == "win32") {
        fileName = `${LAUNCHER_NAME}.cmd`;
    }

    return path.join(appDir, "bin", fileName);
}

export function getScriptRuntime(appDir: string): ScriptRuntime {
    let runtime: ScriptRuntime = { path: getLauncherPath(appDir), isLauncher: true };

    if (!app.isPackaged) {
        runtime = { path: findNodeOnPath(), isLauncher: false };
    }

    return runtime;
}
