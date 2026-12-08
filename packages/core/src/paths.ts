import os from "node:os";
import path from "node:path";

const APP_FOLDER_NAME = "My Claude Usage";

// Where the core keeps its database, cache file, & API details; MCU_DATA_DIR overrides it for tests
export function getDefaultDataDir(): string {
    let overrideDir: string | undefined = process.env.MCU_DATA_DIR;
    let home: string = os.homedir();
    let dataDir: string = "";

    if (overrideDir != null && overrideDir.length > 0) {
        dataDir = overrideDir;
    }
    else {
        switch (process.platform) {
            case "win32":
                dataDir = path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), APP_FOLDER_NAME);
                break;

            case "darwin":
                dataDir = path.join(home, "Library", "Application Support", APP_FOLDER_NAME);
                break;

            default:
                let shareDir: string = process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share");
                dataDir = path.join(shareDir, "my-claude-usage");
                break;
        }
    }

    return dataDir;
}

// Claude Code honors CLAUDE_CONFIG_DIR; without it, its files live in ~/.claude
export function getClaudeConfigDir(): string {
    let configDir: string | undefined = process.env.CLAUDE_CONFIG_DIR;

    if (configDir != null && configDir.length > 0) {
        return configDir;
    }

    return path.join(os.homedir(), ".claude");
}

// Claude Code keeps the signed-in account in .claude.json, beside the config folder unless CLAUDE_CONFIG_DIR is set
export function getClaudeAccountFile(): string {
    let configDir: string | undefined = process.env.CLAUDE_CONFIG_DIR;

    if (configDir != null && configDir.length > 0) {
        return path.join(configDir, ".claude.json");
    }

    return path.join(os.homedir(), ".claude.json");
}
