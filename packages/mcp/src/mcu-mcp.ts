import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { callCore } from "@mcu/core/client";

import { getInstructions, getIsDesktopChat, getUsageDescription, PATTERNS_DESCRIPTION } from "./instructions.ts";

// The My Claude Usage MCP server: a small stdio program that asks the running core for usage

const CORE_TIMEOUT = 3000;
const SERVER_VERSION = "0.1.0";

const NOT_RUNNING = "My Claude Usage isn't running on this computer, so usage numbers aren't available. Don't "
    + "guess them; tell the user to open My Claude Usage.";

const NO_USAGE_YET = "My Claude Usage is running but has no usage numbers yet. Don't guess them; tell the user to "
    + "check that they're signed in, through Claude Code or the My Claude Usage tray menu.";

const ROUTINE_OFF_REPLY = {
    shouldShowLine: false,
    note: "The user turned off automatic usage checks; call this only when they ask about usage."
};

// Read once at start so the instructions match the setting; the tool description follows later changes
async function readAutoCheckSetting(): Promise<boolean> {
    let settings: unknown = await callCore("GET", "/v1/settings", null, CORE_TIMEOUT);
    let isAutoCheck: boolean = true;

    if (settings != null && typeof settings === "object") {
        isAutoCheck = (settings as Record<string, unknown>).isDesktopChatAutoCheckEnabled !== false;
    }

    return isAutoCheck;
}

let isAutoCheck: boolean = await readAutoCheckSetting();
let server: McpServer = new McpServer({ name: "my-claude-usage", version: SERVER_VERSION },
                                      { instructions: getInstructions(isAutoCheck) });
let usageTool: RegisteredTool | null = null;

function textResult(value: unknown): CallToolResult {
    return { content: [{ type: "text", text: JSON.stringify(value) }] };
}

function errorResult(message: string): CallToolResult {
    return { content: [{ type: "text", text: message }], isError: true };
}

function getField(value: unknown, key: string): unknown {
    let field: unknown = null;

    if (value != null && typeof value === "object") {
        field = (value as Record<string, unknown>)[key] ?? null;
    }

    return field;
}

// ********** Usage **********

// The routine check after each Desktop chat reply gets a tiny answer unless a line is due, so it costs little
function getRoutineReply(usage: Record<string, unknown>): Record<string, unknown> {
    let reply: Record<string, unknown> = { shouldShowLine: false };

    if (usage.shouldShowLine === true) {
        reply = usage;
    }

    return reply;
}

// When the setting changes, the new description tells Claude whether to keep checking after every response
function followAutoCheckSetting(response: unknown): void {
    let isEnabled: boolean = getField(response, "isAutoCheckEnabled") !== false;

    if (isEnabled != isAutoCheck && usageTool != null) {
        isAutoCheck = isEnabled;
        usageTool.update({ description: getUsageDescription(isAutoCheck) });
    }
}

// Only Desktop chat takes the line; in Claude Code the Stop hook already shows it
async function getUsage(account: string | undefined, isUserAsking: boolean): Promise<CallToolResult> {
    let isDesktopChat: boolean = getIsDesktopChat(server.server.getClientVersion()?.name ?? null);
    // originPid is the Claude app or terminal running this server, so toasts stay quiet while it's in front
    let body: string = JSON.stringify({
        isTakingLine: isDesktopChat,
        isRoutine: !isUserAsking,
        originPid: process.ppid
    });
    let response: unknown = await callCore("POST", "/v1/chat/usage", body, CORE_TIMEOUT);
    let usage: unknown = getField(response, "usage");

    followAutoCheckSetting(response);

    if (usage != null) {
        let reply: Record<string, unknown> = { ...(usage as Record<string, unknown>) };

        if (isDesktopChat && !isUserAsking && !isAutoCheck) {
            reply = ROUTINE_OFF_REPLY;
        }
        else if (isDesktopChat && !isUserAsking) {
            reply = getRoutineReply(reply);
        }
        else if (!isDesktopChat) {
            reply.note = "Claude Code shows its own usage line; use these numbers only to answer the user.";
        }

        if (account != null && account != "all") {
            reply.accountNote = "This version tracks one account, the active one; these numbers are for it.";
        }

        return textResult(reply);
    }
    else if (response != null) {
        return errorResult(NO_USAGE_YET);
    }

    return errorResult(NOT_RUNNING);
}

usageTool = server.registerTool("mcu_get_usage", {
    title: "Get Claude usage",
    description: getUsageDescription(isAutoCheck),
    inputSchema: {
        isUserAsking: z.boolean().optional().describe("True when answering the user's question about usage"),
        account: z.string().max(200).optional().describe("Leave out for the active account")
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
}, async (args) => getUsage(args.account, args.isUserAsking === true));

// ********** Patterns **********

async function getPatterns(): Promise<CallToolResult> {
    let patterns: unknown = getField(await callCore("GET", "/v1/patterns", null, CORE_TIMEOUT), "patterns");

    if (patterns != null) {
        return textResult({
            patterns: patterns,
            note: "averageUse is percentage points of the limit used, on average, in that hour or on that weekday. "
                + "peaksPerWindow is the highest each limit reached in each window, oldest first. Based on "
                + "readings from the last 90 days while My Claude Usage was running."
        });
    }

    return errorResult(NOT_RUNNING);
}

server.registerTool("mcu_get_usage_patterns", {
    title: "Get Claude usage habits",
    description: PATTERNS_DESCRIPTION,
    annotations: { readOnlyHint: true, openWorldHint: false }
}, async () => getPatterns());

await server.connect(new StdioServerTransport());
