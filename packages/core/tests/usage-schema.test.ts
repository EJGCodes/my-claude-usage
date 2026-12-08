import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { mergeStatusLine, parseStatusLineLimits } from "../src/status-line-input.ts";
import type { StatusLineLimit } from "../src/status-line-input.ts";
import type { UsageReading } from "../src/types.ts";
import { tryParseOAuthUsage } from "../src/usage-schema.ts";

const FIXTURE: unknown = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "oauth-usage-pro.json"),
                                                    "utf8"));

describe("OAuth usage schema", () => {
    it("shouldParseRealProResponse", () => {
        let reading: UsageReading | null = tryParseOAuthUsage(FIXTURE, 0, "oauth");

        assert.notEqual(reading, null);
        assert.deepEqual(reading!.limits.map((limit) => limit.key), ["session", "weekly_all"]);
        assert.equal(reading!.limits[0]!.label, "5-hour");
        assert.equal(reading!.limits[0]!.percent, 3.9);
        assert.equal(reading!.limits[0]!.resetsAt, Date.parse("2026-12-08T04:40:00.069Z"));
        assert.equal(reading!.credits!.isEnabled, false);
        assert.equal(reading!.surfaces!.find((surface) => surface.key == "cowork")!.percentOfLimit, 26);
    });

    it("shouldReadFableAsScopedLimitWithNullReset", () => {
        let body: unknown = {
            limits: [{
                kind: "weekly_scoped",
                group: "weekly",
                percent: 12,
                resets_at: null,
                scope: { model: { id: null, display_name: "Fable" }, surface: null },
                is_active: false
            }]
        };
        let reading: UsageReading | null = tryParseOAuthUsage(body, 0, "oauth");

        assert.equal(reading!.limits[0]!.key, "weekly_scoped:fable");
        assert.equal(reading!.limits[0]!.label, "Fable");
        assert.equal(reading!.limits[0]!.resetsAt, null);
    });

    it("shouldRejectChangedFormat", () => {
        assert.equal(tryParseOAuthUsage({ five_hour: { utilization: 3 } }, 0, "oauth"), null);
        assert.equal(tryParseOAuthUsage({ limits: [{ kind: "session", percent: "3" }] }, 0, "oauth"), null);
        assert.equal(tryParseOAuthUsage(null, 0, "oauth"), null);
    });

    it("shouldKeepUnknownLimitKinds", () => {
        let body: unknown = { limits: [{ kind: "monthly_new", percent: 5, resets_at: null }] };

        assert.equal(tryParseOAuthUsage(body, 0, "oauth")!.limits[0]!.label, "monthly_new");
    });
});

describe("status line input", () => {
    let payload: unknown = {
        session_id: "abc",
        rate_limits: {
            five_hour: { used_percentage: 5, resets_at: 1796704800 },
            seven_day: { used_percentage: 27, resets_at: 1797166800 }
        }
    };

    it("shouldReadEpochSecondsAsMilliseconds", () => {
        let limits: StatusLineLimit[] = parseStatusLineLimits(payload);

        assert.equal(limits.length, 2);
        assert.equal(limits[0]!.resetsAt, 1796704800000);
    });

    it("shouldReturnNothingBeforeFirstReply", () => {
        assert.deepEqual(parseStatusLineLimits({ session_id: "abc" }), []);
    });

    it("shouldKeepPreciseValueWhenRoundedValuesAgree", () => {
        let latest: UsageReading = tryParseOAuthUsage(FIXTURE, 0, "oauth")!;
        let merged: UsageReading = mergeStatusLine(latest, parseStatusLineLimits(payload), 1000);

        assert.equal(merged.limits[0]!.percent, 5);
        assert.equal(merged.limits[1]!.percent, 26.5);
        assert.notEqual(merged.surfaces, null);
    });

    it("shouldNotAddLimitServerDoesNotList", () => {
        let latest: UsageReading = tryParseOAuthUsage(FIXTURE, 0, "oauth")!;
        let weeklyOnly: UsageReading = { ...latest, limits: latest.limits.filter((limit) => limit.key != "session") };
        let merged: UsageReading = mergeStatusLine(weeklyOnly, parseStatusLineLimits(payload), 1000);

        assert.deepEqual(merged.limits.map((limit) => limit.key), ["weekly_all"]);
    });
});
