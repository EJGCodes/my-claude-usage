// Works out the usage panel's size and place while one of its edges or corners is dragged. The panel keeps its shape,
// so every drag comes down to a new width; the sides across from the dragged ones stay put

type Point = {
    x: number;
    y: number;
};

type Area = Point & {
    width: number;
    height: number;
};

export type PanelResize = {
    // "top", "bottom", "left", "right", or a corner such as "top-left"
    side: string;
    startBounds: Area;
    startCursor: Point;
    workArea: Area;
    minWidth: number;
    maxWidth: number;

    // Which sides stay put when the drag alone doesn't say, such as the corner a pinned panel sits in
    isRightKept: boolean;
    isBottomKept: boolean;
};

const SIDES: string[] = ["top", "bottom", "left", "right", "top-left", "top-right", "bottom-left", "bottom-right"];

export function getIsResizeSide(value: unknown): value is string {
    return typeof value === "string" && SIDES.includes(value);
}

export function getIsRightFixed(resize: PanelResize): boolean {
    let isSideways: boolean = resize.side.includes("left") || resize.side.includes("right");

    return resize.side.includes("left") || (!isSideways && resize.isRightKept);
}

export function getIsBottomFixed(resize: PanelResize): boolean {
    let isUpright: boolean = resize.side.includes("top") || resize.side.includes("bottom");

    return resize.side.includes("top") || (!isUpright && resize.isBottomKept);
}

// The widest the panel can get before it leaves the screen, sideways or up and down, from the sides that stay put
export function getWidestFit(resize: PanelResize): number {
    let bounds: Area = resize.startBounds;
    let area: Area = resize.workArea;
    let sideRoom: number = (area.x + area.width) - bounds.x;
    let endRoom: number = (area.y + area.height) - bounds.y;

    if (getIsRightFixed(resize)) {
        sideRoom = (bounds.x + bounds.width) - area.x;
    }

    if (getIsBottomFixed(resize)) {
        endRoom = (bounds.y + bounds.height) - area.y;
    }

    return Math.min(sideRoom, endRoom * (bounds.width / bounds.height), resize.maxWidth);
}

// A corner follows whichever direction was dragged further, so the panel keeps up with the pointer. With one direction
// making it bigger and the other smaller, they're added up, or it would jump as one overtook the other
export function getResizedWidth(resize: PanelResize, cursor: Point): number {
    let bounds: Area = resize.startBounds;
    let changes: number[] = [];

    if (resize.side.includes("left")) {
        changes.push(resize.startCursor.x - cursor.x);
    }

    if (resize.side.includes("right")) {
        changes.push(cursor.x - resize.startCursor.x);
    }

    if (resize.side.includes("top")) {
        changes.push((resize.startCursor.y - cursor.y) * (bounds.width / bounds.height));
    }

    if (resize.side.includes("bottom")) {
        changes.push((cursor.y - resize.startCursor.y) * (bounds.width / bounds.height));
    }

    let change: number = changes[0] ?? 0;

    for (let i = 1; i < changes.length; i++) {
        if (changes[i]! * change < 0) {
            change += changes[i]!;
        }
        else if (Math.abs(changes[i]!) > Math.abs(change)) {
            change = changes[i]!;
        }
    }

    let width: number = Math.min(bounds.width + change, getWidestFit(resize));

    return Math.round(Math.max(width, resize.minWidth));
}

// Where the panel goes at this size
export function getResizedBounds(resize: PanelResize, width: number, height: number): Area {
    let bounds: Area = resize.startBounds;
    let next: Area = { x: bounds.x, y: bounds.y, width: width, height: height };

    if (getIsRightFixed(resize)) {
        next.x = bounds.x + bounds.width - width;
    }

    if (getIsBottomFixed(resize)) {
        next.y = bounds.y + bounds.height - height;
    }

    return next;
}
