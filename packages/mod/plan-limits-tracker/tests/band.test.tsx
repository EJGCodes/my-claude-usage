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

// The model the context breakdown names; a test that changes it sets it back
let currentModel: string = "claude-opus-5-5";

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

// Runs one of the mod's commands the way the prompt does
function runCommand($: any, command: string, args: string): Promise<any> {
    return $.command.run({ command: command, args: args });
}

// Starts a session with this text in the app's file; null means there's no file
async function startWith($: any, on: any, text: string | null): Promise<void> {
    mock.env(on, { APPDATA: "C:/Data" });
    mock.clock(on, { now: NOW });
    on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
    on("session.usage", () => ({ value: { context: { window: 200000, breakdown: { model: currentModel } } } }));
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

type VSCodeBand = {
    barred: string;
    fills: string[];
    texts: string[];
};

// Draws the VS Code band for this file at this width: the label of the first limit, which a narrow band gives the bar,
// the bars' fill colors, and every text
async function mountVSCode($: any, on: any, view: ModView, columns: number): Promise<VSCodeBand> {
    await startWith($, on, JSON.stringify(view));

    let ui = await $.ui.mount({ ...BAND, surface: "vscode", props: { ...BAND.props, bodyColumns: columns } });
    let texts: string[] = (await ui.findAll({ type: "Text" })).map((text: any) => String(text.text));
    let fills: string[] = (await ui.findAll({ type: "Box" }))
        .filter((box: any) => /%$/.test(String(box.props?.width ?? "")) && box.props?.backgroundColor != null)
        .map((box: any) => String(box.props?.backgroundColor));

    await ui.unmount();
    return { barred: texts.find((text) => text != "Limits:") ?? "", fills: fills, texts: texts };
}

test("narrow VS Code gives the 5-hour limit the orange bar and the others their numbers", async ($, on) => {
    let calm: ModView = { ...VIEW, limits: [VIEW.limits[0]!, { ...VIEW.limits[1]!, percent: 50 }, VIEW.limits[2]!] };
    let band: VSCodeBand = await mountVSCode($, on, calm, 40);

    expect(band.barred).toBe("5-hour");
    expect(band.texts).toContain("Limits:");
    expect(band.fills).toEqual(["claude"]);
    expect(band.texts).toContain("50%");
    expect(band.texts).toContain("5%");
});

test("the narrowest VS Code shows every limit as text", async ($, on) => {
    let band: VSCodeBand = await mountVSCode($, on, VIEW, 30);

    expect(band.texts).toContain("Limits:");
    expect(band.fills).toEqual([]);
    expect(band.texts).toContain("42%");
    expect(band.texts).toContain("91%");
    expect(band.texts).toContain("5%");
});

test("wide VS Code shows every bar in full, all orange", async ($, on) => {
    let band: VSCodeBand = await mountVSCode($, on, VIEW, 120);

    expect(band.texts).toContain("Limits:");
    expect(band.fills).toEqual(["claude", "claude", "claude"]);
});

// Each case: the width, then how many bars the desktop app and the terminal draw (VIEW has three limits)
const WIDTH_CASES: [number, number][] = [
    [120, 3],
    [50, 1],
    [30, 0]
];

for (const [columns, barCount] of WIDTH_CASES) {
    test(`draws ${barCount} bars at ${columns} columns on the desktop app and the terminal`, async ($, on) => {
        await startWith($, on, JSON.stringify(VIEW));

        for (const surface of SURFACES) {
            let ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: columns } });
            let fills = (await ui.findAll({ type: "Box" })).filter((box: any) => {
                return /%$/.test(String(box.props?.width ?? "")) && box.props?.backgroundColor != null;
            });

            expect(fills.length).toBe(barCount);
            expect(await ui.find({ type: "Text", text: /^Limits:$/ })).toBeDefined();
            expect((await ui.find({ type: "Text", text: /^5%$/ }))?.text).toBe("5%");
            await ui.unmount();
        }
    });
}

test("switches to the weekly limit once it reaches the switch level", async ($, on) => {
    expect((await mountVSCode($, on, VIEW, 40)).barred).toBe("Weekly");
});

test("follows the app's switch level", async ($, on) => {
    expect((await mountVSCode($, on, { ...VIEW, weeklySwitchLevel: 95 }, 40)).barred).toBe("5-hour");
});

// Each case: Fable's percentage, then the label shown while Fable answers (5-hour is at 42%)
const FABLE_CASES: [number, string][] = [
    [60, "Fable"],
    [5, "5-hour"]
];

for (const [fablePercent, expected] of FABLE_CASES) {
    test(`gives ${expected} the bar while Fable answers with Fable at ${fablePercent}%`, async ($, on) => {
        let fable = { ...VIEW.limits[2]!, percent: fablePercent };
        let limits = [VIEW.limits[0]!, { ...VIEW.limits[1]!, percent: 50 }, fable];

        currentModel = "claude-fable-5-2";

        let band: VSCodeBand = await mountVSCode($, on, { ...VIEW, limits: limits }, 40);

        currentModel = "claude-opus-5-5";
        expect(band.barred).toBe(expected);
    });
}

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

    expect((await runCommand($, "limits-panel", "off")).text).toBe("Limits panel is off.");
    expect((await runCommand($, "limits-panel", "maybe")).text)
        .toBe("Use /limits-panel, /limits-panel on, or /limits-panel off.");
    expect(sent).toEqual(["{\"isModEnabled\":false}"]);
});
