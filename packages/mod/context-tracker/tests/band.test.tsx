import { expect, mock, test } from "claude-code/testing";

const SURFACES = ["terminal", "desktop"] as const;

const CONTEXT_USAGE = {
    context: {
        breakdown: {
            rawMaxTokens: 200000,
            percentage: 31,
            categories: [
                { name: "System prompt", tokens: 6000, color: "promptBorder", kind: "used", isDeferred: false },
                { id: "messages", name: "Messages", tokens: 50000, color: "blue", kind: "used", isDeferred: false },
                { id: "mcp_tools", name: "MCP tools", tokens: 4000, color: "ide", kind: "used", isDeferred: false },
                { name: "MCP server instructions", tokens: 2000, color: "ide", kind: "used", isDeferred: false },
                { name: "Autocompact buffer", tokens: 33000, color: "inactive", kind: "buffer", isDeferred: false },
                { name: "Free space", tokens: 107000, color: "inactive", kind: "free", isDeferred: false }
            ]
        }
    }
};

// What session.usage answers; a test that changes it sets it back
let currentUsage: unknown = CONTEXT_USAGE;

const BAND = {
    plugin: "context-tracker",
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

// Starts a session; settings is the app's mod.json text, or null when the app isn't running
async function startWith($: any, on: any, settings: string | null): Promise<void> {
    mock.env(on, { APPDATA: "C:/Data" });
    mock.clock(on, { now: 0 });
    mock.store(on);
    on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
    on("session.usage", () => ({ value: currentUsage }));
    on("session.measure", (_: unknown, e: any) => ({ changed: e.changed }));
    on("command.register", () => ({ value: {} }));
    on("command.run", () => ({ text: "engine" }));
    on("fs.read", (_: unknown, e: any) => {
        if (settings != null && /api\.json$/.test(String(e.path))) {
            return { value: JSON.stringify({ port: 47821, token: "test" }) };
        }

        if (settings == null || !/mod\.json$/.test(String(e.path))) {
            throw new Error(`missing ${String(e.path)}`);
        }

        return { value: settings };
    });
    on("ui.render", (inner: any, e: any) => {
        let { Text } = inner.ui.resolve(e);

        return <Text>engine</Text>;
    });
    await $.session.start({ cwd: "/", surface: "desktop", isInteractive: true });
}

const SHOWN_CASES: [string, string | null][] = [
    ["with the app on", JSON.stringify({ isContextShown: true })],
    ["without the app", null]
];

for (const [when, settings] of SHOWN_CASES) {
    test(`shows the bar and names each category ${when}`, async ($, on) => {
        await startWith($, on, settings);

        for (const surface of SURFACES) {
            let ui = await $.ui.mount({ ...BAND, surface });

            expect(await ui.find({ type: "Text", text: /^Context:$/ })).toBeDefined();
            expect((await ui.find({ type: "Text", text: /^31%$/ }))?.text).toBe("31%");
            expect(await ui.find({ type: "Text", text: /^Messages$/ })).toBeDefined();
            expect(await ui.find({ type: "Text", text: /^MCP$/ })).toBeDefined();
            expect(await ui.find({ type: "Text", text: /^System$/ })).toBeDefined();
            expect(await ui.find({ type: "Text", text: /^Compact buffer$/ })).toBeDefined();
            await ui.unmount();
        }
    });
}

// Each case: the percentage, then the bar's color in VS Code
const LEVEL_CASES: [number, string][] = [
    [31, "#5b8def"],
    [75, "warning"],
    [90, "error"]
];

for (const [percent, color] of LEVEL_CASES) {
    test(`colors VS Code's one bar ${color} at ${percent}%, without the legend`, async ($, on) => {
        currentUsage = { context: { breakdown: { ...CONTEXT_USAGE.context.breakdown, percentage: percent } } };
        await startWith($, on, null);

        let ui = await $.ui.mount({ ...BAND, surface: "vscode", props: { ...BAND.props, bodyColumns: 40 } });
        let fill: any = (await ui.findAll({ type: "Box" })).find((box: any) => box.props?.width === `${percent}%`);

        expect(fill?.props?.backgroundColor).toBe(color);
        expect((await ui.find({ type: "Text", text: new RegExp(`^${percent}%$`) }))?.text).toBe(`${percent}%`);
        expect(await ui.find({ type: "Text", text: /^Messages$/ })).toBeUndefined();
        await ui.unmount();
        currentUsage = CONTEXT_USAGE;
    });
}

test("keeps a shorter bar and hides the legend when narrow, on the desktop app and the terminal", async ($, on) => {
    await startWith($, on, null);

    for (const surface of SURFACES) {
        let ui = await $.ui.mount({ ...BAND, surface, props: { ...BAND.props, bodyColumns: 50 } });
        let track = (await ui.findAll({ type: "Box" })).find((box: any) => box.props?.width === 30);

        expect(track).toBeDefined();
        expect((await ui.find({ type: "Text", text: /^31%$/ }))?.text).toBe("31%");
        expect(await ui.find({ type: "Text", text: /^Messages$/ })).toBeUndefined();
        await ui.unmount();
    }
});

test("updates the number once the engine measures a turn", async ($, on) => {
    await startWith($, on, null);
    currentUsage = { context: { breakdown: { ...CONTEXT_USAGE.context.breakdown, percentage: 45 } } };
    await $.session.measure({ context: { window: 200000, tokens: 90000, percent: 45 }, rateLimits: [],
                              changed: ["context"] });

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });

    expect((await ui.find({ type: "Text", text: /^45%$/ }))?.text).toBe("45%");
    await ui.unmount();
    currentUsage = CONTEXT_USAGE;
});

