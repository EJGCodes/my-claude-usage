import fs from "node:fs";
import path from "node:path";

import { getDefaultDataDir } from "./paths.ts";

// For hooks, the status line, & the MCP server: calls the running core's local API and fails quietly when it's
// not running. Imports nothing heavy, so these short-lived programs start fast

type APIDetails = {
    port: number;
    token: string;
};

export function readJSONFile(filePath: string): unknown {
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

// Returns the parsed reply, or null when the core is down, slow, or refuses
export async function callCore(method: string, route: string, body: string | null, timeout: number): Promise<unknown> {
    let details: APIDetails | null = readAPIDetails();
    let result: unknown = null;

    if (details != null) {
        try {
            let response: Response = await fetch(`http://127.0.0.1:${details.port}${route}`, {
                method: method,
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
