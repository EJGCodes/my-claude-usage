// Letting go of the usage panel's edge on a Mac left a strip beside it for a moment, as its window shrank back. This
// tries a few ways to stop that on the real panel, each with many drags by the real pointer, and counts the pictures
// with anything drawn outside the panel. Run with: npx electron scripts/try-mac-release.mjs <folder for pictures>
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { app, BrowserWindow, ipcMain, screen } from "electron";
import sharp from "sharp";

const OUT_DIR = path.resolve(process.argv.at(-1));
const ROOM = 10;
const PAUSE = 0.7;
const SETTLE_TIME = 100;

const WAYS = {
    now: "as the app does it now",
    repaint: "draws the page again after shrinking",
    settled: "shrinks a moment after letting go",
    layer: "the panel gets a layer of its own",
    both: "a layer of its own, and shrinks a moment later"
};

for (let event of ["uncaughtException", "unhandledRejection"]) {
    process.on(event, (error) => {
        console.log(`::error title=Release test::It broke: ${String(error.stack).split("\n").slice(0, 3).join(" ")}`);
        app.exit(1);
    });
}

app.setPath("userData", path.join(OUT_DIR, "data"));

const { UsageWindow } = await import("../dist/usage-window.js");
const { mergeSettings } = await import("../../core/dist/index.js");

function wait(time) {
    return new Promise((resolve) => setTimeout(resolve, time));
}

// ********** Made-Up App **********

let settings = null;
let panel = null;

const LIMITS = ["5-hour", "Weekly", "Fable"].map((label, i) => {
    return { key: label, kind: "session", label, percent: 42 - (i * 12), isActive: true, isWrappingUp: false,
             resetsAt: new Date(Date.now() + 9e6).toISOString() };
});

const core = {
    getSettings: () => settings,
    updateSettings: (changes) => {
        settings = mergeSettings({ ...settings, ...changes });
        panel?.sendData();
        return settings;
    },
    getView: () => ({ limits: LIMITS, isStale: false, staleReason: "none", email: "sample@example.com",
                      lastCheckAt: new Date().toISOString(), plan: "max" }),
    getChatUsage: () => ({ lastCheck: "10:47 pm", limits: LIMITS.map((limit) => {
        return { name: limit.label, percent: limit.percent, resets: null, runsOut: "not before it resets" };
    }) }),
    getLatestReading: () => ({ limits: LIMITS }),
    getLoginRenewalStatus: () => "idle",
    getHasUsedLimit: () => false,
    getAccount: () => ({ email: "sample@example.com", plan: "max" })
};

// ********** Ways to Let Go **********

async function useWay(way, window) {
    let endResize = panel.endResize.bind(panel);

    if (way == "repaint") {
        panel.endResize = () => {
            endResize();
            window.webContents.invalidate();
        };
    }

    if (way == "settled" || way == "both") {
        panel.endResize = () => setTimeout(endResize, SETTLE_TIME);
    }

    if (way == "layer" || way == "both") {
        await window.webContents.insertCSS(".frame { will-change: transform; }");
    }
}

// ********** Dragging and Measuring **********

// Every drag of a way in one go: [press x, press y, move x, move y] for each, with a pause after it
const DRAG_SCRIPT = `
    ObjC.import("CoreGraphics");

    function send(type, x, y) {
        $.CGEventPost(0, $.CGEventCreateMouseEvent($(), type, { x: x, y: y }, 0));
    }

    function run(values) {
        for (const [x, y, moveX, moveY] of JSON.parse(values[0])) {
            send(5, x, y);
            delay(0.15);
            send(1, x, y);
            delay(0.15);

            for (let i = 1; i <= 30; i++) {
                send(6, x + ((moveX * i) / 30), y + ((moveY * i) / 30));
                delay(0.016);
            }

            send(2, x + moveX, y + moveY);
            delay(${PAUSE});
        }
    }`;

function dragPointer(drags) {
    return promisify(execFile)("osascript", ["-l", "JavaScript", "-e", DRAG_SCRIPT, JSON.stringify(drags)]);
}

function takePicture(file, region) {
    let place = [region.x, region.y, region.width, region.height].join(",");

    return promisify(execFile)("screencapture", ["-x", "-R", place, file]);
}

