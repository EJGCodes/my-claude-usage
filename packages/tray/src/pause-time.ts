// When paused notifications come back, and how that's said

const HOUR = 60 * 60 * 1000;

// Resumes in the morning, so "until tomorrow" covers the night
const MORNING_HOUR = 8;

export const PauseLength = {
    Hour: "hour",
    Tomorrow: "tomorrow",
    Forever: "forever"
} as const;

export type PauseLengthValue = (typeof PauseLength)[keyof typeof PauseLength];

export function getIsPauseLength(value: unknown): value is PauseLengthValue {
    return value === PauseLength.Hour || value === PauseLength.Tomorrow || value === PauseLength.Forever;
}

// The time notifications resume; "forever" lasts until they're turned back on
export function getPauseEnd(length: PauseLengthValue, now: number): number {
    let end: number = Number.MAX_SAFE_INTEGER;

    if (length == PauseLength.Hour) {
        end = now + HOUR;
    }
    else if (length == PauseLength.Tomorrow) {
        let morning: Date = new Date(now);

        morning.setDate(morning.getDate() + 1);
        morning.setHours(MORNING_HOUR, 0, 0, 0);
        end = morning.getTime();
    }

    return end;
}

// "Paused until 9:40 pm.", "Paused until you turn them back on.", or null when they aren't paused
export function describePause(pausedUntil: number | null, now: number): string | null {
    let text: string | null = null;

    if (pausedUntil != null && now < pausedUntil && pausedUntil == Number.MAX_SAFE_INTEGER) {
        text = "Paused until you turn them back on.";
    }
    else if (pausedUntil != null && now < pausedUntil) {
        let date: Date = new Date(pausedUntil);
        let clock: string = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
        let isToday: boolean = date.toDateString() == new Date(now).toDateString();

        text = `Paused until ${clock}.`;

        if (!isToday) {
            text = `Paused until tomorrow at ${clock}.`;
        }
    }

    return text;
}
