import { execFile } from "node:child_process";

import { app } from "electron";

import { findOwnVolumes } from "./mounted-downloads.ts";

// On a Mac the download opens as a disk that stays on the desktop after the app is copied out of it. Nothing of ours
// runs during the copying, so the app ejects it once it's opened from Applications. The downloaded file itself stays

const TOOL_TIMEOUT = 15000;

// What hdiutil, the Mac's own disk image tool, prints; null when it fails, such as when the disk is in use
function runHdiutil(args: string[]): Promise<string | null> {
    return new Promise((resolve) => {
        execFile("/usr/bin/hdiutil", args, { timeout: TOOL_TIMEOUT }, (error, stdout) => {
            if (error == null) {
                resolve(stdout);
            }
            else {
                resolve(null);
            }
        });
    });
}

// Only for the copy in Applications: one opened straight from the download needs the disk it's on
export async function ejectDownload(): Promise<void> {
    if (process.platform == "darwin" && app.isPackaged && app.isInApplicationsFolder()) {
        let info: string | null = await runHdiutil(["info", "-plist"]);

        if (info != null) {
            let volumes: string[] = findOwnVolumes(info);

            for (let i = 0; i < volumes.length; i++) {
                await runHdiutil(["detach", volumes[i]!]);
            }
        }
    }
}
