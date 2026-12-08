// Alert rules from section 5 of the plan: decide when a usage line is shown; they never affect tracking

export const ALERT_LEVELS: number[] = [40, 60, 75, 90];

const JUMP_FLOOR = 60;
const EVERY_MESSAGE_LEVEL = 90;

// A window counts as new when its reset time moves by more than this
const RESET_TOLERANCE = 5 * 60 * 1000;

// Scoped limits can have no reset time, so a drop this large also counts as a new window
const RESET_DROP = 10;

export type AlertSettings = {
    isLine40Enabled: boolean;
    isLine60Enabled: boolean;
    headsUpLevels: number[];
    jumpSize: number;
    isEveryMessageEnabled: boolean;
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
    let hasDropped: boolean = state.lastPercent != null && (state.lastPercent - input.percent) >= RESET_DROP;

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

function getIsLevelEnabled(level: number, settings: AlertSettings): boolean {
    let isEnabled: boolean = false;

    switch (level) {
        case 40:
            isEnabled = settings.isLine40Enabled;
            break;

        case 60:
            isEnabled = settings.isLine60Enabled;
            break;

        default:
            isEnabled = settings.headsUpLevels.includes(level);
            break;
    }

    return isEnabled;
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

    for (let i = 0; i < ALERT_LEVELS.length; i++) {
        let level: number = ALERT_LEVELS[i]!;
        let isNewlyCrossed: boolean = input.percent >= level && !state.firedLevels.includes(level);

        if (isNewlyCrossed) {
            state.firedLevels.push(level);

            if (getIsLevelEnabled(level, settings)) {
                result.shouldShow = true;
                result.isHeadsUp = result.isHeadsUp || level >= 75;
            }
        }
    }

    let hasJumped: boolean = input.jumpRise != null && input.jumpRise >= settings.jumpSize
        && input.percent >= JUMP_FLOOR;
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

    if (input.percent >= EVERY_MESSAGE_LEVEL && settings.isEveryMessageEnabled) {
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