test("shows both MCP rows as one entry, in the bar and the legend", async ($, on) => {
    await startWith($, on, null);

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });
    let names = (await ui.findAll({ type: "Text" })).filter((text: any) => /^MCP$/.test(String(text.text)));
    let pink = (await ui.findAll({ type: "Box" })).filter((box: any) => {
        return box.props?.backgroundColor === "#e86ab0" && box.props?.width === "3%";
    });

    expect(names.length).toBe(1);
    expect(pink.length).toBe(1);
    await ui.unmount();
});

test("keeps the legend's rows apart on the desktop app when it wraps", async ($, on) => {
    await startWith($, on, null);

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });
    let legend: any = (await ui.findAll({ type: "Box" })).find((box: any) => box.props?.columnGap === 2);

    expect(legend?.props?.rowGap).toBe(0.5);
    await ui.unmount();
});

test("colors MCP pink and gives gray categories the village colors", async ($, on) => {
    await startWith($, on, null);

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });
    let squares = (await ui.findAll({ type: "Box" })).filter((box: any) => box.props?.width === 1);
    let colors: string[] = squares.map((square: any) => String(square.props?.backgroundColor ?? ""));

    expect(colors).toContain("#5b8def");
    expect(colors).toContain("#e86ab0");
    expect(colors).toContain("#f2bb5e");
    expect(colors).not.toContain("#e0733f");
    await ui.unmount();
});

test("hides when the app's setting is off, and the command turns it on", async ($, on) => {
    let sent: string[] = [];

    on("http.fetch", (_: unknown, e: any) => {
        sent.push(String(e.init?.body ?? e.body));
        return { value: { status: 200, ok: true, headers: {}, text: "{}" } };
    });
    await startWith($, on, JSON.stringify({ isContextShown: false }));

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });

    expect(await ui.find({ type: "Text", text: /engine/ })).toBeDefined();
    await ui.unmount();
    expect((await runCommand($, "context-panel", "")).text).toBe("Context panel is on.");
    expect(sent).toEqual(["{\"isModContextShown\":true}"]);
});

test("switches itself off and on when the app isn't there to keep the setting", async ($, on) => {
    await startWith($, on, null);

    expect((await runCommand($, "context-panel", "off")).text).toBe("Context panel is off.");

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });

    expect(await ui.find({ type: "Text", text: /engine/ })).toBeDefined();
    await ui.unmount();
    expect((await runCommand($, "context-panel", "")).text).toBe("Context panel is on.");
});
