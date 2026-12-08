import fs from "node:fs";
import path from "node:path";

import { callCore, readJSONFile } from "@mcu/core/client";
import { getDefaultDataDir } from "@mcu/core/paths";

const INSTALL_STATE_FILE = "claude-code.json";

// What setup changed, so turning the integration off can put it back
export type InstallState = {
    originalStatusLine: Record<string, unknown> | null;
};

export function postToCore(route: string, body: string, timeout: number): Promise<unknown> {
    return callCore("POST", route, body, timeout);
}

// ********** Install State **********

export function getInstallStatePath(): string {
    return path.join(getDefaultDataDir(), INSTALL_STATE_FILE);
}

export function readInstallState(): InstallState {
    let value: unknown = readJSONFile(getInstallStatePath());
    let state: InstallState = { originalStatusLine: null };

    if (value != null && typeof value === "object") {
        let original: unknown = (value as Record<string, unknown>).originalStatusLine;

        if (original != null && typeof original === "object") {
            state.originalStatusLine = original as Record<string, unknown>;
        }
    }

    return state;
}

export function readStdin(): string {
    let input: string = "";

    try {
        input = fs.readFileSync(0, "utf8");
    }
    catch (error) {
        input = "";
    }

    return input;
}
