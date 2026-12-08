import type { AlertSettings } from "./alert-rules.ts";

// Settings from section 13 of the plan; usage and context tracking are always on, so they aren't here
export type Settings = {
    isClaudeCodeLineEnabled: boolean;
    isDesktopChatLineEnabled: boolean;
    isDesktopChatAutoCheckEnabled: boolean;
    isFableShown: boolean;
    isLine40Enabled: boolean;
    isLine60Enabled: boolean;
    jumpSize: number;
    isEveryMessageEnabled: boolean;
    headsUpLevels: number[];
    isQuickNoteEnabled: boolean;
    quickNoteSize: number;
    isTrayToastEnabled: boolean;
    toastLevels: number[];
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    isPaceAlertEnabled: boolean;
    paceLeadSession: number;
    paceLeadWeekly: number;
    isPhonePushEnabled: boolean;
    ntfyTopic: string | null;
    isModEnabled: boolean;
    isTouchBarMiniEnabled: boolean;
    isSubagentWarningEnabled: boolean;
    isStatusLineShown: boolean | null;
    isCreditsLineEnabled: boolean | null;
    isStartAtLoginEnabled: boolean;
    isUpdateCheckEnabled: boolean;
    dataSource: string;
};

export const DataSource = {
    ClaudeCodeFirst: "claudeCodeFirst",
    SignInOnly: "signInOnly"
} as const;

// Null means "decide from what's found": an existing status line, or whether credits are on
export const DEFAULT_SETTINGS: Settings = {
    isClaudeCodeLineEnabled: true,
    isDesktopChatLineEnabled: true,
    isDesktopChatAutoCheckEnabled: true,
    isFableShown: true,
    isLine40Enabled: true,
    isLine60Enabled: true,
    jumpSize: 15,
    isEveryMessageEnabled: true,
    headsUpLevels: [75, 90],
    isQuickNoteEnabled: true,
    quickNoteSize: 20,
    isTrayToastEnabled: true,
    toastLevels: [75, 90],
    quietHoursStart: "23:00",
    quietHoursEnd: "08:00",
    isPaceAlertEnabled: true,
    paceLeadSession: 30 * 60 * 1000,
    paceLeadWeekly: 12 * 60 * 60 * 1000,
    isPhonePushEnabled: false,
    ntfyTopic: null,
    isModEnabled: true,
    isTouchBarMiniEnabled: false,
    isSubagentWarningEnabled: true,
    isStatusLineShown: null,
    isCreditsLineEnabled: null,
    isStartAtLoginEnabled: true,
    isUpdateCheckEnabled: true,
    dataSource: DataSource.ClaudeCodeFirst
};

export function getAlertSettings(settings: Settings): AlertSettings {
    return {
        isLine40Enabled: settings.isLine40Enabled,
        isLine60Enabled: settings.isLine60Enabled,
        headsUpLevels: settings.headsUpLevels,
        jumpSize: settings.jumpSize,
        isEveryMessageEnabled: settings.isEveryMessageEnabled,
        isQuickNoteEnabled: settings.isQuickNoteEnabled,
        quickNoteSize: settings.quickNoteSize
    };
}

// Keep stored values only when their type matches the default, so a bad file can't break the app
export function mergeSettings(stored: Record<string, unknown>): Settings {
    let merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };

    for (let key in DEFAULT_SETTINGS) {
        let defaultValue: unknown = (DEFAULT_SETTINGS as Record<string, unknown>)[key];
        let value: unknown = stored[key];
        let isSameType: boolean = value !== undefined
            && (typeof value === typeof defaultValue || defaultValue === null || value === null)
            && Array.isArray(value) === Array.isArray(defaultValue);

        if (isSameType) {
            merged[key] = value;
        }
    }

    return merged as Settings;
}
