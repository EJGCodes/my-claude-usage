import { BrowserWindow, session } from "electron";
import type { Session } from "electron";

import { FetchOutcome, readUsageResponse, UsageSource } from "@mcu/core";
import type { Account, FetchResult, WebFetchResult, WebUsageSource } from "@mcu/core";

import { applyTaskbarIcon, getAppIconPath } from "./app-identity.ts";

const CLAUDE_URL = "https://claude.ai";
const LOGIN_URL = "https://claude.ai/login";
const ORGANIZATIONS_URL = "https://claude.ai/api/organizations";
const PARTITION = "persist:claude-ai";
const SIGN_IN_CHECK_INTERVAL = 3000;
const BLOCKED_PROVIDER_HOSTS: string[] = ["accounts.google.com", "appleid.apple.com"];

export const SignInResult = {
    SignedIn: "signedIn",
    Closed: "closed",
    ProviderBlocked: "providerBlocked"
} as const;

export type SignInResultValue = (typeof SignInResult)[keyof typeof SignInResult];

type Organization = {
    uuid: string;
    name: string | null;
};

// The claude.ai sign-in lives in its own Electron session; requests go through it because Cloudflare ties its
// clearance cookie to the browser's network stack, and the cookies never leave that session
export class WebSignIn implements WebUsageSource {
    private webSession: Session = session.fromPartition(PARTITION);
    private organization: Organization | null = null;
    private isSignedIn: boolean = false;

    public getIsSignedIn(): boolean {
        return this.isSignedIn;
    }

    // ********** Organizations **********

    private parseOrganizations(body: unknown): Organization[] {
        let organizations: Organization[] = [];

        if (Array.isArray(body)) {
            for (let i = 0; i < body.length; i++) {
                let entry: unknown = body[i];

                if (entry != null && typeof entry === "object" && typeof (entry as Organization).uuid === "string") {
                    let name: unknown = (entry as Record<string, unknown>).name;
                    let organizationName: string | null = null;

                    if (typeof name === "string") {
                        organizationName = name;
                    }

                    organizations.push({ uuid: (entry as Organization).uuid, name: organizationName });
                }
            }
        }

        return organizations;
    }

    // claude.ai names the organization the user last worked in with the lastActiveOrg cookie
    private async getLastActiveOrganizationID(): Promise<string | null> {
        let cookies: Electron.Cookie[] = await this.webSession.cookies.get({ url: CLAUDE_URL, name: "lastActiveOrg" });
        let organizationID: string | null = null;

        if (cookies.length > 0 && cookies[0]!.value.length > 0) {
            organizationID = cookies[0]!.value;
        }

        return organizationID;
    }

    private async chooseOrganization(organizations: Organization[]): Promise<Organization | null> {
        let lastActiveID: string | null = await this.getLastActiveOrganizationID();
        let chosen: Organization | null = organizations[0] ?? null;

        for (let i = 0; i < organizations.length; i++) {
            if (organizations[i]!.uuid == lastActiveID) {
                chosen = organizations[i]!;
            }
        }

        return chosen;
    }

    // Returns true when the session is signed in; also picks the organization to read usage for
    public async tryRefreshSignIn(): Promise<boolean> {
        let organizations: Organization[] = [];

        try {
            let response: Response = await this.webSession.fetch(ORGANIZATIONS_URL, { credentials: "include" });

            if (response.ok) {
                organizations = this.parseOrganizations(await response.json());
            }
        }
        catch (error) {
            organizations = [];
        }

        this.organization = await this.chooseOrganization(organizations);
        this.isSignedIn = this.organization != null;
        return this.isSignedIn;
    }

    // ********** Usage **********

    private getAccount(): Account | null {
        let account: Account | null = null;

        if (this.organization != null) {
            account = {
                accountID: `web:${this.organization.uuid}`,
                email: null,
                plan: null,
                rateLimitTier: null,
                organizationID: this.organization.uuid,
                organizationName: this.organization.name
            };
        }

        return account;
    }

