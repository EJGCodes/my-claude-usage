import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Adds the My Claude Usage MCP server to Claude Desktop's config and to Claude Code's user settings, or removes it

export const SERVER_NAME = "my-claude-usage";

const CLI_TIMEOUT = 30000;

type JSONObject = Record<string, unknown>;

export type DesktopEntryStatus = {
    configPath: string;
    isReadable: boolean;
    isInstalled: boolean;
};

// The server's own script, wherever this package is installed
export function getServerScript(): string {
    return path.join(import.meta.dirname, "mcu-mcp.js");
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

export function getDesktopEntryStatus(): DesktopEntryStatus {
    let configPath: string = findDesktopConfigPath();
    let config: JSONObject | null = readConfig(configPath);

    return {
        configPath: configPath,
        isReadable: config != null,
        isInstalled: config != null && SERVER_NAME in getServers(config)
    };
}

// The entry this would add, for showing the user before anything changes
// Forward slashes work everywhere Claude reads these paths, and need no escaping in JSON
function toForwardSlashes(filePath: string): string {
    return filePath.replace(/\\/g, "/");
}

function buildEntry(runtimePath: string): JSONObject {
    return { command: toForwardSlashes(runtimePath), args: [toForwardSlashes(getServerScript())] };
}

export function describeDesktopEntry(runtimePath: string): string {
    return `"mcpServers" gets:\n${JSON.stringify({ [SERVER_NAME]: buildEntry(runtimePath) }, null, 2)}`;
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
export function addDesktopEntry(runtimePath: string): boolean {
    let configPath: string = findDesktopConfigPath();
    let config: JSONObject | null = readConfig(configPath);
    let isAdded: boolean = false;

    if (config != null) {
        let servers: JSONObject = { ...getServers(config) };

        servers[SERVER_NAME] = buildEntry(runtimePath);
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

// Runs the claude command; resolves to its exit code, or null when it isn't installed or doesn't answer
function runClaude(args: string[]): Promise<number | null> {
    return new Promise((resolve) => {
        // On Windows claude is a .cmd file, which only runs through a shell; every argument is quoted
        let command: string = ["claude", ...args.map((arg) => `"${arg.replace(/"/g, "")}"`)].join(" ");

        execFile(command, { shell: true, timeout: CLI_TIMEOUT, windowsHide: true }, (error) => {
            let code: number | null = 0;

            if (error != null && typeof error.code === "number") {
                code = error.code;
            }
            else if (error != null) {
                code = null;
            }

            resolve(code);
        });
    });
}

// null means the claude command isn't available
export async function getIsCliEntryInstalled(): Promise<boolean | null> {
    let code: number | null = await runClaude(["mcp", "get", SERVER_NAME]);
    let isInstalled: boolean | null = null;

    if (code != null) {
        isInstalled = code == 0;
    }

    return isInstalled;
}

export async function addCliEntry(runtimePath: string): Promise<boolean> {
    await runClaude(["mcp", "remove", "--scope", "user", SERVER_NAME]);

    let code: number | null = await runClaude(["mcp", "add", "--scope", "user", SERVER_NAME, "--",
                                               toForwardSlashes(runtimePath), toForwardSlashes(getServerScript())]);

    return code == 0;
}

export async function removeCliEntry(): Promise<boolean> {
    return (await runClaude(["mcp", "remove", "--scope", "user", SERVER_NAME])) == 0;
}
