import type { LimitView } from "@mcu/core";

// Which limit the tray menu shows when the user hasn't picked one

function findLimit(limits: LimitView[], isMatch: (limit: LimitView) => boolean): LimitView | null {
    return limits.find(isMatch) ?? null;
}

export function getIsFable(limit: LimitView): boolean {
    return limit.kind == "weekly_scoped" && limit.label.toLowerCase() == "fable";
}

// With a 5-hour limit: the 5-hour limit, or the weekly one once it reaches the switch level (90% by default).
// Without one (verified Ultra): Fable if it was ever used and isn't used up, otherwise the weekly limit
export function chooseAutomaticLimit(limits: LimitView[], hasUsedFable: boolean,
                                     weeklySwitchLevel: number): LimitView | null {
    let session: LimitView | null = findLimit(limits, (limit) => limit.kind == "session");
    let weekly: LimitView | null = findLimit(limits, (limit) => limit.kind == "weekly_all");
    let fable: LimitView | null = findLimit(limits, getIsFable);
    let chosen: LimitView | null = weekly ?? fable ?? limits[0] ?? null;

    if (session != null && weekly != null && weekly.percent >= weeklySwitchLevel) {
        chosen = weekly;
    }
    else if (session != null) {
        chosen = session;
    }
    else if (fable != null && hasUsedFable && fable.percent < 100) {
        chosen = fable;
    }

    return chosen;
}
