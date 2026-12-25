import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { toForwardSlashes } from "@mcu/core/paths";
import type { ScriptRuntime } from "@mcu/core/paths";

import { findClaudeCommand } from "./claude-command.ts";

// Adds the My Claude Usage MCP server to Claude Desktop's config and to Claude Code's user settings, or removes it

export const SERVER_NAME = "my-claude-usage";

const SERVER_SCRIPT = "mcu-mcp.js";
const CLI_TIMEOUT = 30000;

export { findClaudeCommand };

type JSONObject = Record<string, unknown>;

export type DesktopEntryStatus = {
    configPath: string;
    isReadable: boolean;
    isInstalled: boolean;
    isCurrent: boolean;
};

// isCurrent is false when the entry runs a different copy of the app, such as one from before a move
export type CliEntryStatus = {
    isAvailable: boolean;
    isInstalled: boolean;
    isCurrent: boolean;
};

export type ClaudeResult = {
    code: number | null;
    output: string;
};

// The server's script: just its name for the launcher, otherwise its path wherever this package is installed
function getServerScript(runtime: ScriptRuntime): string {
    let script: string = toForwardSlashes(path.join(import.meta.dirname, SERVER_SCRIPT));

    if (runtime.isLauncher) {
        script = SERVER_SCRIPT;
    }

    return script;
}

// ********** Claude Desktop **********

// The Microsoft Store version keeps its config under Claude-Data; the regular installer under %APPDATA%\Claude
function getWindowsConfigCandidates(): string[] {
    let candidates: string[] = [];
    let dataDir: string = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
                                    "Claude-Data");

    if (fs.existsSync(dataDir)) {
        let folders: string[] = fs.readdirSync(dataDir).filter((name) => name.startsWith("claude_"));

        for (let i = 0; i < folders.length; i++) {
            candidates.push(path.join(dataDir, folders[i]!, "claude_desktop_config.json"));
        }
    }

    candidates.push(path.join(process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming"), "Claude",
                              "claude_desktop_config.json"));
    return candidates;
}

