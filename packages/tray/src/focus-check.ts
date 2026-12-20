import { execFile } from "node:child_process";
import path from "node:path";

// Whether the window in front belongs to the Claude app or terminal a task ran in. Windows only for now; null means
// the app can't tell, and the toast is shown as usual

const SCRIPT_DIR = path.join(import.meta.dirname, "..", "scripts");
const CHECK_TIMEOUT = 5000;

// Resolves to what the script printed, or null when it failed or this isn't Windows
function runScript(fileName: string, args: string[]): Promise<string | null> {
    return new Promise((resolve) => {
        if (process.platform == "win32") {
            let allArgs: string[] = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
                                     path.join(SCRIPT_DIR, fileName), ...args];

            execFile("powershell.exe", allArgs, { timeout: CHECK_TIMEOUT, windowsHide: true }, (error, stdout) => {
                let output: string | null = null;

                if (error == null) {
                    output = stdout.trim();
                }

                resolve(output);
            });
        }
        else {
            resolve(null);
        }
    });
}

// The process and everything above it, up to the Claude app or terminal; empty when it can't be found
export async function findAncestors(originPid: number): Promise<number[]> {
    let output: string | null = await runScript("get-ancestors.ps1", ["-OriginPid", String(originPid)]);

    return (output ?? "").split(",").map((text) => Number(text)).filter((pid) => Number.isInteger(pid) && pid > 0);
}

export async function getIsOriginFocused(originPids: number[]): Promise<boolean | null> {
    let output: string | null = await runScript("is-focused.ps1", ["-OriginPids", originPids.join(",")]);
    let isFocused: boolean | null = null;

    if (output == "focused") {
        isFocused = true;
    }
    else if (output == "not focused") {
        isFocused = false;
    }

    return isFocused;
}
