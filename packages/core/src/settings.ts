import type { AlertSettings } from "./alert-rules.ts";

// A level the user can change and switch off, such as "a line at 40%"
export type LevelSlot = {
    level: number;
    isEnabled: boolean;
};

// Where the usage panel was dragged to, in screen pixels
export type PanelPosition = {
    x: number;
    y: number;
};

// Settings from section 13 of the plan; usage and context tracking are always on, so they aren't here.
// Every level is a setting with a default, so nothing the user sees is fixed
export type Settings = {
    isClaudeCodeLineEnabled: boolean;
    isDesktopChatLineEnabled: boolean;
    isDesktopChatAutoCheckEnabled: boolean;
    isFableShown: boolean;
    lineSlots: LevelSlot[];
    headsUpSlots: LevelSlot[];
    isEveryMessageEnabled: boolean;
    everyMessageLevel: number;
    isJumpLineEnabled: boolean;
    jumpSize: number;
    jumpFloor: number;
    isQuickNoteEnabled: boolean;
    quickNoteSize: number;
    isTrayToastEnabled: boolean;
    toastSlots: LevelSlot[];
    subagentWarningLevel: number;
    menuWeeklySwitchLevel: number;
    pausedUntil: number | null;
    menuLimitKey: string | null;
    isAppSplitShown: boolean;
    theme: string;
    setupCompletedAt: number | null;
    setupAppPath: string | null;
    historyRepairedAt: number | null;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    isPaceAlertEnabled: boolean;
    paceLeadSession: number;
    paceLeadWeekly: number;
    isPhonePushEnabled: boolean;
    ntfyTopic: string | null;
    isModEnabled: boolean;
    isModFull: boolean;
    isModContextShown: boolean;
    modShowLevel: number;
    modWarnLevel: number;
    modUrgentLevel: number;
    isTouchBarMiniEnabled: boolean;
    isSubagentWarningEnabled: boolean;
    isStatusLineShown: boolean | null;
    isCreditsLineEnabled: boolean | null;
    isStartAtLoginEnabled: boolean;
    isUpdateCheckEnabled: boolean;
    // A global shortcut for Copy usage, such as "CommandOrControl+Shift+U"; null for none
    copyUsageShortcut: string | null;
    // A pinned usage panel stays open where it was put, above other windows while isPanelOnTop. Pinning lasts until
    // the app quits; the panel's position is kept across restarts
    isPanelPinned: boolean;
    isPanelOnTop: boolean;
    panelPosition: PanelPosition | null;
    // The usage panel's width, set by dragging its sides; its height always follows what it shows
    panelWidth: number;
    // How small and large the panel can get, the widths the user saved as presets, and whether its edges resize it
    panelMinWidth: number;
    panelMaxWidth: number;
    panelPresets: number[];
    isPanelSizeLocked: boolean;
    // A Mac's menu bar icon in the mascot's own orange, instead of white or black like the others there
    isMacIconColored: boolean;
    isLoginRenewalEnabled: boolean;
    dataSource: string;
};

const MIN_LEAD = 60 * 1000;
const MAX_LEAD = 7 * 24 * 60 * 60 * 1000;

// Long enough for any key combination Electron accepts
const MAX_SHORTCUT = 60;

// How narrow and wide the usage panel can be dragged, in pixels
export const MIN_PANEL_WIDTH = 272;
export const MAX_PANEL_WIDTH = 680;
const MAX_PANEL_PRESETS = 6;

export const DataSource = {
    ClaudeCodeFirst: "claudeCodeFirst",
    SignInOnly: "signInOnly"
} as const;

// Null means "decide from what's found": an existing status line, whether credits are on, or (for menuLimitKey)
// whichever limit is most used
export const DEFAULT_SETTINGS: Settings = {
    isClaudeCodeLineEnabled: true,
    isDesktopChatLineEnabled: true,
    isDesktopChatAutoCheckEnabled: true,
    isFableShown: true,
    lineSlots: [{ level: 40, isEnabled: true }, { level: 60, isEnabled: true }],
    headsUpSlots: [{ level: 75, isEnabled: true }, { level: 90, isEnabled: true }],
    isEveryMessageEnabled: true,
    everyMessageLevel: 90,
    isJumpLineEnabled: true,
    jumpSize: 15,
    jumpFloor: 60,
    isQuickNoteEnabled: true,
    quickNoteSize: 20,
    isTrayToastEnabled: true,
    toastSlots: [{ level: 50, isEnabled: false }, { level: 75, isEnabled: true }, { level: 90, isEnabled: true }],
    subagentWarningLevel: 75,
    menuWeeklySwitchLevel: 90,
    pausedUntil: null,
    menuLimitKey: null,
    isAppSplitShown: true,
    theme: "light",
    setupCompletedAt: null,
    setupAppPath: null,
    historyRepairedAt: null,
    quietHoursStart: "23:00",
    quietHoursEnd: "08:00",
    isPaceAlertEnabled: true,
    paceLeadSession: 30 * 60 * 1000,
    paceLeadWeekly: 12 * 60 * 60 * 1000,
    isPhonePushEnabled: false,
    ntfyTopic: null,
    isModEnabled: true,
    isModFull: false,
    isModContextShown: true,
    modShowLevel: 0,
    modWarnLevel: 75,
    modUrgentLevel: 90,
    isTouchBarMiniEnabled: false,
    isSubagentWarningEnabled: true,
    isStatusLineShown: null,
    isCreditsLineEnabled: null,
    isStartAtLoginEnabled: true,
    isUpdateCheckEnabled: true,
    copyUsageShortcut: null,
    isPanelPinned: false,
    isPanelOnTop: true,
    panelPosition: null,
    panelWidth: 340,
    panelMinWidth: MIN_PANEL_WIDTH,
    panelMaxWidth: MAX_PANEL_WIDTH,
    panelPresets: [],
    isPanelSizeLocked: false,
    isMacIconColored: false,
    isLoginRenewalEnabled: true,
    dataSource: DataSource.ClaudeCodeFirst
};

