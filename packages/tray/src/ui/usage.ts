import { getIsMac, showTheme } from "./theme.ts";

// The usage panel's page: draws each limit with a bar, and asks the app to fit the window to the content

type PanelLimit = {
    title: string;
    percent: number;
    details: string;
    pace: string | null;
    usedBy: string | null;
};

type PanelData = {
    limits: PanelLimit[];
    hasFable: boolean;
    isFableShown: boolean;
    isPinned: boolean;
    edges: string[];
    isSnapped: boolean;
    isSizeLocked: boolean;
    lastCheck: string | null;
    isStale: boolean;
    loginHelp: string | null;
    theme: string;
};

// The panel's size while it's resized on a Mac, inside a window bigger than it, and the sides that stay put
type Hold = {
    width: number;
    isRightFixed: boolean;
    isBottomFixed: boolean;
};

type Bridge = {
    onPanel: (listener: (data: PanelData) => void) => void;
    ready: () => void;
    hide: () => void;
    openSettings: () => void;
    copyUsage: () => Promise<boolean>;
    setFableShown: (isShown: boolean) => void;
    setPinned: (isPinned: boolean) => void;
    startMove: () => void;
    followMove: () => void;
    endMove: () => void;
    startResize: (side: string) => void;
    onResizeHold: (listener: (hold: Hold) => void) => void;
    onResizeWidth: (listener: (width: number) => void) => void;
    onResizeRelease: (listener: () => void) => void;
    moveResize: () => void;
    endResize: () => void;
    setHeight: (height: number) => void;
    setTheme: (theme: string) => void;
};

let bridge: Bridge = (window as unknown as { mcu: Bridge }).mcu;
let currentTheme: string = "light";
let copyTimer: number | null = null;

// How long the button says "Copied!" before it says "Copy usage info" again
const COPIED_TIME = 2000;

// The width the panel is laid out at, as in usage.css and usage-window.ts
const LAYOUT_WIDTH = 340;

// The see-through room around the panel on a Mac, as in usage.css and usage-window.ts
const MAC_ROOM = 10;

// How long a let go panel waits for its window to shrink around it, in case it never hears
const RELEASE_WAIT = 500;

let hold: Hold | null = null;
let isReleasing: boolean = false;

function getElement(id: string): HTMLElement {
    return document.getElementById(id)!;
}

// The width the window gives the panel
function getWindowWidth(): number {
    let width: number = window.innerWidth;

    if (getIsMac()) {
        width = window.innerWidth - (MAC_ROOM * 2);
    }

    return width;
}

function getScale(): number {
    let width: number = getWindowWidth();

    if (hold != null) {
        width = hold.width;
    }

    return width / LAYOUT_WIDTH;
}

// ********** Limits **********

// A smaller line under the limit, when there's something to say
// className sets its look: "limit-note muted-text" for which apps used it, "limit-note limit-pace" for the pace
function appendNote(item: HTMLLIElement, text: string | null, className: string): void {
    if (text != null) {
        let note: HTMLParagraphElement = document.createElement("p");

        note.className = className;
        note.textContent = text;
        item.append(note);
    }
}

function buildLimitItem(limit: PanelLimit): HTMLLIElement {
    let item: HTMLLIElement = document.createElement("li");
    let title: HTMLParagraphElement = document.createElement("p");
    let bar: HTMLDivElement = document.createElement("div");
    let fill: HTMLDivElement = document.createElement("div");
    let details: HTMLParagraphElement = document.createElement("p");
    let percent: number = Math.min(Math.max(limit.percent, 0), 100);

    item.className = "limit-item";
    item.dataset.title = limit.title;
    title.className = "limit-title";
    title.textContent = limit.title;
    bar.className = "limit-bar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", limit.title);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", String(Math.round(percent)));
    fill.className = "limit-fill";
    fill.style.transform = `scaleX(${percent / 100})`;
    details.className = "limit-details";
    details.textContent = limit.details;

    bar.append(fill);
    item.append(title, bar, details);
    appendNote(item, limit.usedBy, "limit-note muted-text");
    appendNote(item, limit.pace, "limit-note limit-pace");

    return item;
}

