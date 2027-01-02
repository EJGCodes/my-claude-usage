// Decides when a pinned panel that's let go snaps into a corner, and eases it there

type Area = {
    x: number;
    y: number;
    width: number;
    height: number;
};

// How close to a corner, on both sides, a panel of normal width has to be. A bigger one is grabbed further from its
// own corner and covers more of the screen, so its distance grows with it
const SNAP_DISTANCE = 80;
const NORMAL_WIDTH = 340;

function getSnapDistance(width: number): number {
    return SNAP_DISTANCE * Math.max(width / NORMAL_WIDTH, 1);
}

// Past an edge counts as near it, however far: pushing a panel into a corner often overshoots
export function getIsNearCorner(bounds: Area, workArea: Area): boolean {
    let distance: number = getSnapDistance(bounds.width);
    let leftGap: number = bounds.x - workArea.x;
    let rightGap: number = (workArea.x + workArea.width) - (bounds.x + bounds.width);
    let topGap: number = bounds.y - workArea.y;
    let bottomGap: number = (workArea.y + workArea.height) - (bounds.y + bounds.height);

    return Math.min(leftGap, rightGap) <= distance && Math.min(topGap, bottomGap) <= distance;
}

// A whole number partway from one to the other, slowing down toward the end. Adding 0 turns -0, which rounding gives
// just below zero, into 0: a window can't be placed at -0, and trying to is an error
export function easeBetween(from: number, to: number, progress: number): number {
    let eased: number = 1 - Math.pow(1 - progress, 3);

    return Math.round(from + ((to - from) * eased)) + 0;
}
