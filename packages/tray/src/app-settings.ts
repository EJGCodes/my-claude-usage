import { app } from "electron";

import type { Settings, UsageCore } from "@mcu/core";

// One place to change settings, so the tray menu and the settings window behave the same

// New limits for the usage panel's size bring its size within them
function keepPanelInLimits(core: UsageCore, changes: Partial<Settings>): Partial<Settings> {
    let kept: Partial<Settings> = changes;

    if ("panelMinWidth" in changes || "panelMaxWidth" in changes) {
        let next: Settings = { ...core.getSettings(), ...changes };

        kept = {
            ...changes,
            panelWidth: Math.min(Math.max(next.panelWidth, next.panelMinWidth), next.panelMaxWidth)
        };
    }

    return kept;
}

// Saves the changes; the installed app also registers or removes itself as a login item. Development runs don't
export function applySettingChanges(core: UsageCore, changes: Partial<Settings>): Settings {
    let settings: Settings = core.updateSettings(keepPanelInLimits(core, changes) as Record<string, unknown>);

    if ("isStartAtLoginEnabled" in changes && app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: settings.isStartAtLoginEnabled });
    }

    return settings;
}
