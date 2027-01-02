import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { easeBetween, getIsNearCorner } from "../src/panel-corner.ts";

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1032 };

// A panel this far in from the bottom-right corner
function getIsNear(width: number, height: number, sideGap: number, endGap: number): boolean {
    let bounds = { x: 1920 - width - sideGap, y: 1032 - height - endGap, width: width, height: height };

    return getIsNearCorner(bounds, WORK_AREA);
}

describe("snapping into a corner", () => {
    it("shouldSnapOnlyNearACornerOnBothSides", () => {
        assert.equal(getIsNear(340, 300, 40, 40), true);
        assert.equal(getIsNear(340, 300, 40, 300), false);
        assert.equal(getIsNear(340, 300, 300, 40), false);
        assert.equal(getIsNear(340, 300, 70, 70), true);
        assert.equal(getIsNear(340, 300, 90, 90), false);
    });

    it("shouldReachFurtherForABiggerPanel", () => {
        assert.equal(getIsNear(680, 600, 150, 150), true);
        assert.equal(getIsNear(680, 600, 170, 170), false);
    });

    it("shouldCountPastAnEdgeAsNearIt", () => {
        assert.equal(getIsNear(340, 300, -150, 30), true);
        assert.equal(getIsNear(340, 300, -100, -100), true);
        assert.equal(getIsNear(340, 300, -150, 300), false);
    });

    it("shouldNeverEaseToNegativeZero", () => {
        for (let i = 0; i <= 100; i++) {
            assert.equal(Object.is(easeBetween(-80, 0, i / 100), -0), false);
        }

        assert.equal(easeBetween(-80, 0, 1), 0);
        assert.equal(easeBetween(100, 200, 0), 100);
    });
});
