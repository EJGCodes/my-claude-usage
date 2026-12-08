import type { AlertDecision, LimitAlertResult } from "./alert-rules.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";

// Text that Claude Code shows the user: the Stop hook's usage line, the status line, & the SessionStart context

const DAY = 24 * 60 * 60 * 1000;

// "1:40 pm" today, "Thu 9:00 am" on another day within a week, "Dec 13, 9:00 am" further out
export function formatTime(time: number, now: number): string {
    let date: Date = new Date(time);
    let clock: string = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
    let isSameDay: boolean = date.toDateString() == new Date(now).toDateString();
    let text: string = clock;

    if (!isSameDay && Math.abs(time - now) < (6 * DAY)) {
        text = `${date.toLocaleDateString("en-US", { weekday: "short" })} ${clock}`;
    }
    else if (!isSameDay) {
        text = `${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${clock}`;
    }

    return text;
}

function formatPercent(percent: number): string {
    return `${Math.round(percent)}%`;
}

// How a limit is named in a sentence: "your 5-hour limit", "your weekly limit", "your Fable limit"
function getSentenceName(limit: LimitReading): string {
    let name: string = limit.label;

    if (limit.kind == LimitKind.WeeklyAll) {
        name = "weekly";
    }

    return name;
}

// The 5-hour (or temporary) limit leads; without one, the weekly limit does
function sortForLine(limits: LimitReading[]): LimitReading[] {
    let order: string[] = [LimitKind.Session, LimitKind.WeeklyAll];

    return limits.slice().sort((a, b) => {
        let rankA: number = order.indexOf(a.kind);
        let rankB: number = order.indexOf(b.kind);

        if (rankA < 0) {
            rankA = order.length;
        }

        if (rankB < 0) {
            rankB = order.length;
        }

        return rankA - rankB;
    });
}

// ********** Usage Line **********

export type UsageLineInput = {
    limits: LimitReading[];
    decision: AlertDecision | null;
    warning: string | null;
    lastCheckAt: number | null;
    isStale: boolean;
    now: number;
};

// As in the plan: "a & b", or "a, b, & c"
function joinList(items: string[]): string {
    let text: string = items.join("");

    if (items.length == 2) {
        text = `${items[0]} & ${items[1]}`;
    }
    else if (items.length > 2) {
        text = `${items.slice(0, -1).join(", ")}, & ${items[items.length - 1]}`;
    }

    return text;
}

// "at 1:40 pm" today, "on Thursday at 9:00 am" within a week, "on Dec 13 at 9:00 am" further out
function formatResetPhrase(time: number, now: number): string {
    let date: Date = new Date(time);
    let clock: string = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
    let phrase: string = `at ${clock}`;

    if (date.toDateString() != new Date(now).toDateString() && Math.abs(time - now) < (6 * DAY)) {
        phrase = `on ${date.toLocaleDateString("en-US", { weekday: "long" })} at ${clock}`;
    }
    else if (date.toDateString() != new Date(now).toDateString()) {
        phrase = `on ${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${clock}`;
    }

    return phrase;
}

function findLimit(limits: LimitReading[], key: string): LimitReading | null {
    return limits.find((limit) => limit.key == key) ?? null;
}

// "21% of your 5-hour limit and 20% of your weekly limit", for the results that match
function formatRiseList(limits: LimitReading[], decision: AlertDecision, isQuickNote: boolean): string {
    let parts: string[] = [];

    for (let i = 0; i < decision.results.length; i++) {
        let result: LimitAlertResult = decision.results[i]!;
        let limit: LimitReading | null = findLimit(limits, result.key);

        if (result.jump != null && result.isQuickNote == isQuickNote && limit != null) {
            parts.push(`${formatPercent(result.jump)} of your ${getSentenceName(limit)} limit`);
        }
    }

    return joinList(parts);
}

// "You've used 71% of your 5-hour limit & 44% of your weekly limit." Scoped limits get their own sentence
function formatTotals(sorted: LimitReading[]): string[] {
    let mainParts: string[] = [];
    let sentences: string[] = [];

    for (let i = 0; i < sorted.length; i++) {
        let limit: LimitReading = sorted[i]!;

        if (limit.kind == LimitKind.WeeklyScoped) {
            sentences.push(`Of your weekly ${limit.label} limit, you have used ${formatPercent(limit.percent)}.`);
        }
        else {
            mainParts.push(`${formatPercent(limit.percent)} of your ${getSentenceName(limit)} limit`);
        }
    }

    if (mainParts.length > 0) {
        sentences.unshift(`You've used ${joinList(mainParts)}.`);
    }

    return sentences;
}

