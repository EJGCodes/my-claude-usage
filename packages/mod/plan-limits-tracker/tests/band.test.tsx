import { expect, mock, test } from "claude-code/testing";

import type { ModView } from "../types";

const NOW = 1_800_000_000_000;
const SURFACES = ["terminal", "desktop"] as const;

const VIEW: ModView = {
    version: 1,
    updatedAt: NOW,
    isShown: true,
    isLimitsOn: true,
    isFull: false,
    isContextShown: true,
    limits: [
        { label: "5-hour", percent: 42, tone: "normal", resets: "resets at 7:50 am" },
        { label: "Weekly", percent: 91, tone: "urgent", resets: "resets on Sunday at 8:00 am" },
        { label: "Fable", percent: 5, tone: "normal", resets: null }
    ],
    note: "At this pace, your 5-hour limit runs out in about 40 minutes"
};

const BAND = {
    plugin: "plan-limits-tracker",
    component: "AbovePrompt",
    props: {
        hasSurvey: false,
        isCollapsed: false,
        isWorking: false,
        maxRows: 10,
        bodyColumns: 120,
        scroll: { offset: 0, bodyRows: 9 },
        view: {}
    }
} as const;

// Starts a session with this text in the app's file; null means there's no file
async function startWith($: any, on: any, text: string | null): Promise<void> {
    mock.env(on, { APPDATA: "C:/Data" });
    mock.clock(on, { now: NOW });
    on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
    on("command.register", () => ({ value: {} }));
    on("command.run", () => ({ text: "engine" }));
    on("fs.read", (_: unknown, e: any) => {
        if (/api\.json$/.test(String(e.path))) {
            return { value: JSON.stringify({ port: 47821, token: "test" }) };
        }

        if (text == null || !/My Claude Usage[\\/]mod.json$/.test(String(e.path))) {
            throw new Error(`missing ${String(e.path)}`);
        }

        return { value: text };
    });
    on("ui.render", (inner: any, e: any) => {
        let { Text } = inner.ui.resolve(e);

        return <Text>engine</Text>;
    });
    await $.session.start({ cwd: "/", surface: "desktop", isInteractive: true });
}

test("shows every limit on both surfaces, Fable on its own row", async ($, on) => {
    await startWith($, on, JSON.stringify(VIEW));

    for (const surface of SURFACES) {
        let ui = await $.ui.mount({ ...BAND, surface });

        expect(await ui.find({ type: "Text", text: /^Limits:$/ })).toBeDefined();
        expect((await ui.find({ type: "Text", text: /42%/ }))?.text).toBe("42%");
        expect((await ui.find({ type: "Text", text: /91%/ }))?.text).toBe("91%");
        expect((await ui.find({ type: "Text", text: /^Fable$/ }))?.text).toBe("Fable");
        expect(await ui.find({ type: "Text", text: /resets/ })).toBeUndefined();
        expect(await ui.find({ type: "Text", text: /Context/ })).toBeUndefined();
        await ui.unmount();
    }
});

test("adds resets and the pace in the full style", async ($, on) => {
    await startWith($, on, JSON.stringify({ ...VIEW, isFull: true }));

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });

    expect(await ui.find({ type: "Text", text: /resets at 7:50 am/ })).toBeDefined();
    expect(await ui.find({ type: "Text", text: /At this pace/ })).toBeDefined();
    await ui.unmount();
});

const HIDDEN_CASES: [string, string | null][] = [
    ["the app hides it", JSON.stringify({ ...VIEW, isShown: false })],
    ["the app stopped updating the file", JSON.stringify({ ...VIEW, updatedAt: NOW - (60 * 60 * 1000) })],
    ["the file is broken", "{ not json"],
    ["there's no file", null]
];

for (const [reason, text] of HIDDEN_CASES) {
    test(`draws nothing when ${reason}`, async ($, on) => {
        await startWith($, on, text);

        let ui = await $.ui.mount({ ...BAND, surface: "desktop" });

        expect(await ui.find({ type: "Text", text: /engine/ })).toBeDefined();
        await ui.unmount();
    });
}

test("the panel command changes the app's setting", async ($, on) => {
    let sent: string[] = [];

    on("http.fetch", (_: unknown, e: any) => {
        sent.push(String(e.init?.body ?? e.body));
        return { value: { status: 200, ok: true, headers: {}, text: "{}" } };
    });
    await startWith($, on, JSON.stringify(VIEW));

    expect((await $.command.run({ command: "limits-panel", args: "off" })).text).toBe("Limits panel is off.");
    expect((await $.command.run({ command: "limits-panel", args: "maybe" })).text)
        .toBe("Use /limits-panel, /limits-panel on, or /limits-panel off.");
    expect(sent).toEqual(["{\"isModEnabled\":false}"]);
});
