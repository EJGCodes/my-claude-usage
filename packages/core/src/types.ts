// ********** Constants **********

export const LimitKind = {
    Session: "session",
    WeeklyAll: "weekly_all",
    WeeklyScoped: "weekly_scoped"
} as const;

export const UsageSource = {
    OAuth: "oauth",
    StatusLine: "statusline",
    WebSignIn: "web"
} as const;

export const StaleReason = {
    None: "none",
    Old: "old",
    LoginExpired: "loginExpired",
    NoLogin: "noLogin",
    RateLimited: "rateLimited",
    FormatChanged: "formatChanged",
    Offline: "offline"
} as const;

export type UsageSourceValue = (typeof UsageSource)[keyof typeof UsageSource];
export type StaleReasonValue = (typeof StaleReason)[keyof typeof StaleReason];

// ********** Readings **********

// One plan limit at one moment; key is stable across readings, such as "session" or "weekly_scoped:fable"
export type LimitReading = {
    key: string;
    kind: string;
    group: string | null;
    label: string;
    percent: number;
    resetsAt: number | null;
    scopeModel: string | null;
    isActive: boolean;
    // Past 100% while Claude Code wraps up a response, shown as 100%; absent in readings saved before it existed
    isWrappingUp?: boolean;
};

// Server split of the weekly usage by surface (Claude Code, Chats, Cowork, & Other)
export type SurfaceShare = {
    key: string;
    displayName: string;
    percent: number;
    percentOfLimit: number;
};

export type Credits = {
    isEnabled: boolean;
    usedCredits: number | null;
    monthlyLimit: number | null;
    currency: string | null;
};

export type UsageReading = {
    takenAt: number;
    source: UsageSourceValue;
    limits: LimitReading[];
    surfaces: SurfaceShare[] | null;
    surfacesAsOf: number | null;
    credits: Credits | null;
};

// ********** Accounts **********

export type Account = {
    accountID: string;
    email: string | null;
    plan: string | null;
    rateLimitTier: string | null;
    organizationID: string | null;
    organizationName: string | null;
};

// ********** Client View **********

// What the local API serves and the cache file holds; times are ISO strings so any client can read them
export type LimitView = {
    key: string;
    kind: string;
    label: string;
    percent: number;
    resetsAt: string | null;
    isActive: boolean;
    isWrappingUp: boolean;
};

export type UsageView = {
    version: number;
    accountID: string | null;
    email: string | null;
    plan: string | null;
    source: UsageSourceValue | null;
    updatedAt: string | null;
    lastCheckAt: string | null;
    isStale: boolean;
    staleReason: StaleReasonValue;
    limits: LimitView[];
    surfaces: SurfaceShare[] | null;
    credits: Credits | null;
};
