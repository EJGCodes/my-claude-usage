import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import { HistoryStore } from "../src/history-store.ts";
import { applyPassedResets, getNextReset } from "../src/limit-window.ts";
import { RenewalOutcome } from "../src/login-renewal.ts";
import type { LimitReading, UsageReading, UsageView } from "../src/types.ts";
import { UsageCore } from "../src/usage-core.ts";

const HOUR = 60 * 60 * 1000;
const TEMP_DIR: string = fs.mkdtempSync(path.join(os.tmpdir(), "mcu-reset-"));

function makeLimit(kind: string, percent: number, resetsAt: number | null): LimitReading {
    return {
        key: kind,
        kind: kind,
        group: null,
        label: kind,
        percent: percent,
        resetsAt: resetsAt,
        scopeModel: null,
        isActive: true
    };
}

after(() => {
    delete process.env.CLAUDE_CONFIG_DIR;
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
});

describe("limit resets", () => {
    it("shouldStartALimitOverOnceItsResetPasses", () => {
        let limits: LimitReading[] = [makeLimit("session", 42, 1000), makeLimit("weekly_all", 59, 3000)];
        let current: LimitReading[] = applyPassedResets(limits, 2000);

        assert.equal(current[0]!.percent, 0);
        assert.equal(current[0]!.resetsAt, null);
        assert.equal(current[1]!.percent, 59);
        assert.equal(limits[0]!.percent, 42);
        assert.equal(getNextReset(limits, 2000), 3000);
        assert.equal(getNextReset(limits, 4000), null);
    });

    // The computer was off over a reset, and Claude Code's login expired meanwhile, so nothing can be checked
    it("shouldShowZeroAfterAResetEvenWhenTheLoginExpired", async () => {
        let now: number = Date.now();
        let store: HistoryStore = new HistoryStore(path.join(TEMP_DIR, "history.sqlite"));
        let reading: UsageReading = {
            takenAt: now - (9 * HOUR),
            source: "oauth",
            limits: [makeLimit("session", 42, now - (5 * HOUR)), makeLimit("weekly_all", 59, now + HOUR)],
            surfaces: null,
            surfacesAsOf: null,
            credits: null
        };

        fs.writeFileSync(path.join(TEMP_DIR, ".credentials.json"), JSON.stringify({
            claudeAiOauth: { accessToken: "test", refreshToken: "test", expiresAt: now - HOUR, scopes: [] },
            organizationUuid: "organization"
        }));
        process.env.CLAUDE_CONFIG_DIR = TEMP_DIR;
        store.saveLatestReading("organization", reading);
        store.saveLatestReading("default", reading);
        store.close();

        let core: UsageCore = new UsageCore(TEMP_DIR);
        let renewalCount: number = 0;

        core.setLoginRenewer(async () => {
            renewalCount += 1;
            return RenewalOutcome.Ran;
        });
        await core.start();

        // Asking again right away waits, so a login that can't be renewed doesn't run commands every minute
        await core.pollNow();
        await core.pollNow();

        let view: UsageView = core.getView();
        core.stop();

        assert.equal(renewalCount, 1);

        assert.equal(view.staleReason, "loginExpired");
        assert.deepEqual(view.limits.map((limit) => limit.percent), [0, 59]);
        assert.equal(view.limits[0]!.resetsAt, null);
    });
});
