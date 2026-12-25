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

// Narrower than this, the bars go and the numbers stay; in VS Code one bar stays down to the second width, and below
// that every limit is text
const MIN_BAR_COLUMNS = 70;
const MIN_VSCODE_BAR_COLUMNS = 40;
const BAR_WIDTH = 16;

// Where VS Code is narrow, one limit keeps its bar and the others show their numbers: the 5-hour one, the weekly one
// once it reaches the app's switch level (as the tray menu does), or Fable while Fable answers, unless the other is
// fuller
const DEFAULT_WEEKLY_SWITCH_LEVEL = 90;

// Space between the panel's content and its edges
const EDGE_SPACE = 2;


const VIEW = atom({ plugin: "plan-limits-tracker", key: "view" } as const, null);
const MODEL = atom({ plugin: "plan-limits-tracker", key: "model" } as const, null);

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

// The model the chat runs on, from the context breakdown before the first reply
async function readModel($: EngineInterface): Promise<string | null> {
    let model: string | null = null;

    try {
        let { context } = await $.session.usage({ breakdown: "summary" });

        model = context.breakdown?.model ?? null;
    }
    catch (error) {
        model = null;
    }

    return model;
}

async function setModel($: EngineInterface, model: string | null): Promise<void> {
    if (model != null && (await read($, MODEL)) != model) {
        await update($, MODEL, () => model);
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

// "100% (wrapping up)" while Claude Code finishes a response past the limit
function formatPercent(limit: ModLimit): string {
    let text: string = `${limit.percent}%`;

    if (limit.isWrappingUp === true) {
        text = `${limit.percent}% (wrapping up)`;
    }

    return text;
}

// VS Code's bars stay orange; elsewhere they warn by color
function getFillColor(limit: ModLimit, surface: string): string {
    let color: string = "claude";

    if (surface != "vscode") {
        color = getColor(limit);
    }

    return color;
}

// The app names each limit's kind; an older app doesn't, so its label stands in
function getKind(limit: ModLimit): string {
    let kind: string = limit.kind ?? "other";

    if (limit.kind == null) {
        let label: string = limit.label.toLowerCase();

        if (label == "5-hour") {
            kind = "session";
        }
        else if (label == "weekly" || label == "fable") {
            kind = label;
        }
    }

    return kind;
}

// The one limit VS Code shows
function chooseShownLimit(view: ModView, model: string | null): ModLimit | null {
    let session: ModLimit | null = view.limits.find((limit) => getKind(limit) == "session") ?? null;
    let weekly: ModLimit | null = view.limits.find((limit) => getKind(limit) == "weekly") ?? null;
    let fable: ModLimit | null = view.limits.find((limit) => getKind(limit) == "fable") ?? null;
    let switchLevel: number = view.weeklySwitchLevel ?? DEFAULT_WEEKLY_SWITCH_LEVEL;
    let isOnFable: boolean = model != null && model.toLowerCase().includes("fable");
    let chosen: ModLimit | null = session ?? weekly ?? view.limits[0] ?? null;

    if (weekly != null && (session == null || weekly.percent >= switchLevel)) {
        chosen = weekly;
    }

    if (isOnFable && fable != null && (chosen == null || fable.percent >= chosen.percent)) {
        chosen = fable;
    }

    return chosen;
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

        await setModel($, await readModel($));

        if (folder != null) {
            let path: string = `${folder}/mod.json`;

            await refreshView($, path);
            $.clock.every(REFRESH_INTERVAL, () => {
                refreshView($, path);
            });
        }

        return next(e);
    });

    // A /model switch shows from the next reply, which names the model that answered; a subagent's doesn't count
    on("turn.complete", async ($, e, next) => {
        if (e.agentId == null) {
            await setModel($, e.usage?.model ?? null);
        }

        return next(e);
    });

    // A failure still answers, so the command never hangs or shows an error
    on("command.run", { command: COMMAND }, async ($, e) => {
        return { text: await runCommand($, e.args, folder), isTextDisplayOnly: true };
    }).catch(() => {
        return { text: "The limits panel couldn't be changed. Try again in a moment.", isTextDisplayOnly: true };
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

        // VS Code's chat is usually narrow: there one limit keeps its bar and the others show their numbers, beside it
        // or wrapped underneath, all centered; at its narrowest every limit is text
        if (e.surface == "vscode" && !hasBars) {
            let shown: ModLimit | null = chooseShownLimit(view, await read($, MODEL));
            let others: ModLimit[] = view.limits.filter((limit) => limit != shown);
            let hasOneBar: boolean = e.props.bodyColumns >= MIN_VSCODE_BAR_COLUMNS;

            if (shown == null) {
                return next(e);
            }

            return (
                <Box flexWrap="wrap" justifyContent="center" alignItems="center" columnGap={3} rowGap={0.5}
                     paddingX={EDGE_SPACE} paddingTop={0.5}>
                    <Box gap={1} alignItems="center" flexShrink={0}>
                        <Text weight="semibold">Limits:</Text>
                        <Text>{shown.label}</Text>
                        {hasOneBar && (
                            <Box width={BAR_WIDTH} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                                <Box width={`${Math.min(shown.percent, 100)}%`} height={barHeight}
                                     backgroundColor="claude" />
                            </Box>
                        )}
                        <Text weight="semibold" tabular>{formatPercent(shown)}</Text>
                    </Box>
                    {others.map((limit) => (
                        <Box gap={1} flexShrink={0}>
                            <Text>{limit.label}</Text>
                            <Text weight="semibold" tabular>{formatPercent(limit)}</Text>
                        </Box>
                    ))}
                </Box>
            );
        }

        // A terminal draws whole cells only
        if (e.surface == "terminal") {
            barHeight = 1;
            trackColor = "userMessageBackground";
        }

        // VS Code's bars stay orange, its rows clear of the label VS Code draws above them
        let drawLimit: (limit: ModLimit) => JSX.Element = (limit) => (
            <Box gap={1} alignItems="center" flexShrink={0}>
                <Text>{limit.label}</Text>
                {hasBars && (
                    <Box width={BAR_WIDTH} height={barHeight} flexShrink={0} backgroundColor={trackColor}>
                        <Box width={`${Math.min(limit.percent, 100)}%`} height={barHeight}
                             backgroundColor={getFillColor(limit, e.surface)} />
                    </Box>
                )}
                <Text weight="semibold" tabular>{formatPercent(limit)}</Text>
                {view!.isFull && limit.resets != null && <Text dimColor>{limit.resets}</Text>}
            </Box>
        );
        let topSpace: number = 0;

        if (e.surface == "vscode") {
            topSpace = 0.5;
        }

        // Everything centered: the label and the first limits, any more on a row of their own, then the pace
        return (
            <Box flexDirection="column" alignItems="center" rowGap={1} paddingX={EDGE_SPACE} paddingTop={topSpace}>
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
