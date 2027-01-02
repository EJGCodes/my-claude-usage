// Runs the real usage panel and menu with made-up numbers and checks how they behave, mostly for Macs, since the app
// is written on Windows. GitHub's Mac runs it on every Mac build; on Windows it checks the Mac's way too, or Windows'
// own with PANEL_WAY=windows. Run with: npx electron scripts/check-panel.mjs <folder for pictures>
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { app, BrowserWindow, screen } from "electron";
import sharp from "sharp";

const IS_MAC = process.platform == "darwin";
const OUT_DIR = path.resolve(process.argv.at(-1));

// Whether the panel works as on a Mac, which it can be made to do on Windows too
const IS_MAC_WAY = IS_MAC || process.env.PANEL_WAY != "windows";

const PINK = [255, 0, 255];
const PANEL_DARK = [25, 25, 25];

let failures = 0;

// An error here would otherwise open a box that waits for a click
for (let event of ["uncaughtException", "unhandledRejection"]) {
    process.on(event, (error) => {
        let where = String(error.stack).split("\n").slice(0, 3).join(" ");

        console.log(`::error title=Panel check::The check itself broke: ${where}`);
        app.exit(1);
    });
}

// Results show on the GitHub run's page. isCertain is false for what the machine might not be able to show
function report(name, isGood, details, isCertain) {
    let level = "notice";
    let word = "OK";

    if (!isGood) {
        word = "NOT OK";
        level = "warning";
    }

    if (!isGood && isCertain) {
        level = "error";
        failures += 1;
    }

    console.log(`::${level} title=${name}::${word}. ${details}`);
}

function wait(time) {
    return new Promise((resolve) => setTimeout(resolve, time));
}

// ********** Made-Up App **********

app.setPath("userData", path.join(OUT_DIR, "data"));

// Set before the app's own code loads, so on Windows it takes the Mac's way of dragging
if (!IS_MAC && IS_MAC_WAY) {
    Object.defineProperty(process, "platform", { value: "darwin" });
}

const { UsageWindow } = await import("../dist/usage-window.js");
const { TrayMenu } = await import("../dist/tray-menu.js");
const { mergeSettings } = await import("../../core/dist/index.js");

let settings = mergeSettings({ theme: "dark", panelPosition: { x: 420, y: 160 } });
let panel = null;
let getRealCursor = null;
let onMenuClick = () => null;

function makeLimit(key, kind, label, percent) {
    return { key, kind, label, percent, resetsAt: new Date(Date.now() + 9e6).toISOString(), isActive: true,
             isWrappingUp: false };
}

const LIMITS = [makeLimit("session", "session", "5-hour", 42), makeLimit("weekly_all", "weekly_all", "Weekly", 31),
                makeLimit("weekly_scoped:fable", "weekly_scoped", "Fable", 12)];

function getShownLimits() {
    return LIMITS.filter((limit) => limit.label != "Fable" || settings.isFableShown);
}

const core = {
    getSettings: () => settings,
    updateSettings: (changes) => {
        settings = mergeSettings({ ...settings, ...changes });
        panel?.sendData();
        return settings;
    },
    getView: () => ({ limits: getShownLimits(), isStale: false, staleReason: "none", email: "sample@example.com",
                      lastCheckAt: new Date().toISOString(), plan: "max" }),
    getChatUsage: () => ({ lastCheck: "10:47 pm", limits: getShownLimits().map((limit) => {
        return { name: limit.label, percent: limit.percent, resets: null, runsOut: "not before it resets" };
    }) }),
    getLatestReading: () => ({ limits: LIMITS }),
    getLoginRenewalStatus: () => "idle",
    getHasUsedLimit: () => false,
    getAccount: () => ({ email: "sample@example.com", plan: "max" })
};

// ********** Using the Panel **********

// The see-through room a Mac's window has around the panel: MAC_ROOM in usage-window.ts
function getRoom() {
    let room = 0;

    if (IS_MAC_WAY) {
        room = 10;
    }

    return room;
}

// The panel the user sees, without that room
function getPanel(window) {
    let bounds = window.getBounds();
    let room = getRoom();

    return { x: bounds.x + room, y: bounds.y + room, width: bounds.width - (room * 2),
             height: bounds.height - (room * 2) };
}

// The pointer's place on the screen is made up, so most of the check never touches the real mouse. Null while it does
// use the real one, since the app reads the pointer's place to follow it
let cursor = { x: 0, y: 0 };

