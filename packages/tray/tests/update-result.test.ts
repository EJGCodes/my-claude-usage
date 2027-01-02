import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getUpdateMessage, UpdateOutcome } from "../src/update-result.ts";
import type { UpdateMessage } from "../src/update-result.ts";

describe("update result", () => {
    it("shouldOfferTheDownloadOnlyForANewVersion", () => {
        let message: UpdateMessage = getUpdateMessage({ outcome: UpdateOutcome.NewVersion, newVersion: "0.2.0" },
                                                      "0.1.0");

        assert.equal(message.title, "Version 0.2.0 is available");
        assert.equal(message.hasDownload, true);
    });

    it("shouldSayWhenNothingIsNewerOrTheCheckFailed", () => {
        let current: UpdateMessage = getUpdateMessage({ outcome: UpdateOutcome.UpToDate, newVersion: null }, "0.1.0");
        let failed: UpdateMessage = getUpdateMessage({ outcome: UpdateOutcome.Failed, newVersion: null }, "0.1.0");

        assert.equal(current.title, "You're up to date!");
        assert.equal(current.hasDownload, false);
        assert.equal(failed.title, "Couldn't check for updates");
        assert.equal(failed.hasDownload, false);
    });
});
