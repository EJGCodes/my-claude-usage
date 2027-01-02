// Runs the real usage panel and menu with made-up numbers and checks how they behave, mostly for Macs, since the app
// is written on Windows. GitHub's Mac runs it on every Mac build; on Windows it checks the Mac way of dragging.
// Run with: npx electron scripts/check-panel.mjs <folder for pictures>
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { app, BrowserWindow, screen } from "electron";
import sharp from "sharp";

const IS_MAC = process.platform == "darwin";
const OUT_DIR = path.resolve(process.argv.at(-1));
const PINK = [255, 0, 255];
const PANEL_DARK = [25, 25, 25];
const WHITE = [255, 255, 255];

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
if (!IS_MAC) {
    Object.defineProperty(process, "platform", { value: "darwin" });
}

const { UsageWindow } = await import("../dist/usage-window.js");
const { TrayMenu } = await import("../dist/tray-menu.js");
const { mergeSettings } = await import("../../core/dist/index.js");

let settings = mergeSettings({ theme: "dark", panelPosition: { x: 420, y: 160 } });
let panel = null;
let getRealCursor = null;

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

// The pointer's place on the screen is made up, so the check never touches the real mouse
let cursor = { x: 0, y: 0 };

async function drag(window, x, y, moveX, moveY) {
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
    }

    sent("mouseUp");
    await wait(600);
}

// Whether the window is exactly as tall as what's in it, and still as wide as the user made it
async function getFit(window) {
    let code = "document.getElementById('panel').getBoundingClientRect().height";
    let content = await window.webContents.executeJavaScript(code);
    let height = window.getBounds().height;

    let width = window.getBounds().width;

    return { isGood: Math.abs(height - content) <= 1.5 && width == settings.panelWidth,
             details: `window ${height}, content ${content.toFixed(1)}, width ${width} of ${settings.panelWidth}` };
}

async function click(window, id) {
    await window.webContents.executeJavaScript(`document.getElementById("${id}").click()`);
    await wait(700);
}

// Windows' way, by the page's own edges
async function checkPageResize(window) {
    let start = window.getBounds();

    Object.defineProperty(process, "platform", { value: "win32" });
    await window.webContents.executeJavaScript("document.body.classList.remove('is-mac')");
    await drag(window, start.width - 4, start.height - 4, 60, 30);
    Object.defineProperty(process, "platform", { value: "darwin" });
    await window.webContents.executeJavaScript("document.body.classList.add('is-mac')");

    let grown = window.getBounds();
    let fit = await getFit(window);

    report("Resizing from a corner", grown.width == start.width + 60 && fit.isGood,
           `${start.width} to ${grown.width} wide; ${fit.details}`, true);
}

