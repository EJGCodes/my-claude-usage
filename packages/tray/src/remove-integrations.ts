import { app } from "electron";

import { uninstall } from "@mcu/claude-code/install";
import { removeCliEntry, removeDesktopEntry } from "@mcu/mcp/install";

import { removeMods } from "./mod-install.ts";

// Takes My Claude Usage out of everything it was added to, so nothing calls the app once it's gone. Each step is
// on its own, so one locked file doesn't stop the rest
export async function removeIntegrations(): Promise<void> {
    let steps: (() => unknown)[] = [
        () => uninstall(),
        () => removeDesktopEntry(),
        () => removeCliEntry(),
        () => removeMods(),
        () => app.setLoginItemSettings({ openAtLogin: false })
    ];

    for (let i = 0; i < steps.length; i++) {
        try {
            await steps[i]!();
        }
        catch (error) {
            console.error("removeIntegrations: A step failed; continuing with the rest", error);
        }
    }
}
