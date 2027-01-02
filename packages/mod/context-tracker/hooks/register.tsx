import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { ContextView } from "../types";
import { trySetAppSetting } from "./app-settings";
import { readContext } from "./context";
import { findDataFolder, readIsShown } from "./data-folder";

// Shows what fills the context window in a panel above the prompt, in the terminal, the desktop app's Code tab, and
// VS Code. /context-panel turns it on or off: through the My Claude Usage app's setting when the app is running, or
// on its own when it isn't, so the mod also works without the app

const REFRESH_INTERVAL = 5000;
const COMMAND = "context-panel";
const SETTING = "isModContextShown";

// Where the switch is kept when the My Claude Usage app isn't there to keep it
const STORED_SWITCH = "isShown";

// The same on every surface: the bar shrinks with a narrow panel, down to a short stub, and the legend hides below
// this width
const MIN_LEGEND_COLUMNS = 70;
const BAR_WIDTH = 48;
const LABEL_ROOM = 20;
const MIN_BAR_WIDTH = 12;

// VS Code's bar is one color that warms as the window fills, as Claude's own context meter does: blue (the messages
// blue of the desktop panel), then yellow, then red as compaction nears
const NORMAL_COLOR = "#5b8def";
const WARNING_LEVEL = 70;
const URGENT_LEVEL = 85;

// Space between the panel's content and its edges
const EDGE_SPACE = 2;


// Checked in order, so "MCP tools" is MCP rather than tools
const SHORT_NAMES: [string, string][] = [
    ["system prompt", "System"],
    ["mcp", "MCP"],
    ["tool", "Tools"],
    ["agent", "Agents"],
    ["memory", "Memory"],
    ["skill", "Skills"],
    ["command", "Commands"],
    ["message", "Messages"]
];

// The gray end of the bar: space Claude Code keeps free, and compacts the conversation when it's reached
const RESERVE_NAME = "Compact buffer";

const CONTEXT = atom({ plugin: "context-tracker", key: "context" } as const, null);
const IS_SHOWN = atom({ plugin: "context-tracker", key: "isShown" } as const, true);

// ********** Reading **********

async function refreshContext($: EngineInterface): Promise<void> {
    let next: ContextView | null = await readContext($);

    await update($, CONTEXT, () => next);
}

async function refreshIsShown($: EngineInterface, folder: string | null): Promise<void> {
    let stored: unknown = await $.store.get(STORED_SWITCH);
    let next: boolean = await readIsShown($, folder, stored !== false);

    // Writing redraws the band, so only a real change is written
    if ((await read($, IS_SHOWN)) != next) {
        await update($, IS_SHOWN, () => next);
    }
}

// "on" or "off" sets it; nothing switches it
async function runCommand($: EngineInterface, args: string, folder: string | null): Promise<string> {
    let word: string = args.trim().toLowerCase();
    let text: string = `Use /${COMMAND}, /${COMMAND} on, or /${COMMAND} off.`;

    if (word == "" || word == "on" || word == "off") {
        let next: boolean = !(await read($, IS_SHOWN));

        if (word != "") {
            next = word == "on";
        }

        // The app's setting when it's running, so its settings window agrees; otherwise this mod keeps its own
        let isSetInApp: boolean = folder != null && (await trySetAppSetting($, folder, SETTING, next));

        if (!isSetInApp) {
            await $.store.set(STORED_SWITCH, next);
        }

        await update($, IS_SHOWN, () => next);
        text = "Context panel is off.";

        if (next) {
            text = "Context panel is on.";
        }
    }

    return text;
}

// ********** Drawing **********

// A share of the bar as a width, never less than one sliver so a small category still shows
function toWidth(share: number): string {
    return `${Math.max(Math.min(Math.round(share), 100), 1)}%`;
}

// A category's name from /context as one short word, as the Snowy Village theme labels them
function getShortName(name: string): string {
    let lower: string = name.toLowerCase();
    let first: string = name.split(/\s+/)[0] ?? "";
    let short: string = first.charAt(0).toUpperCase() + first.slice(1);

    for (let i = SHORT_NAMES.length - 1; i >= 0; i--) {
        if (lower.includes(SHORT_NAMES[i]![0])) {
            short = SHORT_NAMES[i]![1];
        }
    }

    return short;
}

function getLevelColor(percent: number): string {
    let color: string = NORMAL_COLOR;

    if (percent >= URGENT_LEVEL) {
        color = "error";
    }
    else if (percent >= WARNING_LEVEL) {
        color = "warning";
    }

    return color;
}

// ********** Lifecycle **********