// A limit that leaves fades out before it's removed, and one that arrives fades in once the panel has grown, so
// showing or hiding Fable doesn't jump. Matches LEAVE_TIME in usage.css
const LEAVE_TIME = 180;

let leaveTimer: number | null = null;

function getIsReducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function placeLimits(list: HTMLElement, data: PanelData, shownTitles: string[]): void {
    let items: HTMLLIElement[] = [];

    for (let i = 0; i < data.limits.length; i++) {
        let item: HTMLLIElement = buildLimitItem(data.limits[i]!);
        let isNew: boolean = shownTitles.length > 0 && !shownTitles.includes(data.limits[i]!.title);

        if (isNew && !getIsReducedMotion()) {
            item.classList.add("is-entering");
            requestAnimationFrame(() => requestAnimationFrame(() => item.classList.remove("is-entering")));
        }

        items.push(item);
    }

    list.replaceChildren(...items);
}

function renderLimits(data: PanelData): void {
    let list: HTMLElement = getElement("limitList");
    let current: HTMLElement[] = Array.from(list.children) as HTMLElement[];
    let shownTitles: string[] = current.map((item) => item.dataset.title ?? "");
    let nextTitles: string[] = data.limits.map((limit) => limit.title);
    let leaving: HTMLElement[] = current.filter((item) => !nextTitles.includes(item.dataset.title ?? ""));

    if (leaveTimer != null) {
        window.clearTimeout(leaveTimer);
        leaveTimer = null;
    }

    if (leaving.length > 0 && data.limits.length > 0 && !getIsReducedMotion()) {
        for (let i = 0; i < leaving.length; i++) {
            leaving[i]!.classList.add("is-leaving");
        }

        leaveTimer = window.setTimeout(() => {
            placeLimits(list, data, shownTitles);
            fitWindow();
        }, LEAVE_TIME);
    }
    else {
        placeLimits(list, data, shownTitles);
    }

    getElement("emptyNote").hidden = data.limits.length > 0;
    getElement("copyArea").hidden = data.limits.length == 0;
    getElement("fableRow").hidden = !data.hasFable;
    (getElement("fableSwitch") as HTMLInputElement).checked = data.isFableShown;
}

// ********** Copy Usage **********

// The button itself says "Copied!" for a moment; it keeps its width, so nothing around it moves
async function copyUsage(): Promise<void> {
    let button: HTMLButtonElement = getElement("copyButton") as HTMLButtonElement;

    button.disabled = true;

    if (await bridge.copyUsage()) {
        button.textContent = "Copied!";
    }

    button.disabled = false;

    if (copyTimer != null) {
        window.clearTimeout(copyTimer);
    }

    copyTimer = window.setTimeout(() => {
        button.textContent = "Copy usage info";
    }, COPIED_TIME);
}

function renderLastCheck(data: PanelData): void {
    let text: string = "";

    if (data.lastCheck != null && data.isStale) {
        text = `Last checked at ${data.lastCheck}. The numbers may be higher now.`;
    }
    else if (data.lastCheck != null) {
        text = `Last checked at ${data.lastCheck}`;
    }

    getElement("lastCheck").textContent = text;
    getElement("loginHelp").textContent = data.loginHelp ?? "";
    getElement("loginHelp").hidden = data.loginHelp == null;
}

// ********** Pinning **********

// The button says what it will do, like the theme button; pressed means pinned
function renderPin(isPinned: boolean): void {
    let button: HTMLElement = getElement("pinButton");
    let label: string = "Pin the panel";

    if (isPinned) {
        label = "Unpin the panel";
    }

    button.setAttribute("aria-pressed", String(isPinned));
    button.setAttribute("aria-label", label);
    button.title = label;

    // A pinned panel trims down to the limits: see .is-pinned in usage.css
    document.body.classList.toggle("is-pinned", isPinned);
}

