import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { app } from "electron";

// What runs the hook, status line, and MCP server scripts. The installed app uses its own runtime through a small
// launcher, so nobody needs Node installed; a development run uses the Node on the PATH

const LAUNCHER_NAME = "mcu-node";

function findNodeOnPath(): string | null {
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

    return found;
}

// A launcher that runs the app's own Electron as plain Node; Claude starts it with the script to run
function writeLauncher(dataDir: string): string {
    let launcherPath: string = path.join(dataDir, `${LAUNCHER_NAME}.cmd`);
    let content: string = `@set ELECTRON_RUN_AS_NODE=1\r\n@"${process.execPath}" %*\r\n`;

    if (process.platform != "win32") {
        launcherPath = path.join(dataDir, LAUNCHER_NAME);
        content = `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "$@"\n`;
    }

    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(launcherPath, content, { mode: 0o755 });
    return launcherPath;
}

export function getScriptRuntime(dataDir: string): string {
    let runtime: string | null = null;

    if (!app.isPackaged) {
        runtime = findNodeOnPath();
    }

    return runtime ?? writeLauncher(dataDir);
}
