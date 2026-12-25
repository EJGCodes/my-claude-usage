import path from "node:path";

import { app } from "electron";

import { runClaude } from "@mcu/mcp/install";
import type { ClaudeResult } from "@mcu/mcp/install";

// Adds the app's two mods, Plan Limits Tracker and Context Tracker, to Claude Code or removes them, each on its own,
// with Claude Code's own plugin commands. Claude Code reads them from this app's folder, so updating the app updates
// them too

const MARKETPLACE = "mcu";

export const ModName = {
    Limits: "plan-limits-tracker",
    Context: "context-tracker"
} as const;

const MOD_NAMES: string[] = [ModName.Limits, ModName.Context];

// isFromElsewhere means the person installed the mod themselves, such as from GitHub; the app leaves that copy alone
// rather than adding a second one
export type ModStatus = {
    isAvailable: boolean;
    isInstalled: boolean;
    isCurrent: boolean;
    isFromElsewhere: boolean;
    pluginID: string | null;
};

// Which mods to have after setup applies: each one's name and whether it's wanted
export type ModChoice = {
    name: string;
    isWanted: boolean;
};

type PluginEntry = {
    id?: string;
    enabled?: boolean;
    readFromFolder?: string;
};

// The installed app ships the mods beside its other files; a development run uses the repo's
export function getModDir(appDir: string): string {
    let modDir: string = path.join(appDir, "mod");

    if (!app.isPackaged) {
        modDir = path.join(appDir, "..", "mod");
    }

    return modDir;
}

function getPluginID(name: string): string {
    return `${name}@${MARKETPLACE}`;
}

function readPlugins(output: string): PluginEntry[] {
    let plugins: PluginEntry[] = [];

    try {
        let parsed: unknown = JSON.parse(output);

        if (Array.isArray(parsed)) {
            plugins = parsed as PluginEntry[];
        }
    }
    catch (error) {
        plugins = [];
    }

    return plugins;
}

// Each mod's status, by name, from one look at Claude Code's plugin list
export async function getModStatuses(modDir: string): Promise<Map<string, ModStatus>> {
    let result: ClaudeResult = await runClaude(["plugin", "list", "--json"]);
    let plugins: PluginEntry[] = readPlugins(result.output);
    let statuses: Map<string, ModStatus> = new Map();

    for (let i = 0; i < MOD_NAMES.length; i++) {
        let name: string = MOD_NAMES[i]!;
        let ours: PluginEntry | undefined = plugins.find((entry) => entry.id === getPluginID(name));
        let other: PluginEntry | undefined = plugins.find((entry) => String(entry.id).startsWith(`${name}@`));
        let plugin: PluginEntry | undefined = ours ?? other;
        let folder: string | null = plugin?.readFromFolder ?? null;
        let isFromElsewhere: boolean = ours == null && other != null;
        let isFromThisCopy: boolean = folder != null && path.resolve(folder) == path.resolve(modDir, name);

        // Each mod sits in its own folder inside the app's mod folder; one installed some other way counts as set up
        statuses.set(name, {
            isAvailable: result.code == 0,
            isInstalled: plugin != null,
            isCurrent: plugin?.enabled === true && (isFromThisCopy || isFromElsewhere),
            isFromElsewhere: isFromElsewhere,
            pluginID: plugin?.id ?? null
        });
    }

    return statuses;
}

// Takes out every mod and the app's marketplace, as uninstalling the app does
export async function removeMods(): Promise<void> {
    for (let i = 0; i < MOD_NAMES.length; i++) {
        await runClaude(["plugin", "uninstall", getPluginID(MOD_NAMES[i]!)]);
    }

    await runClaude(["plugin", "marketplace", "remove", MARKETPLACE]);
}

// Leaves each wanted mod installed from this copy of the app, and no other. Anything from another copy is taken out
// first, along with its marketplace
export async function applyModChoices(modDir: string, choices: ModChoice[],
                                      statuses: Map<string, ModStatus>): Promise<boolean> {
    let wanted: string[] = choices.filter((choice) => choice.isWanted).map((choice) => choice.name);
    let isStale: boolean = choices.some((choice) => {
        let status: ModStatus | undefined = statuses.get(choice.name);

        return status?.isInstalled === true && !status.isCurrent && !status.isFromElsewhere;
    });
    let isApplied: boolean = true;

    if (isStale || wanted.length == 0) {
        await removeMods();
    }

    if (wanted.length > 0) {
        await runClaude(["plugin", "marketplace", "add", modDir]);
    }

    for (let i = 0; i < choices.length; i++) {
        let choice: ModChoice = choices[i]!;
        let status: ModStatus | undefined = statuses.get(choice.name);
        let isInstalled: boolean = status?.isInstalled === true && (!isStale || status.isFromElsewhere);

        // Turning off a copy installed some other way takes that copy out
        if (!choice.isWanted && status?.isFromElsewhere === true && status.pluginID != null) {
            await runClaude(["plugin", "uninstall", status.pluginID]);
        }
        else if (choice.isWanted && !isInstalled) {
            let result: ClaudeResult = await runClaude(["plugin", "install", getPluginID(choice.name), "--scope",
                                                        "user"]);
            isApplied = isApplied && result.code == 0;
        }
        else if (!choice.isWanted && isInstalled) {
            await runClaude(["plugin", "uninstall", getPluginID(choice.name)]);
        }
    }

    return isApplied;
}
