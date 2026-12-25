import { RenewalStatus, StaleReason } from "@mcu/core";
import type { RenewalStatusValue, StaleReasonValue } from "@mcu/core";

// Why the numbers are old and what to do about it, when the login is the reason
export function describeLoginHelp(reason: StaleReasonValue, renewal: RenewalStatusValue): string | null {
    let help: string | null = null;

    if (reason == StaleReason.LoginExpired && renewal == RenewalStatus.Trying) {
        help = "Claude Code's login has expired. My Claude Usage is having Claude Code renew it, and your numbers "
            + "will update once that works.";
    }
    else if (reason == StaleReason.LoginExpired && renewal == RenewalStatus.NeedsSignIn) {
        help = "Claude Code couldn't renew its login. Sign in again by running claude auth login in a terminal, or "
            + "right-click the tray icon and sign in to claude.ai.";
    }
    else if (reason == StaleReason.LoginExpired && renewal == RenewalStatus.NotInstalled) {
        help = "Claude Code's login has expired, and the claude command that renews it isn't installed. Right-click "
            + "the tray icon and sign in to claude.ai.";
    }
    else if (reason == StaleReason.LoginExpired) {
        help = "Claude Code's login has expired. To get new numbers, right-click the tray icon and sign in to "
            + "claude.ai, or use Claude Code in a terminal.";
    }
    else if (reason == StaleReason.NoLogin) {
        help = "Not signed in. To get your numbers, right-click the tray icon and sign in to claude.ai.";
    }

    return help;
}