function getCursor() {
    let point = getRealCursor();

    if (cursor != null) {
        point = { x: Math.round(cursor.x), y: Math.round(cursor.y) };
    }

    return point;
}

async function drag(window, x, y, moveX, moveY, onStep) {
    let bounds = window.getBounds();
    let sent = (type) => window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1,
                                                              modifiers: ["leftButtonDown"] });

    cursor = { x: bounds.x + x, y: bounds.y + y };
    sent("mouseDown");
    await wait(60);

    for (let i = 1; i <= 15 && (moveX != 0 || moveY != 0); i++) {
        cursor = { x: bounds.x + x + ((moveX * i) / 15), y: bounds.y + y + ((moveY * i) / 15) };
        sent("mouseMove");
        await wait(20);
        await onStep?.();
    }

    sent("mouseUp");
    await wait(600);
}

// Whether the window is exactly as tall as what's in it, and still as wide as the user made it
async function getFit(window) {
    let code = "document.getElementById('panel').getBoundingClientRect().height";
    let content = await window.webContents.executeJavaScript(code);
    let { width, height } = getPanel(window);

    return { isGood: Math.abs(height - content) <= 1.5 && width == settings.panelWidth,
             details: `window ${height}, content ${content.toFixed(1)}, width ${width} of ${settings.panelWidth}` };
}

async function click(window, id) {
    await window.webContents.executeJavaScript(`document.getElementById("${id}").click()`);
    await wait(700);
}

// Where the panel is drawn on the screen. While a Mac resizes it, that's in its stage's window
async function getDrawn(window) {
    let code = `(() => {
        let box = document.getElementById("frame").getBoundingClientRect();
        let panel = document.getElementById("panel").getBoundingClientRect();
        return [box.left, box.top, box.right, box.bottom, panel.width];
    })()`;
    let shown = window;

    if (window.getOpacity() == 0) {
        shown = panel.stage;
    }

    let bounds = shown.getBounds();
    let [left, top, right, bottom, content] = await shown.webContents.executeJavaScript(code);

    return { left: bounds.x + left, top: bounds.y + top, right: bounds.x + right, bottom: bounds.y + bottom,
             width: right - left, content };
}

// Drags an edge or corner with a made-up pointer, pressed this far outside the panel, looking at every step
async function checkPageResize(window, side, outside, moveX) {
    let start = getPanel(window);
    let room = getRoom();
    let before = await getDrawn(window);
    let isLeft = side.includes("left");
    let x = start.width + room - 1 + outside;
    let y = room + 200;
    let widest = before.width;
    let moved = 0;
    let backward = 0;
    let isFollowed = true;

    if (isLeft) {
        x = room - outside;
    }

    if (side.includes("bottom")) {
        y = start.height + room - 1 + outside;
    }

    await drag(window, x, y, moveX, 0, async () => {
        let now = await getDrawn(window);
        let still = Math.abs(now.left - before.left);

        if (isLeft) {
            still = Math.abs(now.right - before.right);
        }

        if (now.width < widest - 0.5) {
            backward += 1;
        }

        widest = Math.max(widest, now.width);
        moved = Math.max(moved, still, Math.abs(now.top - before.top));
        isFollowed = isFollowed && Math.abs(now.content - now.width) < 1;
    });

    let end = getPanel(window);
    let after = await getDrawn(window);
    let fit = await getFit(window);
    let isKept = Math.abs(after.left - end.x) < 1 && Math.abs(after.top - end.y) < 1
        && Math.abs(after.width - end.width) < 1;

    report(`Resizing by the ${side}, pressed ${outside} outside`,
           end.width == start.width + Math.abs(moveX) && fit.isGood && moved <= 1 && backward == 0 && isFollowed
               && isKept,
           `${start.width} to ${end.width} wide; ${fit.details}; other edges moved up to ${moved.toFixed(1)}, `
               + `${backward} steps backward; page follows: ${isFollowed}; settled: ${isKept}`, true);
}