// The values of the slots that are switched on
export function getEnabledLevels(slots: LevelSlot[]): number[] {
    let levels: number[] = [];

    for (let i = 0; i < slots.length; i++) {
        if (slots[i]!.isEnabled) {
            levels.push(slots[i]!.level);
        }
    }

    return levels;
}

export function getAlertSettings(settings: Settings): AlertSettings {
    return {
        lineLevels: getEnabledLevels(settings.lineSlots),
        headsUpLevels: getEnabledLevels(settings.headsUpSlots),
        isEveryMessageEnabled: settings.isEveryMessageEnabled,
        everyMessageLevel: settings.everyMessageLevel,
        isJumpLineEnabled: settings.isJumpLineEnabled,
        jumpSize: settings.jumpSize,
        jumpFloor: settings.jumpFloor,
        isQuickNoteEnabled: settings.isQuickNoteEnabled,
        quickNoteSize: settings.quickNoteSize
    };
}

// ********** Checking Stored Values **********

// Percentages the user can set: levels and sizes from 1 to 100. The jump floor and the mod's show level start at 0,
// which means always
function getIsValidPercent(key: string, value: number): boolean {
    let minimum: number = 1;

    if (key == "jumpFloor" || key == "modShowLevel") {
        minimum = 0;
    }

    return Number.isFinite(value) && value >= minimum && value <= 100;
}

// How early pace alerts warn, in milliseconds: from a minute to a week
function getIsValidLead(value: number): boolean {
    return Number.isFinite(value) && value >= MIN_LEAD && value <= MAX_LEAD;
}

// A slot list must keep the default's length, with a valid level and switch in every slot
function getIsValidSlots(value: unknown, defaultSlots: LevelSlot[]): boolean {
    let isValid: boolean = Array.isArray(value) && value.length == defaultSlots.length;

    if (isValid) {
        for (let i = 0; i < (value as unknown[]).length; i++) {
            let slot: unknown = (value as unknown[])[i];
            let isSlot: boolean = slot != null && typeof slot === "object"
                && typeof (slot as LevelSlot).level === "number" && getIsValidPercent("", (slot as LevelSlot).level)
                && typeof (slot as LevelSlot).isEnabled === "boolean";

            isValid = isValid && isSlot;
        }
    }

    return isValid;
}

// A stored panel position must be two finite numbers; the panel itself moves back on screen if a display is gone
function getIsValidPosition(value: unknown): boolean {
    let position: Partial<PanelPosition> = (value ?? {}) as Partial<PanelPosition>;

    return value === null || (typeof value === "object" && !Array.isArray(value)
        && Number.isFinite(position.x) && Number.isFinite(position.y));
}

// From 80% to 200% of the panel's normal width
function getIsValidPanelWidth(value: unknown): boolean {
    return typeof value === "number" && value >= MIN_PANEL_WIDTH && value <= MAX_PANEL_WIDTH;
}

function getIsValidValue(key: string, value: unknown, defaultValue: unknown): boolean {
    let isSameType: boolean = value !== undefined
        && (typeof value === typeof defaultValue || defaultValue === null || value === null)
        && Array.isArray(value) === Array.isArray(defaultValue);
    let isValid: boolean = isSameType;
    let isPercentSetting: boolean = /(Level|Size|Floor)$/.test(key);

    if (isSameType && key.endsWith("Slots")) {
        isValid = getIsValidSlots(value, defaultValue as LevelSlot[]);
    }
    else if (isSameType && isPercentSetting && typeof value === "number") {
        isValid = getIsValidPercent(key, value);
    }
    else if (isSameType && key.startsWith("paceLead")) {
        isValid = getIsValidLead(value as number);
    }
    else if (key == "panelWidth" || key == "panelMinWidth" || key == "panelMaxWidth") {
        isValid = getIsValidPanelWidth(value);
    }
    else if (key == "panelPresets") {
        isValid = isSameType && (value as unknown[]).length <= MAX_PANEL_PRESETS
            && (value as unknown[]).every((width) => getIsValidPanelWidth(width));
    }
    else if (key == "panelPosition") {
        isValid = getIsValidPosition(value);
    }
    else if (key == "copyUsageShortcut") {
        isValid = value === null || (typeof value === "string" && value.length > 0 && value.length <= MAX_SHORTCUT);
    }

    return isValid;
}

// Keep stored values only when they're valid, so a bad value can't break the app; anything else uses its default
export function mergeSettings(stored: Record<string, unknown>): Settings {
    let merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };

    for (let key in DEFAULT_SETTINGS) {
        let defaultValue: unknown = (DEFAULT_SETTINGS as Record<string, unknown>)[key];

        if (getIsValidValue(key, stored[key], defaultValue)) {
            merged[key] = stored[key];
        }
    }

    return merged as Settings;
}
