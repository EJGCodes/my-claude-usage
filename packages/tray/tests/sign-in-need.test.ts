import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DataSource, DEFAULT_SETTINGS, StaleReason } from "@mcu/core";
import type { Settings, UsageView } from "@mcu/core";

import { getNeedsSignIn } from "../src/sign-in-need.ts";

function createView(accountID: string | null, staleReason: string): UsageView {
    return { accountID: accountID, staleReason: staleReason } as unknown as UsageView;
}

describe("sign-in need", () => {
    it("shouldNotOfferSignInWhileClaudeCodeLoginWorks", () => {
        assert.equal(getNeedsSignIn(createView("a", StaleReason.None), DEFAULT_SETTINGS, false), false);
        assert.equal(getNeedsSignIn(createView("a", StaleReason.Offline), DEFAULT_SETTINGS, false), false);
    });

    it("shouldOfferSignInWhenNoLoginWorks", () => {
        assert.equal(getNeedsSignIn(createView(null, StaleReason.NoLogin), DEFAULT_SETTINGS, false), true);
        assert.equal(getNeedsSignIn(createView("a", StaleReason.LoginExpired), DEFAULT_SETTINGS, false), true);
    });

    it("shouldNotOfferSignInWhenAlreadySignedIn", () => {
        assert.equal(getNeedsSignIn(createView("a", StaleReason.LoginExpired), DEFAULT_SETTINGS, true), false);
    });

    it("shouldOfferSignInWhenOnlyClaudeAiIsUsed", () => {
        let settings: Settings = { ...DEFAULT_SETTINGS, dataSource: DataSource.SignInOnly };

        assert.equal(getNeedsSignIn(createView("a", StaleReason.None), settings, false), true);
    });
});
