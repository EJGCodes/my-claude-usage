import type { AlertDecision, LimitAlertResult } from "./alert-rules.ts";
import { formatDuration } from "./forecast.ts";
import type { Forecast } from "./forecast.ts";
import { LimitKind } from "./types.ts";
import type { LimitReading } from "./types.ts";

// Text that Claude Code shows the user: the Stop hook's usage line, the status line, & the SessionStart context

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

// Reset times can arrive a fraction of a second early (11:39:59.9), so times are shown to the nearest minute
function roundToMinute(time: number): number {
    return Math.round(time / MINUTE) * MINUTE;
}

// "1:40 pm" today, "Thu 9:00 am" on another day within a week, "Dec 13, 9:00 am" further out
export function formatTime(time: number, now: number): string {
    let date: Date = new Date(roundToMinute(time));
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

// "100% (wrapping up)" while Claude Code finishes a response past the limit
export function formatLimitPercent(limit: LimitReading): string {
    let text: string = formatPercent(limit.percent);

    if (limit.isWrappingUp === true) {
        text = `${text} (wrapping up)`;
    }

    return text;
}

// How a limit is named in a sentence: "your 5-hour limit", "your weekly limit", "your Fable limit", or "your team's
// weekly limit" for one the team shares
function getSentenceName(limit: LimitReading): string {
    let name: string = limit.label;

    if (limit.kind == LimitKind.WeeklyAll) {
        name = "weekly";
    }
    else if (limit.label.startsWith("Team ")) {
        name = `team's ${limit.label.slice("Team ".length)}`;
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

// Each sentence has several phrasings so the line doesn't read the same every time; the order never changes.
// The first phrasing of each is the plan's own wording. "Heads up!" is the one fixed phrase

type Phrasing = (first: string, second: string) => string;

// "This session" becomes "this session" mid-sentence
function lowerFirst(text: string): string {
    return `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}

// The opener varies too; the sentence still comes first
const QUICK_NOTE_PHRASINGS: Phrasing[] = [
    (subject, list) => `Quick Note: ${subject} took up ${list}.`,
    (subject, list) => `Just so you know, ${lowerFirst(subject)} used ${list}.`,
    (subject, list) => `Worth noting: ${lowerFirst(subject)} went through ${list}.`,
    (subject, list) => `For reference, ${lowerFirst(subject)} accounted for ${list}.`,
    (subject, list) => `A quick note: ${lowerFirst(subject)} took ${list}.`
];

const JUMP_PHRASINGS: Phrasing[] = [
    (subject, list) => `${subject} used ${list}.`,
    (subject, list) => `${subject} took ${list}.`,
    (subject, list) => `${subject} went through ${list}.`,
    (subject, list) => `${subject} took up ${list}.`
];

const TOTALS_PHRASINGS: Phrasing[] = [
    (_subject, list) => `You've used ${list}.`,
    (_subject, list) => `So far you've used ${list}.`,
    (_subject, list) => `You're now at ${list}.`,
    (_subject, list) => `Your usage is now ${list}.`
];

// Takes the limit's name, such as "weekly Fable limit", and its percentage
const SCOPED_PHRASINGS: Phrasing[] = [
    (name, percent) => `Of your ${name}, you have used ${percent}.`,
    (name, percent) => `Your ${name} is at ${percent}.`,
    (name, percent) => `On your ${name}, you've used ${percent}.`,
    (name, percent) => `You've also used ${percent} of your ${name}.`
];

// Takes the limit's name, such as "5-hour", and when it resets
const RESET_PHRASINGS: Phrasing[] = [
    (name, when) => `Your ${name} limit resets ${when}.`,
    (name, when) => `The ${name} limit resets ${when}.`,
    (name, when) => `Your ${name} limit starts over ${when}.`,
    (name, when) => `Your ${name} limit refreshes ${when}.`
];

const STALE_PHRASINGS: Phrasing[] = [
    (_subject, when) => `Note that these numbers may be higher now, since My Claude Usage last checked them ${when}.`,
    (_subject, when) => `Note that usage may be higher by now; My Claude Usage last checked it ${when}.`,
    (_subject, when) => `Note that the real numbers could be higher now, as the last check was ${when}.`
];

// Takes the limit's name and "about 1 hour 20 minutes, around 10:45 pm"
const RUN_OUT_PHRASINGS: Phrasing[] = [
    (name, when) => `At your current pace, you'll run out of your ${name} limit in ${when}.`,
    (name, when) => `At this pace, your ${name} limit runs out in ${when}.`,
    (name, when) => `If you keep going like this, you'll hit your ${name} limit in ${when}.`,
    (name, when) => `Going at this rate, your ${name} limit would be used up in ${when}.`
];

// Returns an index below count; random in the app, fixed in tests
export type PhrasingPicker = (count: number) => number;

export function pickRandomPhrasing(count: number): number {
    return Math.floor(Math.random() * count);
}

function pickPhrasing(phrasings: Phrasing[], picker: PhrasingPicker): Phrasing {
    let index: number = Math.min(Math.max(picker(phrasings.length), 0), phrasings.length - 1);

    return phrasings[index]!;
}

// Claude Code measures per session and chat per task, so the subject is "This session" or "That task"
export type UsageLineInput = {
    subject: string;
    picker: PhrasingPicker;
    limits: LimitReading[];
    forecasts: Map<string, Forecast>;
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

// "at 1:40 pm" today, "tomorrow at 12:19 am", "on Thursday at 9:00 am" within a week, "on Dec 13 at 9:00 am"
export function formatResetPhrase(time: number, now: number): string {
    let date: Date = new Date(roundToMinute(time));
    let clock: string = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
    let isTomorrow: boolean = date.toDateString() == new Date(now + DAY).toDateString();
    let phrase: string = `at ${clock}`;

    if (isTomorrow) {
        phrase = `tomorrow at ${clock}`;
    }
    else if (date.toDateString() != new Date(now).toDateString() && Math.abs(time - now) < (6 * DAY)) {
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
function formatTotals(sorted: LimitReading[], picker: PhrasingPicker): string[] {
    let mainParts: string[] = [];
    let sentences: string[] = [];

    for (let i = 0; i < sorted.length; i++) {
        let limit: LimitReading = sorted[i]!;

        if (limit.kind == LimitKind.WeeklyScoped) {
            let name: string = `weekly ${limit.label} limit`;
            sentences.push(pickPhrasing(SCOPED_PHRASINGS, picker)(name, formatLimitPercent(limit)));
        }
        else {
            mainParts.push(`${formatLimitPercent(limit)} of your ${getSentenceName(limit)} limit`);
        }
    }

    if (mainParts.length > 0) {
        sentences.unshift(pickPhrasing(TOTALS_PHRASINGS, picker)("", joinList(mainParts)));
    }

    return sentences;
}

// The next reset of the leading limit: the 5-hour limit, or the weekly one without it
function formatReset(sorted: LimitReading[], now: number, picker: PhrasingPicker): string | null {
    let sentence: string | null = null;

    for (let i = 0; i < sorted.length; i++) {
        let limit: LimitReading = sorted[i]!;
        let isCandidate: boolean = limit.kind != LimitKind.WeeklyScoped && limit.resetsAt != null;

        if (sentence == null && isCandidate) {
            sentence = pickPhrasing(RESET_PHRASINGS, picker)(getSentenceName(limit),
                                                             formatResetPhrase(limit.resetsAt!, now));
        }
    }

    return sentence;
}

// Only limits on pace to run out before they reset get a sentence
function formatRunOuts(sorted: LimitReading[], forecasts: Map<string, Forecast>, now: number,
                       picker: PhrasingPicker): string[] {
    let sentences: string[] = [];

    for (let i = 0; i < sorted.length; i++) {
        let forecast: Forecast | undefined = forecasts.get(sorted[i]!.key);

        if (forecast != null && forecast.isBeforeReset && forecast.runsOutAt != null) {
            let duration: string = formatDuration(forecast.runsOutAt - now);
            let when: string = `${duration}, around ${formatTime(forecast.runsOutAt, now)}`;
            let name: string = getSentenceName(sorted[i]!);

            if (sorted[i]!.kind == LimitKind.WeeklyScoped) {
                name = `weekly ${name}`;
            }

            sentences.push(pickPhrasing(RUN_OUT_PHRASINGS, picker)(name, when));
        }
    }

    return sentences;
}

// The Quick Note on its own, for a toast or push: "Just so you know, this session used 21% of your 5-hour limit."
export function formatQuickNote(subject: string, limits: LimitReading[], decision: AlertDecision,
                                picker: PhrasingPicker): string {
    return pickPhrasing(QUICK_NOTE_PHRASINGS, picker)(subject, formatRiseList(limits, decision, true));
}

// Example: "Quick Note: This session took up 21% of your 5-hour limit. Heads up! You've used 78% of your 5-hour
// limit & 44% of your weekly limit. Of your weekly Fable limit, you have used 12%. Your 5-hour limit resets at
// 1:40 pm."
export function formatUsageLine(input: UsageLineInput): string {
    let sorted: LimitReading[] = sortForLine(input.limits);
    let sentences: string[] = [];
    let reset: string | null = formatReset(sorted, input.now, input.picker);

    if (input.decision != null && input.decision.isQuickNote) {
        sentences.push(formatQuickNote(input.subject, input.limits, input.decision, input.picker));
    }

    if (input.decision != null && input.decision.isHeadsUp) {
        sentences.push("Heads up!");
    }

    // A Quick Note replaces this sentence for the limits it names
    if (input.decision != null) {
        let jumps: string = formatRiseList(input.limits, input.decision, false);

        if (jumps.length > 0) {
            sentences.push(pickPhrasing(JUMP_PHRASINGS, input.picker)(input.subject, jumps));
        }
    }

    sentences.push(...formatTotals(sorted, input.picker));

    if (reset != null) {
        sentences.push(reset);
    }

    sentences.push(...formatRunOuts(sorted, input.forecasts, input.now, input.picker));

    if (input.isStale && input.lastCheckAt != null) {
        let when: string = formatResetPhrase(input.lastCheckAt, input.now);
        sentences.push(pickPhrasing(STALE_PHRASINGS, input.picker)("", when));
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
        let part: string = `${sorted[i]!.label} ${formatLimitPercent(sorted[i]!)}`;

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
export function formatSessionContext(limits: LimitReading[], isStatusLineHidden: boolean, isStale: boolean,
                                     lastCheckAt: number | null, now: number): string {
    let sorted: LimitReading[] = sortForLine(limits);
    let parts: string[] = [];
    let context: string = "";

    for (let i = 0; i < sorted.length; i++) {
        let part: string = `${getSentenceName(sorted[i]!)} limit ${formatLimitPercent(sorted[i]!)} used`;

        if (sorted[i]!.resetsAt != null) {
            part = `${part}, resets ${formatTime(sorted[i]!.resetsAt!, now)}`;
        }

        parts.push(part);
    }

    context = `My Claude Usage (an unofficial usage tracker) reports the user's plan limits: ${parts.join("; ")}. `
        + "This is background for answering questions about usage, limits, or reset times. Don't bring usage up "
        + "otherwise; when it matters, My Claude Usage shows the user its own line after your reply.";

    if (isStale && lastCheckAt != null) {
        context = `${context} These numbers were last checked at ${formatTime(lastCheckAt, now)} and may be `
            + "higher now.";
    }

    if (isStatusLineHidden) {
        context = `${context} If the user asks why the My Claude Usage status line isn't showing: another status `
            + "line was already set up and takes priority. They can turn on \"Show My Claude Usage status line\" "
            + "in My Claude Usage settings to replace it.";
    }

    return context;
}

// ********** Copy Usage **********

// "A and B", or "A, B, and C": the copied text is plain prose, so it uses "and" rather than "&"
function joinWithAnd(items: string[]): string {
    let text: string = items.join("");

    if (items.length == 2) {
        text = `${items[0]} and ${items[1]}`;
    }
    else if (items.length > 2) {
        text = `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
    }

    return text;
}

// What "Copy usage" puts on the clipboard, in the user's own voice, ready to paste into any Claude chat: "My Claude
// usage as of 1:20 pm: I've used 48% of my 5-hour limit and 31% of my weekly limit. I've also used 12% of my weekly
// Fable limit. My 5-hour limit resets at 1:40 pm." It says when old numbers were last updated
export function formatCopyText(limits: LimitReading[], takenAt: number, isStale: boolean, now: number): string | null {
    let text: string | null = null;

    if (limits.length > 0) {
        let sorted: LimitReading[] = sortForLine(limits);
        let mainParts: string[] = [];
        let scopedParts: string[] = [];
        let sentences: string[] = [];
        let lead: LimitReading = sorted[0]!;
        let asOf: string = `as of ${formatTime(takenAt, now)}`;

        for (let i = 0; i < sorted.length; i++) {
            let limit: LimitReading = sorted[i]!;

            if (limit.kind == LimitKind.WeeklyScoped) {
                scopedParts.push(`${formatLimitPercent(limit)} of my weekly ${limit.label} limit`);
            }
            else {
                mainParts.push(`${formatLimitPercent(limit)} of my ${getSentenceName(limit)} limit`);
            }
        }

        // The Fable sentence follows the main one, so it says "also"; alone it doesn't
        if (mainParts.length > 0) {
            sentences.push(`I've used ${joinWithAnd(mainParts)}.`);
        }

        if (scopedParts.length > 0 && mainParts.length > 0) {
            sentences.push(`I've also used ${joinWithAnd(scopedParts)}.`);
        }
        else if (scopedParts.length > 0) {
            sentences.push(`I've used ${joinWithAnd(scopedParts)}.`);
        }

        if (isStale) {
            asOf = `${asOf}, when it last updated`;
        }

        if (lead.resetsAt != null) {
            sentences.push(`My ${getSentenceName(lead)} limit resets ${formatResetPhrase(lead.resetsAt, now)}.`);
        }

        text = `My Claude usage ${asOf}: ${sentences.join(" ")}`;
    }

    return text;
}
