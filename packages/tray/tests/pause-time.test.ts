import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { describePause, getIsPauseLength, getPauseEnd, PauseLength } from "../src/pause-time.ts";

const NOW: number = new Date(2026, 11, 31, 20, 15).getTime();

describe("pausing notifications", () => {
    it("shouldEndEachPauseAtTheRightTime", () => {
        assert.equal(getPauseEnd(PauseLength.Hour, NOW), new Date(2026, 11, 31, 21, 15).getTime());
        assert.equal(getPauseEnd(PauseLength.Tomorrow, NOW), new Date(2027, 0, 1, 8, 0).getTime());
        assert.equal(getPauseEnd(PauseLength.Forever, NOW), Number.MAX_SAFE_INTEGER);
    });

    it("shouldSayWhenNotificationsComeBack", () => {
        assert.equal(describePause(getPauseEnd(PauseLength.Hour, NOW), NOW), "Paused until 9:15 pm.");
        assert.equal(describePause(getPauseEnd(PauseLength.Tomorrow, NOW), NOW), "Paused until tomorrow at 8:00 am.");
        assert.equal(describePause(Number.MAX_SAFE_INTEGER, NOW), "Paused until you turn them back on.");
        assert.equal(describePause(null, NOW), null);
        assert.equal(describePause(NOW - 1, NOW), null);
    });

    it("shouldAcceptOnlyKnownLengths", () => {
        assert.equal(getIsPauseLength("hour"), true);
        assert.equal(getIsPauseLength("week"), false);
        assert.equal(getIsPauseLength(null), false);
    });
});
