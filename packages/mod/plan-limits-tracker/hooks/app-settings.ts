import type { EngineInterface } from "claude-code";

// Changes one of the My Claude Usage app's settings through its local connection, so a slash command and the app's
// settings window always agree. The connection's address and key are in api.json, beside mod.json

type APIDetails = {
    port: number;
    token: string;
};

async function readAPIDetails($: EngineInterface, folder: string): Promise<APIDetails | null> {
    let details: APIDetails | null = null;

    try {
        let parsed: Partial<APIDetails> = JSON.parse(await $.fs.read(`${folder}/api.json`)) as Partial<APIDetails>;

        if (typeof parsed.port === "number" && typeof parsed.token === "string") {
            details = { port: parsed.port, token: parsed.token };
        }
    }
    catch (error) {
        details = null;
    }

    return details;
}

// Returns whether the app took the change; false when it isn't running
export async function trySetAppSetting($: EngineInterface, folder: string, key: string,
                                       value: boolean): Promise<boolean> {
    let details: APIDetails | null = await readAPIDetails($, folder);
    let isSet: boolean = false;

    if (details != null) {
        try {
            let response = await $.http.fetch(`http://127.0.0.1:${details.port}/v1/settings`, {
                method: "PATCH",
                headers: { "Authorization": `Bearer ${details.token}`, "Content-Type": "application/json" },
                body: JSON.stringify({ [key]: value }),
                timeoutMs: 5000
            });

            isSet = response.ok;
        }
        catch (error) {
            isSet = false;
        }
    }

    return isSet;
}