// A flick inward by the corner, let go before the stage has even shown. The panel has to get there, in small steps
async function checkQuickResize(window) {
    let start = getPanel(window);
    let room = getRoom();
    let x = start.width + room - 1;
    let y = start.height + room - 1;
    let widths = [start.width];
    let isDone = false;
    let sent = (type) => window.webContents.sendInputEvent({ type, x, y, button: "left", clickCount: 1,
                                                              modifiers: ["leftButtonDown"] });
    let looking = (async () => {
        while (!isDone) {
            widths.push((await getDrawn(window)).width);
            await wait(5);
        }
    })();

    cursor = { x: start.x + start.width, y: start.y + start.height };
    sent("mouseDown");

    // The press has to reach the app before the pointer moves, or the first step isn't part of the drag
    for (let i = 0; i < 100 && panel.resize == null; i++) {
        await wait(5);
    }

    for (let i = 1; i <= 5; i++) {
        cursor = { x: start.x + start.width - (i * 12), y: start.y + start.height - (i * 17) };
        sent("mouseMove");
        await wait(16);
    }

    sent("mouseUp");
    await wait(1500);
    isDone = true;
    await looking;

    let biggest = 0;

    for (let i = 1; i < widths.length; i++) {
        biggest = Math.max(biggest, Math.abs(widths[i] - widths[i - 1]));
    }

    let end = getPanel(window);
    let fit = await getFit(window);

    // In one jump it would be 60. A slow Mac draws fewer steps, so each is bigger
    report("A quick flick resizes smoothly", end.width == start.width - 60 && biggest <= 40 && fit.isGood,
           `${start.width} to ${end.width} wide, biggest step ${biggest.toFixed(0)}; ${fit.details}`, true);
}

async function checkUse(window) {
    let start = window.getBounds();
    let page = (code) => window.webContents.executeJavaScript(code);
    let ring = await page(`document.getElementById("pinButton").focus();
                           getComputedStyle(document.activeElement).outlineStyle`);

    report("No ring until the keyboard is used", ring == "none", `outline: ${ring}`, true);

    // A plain click used to leave the app thinking the panel was still being dragged
    await drag(window, 150, 24, 0, 0);
    await click(window, "fableSwitch");
    let fit = await getFit(window);
    report("Hiding Fable leaves no empty space", fit.isGood, fit.details, true);
    await click(window, "fableSwitch");
    fit = await getFit(window);
    report("Showing Fable fits again", fit.isGood, fit.details, true);

    // Windows itself does the dragging there
    if (IS_MAC_WAY) {
        await drag(window, 150, 34, 90, 40);
        let moved = window.getBounds();
        report("Dragging moves the panel", moved.x - start.x == 90 && moved.y - start.y == 40,
               `moved ${moved.x - start.x}, ${moved.y - start.y} of 90, 40`, true);
    }

    if (IS_MAC) {
        await checkMacResize(window, "right", 0, 50);
        await checkMacResize(window, "left", 4, 30);
        await checkMacResize(window, "right", 5, -60);
    }
    else if (IS_MAC_WAY) {
        await checkPageResize(window, "right", 5, 30);
        await checkPageResize(window, "left", 5, -30);
        await checkPageResize(window, "bottom-right", 3, 20);
        await checkQuickResize(window);
        report("The stage goes away after resizing", window.getOpacity() == 1 && !panel.stage.isVisible(),
               `panel's opacity: ${window.getOpacity()}, stage showing: ${panel.stage.isVisible()}`, true);
    }
    else {
        await checkPageResize(window, "right", 0, 30);
        await checkPageResize(window, "bottom-right", 0, 20);
    }

    await click(window, "fableSwitch");
    fit = await getFit(window);
    report("Hiding Fable after resizing fits", fit.isGood, fit.details, true);
    await click(window, "fableSwitch");

    await click(window, "pinButton");
    fit = await getFit(window);
    report("Pinned panel fits", settings.isPanelPinned && fit.isGood, fit.details, true);
    await click(window, "pinButton");
    fit = await getFit(window);
    report("Unpinned panel isn't cut off", !settings.isPanelPinned && fit.isGood, fit.details, true);
    await click(window, "pinButton");
}

// ********** Mac Only **********

async function takePicture(name) {
    let file = path.join(OUT_DIR, `${name}.png`);

    await promisify(execFile)("screencapture", ["-x", file]);
    return file;
}

// Whether the screen shows this color at a spot, given in the screen's points
async function getShows(file, x, y, color) {
    let { width } = await sharp(file).metadata();
    let scale = width / screen.getPrimaryDisplay().bounds.width;
    let spot = { left: Math.round(x * scale), top: Math.round(y * scale), width: 1, height: 1 };
    let pixel = await sharp(file).extract(spot).removeAlpha().raw().toBuffer();

    // Macs shift colors a little to suit the display
    return color.every((value, i) => Math.abs(value - pixel[i]) < 60);
}