    public async fetchUsage(debugDir: string): Promise<WebFetchResult> {
        let result: FetchResult = {
            outcome: FetchOutcome.NetworkError,
            reading: null,
            status: null,
            retryAfter: null
        };

        if (this.organization != null) {
            let takenAt: number = Date.now();
            let usageURL: string = `${ORGANIZATIONS_URL}/${this.organization.uuid}/usage`;

            try {
                let response: Response = await this.webSession.fetch(usageURL, { credentials: "include" });

                result = await readUsageResponse({
                    status: response.status,
                    body: await response.text(),
                    retryAfter: response.headers.get("retry-after"),
                    takenAt: takenAt,
                    source: UsageSource.WebSignIn,
                    debugDir: debugDir
                });
            }
            catch (error) {
                console.warn(`WebSignIn: Usage request failed: ${(error as Error).message}`);
            }

            // A signed-out session answers 401 or 403; show the sign-in again from the tray
            if (result.outcome == FetchOutcome.Unauthorized) {
                this.isSignedIn = false;
            }
        }

        return { result: result, account: this.getAccount() };
    }

    // ********** Sign-In Window **********

    private signInWindow: BrowserWindow | null = null;
    private result: SignInResultValue = SignInResult.Closed;

    // Google and Apple refuse sign-in inside an app's window, so those clicks close it and send the user back to the
    // choice screen, where they can sign in through Claude Code in their browser instead
    private getIsBlockedProvider(url: string): boolean {
        let host: string = "";

        try {
            host = new URL(url).hostname;
        }
        catch (error) {
            host = "";
        }

        return BLOCKED_PROVIDER_HOSTS.includes(host);
    }

    private stopForProvider(window: BrowserWindow): void {
        this.result = SignInResult.ProviderBlocked;
        window.close();
    }

    // Other popups may open when they're secure pages, in the same session
    private getPopupAction(window: BrowserWindow, url: string): { action: "allow" | "deny" } {
        let action: "allow" | "deny" = "deny";

        if (this.getIsBlockedProvider(url)) {
            this.stopForProvider(window);
        }
        else if (url.startsWith("https://")) {
            action = "allow";
        }

        return { action: action };
    }

    // Resolves when the window closes: signed in, closed by the user, or stopped at a Google or Apple button
    public openSignInWindow(): Promise<SignInResultValue> {
        return new Promise((resolve) => {
            if (this.signInWindow != null) {
                this.signInWindow.focus();
                resolve(SignInResult.Closed);
            }
            else {
                let window: BrowserWindow = new BrowserWindow({
                    width: 520,
                    height: 760,
                    title: "Sign in to Claude for My Claude Usage",
                    autoHideMenuBar: true,
                    icon: getAppIconPath(),
                    webPreferences: {
                        session: this.webSession,
                        contextIsolation: true,
                        sandbox: true,
                        nodeIntegration: false
                    }
                });
                let checkTimer: NodeJS.Timeout = setInterval(async () => {
                    if (this.result == SignInResult.Closed && await this.tryRefreshSignIn()) {
                        this.result = SignInResult.SignedIn;
                        window.close();
                    }
                }, SIGN_IN_CHECK_INTERVAL);

                this.result = SignInResult.Closed;
                this.signInWindow = window;
                applyTaskbarIcon(window);
                window.webContents.setWindowOpenHandler((details) => this.getPopupAction(window, details.url));
                window.on("page-title-updated", (event) => event.preventDefault());

                window.webContents.on("will-navigate", (event, url) => {
                    if (this.getIsBlockedProvider(url)) {
                        event.preventDefault();
                        this.stopForProvider(window);
                    }
                });

                window.on("closed", () => {
                    clearInterval(checkTimer);
                    this.signInWindow = null;
                    resolve(this.result);
                });

                window.loadURL(LOGIN_URL);
            }
        });
    }

    // Removes the claude.ai sign-in from this app only; the user's browser is untouched
    public async signOut(): Promise<void> {
        await this.webSession.clearStorageData();
        this.organization = null;
        this.isSignedIn = false;
    }
}
