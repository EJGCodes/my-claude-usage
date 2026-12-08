import fs from "node:fs";
import path from "node:path";

import { getDefaultDataDir } from "@mcu/core/paths";

// Talks to the core's local API; every call fails quietly, so a stopped core never breaks Claude Code

const INSTALL_STATE_FILE = "claude-code.json";

type APIDetails = {
    port: number;
    token: string;
};

// What setup changed, so turning the integration off can put it back
export type InstallState = {
    originalStatusLine: Record<string, unknown> | null;
};

function readJSONFile(filePath: string): unknown {
    let value: unknown = null;

    try {
        value = JSON.parse(fs.readFileSync(filePath, "utf8"));
    }
    catch (error) {
        value = null;
    }

    return value;
}

function readAPIDetails(): APIDetails | null {
    let value: unknown = readJSONFile(path.join(getDefaultDataDir(), "api.json"));
    let details: APIDetails | null = null;

    if (value != null && typeof value === "object") {
        let record: Record<string, unknown> = value as Record<string, unknown>;

        if (typeof record.port === "number" && typeof record.token === "string") {
            details = { port: record.port, token: record.token };
        }
    }

    return details;
}

export async function postToCore(route: string, body: string, timeout: number): Promise<unknown> {
    let details: APIDetails | null = readAPIDetails();
    let result: unknown = null;

    if (details != null) {
        try {
            let response: Response = await fetch(`http://127.0.0.1:${details.port}${route}`, {
                method: "POST",
                headers: { "Authorization": `Bearer ${details.token}`, "Content-Type": "application/json" },
                body: body,
                signal: AbortSignal.timeout(timeout)
            });

            if (response.ok) {
                result = await response.json();
            }
        }
        catch (error) {
            result = null;
        }
    }

    return result;
}

// ********** Install State **********

export function getInstallStatePath(): string {
    return path.join(getDefaultDataDir(), INSTALL_STATE_FILE);
}

export function readInstallState(): InstallState {
    let value: unknown = readJSONFile(getInstallStatePath());
    let state: InstallState = { originalStatusLine: null };

    if (value != null && typeof value === "object") {
        let original: unknown = (value as Record<string, unknown>).originalStatusLine;

        if (original != null && typeof original === "object") {
            state.originalStatusLine = original as Record<string, unknown>;
        }
    }

    return state;
}

export function readStdin(): string {
    let input: string = "";

    try {
        input = fs.readFileSync(0, "utf8");
    }
    catch (error) {
        input = "";
    }

    return input;
}
