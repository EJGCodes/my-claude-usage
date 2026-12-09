import { execFile } from "node:child_process";
import path from "node:path";

// Whether the window in front belongs to the Claude app or terminal a task ran in. Windows only for now; null means
// the app can't tell, and the toast is shown as usual

const SCRIPT_PATH = path.join(import.meta.dirname, "..", "scripts", "is-focused.ps1");
const CHECK_TIMEOUT = 5000;

export function getIsOriginFocused(originPid: number): Promise<boolean | null> {
    return new Promise((resolve) => {
        if (process.platform != "win32") {
            resolve(null);
        }
        else {
            let args: string[] = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", SCRIPT_PATH,
                                  "-OriginPid", String(originPid)];

            execFile("powershell.exe", args, { timeout: CHECK_TIMEOUT, windowsHide: true }, (error, stdout) => {
                let answer: string = stdout.trim();
                let isFocused: boolean | null = null;

                if (error == null && answer == "focused") {
                    isFocused = true;
                }
                else if (error == null && answer == "not focused") {
                    isFocused = false;
                }

                resolve(isFocused);
            });
        }
    });
}
