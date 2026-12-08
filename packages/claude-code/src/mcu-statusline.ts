import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Readable, Writable } from "node:stream";

import { getClaudeConfigDir } from "@mcu/core/paths";

import { postToCore, readInstallState, readStdin } from "./core-client.ts";
import type { InstallState } from "./core-client.ts";

// Claude Code's status line: forwards the usage Claude Code passes in, then prints ours or the user's own

const CORE_TIMEOUT = 800;

// Claude Code cancels slow status lines, so a slow existing one is skipped for that update
const ORIGINAL_TIMEOUT = 1000;

type StatusLineResult = {
    isShown: boolean | null;
    line: string | null;
};

// Same naming as touchbar-claude: "default" when there's no id, then only letters, digits, _ and -
function getTouchBarFileName(input: string): string {
    let sessionID: string = "";

    try {
        let parsed: unknown = JSON.parse(input);

        if (parsed != null && typeof parsed === "object" && "session_id" in parsed) {
            sessionID = String((parsed as Record<string, unknown>).session_id ?? "");
        }
    }
    catch (error) {
        sessionID = "";
    }

    if (sessionID.length == 0) {
        sessionID = "default";
    }

    return sessionID.replace(/[^A-Za-z0-9_-]/g, "");
}

// touchbar-claude reads the raw status line input from here; written only when it's installed
function writeTouchBarFile(input: string): void {
    let barDir: string = path.join(getClaudeConfigDir(), "claudebar");

    if (fs.existsSync(barDir)) {
        try {
            let statusDir: string = path.join(barDir, "status");
            let filePath: string = path.join(statusDir, `${getTouchBarFileName(input)}.json`);

            fs.mkdirSync(statusDir, { recursive: true });
            fs.writeFileSync(`${filePath}.tmp`, input);
            fs.renameSync(`${filePath}.tmp`, filePath);
        }
        catch (error) {
            console.error(`mcu-statusline: Couldn't write the touchbar-claude file: ${(error as Error).message}`);
        }
    }
}

// Runs the user's own status line with the same input; prints nothing if it's too slow
function runOriginal(command: string, input: string): Promise<string> {
    return new Promise((resolve) => {
        let output: string = "";
        let child: ChildProcessByStdio<Writable, Readable, null> = spawn(command, {
            shell: true,
            stdio: ["pipe", "pipe", "ignore"],
            windowsHide: true
        });
        let timer: NodeJS.Timeout = setTimeout(() => {
            child.kill();
            resolve("");
        }, ORIGINAL_TIMEOUT);

        child.stdout.on("data", (chunk: Buffer) => {
            output += chunk.toString("utf8");
        });

        child.on("close", () => {
            clearTimeout(timer);
            resolve(output);
        });

        child.on("error", () => {
            clearTimeout(timer);
            resolve("");
        });

        child.stdin.on("error", () => {});
        child.stdin.end(input);
    });
}

function getResult(value: unknown): StatusLineResult | null {
    let result: StatusLineResult | null = null;

    if (value != null && typeof value === "object" && "line" in value) {
        result = value as StatusLineResult;
    }

    return result;
}

async function runStatusLine(): Promise<void> {
    let input: string = readStdin();
    let state: InstallState = readInstallState();
    let originalCommand: unknown = state.originalStatusLine?.command;

    writeTouchBarFile(input);

    let result: StatusLineResult | null = getResult(await postToCore("/v1/statusline", input, CORE_TIMEOUT));
    let hasOriginal: boolean = typeof originalCommand === "string" && originalCommand.length > 0;
    let isOursShown: boolean = result?.isShown ?? !hasOriginal;

    // An existing status line takes priority unless the user chose to show ours instead
    if (isOursShown && result != null && result.line != null) {
        process.stdout.write(result.line);
    }
    else if (hasOriginal) {
        process.stdout.write(await runOriginal(originalCommand as string, input));
    }
}

runStatusLine();