// The next reset of the leading limit: the 5-hour limit, or the weekly one without it
function formatReset(sorted: LimitReading[], now: number): string | null {
    let sentence: string | null = null;

    for (let i = 0; i < sorted.length; i++) {
        let limit: LimitReading = sorted[i]!;
        let isCandidate: boolean = limit.kind != LimitKind.WeeklyScoped && limit.resetsAt != null;

        if (sentence == null && isCandidate) {
            sentence = `Your ${getSentenceName(limit)} limit resets ${formatResetPhrase(limit.resetsAt!, now)}.`;
        }
    }

    return sentence;
}

// Example: "Quick Note: This session took up 21% of your 5-hour limit. Heads up! You've used 78% of your 5-hour
// limit & 44% of your weekly limit. Of your weekly Fable limit, you have used 12%. Your 5-hour limit resets at
// 1:40 pm."
export function formatUsageLine(input: UsageLineInput): string {
    let sorted: LimitReading[] = sortForLine(input.limits);
    let sentences: string[] = [];
    let reset: string | null = formatReset(sorted, input.now);

    if (input.decision != null && input.decision.isQuickNote) {
        sentences.push(`Quick Note: This session took up ${formatRiseList(input.limits, input.decision, true)}.`);
    }

    if (input.decision != null && input.decision.isHeadsUp) {
        sentences.push("Heads up!");
    }

    // A Quick Note replaces this sentence for the limits it names
    if (input.decision != null) {
        let jumps: string = formatRiseList(input.limits, input.decision, false);

        if (jumps.length > 0) {
            sentences.push(`This session used ${jumps}.`);
        }
    }

    sentences.push(...formatTotals(sorted));

    if (reset != null) {
        sentences.push(reset);
    }

    if (input.isStale && input.lastCheckAt != null) {
        sentences.push("Note that these numbers may be higher now, since My Claude Usage last checked them "
            + `${formatResetPhrase(input.lastCheckAt, input.now)}.`);
    }

    if (input.warning != null) {
        sentences.push(input.warning);
    }

    return sentences.join(" ");
}

// ********** Status Line **********

// Example: "5-hour 42% · resets 11:40 pm | Weekly 32% | Fable 12%"
export function formatStatusLine(limits: LimitReading[], isStale: boolean, lastCheckAt: number | null,
                                 now: number): string {
    let sorted: LimitReading[] = sortForLine(limits);
    let parts: string[] = [];

    for (let i = 0; i < sorted.length; i++) {
        let part: string = `${sorted[i]!.label} ${formatPercent(sorted[i]!.percent)}`;

        if (i == 0 && sorted[i]!.resetsAt != null) {
            part = `${part} · resets ${formatTime(sorted[i]!.resetsAt!, now)}`;
        }

        parts.push(part);
    }

    if (isStale && lastCheckAt != null) {
        parts.push(`last checked ${formatTime(lastCheckAt, now)}`);
    }

    return parts.join(" | ");
}

// ********** Session Context **********

// Background for Claude at session start; it isn't a notification and isn't shown to the user
export function formatSessionContext(limits: LimitReading[], isStatusLineHidden: boolean, now: number): string {
    let sorted: LimitReading[] = sortForLine(limits);
    let parts: string[] = [];
    let context: string = "";

    for (let i = 0; i < sorted.length; i++) {
        let part: string = `${getSentenceName(sorted[i]!)} limit ${formatPercent(sorted[i]!.percent)} used`;

        if (sorted[i]!.resetsAt != null) {
            part = `${part}, resets ${formatTime(sorted[i]!.resetsAt!, now)}`;
        }

        parts.push(part);
    }

    context = `My Claude Usage (an unofficial usage tracker) reports the user's plan limits: ${parts.join("; ")}. `
        + "This is background for answering questions about usage, limits, or reset times. Don't bring usage up "
        + "otherwise; when it matters, My Claude Usage shows the user its own line after your reply.";

    if (isStatusLineHidden) {
        context = `${context} If the user asks why the My Claude Usage status line isn't showing: another status `
            + "line was already set up and takes priority. They can turn on \"Show My Claude Usage status line\" "
            + "in My Claude Usage settings to replace it.";
    }

    return context;
}