// The panel is one rectangle; anything else that isn't pink is a leftover. Its edges come from the rows and columns
// that are filled for most of its length, which a thin strip beside it can't change: the strip is counted instead
async function findLeftover(file, region) {
    let { data, info } = await sharp(file).resize(region.width, region.height, { kernel: "nearest" }).removeAlpha()
        .raw().toBuffer({ resolveWithObject: true });
    let isFilled = (x, y) => {
        let at = ((y * info.width) + x) * 3;

        // Pink has hardly any green; the panel and its outline are nearly white, and its bars have some
        return data[at + 1] > 60;
    };
    let middle = Math.round(info.width / 2);
    let top = 0;
    let bottom = info.height - 1;

    // The outline is a single line, and the title row under it is white all the way across
    while (top < info.height && !isFilled(middle, top)) {
        top += 1;
    }

    while (bottom > top && !isFilled(middle, bottom)) {
        bottom -= 1;
    }

    let left = middle;
    let right = middle;
    let row = top + 6;

    while (left > 0 && isFilled(left - 1, row)) {
        left -= 1;
    }

    while (right < info.width - 1 && isFilled(right + 1, row)) {
        right += 1;
    }

    // Filled above the panel's own top edge, or below its bottom one, or at its sides
    let count = 0;

    for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
            let isInside = x >= left && x <= right && y >= top && y <= bottom;

            if (!isInside && isFilled(x, y)) {
                count += 1;
            }
        }
    }

    return { count, width: right - left + 1, height: bottom - top + 1 };
}

async function tryWay(way, window) {
    let bounds = window.getBounds();
    let start = { x: bounds.x + ROOM, y: bounds.y + ROOM, width: bounds.width - (ROOM * 2),
                  height: bounds.height - (ROOM * 2) };
    let region = { x: start.x - 30, y: start.y - 15, width: start.width + 60, height: start.height + 40 };
    let right = start.x + start.width + 2;
    let y = start.y + 200;
    let drags = [];
    let shots = [];
    let isDone = false;

    // Narrower and back by the right edge, then by the left, then by the bottom right corner
    for (let i = 0; i < 3; i++) {
        drags.push([right, y, -60, 0], [right - 60, y, 60, 0]);
    }

    for (let i = 0; i < 2; i++) {
        drags.push([start.x - 3, y, 60, 0], [start.x + 57, y, -60, 0]);
    }

    drags.push([right, start.y + start.height + 2, -60, 0],
               [right - 60, start.y + Math.round(start.height * ((start.width - 60) / start.width)) + 2, 60, 0]);

    let problem = "none";
    let dragging = dragPointer(drags).catch((error) => {
        problem = String(error.stderr).trim();
    }).then(() => {
        isDone = true;
    });

    while (!isDone) {
        let file = path.join(OUT_DIR, `${way}-${String(shots.length).padStart(3, "0")}.png`);

        await takePicture(file, region);
        shots.push({ file, time: Date.now() });
    }

    await dragging;

    let bad = 0;
    let longest = 0;
    let badSince = null;
    let widths = new Set();
    let sizes = new Set();

    for (let i = 0; i < shots.length; i++) {
        let { count, width, height } = await findLeftover(shots[i].file, region);
        let isSize = Math.abs(height - (width * (start.height / start.width))) <= 3;

        widths.add(width);

        // A strip as wide as the room joins onto the panel's width, and then the height no longer suits it
        if (count > 0 || !isSize) {
            bad += 1;
            badSince = badSince ?? shots[i].time;
            longest = Math.max(longest, shots[i].time - badSince);
            sizes.add(`${width}x${height}+${count}`);
        }
        else {
            badSince = null;
            fs.rmSync(shots[i].file);
        }
    }

    let end = window.getBounds().width - (ROOM * 2);
    let isMoved = Math.min(...widths) <= start.width - 58 && end == start.width;

    console.log(`::notice title=${way}::${WAYS[way]}. ${bad} bad of ${shots.length} pictures over ${drags.length} `
        + `drags; longest ${longest} ms; resized as asked: ${isMoved} (narrowest ${Math.min(...widths)}, end ${end}); `
        + `problem: ${problem}; seen: ${[...sizes].slice(0, 6).join(" ")}`);
}

// ********** Running **********

async function run() {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    app.setActivationPolicy?.("accessory");

    let area = screen.getPrimaryDisplay().workArea;
    let back = new BrowserWindow({ x: area.x + 300, y: area.y, width: 460, height: 620, frame: false,
                                   hasShadow: false, backgroundColor: "#ff00ff" });

    back.showInactive();

    for (let way of Object.keys(WAYS)) {
        settings = mergeSettings({ theme: "light", panelPosition: { x: area.x + 360, y: area.y + 30 } });
        panel = new UsageWindow(core, path.resolve("."), () => null, () => true);

        let known = BrowserWindow.getAllWindows();

        panel.toggle({ x: 0, y: 0, width: 0, height: 0 });
        await wait(1200);

        let window = BrowserWindow.getAllWindows().find((other) => !known.includes(other));

        // Stays open when the pointer clicks elsewhere
        window.removeAllListeners("blur");
        await useWay(way, window);
        await wait(300);
        await tryWay(way, window);
        window.destroy();
        panel = null;
        forgetPanel();
    }

    app.exit();
}

// Each panel listens for its page's messages, so the last one's listeners have to go before the next is made
function forgetPanel() {
    for (let name of ipcMain.eventNames()) {
        if (String(name).startsWith("mcu:")) {
            ipcMain.removeAllListeners(name);
        }
    }

    ipcMain.removeHandler("mcu:copy-usage");
}

app.on("window-all-closed", () => null);
app.whenReady().then(run);