// Drags with the Mac's real pointer, since the system does the resizing. Runs outside, as the drag holds this process
// up
const DRAG_SCRIPT = `
    ObjC.import("CoreGraphics");

    function send(type, x, y) {
        $.CGEventPost(0, $.CGEventCreateMouseEvent($(), type, { x: x, y: y }, 0));
    }

    function run(values) {
        const [x, y, moveX, moveY] = values.map(Number);

        send(5, x, y);
        delay(0.4);
        send(1, x, y);
        delay(0.2);

        for (let i = 1; i <= 120 && moveX != 0; i++) {
            send(6, x + ((moveX * i) / 120), y + ((moveY * i) / 120));
            delay(0.02);
        }

        send(2, x + moveX, y + moveY);
    }`;

function dragPointer(x, y, moveX, moveY) {
    return promisify(execFile)("osascript", ["-l", "JavaScript", "-e", DRAG_SCRIPT,
                                             ...[x, y, moveX, moveY].map(String)]);
}

// The panel's edges in a picture of this part of the screen, in points, with pink all around it
async function measure(file, region) {
    let { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let scale = info.width / region.width;
    let box = { left: info.width, right: -1, top: info.height };

    for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
            let at = ((y * info.width) + x) * 3;
            let difference = Math.abs(data[at] - data[0]) + Math.abs(data[at + 1] - data[1])
                + Math.abs(data[at + 2] - data[2]);

            if (difference > 90) {
                box.left = Math.min(box.left, x);
                box.right = Math.max(box.right, x);
                box.top = Math.min(box.top, y);
            }
        }
    }

    return { left: box.left / scale, right: (box.right + 1) / scale, top: box.top / scale };
}

function getRange(values) {
    return Math.max(...values) - Math.min(...values);
}

// Drags an edge with the real pointer, pressed this far outside the panel, and measures the panel in pictures taken
// all the while. The other edges have to stay put, the width may only go one way, and nothing may flash
async function checkMacResize(window, side, outside, change) {
    let start = getPanel(window);
    let region = { x: start.x - 90, y: start.y - 5, width: start.width + 180, height: 400 };
    let back = new BrowserWindow({ x: region.x - 40, y: region.y - 5, width: region.width + 80, height: 560,
                                   frame: false, show: false, hasShadow: false, backgroundColor: "#ff00ff" });
    let place = [region.x, region.y, region.width, region.height].join(",");
    let pressX = start.x + start.width - 1 + outside;
    let moveX = change;
    let files = [];
    let isDone = false;
    let backward = 0;

    if (side == "left") {
        pressX = start.x - outside;
        moveX = -change;
    }

    cursor = null;
    back.showInactive();
    core.updateSettings({ theme: "light" });
    await wait(700);

    let dragging = dragPointer(pressX, start.y + 200, moveX, 0).then(() => "none", (error) => {
        return String(error.stderr).trim();
    });

    dragging.then(() => {
        isDone = true;
    });

    while (!isDone) {
        let file = path.join(OUT_DIR, `1-resizing-${side}-${files.length}.png`);

        await promisify(execFile)("screencapture", ["-x", "-R", place, file]);
        files.push(file);
    }

    let problem = await dragging;

    await wait(1000);

    let pointer = getRealCursor();
    let isPointerMoved = Math.abs(pointer.x - (pressX + moveX)) < 6;
    let seen = [];

    for (let i = 0; i < files.length; i++) {
        seen.push(await measure(files[i], region));
    }

    let widths = seen.map((item) => item.right - item.left);
    let still = seen.map((item) => item.left);

    if (side == "left") {
        still = seen.map((item) => item.right);
    }

    for (let i = 1; i < widths.length; i++) {
        if ((widths[i] - widths[i - 1]) * change < -0.6 * Math.abs(change)) {
            backward += 1;
        }
    }

    let end = getPanel(window);
    let fit = await getFit(window);
    let drift = Math.max(getRange(still), getRange(seen.map((item) => item.top)));
    let isRightSize = Math.abs(end.width - start.width - change) <= 2 && fit.isGood;
    let isSteady = seen.length > 10 && backward == 0 && drift <= 1;

    // Without the right to move the pointer, this machine can't say anything about resizing
    report(`Real drag of the ${side} edge, pressed ${outside} outside`, isPointerMoved && isRightSize && isSteady,
           `pointer moved: ${isPointerMoved}, problem: ${problem}; ${start.width} to ${end.width} wide of `
               + `${start.width + change}; ${seen.length} pictures, ${backward} backward, other edges moved up to `
               + `${drift.toFixed(1)}; ${fit.details}`, isPointerMoved);
    back.destroy();
    cursor = pointer;
    core.updateSettings({ theme: "dark" });
    await wait(500);
}

