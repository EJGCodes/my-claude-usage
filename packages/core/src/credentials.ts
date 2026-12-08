import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

import { getClaudeAccountFile, getClaudeConfigDir } from "./paths.ts";
import type { Account } from "./types.ts";

// Read-only access to Claude Code's login; the app never refreshes, writes, or copies the token

const KEYCHAIN_SERVICE = "Claude Code-credentials";

export type ClaudeCodeLogin = {
    accessToken: string;
    expiresAt: number | null;
    subscriptionType: string | null;
    rateLimitTier: string | null;
    organizationID: string | null;
};

// ********** Login **********

function readKeychainSecret(): Promise<string | null> {
    return new Promise((resolve) => {
        execFile("security", ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-w"], { timeout: 10000 },
                 (error, stdout) => {
                     if (error == null) {
                         resolve(stdout.trim());
                     }
                     else {
                         resolve(null);
                     }
                 });
    });
}

async function readCredentialsText(): Promise<string | null> {
    let text: string | null = null;

    // The first Keychain read shows a macOS permission prompt; the file is the fallback on every platform
    if (process.platform == "darwin") {
        text = await readKeychainSecret();
    }

    if (text == null) {
        try {
            text = await fs.readFile(path.join(getClaudeConfigDir(), ".credentials.json"), "utf8");
        }
        catch (error) {
            text = null;
        }
    }

    return text;
}

function getString(value: unknown): string | null {
    let text: string | null = null;

    if (typeof value === "string" && value.length > 0) {
        text = value;
    }

    return text;
}

function parseLogin(text: string): ClaudeCodeLogin | null {
    let login: ClaudeCodeLogin | null = null;

    try {
        let parsed: unknown = JSON.parse(text);

        if (parsed != null && typeof parsed === "object" && "claudeAiOauth" in parsed) {
            let oauth: Record<string, unknown> = parsed.claudeAiOauth as Record<string, unknown>;
            let token: string | null = getString(oauth.accessToken);
            let organizationID: unknown = (parsed as Record<string, unknown>).organizationUuid;

            // A signed-out login keeps the file but empties the token
            if (token != null) {
                let expiresAt: number | null = null;

                if (typeof oauth.expiresAt === "number" && oauth.expiresAt > 0) {
                    expiresAt = oauth.expiresAt;
                }

                login = {
                    accessToken: token,
                    expiresAt: expiresAt,
                    subscriptionType: getString(oauth.subscriptionType),
                    rateLimitTier: getString(oauth.rateLimitTier),
                    organizationID: getString(organizationID)
                };
            }
        }
    }
    catch (error) {
        login = null;
    }

    return login;
}

// Returns null when Claude Code isn't signed in on this computer
export async function readClaudeCodeLogin(): Promise<ClaudeCodeLogin | null> {
    let text: string | null = await readCredentialsText();
    let login: ClaudeCodeLogin | null = null;

    if (text != null) {
        login = parseLogin(text);
    }

    return login;
}

export function getIsLoginExpired(login: ClaudeCodeLogin, now: number): boolean {
    return login.expiresAt != null && login.expiresAt <= now;
}

// ********** Account **********

// Reads who Claude Code is signed in as, so readings land on the right account
export async function readClaudeCodeAccount(login: ClaudeCodeLogin | null): Promise<Account | null> {
    let account: Account | null = null;

    try {
        let parsed: unknown = JSON.parse(await fs.readFile(getClaudeAccountFile(), "utf8"));

        if (parsed != null && typeof parsed === "object" && "oauthAccount" in parsed) {
            let oauthAccount: Record<string, unknown> = parsed.oauthAccount as Record<string, unknown>;
            let accountID: string | null = getString(oauthAccount.accountUuid);

            if (accountID != null) {
                account = {
                    accountID: accountID,
                    email: getString(oauthAccount.emailAddress),
                    plan: login?.subscriptionType ?? null,
                    rateLimitTier: login?.rateLimitTier ?? null,
                    organizationID: getString(oauthAccount.organizationUuid),
                    organizationName: getString(oauthAccount.organizationName)
                };
            }
        }
    }
    catch (error) {
        account = null;
    }

    return account;
}
