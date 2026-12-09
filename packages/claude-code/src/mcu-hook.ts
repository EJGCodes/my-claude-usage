import { postToCore, readInstallState, readStdin } from "./core-client.ts";

// Claude Code hooks: mcu-hook.js session-start | stop | pre-tool-use
// Prints only the JSON Claude Code expects, and nothing at all when the core isn't running. Each call sends the
// ID of the Claude Code process it runs under (process.ppid), so toasts stay quiet while that window is in front

const CORE_TIMEOUT = 2000;

function getSessionID(input: string): string | null {
    let sessionID: string | null = null;

    try {
        let parsed: unknown = JSON.parse(input);

        if (parsed != null && typeof parsed === "object") {
            let value: unknown = (parsed as Record<string, unknown>).session_id;

            if (typeof value === "string" && value.length > 0) {
                sessionID = value;
            }
        }
    }
    catch (error) {
        sessionID = null;
    }

    return sessionID;
}

function getText(value: unknown, key: string): string | null {
    let text: string | null = null;

    if (value != null && typeof value === "object") {
        let field: unknown = (value as Record<string, unknown>)[key];

        if (typeof field === "string" && field.length > 0) {
            text = field;
        }
    }

    return text;
}

function printJSON(value: unknown): void {
    process.stdout.write(JSON.stringify(value));
}

// ********** Events **********

// Gives Claude the current usage as background; it isn't shown to the user
async function onSessionStart(sessionID: string): Promise<void> {
    let hasOtherStatusLine: boolean = readInstallState().originalStatusLine != null;
    let body: string = JSON.stringify({ sessionID: sessionID, hasOtherStatusLine: hasOtherStatusLine,
                                        originPid: process.ppid });
    let context: string | null = getText(await postToCore("/v1/claude-code/session-start", body, CORE_TIMEOUT),
                                         "context");

    if (context != null) {
        printJSON({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } });
    }
}

// Shows the usage line under Claude's reply; a systemMessage goes to the user and costs no tokens
async function onStop(sessionID: string): Promise<void> {
    let body: string = JSON.stringify({ sessionID: sessionID, originPid: process.ppid });
    let message: string | null = getText(await postToCore("/v1/claude-code/stop", body, CORE_TIMEOUT), "message");

    if (message != null) {
        printJSON({ systemMessage: message });
    }
}

// Adds a note for Claude before subagents launch; no permission decision, so nothing is blocked or approved
async function onPreToolUse(sessionID: string): Promise<void> {
    let body: string = JSON.stringify({ sessionID: sessionID, originPid: process.ppid });
    let context: string | null = getText(await postToCore("/v1/claude-code/pre-tool-use", body, CORE_TIMEOUT),
                                         "context");

    if (context != null) {
        printJSON({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: context } });
    }
}

async function runHook(): Promise<void> {
    let event: string | undefined = process.argv[2];
    let sessionID: string | null = getSessionID(readStdin());

    if (sessionID != null) {
        switch (event) {
            case "session-start":
                await onSessionStart(sessionID);
                break;

            case "stop":
                await onStop(sessionID);
                break;

            case "pre-tool-use":
                await onPreToolUse(sessionID);
                break;
        }
    }
}

runHook();
