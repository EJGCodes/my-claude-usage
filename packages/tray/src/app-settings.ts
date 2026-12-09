import { app } from "electron";

import type { Settings, UsageCore } from "@mcu/core";

// One place to change settings, so the tray menu and the settings window behave the same

// Saves the changes; the installed app also registers or removes itself as a login item. Development runs don't
export function applySettingChanges(core: UsageCore, changes: Partial<Settings>): Settings {
    let settings: Settings = core.updateSettings(changes as Record<string, unknown>);

    if ("isStartAtLoginEnabled" in changes && app.isPackaged) {
        app.setLoginItemSettings({ openAtLogin: settings.isStartAtLoginEnabled });
    }

    return settings;
}
