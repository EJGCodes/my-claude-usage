import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { ContextView } from "../types";
import { trySetAppSetting } from "./app-settings";
import { readContext } from "./context";
import { findDataFolder, readIsShown } from "./data-folder";

// Shows what fills the context window in a panel above the prompt, in the terminal and the desktop app's Code tab.
// /context-panel turns it on or off, through the My Claude Usage app's setting

const REFRESH_INTERVAL = 5000;
const COMMAND = "context-panel";
const SETTING = "isModContextShown";

// Narrower than this, the bar goes and the number stays
const MIN_BAR_COLUMNS = 70;
const BAR_WIDTH = 48;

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
    let next: boolean = await readIsShown($, folder);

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

        if (folder != null && (await trySetAppSetting($, folder, SETTING, next))) {
            await update($, IS_SHOWN, () => next);
            text = "Context panel is off.";

            if (next) {
                text = "Context panel is on.";
            }
        }
        else {
            text = "My Claude Usage isn't running, so the context panel can't be changed right now.";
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

    // The context changes with each reply and each compaction; a subagent's turns don't fill this window
    on("turn.complete", async ($, e, next) => {
        if (e.agentId == null) {
            await refreshContext($);
        }

        return next(e);
    });

    on("session.compact", async ($, e, next) => {
        let result = await next(e);

        await refreshContext($);
        return result;
    });

    on("command.run", { command: COMMAND }, async ($, e) => {
        return { text: await runCommand($, e.args, folder), isTextDisplayOnly: true };
    });

    on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
        let context: ContextView | null = await read($, CONTEXT);

        if (context == null || !(await read($, IS_SHOWN)) || e.props.hasSurvey) {
            return next(e);
        }

        let { Box, Text } = $.ui.resolve(e);
        let hasBar: boolean = e.props.bodyColumns >= MIN_BAR_COLUMNS;
        let barHeight: number = 0.5;
        // One column wide and half a row tall is about square in the desktop app; a terminal draws a whole cell
        let swatchWidth: number = 1;
        let swatchHeight: number = 0.5;
        let trackColor: string = "promptBorder";

        // A terminal draws whole cells only
        if (e.surface == "terminal") {
            barHeight = 1;
            swatchHeight = 1;
            trackColor = "userMessageBackground";
        }

        // Everything centered: the bar beside its label, then each category
        return (
            <Box flexDirection="column" alignItems="center" rowGap={1} paddingX={EDGE_SPACE}>
                <Box gap={1} alignItems="center" justifyContent="center">
                    <Text weight="semibold">Context:</Text>
                    <Box gap={1} alignItems="center">
                        {hasBar && (
                            <Box width={BAR_WIDTH} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                                {context.parts.map((part) => (
                                    <Box width={toWidth(part.share)} height={barHeight}
                                         backgroundColor={part.color} />
                                ))}
                                <Box flexGrow={1} />
                                {context.reserveShare > 0 && (
                                    <Box width={toWidth(context.reserveShare)} height={barHeight}
                                         backgroundColor="inactive" />
                                )}
                            </Box>
                        )}
                        <Text weight="semibold" tabular>{`${context.percent}%`}</Text>
                    </Box>
                </Box>
                <Box width="100%" flexWrap="wrap" justifyContent="center" columnGap={2}>
                    {context.parts.map((part) => (
                        <Box gap={1} alignItems="center" flexShrink={0}>
                            <Box width={swatchWidth} height={swatchHeight} flexShrink={0}
                                 backgroundColor={part.color} />
                            <Text size="caption">{getShortName(part.name)}</Text>
                        </Box>
                    ))}
                    {context.reserveShare > 0 && (
                        <Box gap={1} alignItems="center" flexShrink={0}>
                            <Box width={swatchWidth} height={swatchHeight} flexShrink={0} backgroundColor="inactive" />
                            <Text size="caption">{RESERVE_NAME}</Text>
                        </Box>
                    )}
                </Box>
            </Box>
        );
    });
};
