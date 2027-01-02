import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getIsResizeSide, getResizedBounds, getResizedWidth } from "../src/panel-resize.ts";
import type { PanelResize } from "../src/panel-resize.ts";

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1032 };

// A 340 by 440 panel, 1:1 enough to check by eye; the cursor starts at 0, 0 so its position is how far it moved
function makeResize(side: string, x: number, y: number, isInCorner: boolean): PanelResize {
    return {
        side: side,
        startBounds: { x: x, y: y, width: 340, height: 440 },
        startCursor: { x: 0, y: 0 },
        workArea: WORK_AREA,
        minWidth: 280,
        maxWidth: 640,
        isRightKept: isInCorner,
        isBottomKept: isInCorner
    };
}

describe("resizing the panel", () => {
    it("shouldGrowAwayFromTheCornerItSitsIn", () => {
        let resize: PanelResize = makeResize("top-left", 1580, 592, true);
        let width: number = getResizedWidth(resize, { x: -60, y: -20 });

        assert.equal(width, 400);
        assert.deepEqual(getResizedBounds(resize, width, 518), { x: 1520, y: 514, width: 400, height: 518 });
    });

    it("shouldKeepTheCornerPutWhenOneEdgeIsDragged", () => {
        let left: PanelResize = makeResize("left", 1580, 592, true);
        let top: PanelResize = makeResize("top", 1580, 592, true);

        assert.deepEqual(getResizedBounds(left, 400, 518), { x: 1520, y: 514, width: 400, height: 518 });
        assert.deepEqual(getResizedBounds(top, 400, 518), { x: 1520, y: 514, width: 400, height: 518 });
        assert.equal(getResizedWidth(top, { x: 500, y: -44 }), 374);
    });

    it("shouldGrowDownAndRightFromAFreeSpot", () => {
        let resize: PanelResize = makeResize("bottom-right", 500, 200, false);

        assert.equal(getResizedWidth(resize, { x: 60, y: 10 }), 400);
        assert.deepEqual(getResizedBounds(resize, 400, 518), { x: 500, y: 200, width: 400, height: 518 });
    });

    it("shouldShrinkAsMuchAsItGrows", () => {
        let resize: PanelResize = makeResize("top-left", 1580, 592, true);

        assert.equal(getResizedWidth(resize, { x: -40, y: -30 }), 380);
        assert.equal(getResizedWidth(resize, { x: 40, y: 30 }), 300);
    });

    it("shouldNotJumpWhenACornerIsPulledBothWays", () => {
        let resize: PanelResize = makeResize("bottom-right", 500, 200, false);
        let last: number = getResizedWidth(resize, { x: -50, y: 0 });

        assert.equal(last, 290);

        // In by the side all along, and down more and more, past the point where down wins
        for (let y = 1; y <= 120; y++) {
            let width: number = getResizedWidth(resize, { x: -50, y: y });

            assert.ok(Math.abs(width - last) <= 1, `${last} to ${width} at ${y}`);
            last = width;
        }

        assert.equal(last, 383);
    });

    it("shouldStopAtTheScreensEdgesAndTheSizeLimits", () => {
        assert.equal(getResizedWidth(makeResize("right", 1500, 200, false), { x: 300, y: 0 }), 420);
        assert.equal(getResizedWidth(makeResize("right", 100, 100, false), { x: 900, y: 0 }), 640);
        assert.equal(getResizedWidth(makeResize("right", 100, 100, false), { x: -900, y: 0 }), 280);
    });

    it("shouldAcceptOnlyRealSides", () => {
        assert.equal(getIsResizeSide("top-left"), true);
        assert.equal(getIsResizeSide("middle"), false);
        assert.equal(getIsResizeSide(null), false);
    });
});
