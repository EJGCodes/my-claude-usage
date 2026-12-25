// When to have Claude Code renew its expired login: soon at first, for a computer that just woke up, then less often,
// and not at all once trying again can't help

const MINUTE = 60 * 1000;

// The wait after each failed try; after the last one, the user has to sign in again
const RETRY_DELAYS: number[] = [2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
const OFFLINE_DELAY = MINUTE;

export const RenewalOutcome = {
    Ran: "ran",
    Offline: "offline",
    NotInstalled: "notInstalled"
} as const;

export const RenewalStatus = {
    Idle: "idle",
    Trying: "trying",
    NeedsSignIn: "needsSignIn",
    NotInstalled: "notInstalled"
} as const;

export type RenewalOutcomeValue = (typeof RenewalOutcome)[keyof typeof RenewalOutcome];
export type RenewalStatusValue = (typeof RenewalStatus)[keyof typeof RenewalStatus];

export class LoginRenewal {
    private status: RenewalStatusValue = RenewalStatus.Idle;
    private failureCount: number = 0;
    private nextTryAt: number = 0;
    private isRunning: boolean = false;

    public getStatus(): RenewalStatusValue {
        return this.status;
    }

    // Returns whether to run the command now
    public tryBegin(now: number): boolean {
        let hasGivenUp: boolean = this.status == RenewalStatus.NeedsSignIn
            || this.status == RenewalStatus.NotInstalled;
        let canBegin: boolean = !hasGivenUp && !this.isRunning && now >= this.nextTryAt;

        if (canBegin) {
            this.isRunning = true;
            this.status = RenewalStatus.Trying;
        }

        return canBegin;
    }

    // A run counts as failed until reset() says the login works; being offline doesn't count
    public finish(outcome: RenewalOutcomeValue, now: number): void {
        this.isRunning = false;

        if (outcome == RenewalOutcome.NotInstalled) {
            this.status = RenewalStatus.NotInstalled;
        }
        else if (outcome == RenewalOutcome.Offline) {
            this.nextTryAt = now + OFFLINE_DELAY;
        }
        else if (this.failureCount < RETRY_DELAYS.length) {
            this.nextTryAt = now + RETRY_DELAYS[this.failureCount]!;
            this.failureCount += 1;
        }
        else {
            this.status = RenewalStatus.NeedsSignIn;
        }
    }

    // The login works again, or it's worth starting over, such as after the computer wakes
    public reset(): void {
        this.status = RenewalStatus.Idle;
        this.failureCount = 0;
        this.nextTryAt = 0;
    }
}