export const register: Register = (on) => {
    let folder: string | null = null;

    on("session.start", async ($, e, next) => {
        folder = await findDataFolder($);
        await $.command.register({
            name: COMMAND,
            description: "Show or hide what fills the context window above the prompt",
            argumentHint: "[on|off]"
        });
        await refreshIsShown($, folder);
        await refreshContext($);
        $.clock.every(REFRESH_INTERVAL, () => {
            refreshIsShown($, folder);
        });

        return next(e);
    });

    // Fires once the engine has measured a main-thread turn; turn.complete can come before that and read the old fill
    on("session.measure", async ($, e, next) => {
        if (e.changed.includes("context")) {
            await refreshContext($);
        }

        return next(e);
    });

    // Compaction always goes ahead, even when refreshing the bar fails
    on("session.compact", async ($, e, next) => {
        let result = await next(e);

        await refreshContext($);
        return result;
    }).catch(($, e, next) => next(e));

    // A failure still answers, so the command never hangs or shows an error
    on("command.run", { command: COMMAND }, async ($, e) => {
        return { text: await runCommand($, e.args, folder), isTextDisplayOnly: true };
    }).catch(() => {
        return { text: "The context panel couldn't be changed. Try again in a moment.", isTextDisplayOnly: true };
    });

    on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
        let context: ContextView | null = await read($, CONTEXT);

        if (context == null || !(await read($, IS_SHOWN)) || e.props.hasSurvey) {
            return next(e);
        }

        let { Box, Text } = $.ui.resolve(e);
        let hasLegend: boolean = e.props.bodyColumns >= MIN_LEGEND_COLUMNS;
        let barWidth: number = Math.min(Math.max(e.props.bodyColumns - LABEL_ROOM, MIN_BAR_WIDTH), BAR_WIDTH);
        let barHeight: number = 0.5;
        // One column wide and half a row tall is about square in the desktop app; a terminal draws a whole cell
        let swatchWidth: number = 1;
        let swatchHeight: number = 0.5;

        // When the legend needs a second row, this keeps the two apart; a terminal's rows are far enough apart already
        let legendRowGap: number = 0.5;
        let trackColor: string = "promptBorder";

        // VS Code's chat is usually narrow, so there it's one bar beside the number, with no legend, and the same
        // space above and below
        if (e.surface == "vscode") {
            return (
                <Box flexWrap="wrap" justifyContent="center" alignItems="center" gap={1} paddingX={EDGE_SPACE}
                     paddingTop={1} paddingBottom={1}>
                    <Text weight="semibold">Context:</Text>
                    <Box width={barWidth} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                        <Box width={`${Math.min(Math.max(context.percent, 0), 100)}%`} height={barHeight}
                             backgroundColor={getLevelColor(context.percent)} />
                    </Box>
                    <Text weight="semibold" tabular>{`${context.percent}%`}</Text>
                </Box>
            );
        }

        // A terminal draws whole cells only
        if (e.surface == "terminal") {
            barHeight = 1;
            swatchHeight = 1;
            legendRowGap = 0;
            trackColor = "userMessageBackground";
        }

        // Everything centered: the bar beside its label, then each category when there's room
        return (
            <Box flexDirection="column" alignItems="center" rowGap={1} paddingX={EDGE_SPACE}>
                <Box gap={1} alignItems="center" justifyContent="center">
                    <Text weight="semibold">Context:</Text>
                    <Box gap={1} alignItems="center">
                        <Box width={barWidth} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                            {context.parts.map((part) => (
                                <Box width={toWidth(part.share)} height={barHeight} backgroundColor={part.color} />
                            ))}
                            <Box flexGrow={1} />
                            {context.reserveShare > 0 && (
                                <Box width={toWidth(context.reserveShare)} height={barHeight}
                                     backgroundColor="inactive" />
                            )}
                        </Box>
                        <Text weight="semibold" tabular>{`${context.percent}%`}</Text>
                    </Box>
                </Box>
                {hasLegend && <Box width="100%" flexWrap="wrap" justifyContent="center" columnGap={2}
                                   rowGap={legendRowGap}>
                    {context.parts.map((part) => (
                        <Box gap={1} alignItems="center" flexShrink={0}>
                            <Box width={swatchWidth} height={swatchHeight} flexShrink={0}
                                 backgroundColor={part.color} />
                            <Text size="caption">{getShortName(part.name)}</Text>
                        </Box>
                    ))}
                    {context.reserveShare > 0 && (
                        <Box gap={1} alignItems="center" flexShrink={0}>
                            <Box width={swatchWidth} height={swatchHeight} flexShrink={0}
                                 backgroundColor="inactive" />
                            <Text size="caption">{RESERVE_NAME}</Text>
                        </Box>
                    )}
                </Box>}
            </Box>
        );
    });
};
