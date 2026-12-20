import { applyInstall, previewInstall, uninstall } from "./install.ts";
import type { InstallPreview } from "./install.ts";

// Usage: mcu-setup.js preview | install | uninstall
// preview shows exactly what install would change in Claude Code's settings.json, and changes nothing

function runSetup(): void {
    let action: string | undefined = process.argv[2];
    let preview: InstallPreview = previewInstall({ path: process.execPath, isLauncher: false });

    if (!preview.isReadable) {
        console.error(`mcu-setup: ${preview.settingsPath} isn't valid JSON, so it was left alone; fix it and try `
            + "again");
        process.exitCode = 1;
    }
    else if (action == "preview" || action == "install") {
        console.log(`Changes to ${preview.settingsPath}:\n\n${preview.changes}`);

        if (preview.hasOtherStatusLine) {
            console.log("Your existing status line is saved and keeps showing; My Claude Usage's stays hidden until "
                + "you turn on \"Show My Claude Usage status line\".");
        }

        if (action == "install" && applyInstall(preview)) {
            console.log(`Done. A copy of the old file is at ${preview.settingsPath}.bak-mcu`);
        }
    }
    else if (action == "uninstall") {
        console.log(`Changes to ${preview.settingsPath}:\n\n${uninstall() ?? ""}`);
        console.log("Done. My Claude Usage is removed from Claude Code.");
    }
    else {
        console.error("mcu-setup: Use preview, install, or uninstall");
        process.exitCode = 1;
    }
}

runSetup();
