import fs from "node:fs/promises";
import path from "node:path";

import { UsageSource } from "./types.ts";
import type { UsageReading, UsageSourceValue } from "./types.ts";
import { tryParseOAuthUsage } from "./usage-schema.ts";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const OAUTH_BETA = "oauth-2025-04-20";
const USER_AGENT = "my-claude-usage/0.1.0";
const REQUEST_TIMEOUT = 20000;
const DEBUG_FILES_KEPT = 5;

export const FetchOutcome = {
    Ok: "ok",
    RateLimited: "rateLimited",
    Unauthorized: "unauthorized",
    FormatChanged: "formatChanged",
    HTTPError: "httpError",
    NetworkError: "networkError"
} as const;

export type FetchOutcomeValue = (typeof FetchOutcome)[keyof typeof FetchOutcome];

export type FetchResult = {
    outcome: FetchOutcomeValue;
    reading: UsageReading | null;
    status: number | null;
    retryAfter: number | null;
};

// Keep only the newest few debug files so a broken format can't fill the disk
async function pruneDebugFiles(debugDir: string): Promise<void> {
    try {
        let names: string[] = (await fs.readdir(debugDir)).filter((name) => name.startsWith("usage-")).sort();

        for (let i = 0; i < names.length - DEBUG_FILES_KEPT; i++) {
            await fs.rm(path.join(debugDir, names[i]!), { force: true });
        }
    }
    catch (error) {
        console.warn(`UsageClient: Couldn't prune debug files: ${(error as Error).message}`);
    }
}

// Save a response that no longer matches the schema, so the format change can be studied
async function saveDebugResponse(debugDir: string, body: string, takenAt: number): Promise<void> {
    try {
        let stamp: string = new Date(takenAt).toISOString().replace(/[:.]/g, "-");
        await fs.mkdir(debugDir, { recursive: true });
        await fs.writeFile(path.join(debugDir, `usage-${stamp}.json`), body);
        await pruneDebugFiles(debugDir);
    }
    catch (error) {
        console.warn(`UsageClient: Couldn't save debug response: ${(error as Error).message}`);
    }
}

// Seconds from a Retry-After header, which may hold seconds or an HTTP date
function parseRetryAfter(header: string | null, now: number): number | null {
    let seconds: number | null = null;

    if (header != null) {
        let asNumber: number = Number(header);

        if (Number.isFinite(asNumber)) {
            seconds = asNumber;
        }
        else {
            let asDate: number = Date.parse(header);

            if (!Number.isNaN(asDate)) {
                seconds = Math.max(Math.round((asDate - now) / 1000), 0);
            }
        }
    }

    return seconds;
}

function interpretResponse(status: number, body: string, takenAt: number, source: UsageSourceValue): FetchResult {
    let result: FetchResult = { outcome: FetchOutcome.HTTPError, reading: null, status: status, retryAfter: null };

    if (status == 200) {
        let parsed: unknown = null;

        try {
            parsed = JSON.parse(body);
        }
        catch (error) {
            parsed = null;
        }

        result.reading = tryParseOAuthUsage(parsed, takenAt, source);

        if (result.reading != null) {
            result.outcome = FetchOutcome.Ok;
        }
        else {
            result.outcome = FetchOutcome.FormatChanged;
        }
    }
    else if (status == 429) {
        result.outcome = FetchOutcome.RateLimited;
    }
    else if (status == 401 || status == 403) {
        result.outcome = FetchOutcome.Unauthorized;
    }

    return result;
}

export type UsageResponse = {
    status: number;
    body: string;
    retryAfter: string | null;
    takenAt: number;
    source: UsageSourceValue;
    debugDir: string;
};

// Shared by the OAuth endpoint and the claude.ai sign-in, which returns the same shape
export async function readUsageResponse(response: UsageResponse): Promise<FetchResult> {
    let result: FetchResult = interpretResponse(response.status, response.body, response.takenAt, response.source);
    result.retryAfter = parseRetryAfter(response.retryAfter, response.takenAt);

    if (result.outcome == FetchOutcome.FormatChanged) {
        console.warn("UsageClient: Usage response format changed; saved it to the debug folder");
        await saveDebugResponse(response.debugDir, response.body, response.takenAt);
    }

    return result;
}

export async function fetchOAuthUsage(accessToken: string, debugDir: string): Promise<FetchResult> {
    let takenAt: number = Date.now();
    let response: Response | null = null;
    let body: string = "";

    try {
        response = await fetch(USAGE_URL, {
            headers: {
                "Authorization": `Bearer ${accessToken}`,
                "anthropic-beta": OAUTH_BETA,
                "User-Agent": USER_AGENT
            },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT)
        });
        body = await response.text();
    }
    catch (error) {
        response = null;
    }

    if (response != null) {
        return await readUsageResponse({
            status: response.status,
            body: body,
            retryAfter: response.headers.get("retry-after"),
            takenAt: takenAt,
            source: UsageSource.OAuth,
            debugDir: debugDir
        });
    }

    return { outcome: FetchOutcome.NetworkError, reading: null, status: null, retryAfter: null };
}
