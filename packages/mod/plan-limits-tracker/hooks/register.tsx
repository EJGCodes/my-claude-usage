import { atom, read, update } from "claude-code";
import type { EngineInterface, Register } from "claude-code";

import type { ModLimit, ModView } from "../types";
import { trySetAppSetting } from "./app-settings";
import { findDataFolder, parseView } from "./view-file";

// Shows the user's Claude plan limits in a panel above the prompt, in the terminal and the desktop app's Code tab. The
// My Claude Usage app decides what to show and writes it to a file; this draws it. /limits-panel turns it on or off,
// through the app's setting

const REFRESH_INTERVAL = 5000;
const COMMAND = "limits-panel";
const SETTING = "isModEnabled";

// The first two limits share the row with the label; any more (such as Fable) get a centered row of their own
const LIMITS_PER_ROW = 2;

// Narrower than this, the bars go and the numbers stay
const MIN_BAR_COLUMNS = 70;
const BAR_WIDTH = 16;

// Space between the panel's content and its edges
const EDGE_SPACE = 2;

const VIEW = atom({ plugin: "plan-limits-tracker", key: "view" } as const, null);

// ********** Reading **********

async function refreshView($: EngineInterface, path: string): Promise<void> {
    let next: ModView | null = null;

    try {
        next = parseView(await $.fs.read(path), await $.clock.now());
    }
    catch (error) {
        // No file means the app isn't running, so there's nothing to show
        next = null;
    }

    // Writing redraws the band, so only a real change is written
    if (JSON.stringify(await read($, VIEW)) != JSON.stringify(next)) {
        await update($, VIEW, () => next);
    }
}

// ********** Command **********

// Shows the change right away; the app's next file, a few seconds later, has it too
function applyLimitsSetting(view: ModView | null, isOn: boolean): ModView | null {
    let next: ModView | null = view;

    if (view != null) {
        next = { ...view, isLimitsOn: isOn, isShown: isOn && view.isShown };
    }

    return next;
}

// "on" or "off" sets it; nothing switches it
async function runCommand($: EngineInterface, args: string, folder: string | null): Promise<string> {
    let view: ModView | null = await read($, VIEW);
    let word: string = args.trim().toLowerCase();
    let text: string = `Use /${COMMAND}, /${COMMAND} on, or /${COMMAND} off.`;

    if (word == "" || word == "on" || word == "off") {
        let next: boolean = !(view?.isLimitsOn ?? true);

        if (word != "") {
            next = word == "on";
        }

        if (folder != null && (await trySetAppSetting($, folder, SETTING, next))) {
            await update($, VIEW, (current) => applyLimitsSetting(current, next));
            text = "Limits panel is off.";

            if (next) {
                text = "Limits panel is on.";
            }
        }
        else {
            text = "My Claude Usage isn't running, so the limits panel can't be changed right now.";
        }
    }

    return text;
}

// ********** Drawing **********

function getColor(limit: ModLimit): string {
    let color: string = "claude";

    if (limit.tone == "urgent") {
        color = "error";
    }
    else if (limit.tone == "warning") {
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
            description: "Show or hide your plan limits above the prompt",
            argumentHint: "[on|off]"
        });

        if (folder != null) {
            let path: string = `${folder}/mod.json`;

            await refreshView($, path);
            $.clock.every(REFRESH_INTERVAL, () => {
                refreshView($, path);
            });
        }

        return next(e);
    });

    on("command.run", { command: COMMAND }, async ($, e) => {
        return { text: await runCommand($, e.args, folder), isTextDisplayOnly: true };
    });

    on("ui.render", { component: "AbovePrompt" }, async ($, e, next) => {
        let view: ModView | null = await read($, VIEW);

        if (view == null || !view.isShown || view.limits.length == 0 || e.props.hasSurvey) {
            return next(e);
        }

        let { Box, Text } = $.ui.resolve(e);
        let hasBars: boolean = e.props.bodyColumns >= MIN_BAR_COLUMNS;
        let barHeight: number = 0.5;
        let trackColor: string = "promptBorder";
        let rowLimits: ModLimit[] = view.limits.slice(0, LIMITS_PER_ROW);
        let extraLimits: ModLimit[] = view.limits.slice(LIMITS_PER_ROW);

        // A terminal draws whole cells only
        if (e.surface == "terminal") {
            barHeight = 1;
            trackColor = "userMessageBackground";
        }

        let drawLimit: (limit: ModLimit) => JSX.Element = (limit) => (
            <Box gap={1} alignItems="center" flexShrink={0}>
                <Text>{limit.label}</Text>
                {hasBars && (
                    <Box width={BAR_WIDTH} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                        <Box width={`${Math.min(limit.percent, 100)}%`} height={barHeight}
                             backgroundColor={getColor(limit)} />
                    </Box>
                )}
                <Text weight="semibold" tabular>{`${limit.percent}%`}</Text>
                {view!.isFull && limit.resets != null && <Text dimColor>{limit.resets}</Text>}
            </Box>
        );

        // Everything centered: the label and the first limits, any more on a row of their own, then the pace
        return (
            <Box flexDirection="column" alignItems="center" rowGap={1} paddingX={EDGE_SPACE}>
                <Box flexWrap="wrap" justifyContent="center" columnGap={3} rowGap={1} alignItems="center">
                    <Text weight="semibold">Limits:</Text>
                    {rowLimits.map((limit) => drawLimit(limit))}
                </Box>
                {extraLimits.length > 0 && (
                    <Box width="100%" flexWrap="wrap" justifyContent="center" columnGap={3}>
                        {extraLimits.map((limit) => drawLimit(limit))}
                    </Box>
                )}
                {view.isFull && view.note != null && <Text dimColor>{view.note}</Text>}
            </Box>
        );
    });
};
