import type { Account } from "./types.ts";
import type { FetchResult } from "./usage-client.ts";

// The claude.ai sign-in, supplied by the tray app; the core never sees its cookies
export type WebFetchResult = {
    result: FetchResult;
    account: Account | null;
};

export type WebUsageSource = {
    getIsSignedIn(): boolean;
    fetchUsage(debugDir: string): Promise<WebFetchResult>;
};