// Sides lying on a screen edge, such as the taskbar's, drop their outline, and a panel snapped into a corner drops
// it all: see usage.css
function renderEdges(edges: string[], isSnapped: boolean): void {
    let sides: string[] = ["top", "bottom", "left", "right"];

    for (let i = 0; i < sides.length; i++) {
        document.body.classList.toggle(`edge-${sides[i]}`, edges.includes(sides[i]!));
    }

    document.body.classList.toggle("is-snapped", isSnapped);
}

function togglePin(): void {
    let isPinned: boolean = getElement("pinButton").getAttribute("aria-pressed") != "true";

    renderPin(isPinned);
    fitWindow();
    bridge.setPinned(isPinned);
}

// ********** Theme **********

// The button shows the mode it switches to
function applyTheme(theme: string, isFading: boolean): void {
    let isDark: boolean = theme == "dark";
    let button: HTMLElement = getElement("themeToggle");
    let icon: HTMLElement = getElement("themeIcon");
    let label: string = "Switch to dark mode";

    currentTheme = theme;
    showTheme(theme, isFading);
    icon.className = "icon icon-moon";

    if (isDark) {
        icon.className = "icon icon-sun";
        label = "Switch to light mode";
    }

    // The tooltip and the screen-reader label say the same thing
    button.setAttribute("aria-label", label);
    button.title = label;
}

function toggleTheme(): void {
    let next: string = "dark";

    if (currentTheme == "dark") {
        next = "light";
    }

    applyTheme(next, true);
    bridge.setTheme(next);
}

// ********** Moving and Resizing **********

// Scales the panel to the window in the same frame the window changes size, so the two are never out of step. Zoom
// draws the text at its new size; a transform would stretch it, which looks blurry
function applyScale(): void {
    getElement("panel").style.zoom = String(getScale());
}

// ********** Resizing on a Mac **********

// Keeps the panel at this size against the sides that stay put, whatever size its window is: see holdPage in
// usage-window.ts
function applyHold(): void {
    let frame: HTMLElement = getElement("frame");

    frame.removeAttribute("style");

    if (hold != null) {
        frame.style.width = `${hold.width}px`;

        if (hold.isRightFixed) {
            frame.style.left = "auto";
        }
        else {
            frame.style.right = "auto";
        }

        if (hold.isBottomFixed) {
            frame.style.top = "auto";
        }
        else {
            frame.style.bottom = "auto";
        }
    }

    applyScale();
}

function setHoldWidth(width: number): void {
    if (hold != null) {
        hold.width = width;
        applyHold();
    }
}

function dropHold(): void {
    hold = null;
    isReleasing = false;
    applyHold();
}

// Once the window is the panel's size again the panel fills it as before; any sooner and it would show at the bigger
// window's size for a moment
function tryDropHold(): void {
    if (hold != null && isReleasing && Math.abs(getWindowWidth() - hold.width) <= 1) {
        dropHold();
    }
}

function releaseHold(): void {
    let released: Hold | null = hold;

    isReleasing = hold != null;
    tryDropHold();
    window.setTimeout(() => {
        if (hold != null && hold == released) {
            dropHold();
        }
    }, RELEASE_WAIT);
}

// ********** Dragging **********

type Drag = {
    onStart: () => void;
    onMove: () => void;
    onEnd: () => void;
};

// Follows the pointer from where it's pressed until it's let go, even outside the panel. The app reads where the
// pointer is, since the window moves under it; it's told once per frame, as a mouse can report several moves in one
// and the window would stutter trying to keep up with them all
function attachDrag(element: HTMLElement, getCanStart: (event: PointerEvent) => boolean, drag: Drag): void {
    let frame: number | null = null;

    element.addEventListener("pointerdown", (event) => {
        if (event.button == 0 && getCanStart(event)) {
            element.setPointerCapture(event.pointerId);
            drag.onStart();
        }
    });
    element.addEventListener("pointermove", (event) => {
        if (element.hasPointerCapture(event.pointerId) && frame == null) {
            frame = requestAnimationFrame(() => {
                frame = null;
                drag.onMove();
            });
        }
    });
    element.addEventListener("lostpointercapture", () => {
        if (frame != null) {
            cancelAnimationFrame(frame);
            frame = null;
        }

        // Once more, for where it was let go
        drag.onMove();
        drag.onEnd();
    });
}

