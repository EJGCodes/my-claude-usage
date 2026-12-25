import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LoginRenewal, RenewalOutcome, RenewalStatus } from "../src/login-renewal.ts";

const MINUTE = 60 * 1000;

// Runs one try that doesn't renew the login
function fail(renewal: LoginRenewal, now: number): void {
    assert.equal(renewal.tryBegin(now), true);
    renewal.finish(RenewalOutcome.Ran, now);
}

describe("login renewal", () => {
    it("shouldWaitLongerAfterEachFailureThenAskTheUser", () => {
        let renewal: LoginRenewal = new LoginRenewal();

        fail(renewal, 0);
        assert.equal(renewal.tryBegin(MINUTE), false);
        fail(renewal, 2 * MINUTE);
        assert.equal(renewal.tryBegin(11 * MINUTE), false);
        fail(renewal, 12 * MINUTE);
        assert.equal(renewal.tryBegin(41 * MINUTE), false);
        assert.equal(renewal.getStatus(), RenewalStatus.Trying);
        fail(renewal, 42 * MINUTE);
        assert.equal(renewal.getStatus(), RenewalStatus.NeedsSignIn);
        assert.equal(renewal.tryBegin(1000 * MINUTE), false);
    });

    it("shouldNotCountBeingOfflineAsAFailure", () => {
        let renewal: LoginRenewal = new LoginRenewal();

        for (let i = 0; i < 20; i++) {
            assert.equal(renewal.tryBegin(i * MINUTE), true);
            renewal.finish(RenewalOutcome.Offline, i * MINUTE);
        }

        assert.equal(renewal.getStatus(), RenewalStatus.Trying);
    });

    it("shouldStopWhenClaudeIsNotInstalled", () => {
        let renewal: LoginRenewal = new LoginRenewal();

        renewal.tryBegin(0);
        renewal.finish(RenewalOutcome.NotInstalled, 0);
        assert.equal(renewal.getStatus(), RenewalStatus.NotInstalled);
        assert.equal(renewal.tryBegin(1000 * MINUTE), false);
    });

    it("shouldRunOneAtATimeAndStartOverAfterAReset", () => {
        let renewal: LoginRenewal = new LoginRenewal();

        assert.equal(renewal.tryBegin(0), true);
        assert.equal(renewal.tryBegin(0), false);
        renewal.finish(RenewalOutcome.Ran, 0);
        renewal.reset();
        assert.equal(renewal.getStatus(), RenewalStatus.Idle);
        assert.equal(renewal.tryBegin(0), true);
    });
});
