import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Finds the claude command by looking for its file, so nothing runs just to see whether it's installed

// Windows keeps shortcuts to Store apps here, which could open Claude Desktop instead
const STORE_SHORTCUT_FOLDER = "windowsapps";

// Where installers put it. Apps opened from the Dock or at login don't always get the terminal's search path
function getUsualFolders(): string[] {
    let home: string = os.homedir();
    let folders: string[] = [path.join(home, ".local", "bin"), path.join(home, ".claude", "local")];

    if (process.platform == "win32") {
        folders.push(path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "npm"));
    }
    else {
        folders.push("/opt/homebrew/bin", "/usr/local/bin");
    }

    return folders;
}

function getFileNames(): string[] {
    let names: string[] = ["claude"];

    // npm also leaves a file with no extension there, which Windows can't run
    if (process.platform == "win32") {
        names = ["claude.exe", "claude.cmd"];
    }

    return names;
}

function getIsRunnable(filePath: string): boolean {
    let isRunnable: boolean = false;

    try {
        fs.accessSync(filePath, fs.constants.X_OK);
        isRunnable = fs.statSync(filePath).isFile();
    }
    catch (error) {
        isRunnable = false;
    }

    return isRunnable;
}

// The first claude in these folders, or null when there isn't one
export function findInFolders(folders: string[]): string | null {
    let names: string[] = getFileNames();
    let found: string | null = null;

    for (let i = 0; i < folders.length; i++) {
        let isStoreFolder: boolean = path.basename(folders[i]!).toLowerCase() == STORE_SHORTCUT_FOLDER;

        for (let j = 0; j < names.length; j++) {
            let filePath: string = path.join(folders[i]!, names[j]!);

            if (found == null && !isStoreFolder && getIsRunnable(filePath)) {
                found = filePath;
            }
        }
    }

    return found;
}

// The claude command's file, or null when it isn't installed
export function findClaudeCommand(): string | null {
    let searchPath: string[] = (process.env.PATH ?? "").split(path.delimiter).filter((folder) => folder.length > 0);

    return findInFolders([...searchPath, ...getUsualFolders()]);
}
