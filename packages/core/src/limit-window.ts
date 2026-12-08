// Whether two readings of a limit belong to different windows (the limit reset between them)

const RESET_TOLERANCE = 5 * 60 * 1000;
const RESET_DROP = 10;

// A new window means the reset time moved. Without a reset time on both readings, only a drop of 10 points or more
// counts: smaller dips come from the status line rounding up (62%) next to the endpoint's decimals (61.8%)
export function getIsNewWindow(previousPercent: number, previousResetsAt: number | null, nextPercent: number,
                               nextResetsAt: number | null): boolean {
    let isNew: boolean = (previousPercent - nextPercent) >= RESET_DROP;

    if (previousResetsAt != null && nextResetsAt != null) {
        isNew = Math.abs(nextResetsAt - previousResetsAt) > RESET_TOLERANCE;
    }

    return isNew;
}