// The config file Claude Desktop reads: an existing one first, otherwise where this install would create it
export function findDesktopConfigPath(): string {
    let candidates: string[] = [path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json")];
    let found: string | null = null;

    if (process.platform == "win32") {
        candidates = getWindowsConfigCandidates();
    }
    else if (process.platform == "darwin") {
        candidates = [path.join(os.homedir(), "Library", "Application Support", "Claude",
                                "claude_desktop_config.json")];
    }

    for (let i = 0; i < candidates.length; i++) {
        if (found == null && fs.existsSync(candidates[i]!)) {
            found = candidates[i]!;
        }
    }

    return found ?? candidates[0]!;
}

// Null when the file exists but isn't valid JSON, so it's never overwritten by mistake
function readConfig(configPath: string): JSONObject | null {
    let config: JSONObject | null = {};

    if (fs.existsSync(configPath)) {
        try {
            config = JSON.parse(fs.readFileSync(configPath, "utf8")) as JSONObject;
        }
        catch (error) {
            config = null;
        }
    }

    return config;
}

function getServers(config: JSONObject): JSONObject {
    let servers: unknown = config.mcpServers;
    let result: JSONObject = {};

    if (servers != null && typeof servers === "object" && !Array.isArray(servers)) {
        result = servers as JSONObject;
    }

    return result;
}

function buildEntry(runtime: ScriptRuntime): JSONObject {
    return { command: toForwardSlashes(runtime.path), args: [getServerScript(runtime)] };
}

export function getDesktopEntryStatus(runtime: ScriptRuntime): DesktopEntryStatus {
    let configPath: string = findDesktopConfigPath();
    let config: JSONObject | null = readConfig(configPath);
    let servers: JSONObject = getServers(config ?? {});

    return {
        configPath: configPath,
        isReadable: config != null,
        isInstalled: SERVER_NAME in servers,
        isCurrent: JSON.stringify(servers[SERVER_NAME]) === JSON.stringify(buildEntry(runtime))
    };
}

// The entry this would add, for showing the user before anything changes
export function describeDesktopEntry(runtime: ScriptRuntime): string {
    return `"mcpServers" gets:\n${JSON.stringify({ [SERVER_NAME]: buildEntry(runtime) }, null, 2)}`;
}

// The first copy is the one from before My Claude Usage changed anything, so it's never replaced
function writeConfig(configPath: string, config: JSONObject): void {
    if (fs.existsSync(configPath) && !fs.existsSync(`${configPath}.bak-mcu`)) {
        fs.copyFileSync(configPath, `${configPath}.bak-mcu`);
    }

    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(`${configPath}.tmp`, `${JSON.stringify(config, null, 2)}\n`);
    fs.renameSync(`${configPath}.tmp`, configPath);
}

// Every other server and setting stays as it was; a copy of the original file is kept next to it
export function addDesktopEntry(runtime: ScriptRuntime): boolean {
    let configPath: string = findDesktopConfigPath();
    let config: JSONObject | null = readConfig(configPath);
    let isAdded: boolean = false;

    if (config != null) {
        let servers: JSONObject = { ...getServers(config) };

        servers[SERVER_NAME] = buildEntry(runtime);
        writeConfig(configPath, { ...config, mcpServers: servers });
        isAdded = true;
    }

    return isAdded;
}

export function removeDesktopEntry(): boolean {
    let configPath: string = findDesktopConfigPath();
    let config: JSONObject | null = readConfig(configPath);
    let isRemoved: boolean = false;

    if (config != null && SERVER_NAME in getServers(config)) {
        let servers: JSONObject = { ...getServers(config) };

        delete servers[SERVER_NAME];
        writeConfig(configPath, { ...config, mcpServers: servers });
        isRemoved = true;
    }

    return isRemoved;
}

// ********** Claude Code CLI **********

// Runs the claude command found at this path. npm's version on Windows is a .cmd file, which only runs through a
// shell, so everything is quoted
function runCommand(commandPath: string, args: string[]): Promise<ClaudeResult> {
    return new Promise((resolve) => {
        let command: string = [commandPath, ...args].map((part) => `"${part.replace(/"/g, "")}"`).join(" ");

        execFile(command, { shell: true, timeout: CLI_TIMEOUT, windowsHide: true }, (error, stdout) => {
            let code: number | null = 0;

            if (error != null && typeof error.code === "number") {
                code = error.code;
            }
            else if (error != null) {
                code = null;
            }

            resolve({ code: code, output: stdout });
        });
    });
}

// The code is null when claude isn't installed or doesn't answer
export async function runClaude(args: string[]): Promise<ClaudeResult> {
    let commandPath: string | null = findClaudeCommand();
    let result: ClaudeResult = { code: null, output: "" };

    if (commandPath != null) {
        result = await runCommand(commandPath, args);
    }

    return result;
}

// Any command that connects makes Claude Code renew its own expired login; this one only looks up our own entry, so it
// changes nothing. The app never touches the login itself
export async function askClaudeCodeToRenewLogin(): Promise<void> {
    await runClaude(["mcp", "get", SERVER_NAME]);
}

export async function getCliEntryStatus(runtime: ScriptRuntime): Promise<CliEntryStatus> {
    let result: ClaudeResult = await runClaude(["mcp", "get", SERVER_NAME]);
    let isInstalled: boolean = result.code == 0;

    return {
        isAvailable: result.code != null,
        isInstalled: isInstalled,
        isCurrent: isInstalled && result.output.includes(toForwardSlashes(runtime.path))
            && result.output.includes(getServerScript(runtime))
    };
}

export async function addCliEntry(runtime: ScriptRuntime): Promise<boolean> {
    await runClaude(["mcp", "remove", "--scope", "user", SERVER_NAME]);

    let result: ClaudeResult = await runClaude(["mcp", "add", "--scope", "user", SERVER_NAME, "--",
                                                toForwardSlashes(runtime.path), getServerScript(runtime)]);

    return result.code == 0;
}

export async function removeCliEntry(): Promise<boolean> {
    let result: ClaudeResult = await runClaude(["mcp", "remove", "--scope", "user", SERVER_NAME]);

    return result.code == 0;
}
