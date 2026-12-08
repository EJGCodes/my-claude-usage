import type { LimitReading } from "./types.ts";

// Claude Code measures usage per session: each limit's rise since the session started

// A window counts as new when its reset time moves by more than this
const RESET_TOLERANCE = 5 * 60 * 1000;

export type SessionBaseline = {
    percent: number;
    resetsAt: number | null;
};

// Per limit: where the session started, and the last jump and Quick Note steps already reported
export type SessionLimitState = {
    baseline: SessionBaseline;
    jumpStep: number;
    quickNoteStep: number;
};

export type SessionState = {
    sessionID: string;
    accountID: string;
    startedAt: number;
    limits: Record<string, SessionLimitState>;
    pendingWarning: string | null;
};

export type SessionRise = {
    key: string;
    rise: number;
    jumpRise: number | null;
    quickNoteRise: number | null;
};

export function createSessionState(sessionID: string, accountID: string, limits: LimitReading[],
                                   now: number): SessionState {
    let state: SessionState = { sessionID: sessionID, accountID: accountID, startedAt: now, limits: {},
                                pendingWarning: null };

    for (let i = 0; i < limits.length; i++) {
        state.limits[limits[i]!.key] = {
            baseline: { percent: limits[i]!.percent, resetsAt: limits[i]!.resetsAt },
            jumpStep: 0,
            quickNoteStep: 0
        };
    }

    return state;
}

function getHasWindowReset(baseline: SessionBaseline, limit: LimitReading): boolean {
    let hasMoved: boolean = baseline.resetsAt != null && limit.resetsAt != null
        && Math.abs(limit.resetsAt - baseline.resetsAt) > RESET_TOLERANCE;

    return hasMoved || limit.percent < baseline.percent;
}

// Steps are whole multiples of the size; a step is reported once, when the session first passes it
function getNewStepRise(rise: number, size: number, lastStep: number): number | null {
    let stepRise: number | null = null;

    if (size > 0 && Math.floor(rise / size) > lastStep) {
        stepRise = rise;
    }

    return stepRise;
}

// Updates the session in place and returns each limit's rise; a limit that resets starts over from zero
export function measureSession(state: SessionState, limits: LimitReading[], jumpSize: number,
                               quickNoteSize: number): SessionRise[] {
    let rises: SessionRise[] = [];

    for (let i = 0; i < limits.length; i++) {
        let limit: LimitReading = limits[i]!;
        let limitState: SessionLimitState | undefined = state.limits[limit.key];

        if (limitState == null) {
            limitState = { baseline: { percent: limit.percent, resetsAt: limit.resetsAt }, jumpStep: 0,
                           quickNoteStep: 0 };
            state.limits[limit.key] = limitState;
        }
        else if (getHasWindowReset(limitState.baseline, limit)) {
            limitState.baseline = { percent: 0, resetsAt: limit.resetsAt };
            limitState.jumpStep = 0;
            limitState.quickNoteStep = 0;
        }

        let rise: number = Math.max(limit.percent - limitState.baseline.percent, 0);
        let jumpRise: number | null = getNewStepRise(rise, jumpSize, limitState.jumpStep);
        let quickNoteRise: number | null = getNewStepRise(rise, quickNoteSize, limitState.quickNoteStep);

        if (jumpRise != null) {
            limitState.jumpStep = Math.floor(rise / jumpSize);
        }

        if (quickNoteRise != null) {
            limitState.quickNoteStep = Math.floor(rise / quickNoteSize);
        }

        rises.push({ key: limit.key, rise: rise, jumpRise: jumpRise, quickNoteRise: quickNoteRise });
    }

    return rises;
}
