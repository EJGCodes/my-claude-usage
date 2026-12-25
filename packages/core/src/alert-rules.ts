import { getIsResetDrop } from "./limit-window.ts";

// Alert rules from section 5 of the plan: decide when a usage line is shown; they never affect tracking

// A window counts as new when its reset time moves by more than this
const RESET_TOLERANCE = 5 * 60 * 1000;

// Levels are the ones the user has switched on; defaults are lines at 40% and 60% and "Heads up!" at 75% and 90%
export type AlertSettings = {
    lineLevels: number[];
    headsUpLevels: number[];
    isEveryMessageEnabled: boolean;
    everyMessageLevel: number;
    isJumpLineEnabled: boolean;
    jumpSize: number;
    jumpFloor: number;
    isQuickNoteEnabled: boolean;
    quickNoteSize: number;
};

// Per limit and per window: which levels already produced a line
export type LimitAlertState = {
    windowResetsAt: number | null;
    lastPercent: number | null;
    firedLevels: number[];
    lastJumpAt: number | null;
};

// Desktop chat passes one task's rise as both; Claude Code passes its session total only when a new step is passed
export type LimitAlertInput = {
    key: string;
    percent: number;
    resetsAt: number | null;
    jumpRise: number | null;
    quickNoteRise: number | null;
};

export type LimitAlertResult = {
    key: string;
    shouldShow: boolean;
    isHeadsUp: boolean;
    isQuickNote: boolean;
    jump: number | null;
    state: LimitAlertState;
};

// A Quick Note leads the message, before "Heads up!", and replaces the "That task used" sentence
export type AlertDecision = {
    shouldShow: boolean;
    isHeadsUp: boolean;
    isQuickNote: boolean;
    results: LimitAlertResult[];
};

export function createAlertState(): LimitAlertState {
    return { windowResetsAt: null, lastPercent: null, firedLevels: [], lastJumpAt: null };
}

// ********** Windows **********

function getIsNewWindow(state: LimitAlertState, input: LimitAlertInput, now: number): boolean {
    let hasResetPassed: boolean = state.windowResetsAt != null && now >= state.windowResetsAt;
    let hasResetMoved: boolean = state.windowResetsAt != null && input.resetsAt != null
        && Math.abs(input.resetsAt - state.windowResetsAt) > RESET_TOLERANCE;
    // Also a free "limit reset", which drops a limit before its reset time
    let hasDropped: boolean = state.lastPercent != null && getIsResetDrop(state.lastPercent, input.percent);

    return hasResetPassed || hasResetMoved || hasDropped;
}

// Start a limit's levels over when its window resets
function advanceWindow(state: LimitAlertState, input: LimitAlertInput, now: number): LimitAlertState {
    let next: LimitAlertState = {
        windowResetsAt: state.windowResetsAt,
        lastPercent: state.lastPercent,
        firedLevels: state.firedLevels.slice(),
        lastJumpAt: state.lastJumpAt
    };

    if (getIsNewWindow(state, input, now)) {
        next.firedLevels = [];
        next.lastJumpAt = null;
    }

    if (input.resetsAt != null) {
        next.windowResetsAt = input.resetsAt;
    }

    next.lastPercent = input.percent;
    return next;
}

// ********** Rules **********

// Every switched-on level once, lowest first
function getLevels(settings: AlertSettings): number[] {
    let levels: number[] = [...new Set([...settings.lineLevels, ...settings.headsUpLevels])];

    return levels.sort((a, b) => a - b);
}

// Evaluates one limit; levels crossed since the last line fire once each, even several at a time
export function evaluateLimit(input: LimitAlertInput, previous: LimitAlertState, settings: AlertSettings,
                              now: number): LimitAlertResult {
    let state: LimitAlertState = advanceWindow(previous, input, now);
    let result: LimitAlertResult = {
        key: input.key,
        shouldShow: false,
        isHeadsUp: false,
        isQuickNote: false,
        jump: null,
        state: state
    };

    let levels: number[] = getLevels(settings);

    for (let i = 0; i < levels.length; i++) {
        let level: number = levels[i]!;
        let isNewlyCrossed: boolean = input.percent >= level && !state.firedLevels.includes(level);

        if (isNewlyCrossed) {
            state.firedLevels.push(level);
            result.shouldShow = true;
            result.isHeadsUp = result.isHeadsUp || settings.headsUpLevels.includes(level);
        }
    }

    let hasJumped: boolean = settings.isJumpLineEnabled && input.jumpRise != null
        && input.jumpRise >= settings.jumpSize && input.percent >= settings.jumpFloor;
    let isQuickNote: boolean = settings.isQuickNoteEnabled && input.quickNoteRise != null
        && input.quickNoteRise >= settings.quickNoteSize;

    if (hasJumped) {
        result.jump = input.jumpRise;
        result.shouldShow = true;
        state.lastJumpAt = now;
    }

    // A Quick Note counts at any level, even below 40%
    if (isQuickNote) {
        result.jump = input.quickNoteRise;
        result.shouldShow = true;
        result.isQuickNote = true;
        state.lastJumpAt = now;
    }

    if (input.percent >= settings.everyMessageLevel && settings.isEveryMessageEnabled) {
        result.shouldShow = true;
    }

    return result;
}

// Evaluates every limit for one message; any limit that fires shows one combined line
export function evaluateAlerts(inputs: LimitAlertInput[], states: Map<string, LimitAlertState>,
                               settings: AlertSettings, now: number): AlertDecision {
    let decision: AlertDecision = { shouldShow: false, isHeadsUp: false, isQuickNote: false, results: [] };

    for (let i = 0; i < inputs.length; i++) {
        let previous: LimitAlertState = states.get(inputs[i]!.key) ?? createAlertState();
        let result: LimitAlertResult = evaluateLimit(inputs[i]!, previous, settings, now);

        decision.results.push(result);
        decision.shouldShow = decision.shouldShow || result.shouldShow;
        decision.isHeadsUp = decision.isHeadsUp || result.isHeadsUp;
        decision.isQuickNote = decision.isQuickNote || result.isQuickNote;
    }

    return decision;
}
