// Adds and removes My Claude Usage entries in Claude Code's settings.json, leaving everything else as it was

export const STATUS_LINE_SCRIPT = "mcu-statusline.js";
export const HOOK_SCRIPT = "mcu-hook.js";

const HOOK_TIMEOUT = 10;

// The subagent tool has been called Task and Agent in different Claude Code versions
const SUBAGENT_MATCHER = "Task|Agent";

type JSONObject = Record<string, unknown>;

type HookGroup = {
    matcher?: string;
    hooks: JSONObject[];
};

export type Commands = {
    statusLine: string;
    sessionStart: string;
    stop: string;
    preToolUse: string;
};

export type MergeResult = {
    settings: JSONObject;
    originalStatusLine: JSONObject | null;
};

// A path with spaces needs quotes; forward slashes work in every shell Claude Code uses on Windows
export function buildCommands(runtimePath: string, scriptDir: string): Commands {
    let runtime: string = `"${runtimePath.replace(/\\/g, "/")}"`;
    let dir: string = scriptDir.replace(/\\/g, "/");

    return {
        statusLine: `${runtime} "${dir}/${STATUS_LINE_SCRIPT}"`,
        sessionStart: `${runtime} "${dir}/${HOOK_SCRIPT}" session-start`,
        stop: `${runtime} "${dir}/${HOOK_SCRIPT}" stop`,
        preToolUse: `${runtime} "${dir}/${HOOK_SCRIPT}" pre-tool-use`
    };
}

function getIsOurCommand(value: unknown, script: string): boolean {
    return typeof value === "string" && value.includes(script);
}

function getIsOurGroup(group: unknown): boolean {
    let isOurs: boolean = false;

    if (group != null && typeof group === "object" && Array.isArray((group as HookGroup).hooks)) {
        let hooks: JSONObject[] = (group as HookGroup).hooks;

        for (let i = 0; i < hooks.length; i++) {
            if (getIsOurCommand(hooks[i]!.command, HOOK_SCRIPT)) {
                isOurs = true;
            }
        }
    }

    return isOurs;
}

function copySettings(settings: JSONObject): JSONObject {
    return JSON.parse(JSON.stringify(settings)) as JSONObject;
}

// ********** Removing **********

// Drops our hook groups, and any event or hooks object left empty by that
function removeOurHooks(settings: JSONObject): void {
    let hooks: unknown = settings.hooks;

    if (hooks != null && typeof hooks === "object" && !Array.isArray(hooks)) {
        let hooksObject: JSONObject = hooks as JSONObject;

        for (let event in hooksObject) {
            let groups: unknown = hooksObject[event];

            if (Array.isArray(groups)) {
                let kept: unknown[] = groups.filter((group) => !getIsOurGroup(group));

                if (kept.length > 0) {
                    hooksObject[event] = kept;
                }
                else {
                    delete hooksObject[event];
                }
            }
        }

        if (Object.keys(hooksObject).length == 0) {
            delete settings.hooks;
        }
    }
}

// Puts the user's own status line back, or removes ours when they had none
export function removeOurEntries(current: JSONObject, originalStatusLine: JSONObject | null): JSONObject {
    let settings: JSONObject = copySettings(current);
    let statusLine: unknown = settings.statusLine;
    let isOursActive: boolean = statusLine != null && typeof statusLine === "object"
        && getIsOurCommand((statusLine as JSONObject).command, STATUS_LINE_SCRIPT);

    removeOurHooks(settings);

    if (isOursActive && originalStatusLine != null) {
        settings.statusLine = originalStatusLine;
    }
    else if (isOursActive) {
        delete settings.statusLine;
    }

    return settings;
}

// ********** Adding **********

function addHookGroup(settings: JSONObject, event: string, group: HookGroup): void {
    let hooks: JSONObject = (settings.hooks as JSONObject | undefined) ?? {};
    let groups: unknown[] = [];

    if (Array.isArray(hooks[event])) {
        groups = hooks[event] as unknown[];
    }

    groups.push(group);
    hooks[event] = groups;
    settings.hooks = hooks;
}

// Returns the new settings and the user's own status line (null if they had none, or it was already ours)
export function addOurEntries(current: JSONObject, commands: Commands,
                              previousOriginal: JSONObject | null): MergeResult {
    let settings: JSONObject = copySettings(current);
    let statusLine: unknown = settings.statusLine;
    let originalStatusLine: JSONObject | null = previousOriginal;

    if (statusLine != null && typeof statusLine === "object"
        && !getIsOurCommand((statusLine as JSONObject).command, STATUS_LINE_SCRIPT)) {
        originalStatusLine = statusLine as JSONObject;
    }

    removeOurHooks(settings);
    settings.statusLine = { type: "command", command: commands.statusLine };
    addHookGroup(settings, "SessionStart", {
        hooks: [{ type: "command", command: commands.sessionStart, timeout: HOOK_TIMEOUT }]
    });
    addHookGroup(settings, "Stop", { hooks: [{ type: "command", command: commands.stop, timeout: HOOK_TIMEOUT }] });
    addHookGroup(settings, "PreToolUse", {
        matcher: SUBAGENT_MATCHER,
        hooks: [{ type: "command", command: commands.preToolUse, timeout: HOOK_TIMEOUT }]
    });

    return { settings: settings, originalStatusLine: originalStatusLine };
}