// Unpinned, the panel has to close when the desktop is clicked, and open again from the menu bar
// Another app's window, under the panel
async function openOther() {
    let script = path.join(OUT_DIR, "other.mjs");
    let area = screen.getPrimaryDisplay().workArea;

    fs.writeFileSync(script, `
        import { app, BrowserWindow } from "electron";
        app.setPath("userData", ${JSON.stringify(path.join(OUT_DIR, "data3"))});
        app.whenReady().then(() => {
            new BrowserWindow({ ...${JSON.stringify(area)}, backgroundColor: "#ff00ff" });
            setTimeout(() => app.exit(), 30000);
        });`);

    let other = spawn(process.execPath, [script], { stdio: "ignore" });

    await wait(5000);
    return other;
}

// Pinned, a click on another window, unpinned by a click on the pin, and that other window again
async function checkClickAway(window) {
    let other = await openOther();
    let area = screen.getPrimaryDisplay().workArea;
    let bounds = getPanel(window);
    let away = { x: area.x + 60, y: area.y + Math.round(area.height / 2) };
    let blurs = 0;
    let code = `(() => {
        let pin = document.getElementById("pinButton").getBoundingClientRect();
        return [pin.left + (pin.width / 2), pin.top + (pin.height / 2)];
    })()`;
    let [pinX, pinY] = await window.webContents.executeJavaScript(code);
    let pin = { x: window.getBounds().x + Math.round(pinX), y: window.getBounds().y + Math.round(pinY) };

    if (away.x > bounds.x - 30) {
        away.x = area.x + area.width - 60;
    }

    window.on("blur", () => {
        blurs += 1;
    });
    cursor = null;
    await dragPointer(away.x, away.y, 0, 0);
    await wait(600);

    let hadFocus = window.isFocused();

    await dragPointer(pin.x, pin.y, 0, 0);
    await wait(800);

    let isReady = !settings.isPanelPinned && window.isVisible();
    let hasFocus = window.isFocused();

    await takePicture("3-unpinned");
    blurs = 0;
    await dragPointer(away.x, away.y, 0, 0);
    await wait(1000);
    report("Unpinned panel closes when another window is clicked", isReady && !window.isVisible(),
           `unpinned and open before: ${isReady}, closed: ${!window.isVisible()}; focus while pinned: ${hadFocus}, `
           + `after unpinning: ${hasFocus}; blur events: ${blurs}`, isReady);
    other.kill();
    await wait(1000);
}

// The click that closes the panel mustn't open it again
async function checkMenuClick(window, menu) {
    let bounds = menu.getBounds();
    let clicks = 0;

    if (!window.isVisible()) {
        panel.toggle(bounds);
        await wait(1500);
    }

    let wasOpen = window.isVisible();

    onMenuClick = () => {
        clicks += 1;
        panel.toggle(bounds);
    };
    await dragPointer(bounds.x + (bounds.width / 2), bounds.y + (bounds.height / 2), 0, 0);
    await wait(1500);
    report("A click on the menu bar icon closes the panel", wasOpen && !window.isVisible(),
           `open before: ${wasOpen}, clicks that arrived: ${clicks}, closed: ${!window.isVisible()}`,
           wasOpen && clicks > 0);
    onMenuClick = () => null;

    if (!window.isVisible()) {
        panel.toggle({ x: 0, y: 0, width: 0, height: 0 });
        await wait(1500);
    }
}

async function checkDesktopClick(window) {
    let area = screen.getPrimaryDisplay().workArea;
    let bounds = getPanel(window);

    window.focus();
    await wait(500);
    await dragPointer(area.x + 40, area.y + area.height - 60, 0, 0);
    await wait(1500);
    await takePicture("3-desktop-clicked");

    let isClosed = !window.isVisible();

    if (!isClosed) {
        panel.hide();
        await wait(600);
    }

    panel.toggle({ x: 0, y: 0, width: 0, height: 0 });
    await wait(1500);

    let picture = await takePicture("4-opened-again");
    let isBack = await getShows(picture, bounds.x + bounds.width - 6, bounds.y + 60, PANEL_DARK);

    report("Unpinned panel closes when the desktop is clicked", isClosed, `closed: ${isClosed}`, false);
    report("Panel opens again afterward", window.isVisible() && isBack,
           `open: ${window.isVisible()}, on the screen: ${isBack}`, false);
}

