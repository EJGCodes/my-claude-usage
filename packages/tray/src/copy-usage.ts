import { clipboard, globalShortcut } from "electron";

import type { UsageCore } from "@mcu/core";

// "Copy usage": puts a short summary on the clipboard for pasting into any Claude chat. Nothing else happens: no
// notification, no window, and no network. The menu and the panel each say "Copied!" themselves

export class CopyUsage {
    private core: UsageCore;
    private shortcut: string | null = null;

    public constructor(core: UsageCore) {
        this.core = core;
    }

    // False when there's nothing to copy yet
    public tryCopy(): boolean {
        let text: string | null = this.core.getCopyText();
        let isCopied: boolean = false;

        if (text != null) {
            clipboard.writeText(text);
            isCopied = true;
        }

        return isCopied;
    }

    // Replaces the shortcut, or removes it with null; false when another app already has that one, which keeps none
    public trySetShortcut(accelerator: string | null): boolean {
        let isSet: boolean = true;

        if (this.shortcut != null) {
            globalShortcut.unregister(this.shortcut);
            this.shortcut = null;
        }

        if (accelerator != null) {
            try {
                isSet = globalShortcut.register(accelerator, () => this.tryCopy());
            }
            catch (error) {
                isSet = false;
            }

            if (isSet) {
                this.shortcut = accelerator;
            }
        }

        return isSet;
    }
}