// The Mac's way, as far as it can be tried elsewhere: the system sizes the window, past the screen's bottom, and lets
// go
async function checkMacResizeEnd(window) {
    let start = window.getBounds();
    let area = screen.getDisplayMatching(start).workArea;

    window.emit("will-resize", {}, start, { edge: "right" });
    window.setBounds({ x: start.x, y: area.y + area.height - 200, width: start.width - 50,
                       height: start.height - 40 });
    await wait(300);
    window.emit("resized");
    await wait(600);

    let end = window.getBounds();
    let fit = await getFit(window);
    let isInside = end.y >= area.y && end.y + end.height <= area.y + area.height;

    report("Letting go past the screen's edge", isInside && fit.isGood && end.width == start.width - 50,
           `bottom at ${end.y + end.height} of ${area.y + area.height}; ${fit.details}`, true);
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

    await drag(window, 150, 24, 90, 40);
    let moved = window.getBounds();
    report("Dragging moves the panel", moved.x - start.x == 90 && moved.y - start.y == 40,
           `moved ${moved.x - start.x}, ${moved.y - start.y} of 90, 40`, true);

    if (IS_MAC) {
        await checkMacResize(window, "inside", -1, 60);
        await checkMacResize(window, "outside", 2, -40);
    }
    else {
        await checkPageResize(window);
        await checkMacResizeEnd(window);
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

// Drags the right edge, pressed this far from it. The other edges have to stay put, the width may only go one way, and
// the panel has to be drawn all the way through
async function checkMacResize(window, place, offset, moveX) {
    let start = window.getBounds();
    let seen = [];
    let files = [];
    let note = () => seen.push(window.getBounds());

    core.updateSettings({ theme: "light" });
    await wait(500);
    window.on("resize", note);

    let pressX = start.x + start.width + offset;
    let dragging = dragPointer(pressX, start.y + 200, moveX, 0);

    await wait(700);

    for (let i = 1; i <= 5; i++) {
        files.push(await takePicture(`1-resizing-${place}-${i}`));
        await wait(150);
    }

    let problem = await dragging.then(() => "none", (error) => String(error.stderr).trim());

    await wait(1000);
    window.off("resize", note);

    let pointer = getRealCursor();
    let isPointerMoved = Math.abs(pointer.x - (pressX + moveX)) < 6;
    let backward = 0;
    let drift = 0;
    let drawn = 0;

    for (let i = 0; i < seen.length; i++) {
        if (i > 0 && (seen[i].width - seen[i - 1].width) * moveX < 0) {
            backward += 1;
        }

        drift = Math.max(drift, Math.abs(seen[i].x - start.x), Math.abs(seen[i].y - start.y));
    }

    for (let i = 0; i < files.length; i++) {
        if (await getShows(files[i], start.x + 10, start.y + 120, WHITE)) {
            drawn += 1;
        }
    }

    let end = window.getBounds();
    let fit = await getFit(window);

    // Without the right to move the pointer, this machine can't say anything about resizing
    report(`Real pointer moved (${place})`, isPointerMoved, `at ${pointer.x}, ${pointer.y}; problem: ${problem}`,
           false);
    report(`Resizing from ${place} the edge`, Math.abs(end.width - start.width - moveX) <= 6 && fit.isGood,
           `${start.width} to ${end.width} wide in ${seen.length} steps; ${fit.details}`, isPointerMoved);
    report(`Resizing is steady (${place})`, seen.length > 5 && backward == 0 && drift <= 1,
           `${backward} steps backward, other edges moved up to ${drift}`, isPointerMoved);
    report(`No flashes while resizing (${place})`, drawn == files.length,
           `drawn in ${drawn} of ${files.length} pictures`,
           isPointerMoved);
    core.updateSettings({ theme: "dark" });
    await wait(500);
}

// Unpinned, the panel has to close when the desktop is clicked, and open again from the menu bar
async function checkDesktopClick(window, blurListeners) {
    let area = screen.getPrimaryDisplay().workArea;
    let bounds = window.getBounds();

    for (let i = 0; i < blurListeners.length; i++) {
        window.on("blur", blurListeners[i]);
    }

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
    let bounds = window.getBounds();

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
                            { onLeftClick: () => null, onOpenSettings: () => null, onOpenNotifications: () => null,
                              updateCheck: noUpdates });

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
    screen.getCursorScreenPoint = () => ({ x: Math.round(cursor.x), y: Math.round(cursor.y) });

    // The installed app has no Dock icon; the plain Electron used here needs telling
    if (IS_MAC) {
        app.setActivationPolicy("accessory");
    }

    // Windows would hold every change of size to these, not only the user's as a Mac does, so they're left out there
    if (!IS_MAC) {
        for (let name of ["setMinimumSize", "setMaximumSize", "setAspectRatio"]) {
            BrowserWindow.prototype[name] = () => null;
        }

        BrowserWindow.prototype.isResizable = () => true;
        BrowserWindow.prototype.isHiddenInMissionControl = () => !settings.isPanelPinned;
    }

    panel = new UsageWindow(core, path.resolve("."), () => null, () => true);
    panel.toggle({ x: 0, y: 0, width: 0, height: 0 });
    await wait(1800);

    let window = BrowserWindow.getAllWindows()[0];

    let blurListeners = window.listeners("blur");

    window.removeAllListeners("blur");

    if (!IS_MAC) {
        window.setResizable(false);
        window.setBounds({ ...window.getBounds(), width: settings.panelWidth });
    }

    await checkUse(window);

    let menu = makeMenu();

    await wait(1000);

    if (IS_MAC) {
        await checkFullscreen(window);
        await click(window, "pinButton");
        await checkDesktopClick(window, blurListeners);
        await takeMenuPicture(menu);
    }
    else {
        app.exit(Math.min(failures, 1));
    }
}

app.on("window-all-closed", () => null);
app.whenReady().then(check);
