import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getIsNewerVersion, parseVersion } from "../src/version.ts";

describe("version", () => {
    it("shouldReadReleaseTags", () => {
        assert.equal(parseVersion("v0.2.0"), "0.2.0");
        assert.equal(parseVersion("1.10.3"), "1.10.3");
    });

    it("shouldIgnoreTagsThatAreNotReleaseVersions", () => {
        assert.equal(parseVersion("v0.2.0-beta.1"), null);
        assert.equal(parseVersion("latest"), null);
        assert.equal(parseVersion(null), null);
    });

    it("shouldCompareEachPartAsANumber", () => {
        assert.equal(getIsNewerVersion("0.10.0", "0.9.9"), true);
        assert.equal(getIsNewerVersion("0.9.9", "0.10.0"), false);
        assert.equal(getIsNewerVersion("1.0.0", "0.10.5"), true);
        assert.equal(getIsNewerVersion("0.1.0", "0.1.0"), false);
    });
});
