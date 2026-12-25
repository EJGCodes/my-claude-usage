import type { EngineInterface } from "claude-code";

import type { ContextView } from "../types";

// What fills the context window, as /context estimates it. Worked out on this computer, so it sends no request and
// uses none of the plan's limits

const RESERVE_KINDS: string[] = ["buffer"];

// The Claude app's context view colors, except MCP tools, which are pink here rather than the app's orange: messages
// blue, system tools teal, and what was added since an update purple
const APP_COLORS: [string, string][] = [
    ["messages", "#5b8def"],
    ["mcp_tools", "#e86ab0"],
    ["system_tools", "#2a9d8f"]
];
const ADDED_COLOR = "#8b6fe0";

// The app draws every other category gray; these take the Snowy Village theme's colors instead, in order, so only
// unused space is gray. Its colors closest to the app's own come last
const OTHER_COLORS: string[] = [
    "#f2bb5e",
    "#e0675a",
    "#b6f0c2",
    "#eaf2f8",
    "#7fb4ff",
    "#9a8cf0",
    "#5fe2bf",
    "#d97757"
];

type ContextRow = {
    id?: string;
    name: string;
};

type UsedRow = ContextRow & { tokens: number };

// MCP tools and MCP server instructions are two rows in /context; the panel shows them as one
function getIsMCP(row: ContextRow): boolean {
    return row.id == "mcp_tools" || row.name.toLowerCase().includes("mcp");
}

function mergeMCPRows(rows: UsedRow[]): UsedRow[] {
    let merged: UsedRow[] = rows.filter((row) => !getIsMCP(row));
    let mcpTokens: number = 0;

    for (let i = 0; i < rows.length; i++) {
        if (getIsMCP(rows[i]!)) {
            mcpTokens += rows[i]!.tokens;
        }
    }

    if (mcpTokens > 0) {
        merged.push({ id: "mcp_tools", name: "MCP", tokens: mcpTokens });
    }

    return merged;
}

// otherIndex counts the categories that aren't one of the app's own colors, so each gets the next color in turn
function getAppColor(row: ContextRow, otherIndex: number): string {
    let color: string = OTHER_COLORS[otherIndex % OTHER_COLORS.length]!;

    if (row.name.toLowerCase().includes("added since")) {
        color = ADDED_COLOR;
    }

    for (let i = 0; i < APP_COLORS.length; i++) {
        if (row.id == APP_COLORS[i]![0]) {
            color = APP_COLORS[i]![1];
        }
    }

    return color;
}

function getHasAppColor(row: ContextRow): boolean {
    return row.name.toLowerCase().includes("added since") || APP_COLORS.some((entry) => entry[0] == row.id);
}

export async function readContext($: EngineInterface): Promise<ContextView | null> {
    let view: ContextView | null = null;

    try {
        let { context } = await $.session.usage({ breakdown: "summary" });
        let breakdown = context.breakdown;

        if (breakdown != null && breakdown.rawMaxTokens > 0) {
            let parts: UsedRow[] = mergeMCPRows(breakdown.categories.filter((row) => {
                return row.kind == "used" && row.tokens > 0;
            }));
            let reserve: number = 0;

            for (let i = 0; i < breakdown.categories.length; i++) {
                let row = breakdown.categories[i]!;

                if (RESERVE_KINDS.includes(row.kind)) {
                    reserve += row.tokens;
                }
            }

            parts.sort((a, b) => b.tokens - a.tokens);

            let otherCount: number = 0;

            view = {
                percent: breakdown.percentage,
                parts: parts.map((row) => {
                    let share: number = (row.tokens / breakdown!.rawMaxTokens) * 100;
                    let color: string = getAppColor(row, otherCount);

                    if (!getHasAppColor(row)) {
                        otherCount += 1;
                    }

                    return { name: row.name, color: color, share: share };
                }),
                reserveShare: (reserve / breakdown.rawMaxTokens) * 100
            };
        }
    }
    catch (error) {
        view = null;
    }

    return view;
}
