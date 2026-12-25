import type { EngineInterface } from "claude-code";

// The My Claude Usage app's data folder, which holds its mod.json and the details of its local connection

// MCU_DATA_DIR when set, otherwise the usual place on Windows or a Mac
export async function findDataFolder($: EngineInterface): Promise<string | null> {
    let override: string | undefined = await $.env.get("MCU_DATA_DIR");
    let appData: string | undefined = await $.env.get("APPDATA");
    let home: string | undefined = await $.env.get("HOME");
    let folder: string | null = null;

    if (override != null) {
        folder = override;
    }
    else if (appData != null) {
        folder = `${appData}/My Claude Usage`;
    }
    else if (home != null) {
        folder = `${home}/Library/Application Support/My Claude Usage`;
    }

    return folder;
}

// The app's setting for this panel. The breakdown doesn't need the app, so while it isn't running the panel shows
export async function readIsShown($: EngineInterface, folder: string | null): Promise<boolean> {
    let isShown: boolean = true;

    try {
        let parsed: { isContextShown?: unknown } = JSON.parse(await $.fs.read(`${folder}/mod.json`));

        if (typeof parsed.isContextShown === "boolean") {
            isShown = parsed.isContextShown;
        }
    }
    catch (error) {
        isShown = true;
    }

    return isShown;
}