// Holding an edge or corner resizes the panel
function attachResizeEdge(edge: HTMLElement): void {
    attachDrag(edge, () => true, {
        onStart: () => {
            edge.classList.add("is-held");
            bridge.startResize(edge.dataset.resize!);
        },
        onMove: () => bridge.moveResize(),
        onEnd: () => {
            edge.classList.remove("is-held");
            bridge.endResize();
        }
    });
}

// On Windows the system drags the panel by its drag areas. A Mac's drag areas swallow the mouse's messages, which
// leaves highlights stuck on and the wrong cursor showing, so there the page does the dragging
function attachMacDrag(): void {
    let panel: HTMLElement = getElement("panel");

    document.body.classList.add("is-mac");
    attachDrag(panel, (event) => (event.target as HTMLElement).closest("button, input, label") == null, {
        onStart: () => bridge.startMove(),
        onMove: () => bridge.followMove(),
        onEnd: () => bridge.endMove()
    });
}

function attachResizeEdges(): void {
    let edges: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>("[data-resize]"));

    for (let i = 0; i < edges.length; i++) {
        attachResizeEdge(edges[i]!);
    }
}

// ********** Keyboard Focus **********

// A Mac puts focus on the first button as the panel opens, and its ring would show though nobody used the keyboard. So
// rings wait for a key, and go again with the mouse or when the panel closes: see usage.css
function setIsUsingKeyboard(isUsing: boolean): void {
    document.body.classList.toggle("is-using-keyboard", isUsing);
}

function attachFocusRings(): void {
    document.addEventListener("keydown", () => setIsUsingKeyboard(true), true);
    document.addEventListener("pointerdown", () => setIsUsingKeyboard(false), true);
    window.addEventListener("blur", () => setIsUsingKeyboard(false));
}

// ********** Lifecycle **********

// The content's own height, borders included: the page's scroll height never drops below the window's, so the panel
// could grow but never shrink back, such as after Fable is hidden
function fitWindow(): void {
    // Measured and divided by the same scale, even when the window's size has just changed
    applyScale();
    bridge.setHeight(getElement("panel").getBoundingClientRect().height / getScale());
}

function render(data: PanelData): void {
    // Repeating the theme that's already showing would cut the user's own fade short
    if (data.theme != currentTheme) {
        applyTheme(data.theme, false);
    }

    renderLimits(data);
    renderLastCheck(data);
    renderPin(data.isPinned);
    renderEdges(data.edges, data.isSnapped);
    document.body.classList.toggle("is-locked", data.isSizeLocked);

    // Measured right away, not on the next frame: a panel that's still hidden while it opens may not draw frames
    fitWindow();
}

document.addEventListener("keydown", (event) => {
    if (event.key == "Escape") {
        bridge.hide();
    }
});

getElement("closeButton").addEventListener("click", () => bridge.hide());
getElement("pinButton").addEventListener("click", () => togglePin());
getElement("settingsButton").addEventListener("click", () => bridge.openSettings());
getElement("copyButton").addEventListener("click", () => {
    copyUsage();
});
getElement("fableSwitch").addEventListener("change", (event) => {
    bridge.setFableShown((event.target as HTMLInputElement).checked);
});
getElement("themeToggle").addEventListener("click", () => toggleTheme());
// The content reflows as the panel is made wider or narrower, so its height is reported whenever it changes
new ResizeObserver(() => fitWindow()).observe(getElement("panel"));
window.addEventListener("resize", () => {
    tryDropHold();
    applyScale();
});
applyScale();
attachResizeEdges();
attachFocusRings();

if (getIsMac()) {
    attachMacDrag();
}

bridge.onResizeHold((next) => {
    hold = next;
    isReleasing = false;
    applyHold();
});
bridge.onResizeWidth((width) => setHoldWidth(width));
bridge.onResizeRelease(() => releaseHold());
bridge.onPanel((data) => render(data));
bridge.ready();
