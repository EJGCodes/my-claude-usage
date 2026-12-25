import type { EngineInterface } from "claude-code";

import type { ModLimit, ModView } from "../types";

// Reads what the My Claude Usage app wrote for this mod to draw

const VIEW_VERSION = 1;

// The app writes at least every 15 minutes, so a much older file means it isn't running
const MAX_AGE = 40 * 60 * 1000;

// The app's data folder: MCU_DATA_DIR when set, otherwise the usual place on Windows or a Mac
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

function getIsLimit(value: unknown): value is ModLimit {
    let limit: Partial<ModLimit> = (value ?? {}) as Partial<ModLimit>;

    return typeof limit.label === "string" && typeof limit.percent === "number" && typeof limit.tone === "string"
        && (limit.resets === null || typeof limit.resets === "string");
}

// Null for anything this version of the mod can't draw, including a file the app stopped updating
export function parseView(text: string, now: number): ModView | null {
    let view: ModView | null = null;

    try {
        let parsed: Partial<ModView> = (JSON.parse(text) ?? {}) as Partial<ModView>;
        let isCurrent: boolean = parsed.version === VIEW_VERSION && typeof parsed.updatedAt === "number"
            && (now - parsed.updatedAt) < MAX_AGE;

        let hasLimits: boolean = Array.isArray(parsed.limits) && parsed.limits.every((limit) => getIsLimit(limit));

        if (isCurrent && typeof parsed.isContextShown === "boolean"
            && typeof parsed.isLimitsOn === "boolean" && hasLimits) {
            view = parsed as ModView;
        }
    }
    catch (error) {
        view = null;
    }

    return view;
}
