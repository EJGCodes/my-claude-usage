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
                { name: "Autocompact buffer", tokens: 33000, color: "inactive", kind: "buffer", isDeferred: false },
                { name: "Free space", tokens: 107000, color: "inactive", kind: "free", isDeferred: false }
            ]
        }
    }
};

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

// Starts a session; settings is the app's mod.json text, or null when the app isn't running
async function startWith($: any, on: any, settings: string | null): Promise<void> {
    mock.env(on, { APPDATA: "C:/Data" });
    mock.clock(on, { now: 0 });
    on("session.start", (_: unknown, e: any) => ({ cwd: e.cwd }));
    on("session.usage", () => ({ value: CONTEXT_USAGE }));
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

test("colors MCP pink and gives gray categories the village colors", async ($, on) => {
    await startWith($, on, null);

    let ui = await $.ui.mount({ ...BAND, surface: "desktop" });
    let squares = await ui.findAll({ type: "Box", width: 1 });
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
    expect((await $.command.run({ command: "context-panel", args: "" })).text).toBe("Context panel is on.");
    expect(sent).toEqual(["{\"isModContextShown\":true}"]);
});

test("says so when the app isn't running to take the change", async ($, on) => {
    await startWith($, on, null);

    expect((await $.command.run({ command: "context-panel", args: "off" })).text)
        .toBe("My Claude Usage isn't running, so the context panel can't be changed right now.");
});
