import { net } from "electron";

import { RenewalOutcome } from "@mcu/core";
import type { RenewalOutcomeValue } from "@mcu/core";
import { askClaudeCodeToRenewLogin, findClaudeCommand } from "@mcu/mcp/install";

// Has Claude Code renew its own login, after checking that it can: claude is installed and there's a connection
export async function renewClaudeCodeLogin(): Promise<RenewalOutcomeValue> {
    let outcome: RenewalOutcomeValue = RenewalOutcome.Ran;

    if (findClaudeCommand() == null) {
        outcome = RenewalOutcome.NotInstalled;
    }
    else if (!net.isOnline()) {
        outcome = RenewalOutcome.Offline;
    }
    else {
        await askClaudeCodeToRenewLogin();
    }

    return outcome;
}