async function checkFullscreen(window) {
    let script = path.join(OUT_DIR, "fullscreen.mjs");
    let bounds = getPanel(window);

    fs.writeFileSync(script, `
        import { app, BrowserWindow } from "electron";
        app.setPath("userData", ${JSON.stringify(path.join(OUT_DIR, "data2"))});
        app.whenReady().then(() => {
            new BrowserWindow({ fullscreen: true, backgroundColor: "#ff00ff" });
            setTimeout(() => app.exit(), 9000);
        });`);
    spawn(process.execPath, [script], { stdio: "ignore" });
    await wait(6000);
    let picture = await takePicture("2-fullscreen");
    let isCovered = await getShows(picture, 60, 500, PINK);
    let isShown = await getShows(picture, bounds.x + bounds.width - 6, bounds.y + 60, PANEL_DARK);

    report("Pinned panel shows over a fullscreen app", isCovered && isShown,
           `fullscreen app there: ${isCovered}, panel over it: ${isShown}`, false);
    await wait(4500);
}

function makeMenu() {
    let noUpdates = { getNewVersion: () => null, getIsAsking: () => false, checkNow: () => null,
                      openDownload: () => null };
    let menu = new TrayMenu(core, { getIsSignedIn: () => false }, path.resolve("assets", "tray.png"),
                            { onLeftClick: () => onMenuClick(), onOpenSettings: () => null,
                              onOpenNotifications: () => null, updateCheck: noUpdates });

    menu.refresh();
    report("Menu builds", menu.menu.items.length > 8, `${menu.menu.items.length} items`, true);
    return menu;
}

// A picture to look at; an open menu holds everything else up, so the picture is taken from outside
async function takeMenuPicture(menu) {
    let bounds = menu.getBounds();
    let picture = path.join(OUT_DIR, "5-menu.png");

    report("Menu bar icon size", bounds.width >= 24 && bounds.height >= 20, `${bounds.width} by ${bounds.height}`,
           false);
    spawn("sh", ["-c", `sleep 2; screencapture -x "${picture}"; sleep 1; kill -9 ${process.pid}`],
          { detached: true, stdio: "ignore" });
    fs.writeFileSync(path.join(OUT_DIR, "result.txt"), String(failures));
    menu.openMenu();
}

// ********** Running **********

async function check() {
    fs.mkdirSync(OUT_DIR, { recursive: true });

    // Near the top, since GitHub's Mac has a short screen and the panel won't go past its edges. Also away from the
    // real pointer: passing over the panel, it would look like the made-up one had let go
    let area = screen.getPrimaryDisplay().workArea;
    let x = area.x + 420;

    if (screen.getCursorScreenPoint().x < area.x + (area.width / 2)) {
        x = Math.max(x, area.x + area.width - 620);
    }

    settings = mergeSettings({ ...settings, panelPosition: { x: x, y: area.y + 10 } });
    getRealCursor = screen.getCursorScreenPoint.bind(screen);
    screen.getCursorScreenPoint = getCursor;

    // The installed app has no Dock icon; the plain Electron used here needs telling
    if (IS_MAC) {
        app.setActivationPolicy("accessory");
    }

    // Only Macs have it
    if (!IS_MAC) {
        BrowserWindow.prototype.isHiddenInMissionControl = () => !settings.isPanelPinned;
    }

    panel = new UsageWindow(core, path.resolve("."), () => null, () => true);
    panel.toggle({ x: 0, y: 0, width: 0, height: 0 });
    await wait(1800);

    let window = panel.window;
    let blurListeners = window.listeners("blur");

    // Other windows come and go during the checks, and the panel has to stay
    window.removeAllListeners("blur");
    panel.checkFocus = () => null;

    await checkUse(window);

    let menu = makeMenu();

    await wait(1000);

    if (IS_MAC) {
        await checkFullscreen(window);

        for (let i = 0; i < blurListeners.length; i++) {
            window.on("blur", blurListeners[i]);
        }

        delete panel.checkFocus;
        await checkClickAway(window);

        if (settings.isPanelPinned) {
            await click(window, "pinButton");
        }

        await checkMenuClick(window, menu);
        await checkDesktopClick(window);
        await takeMenuPicture(menu);
    }
    else {
        app.exit(Math.min(failures, 1));
    }
}

app.on("window-all-closed", () => null);
app.whenReady().then(check);
