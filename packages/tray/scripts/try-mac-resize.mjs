// Tries several ways of resizing a panel on a Mac with the real pointer, and measures each from pictures of the
// screen: whether the edges that should stay put do, whether the dragged one ever goes backward, and whether the page
// keeps up with its window. Run with: npx electron scripts/try-mac-resize.mjs <folder for pictures>
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { app, BrowserWindow, ipcMain, screen } from "electron";
import sharp from "sharp";

const IS_MAC = process.platform == "darwin";
const OUT_DIR = path.resolve(process.argv.at(-1));
const LAYOUT_WIDTH = 340;
const SHAPE = 1.43;
const MIN_WIDTH = 272;
const MAX_WIDTH = 480;
const MARGIN = 10;

// What the pictures show, in the screen's points
const REGION = { x: 250, y: 40, width: 600, height: 640 };
const START = { x: 400, y: 70, width: LAYOUT_WIDTH, height: Math.round(LAYOUT_WIDTH * SHAPE) };

// The blue bar near the page's right side: where it's drawn tells how wide the page thinks the panel is
const BAR_END = 330;

const WAYS = {
    shaped: "the Mac resizes, keeping the shape",
    rounded: "the same, with the Mac's rounded frame",
    steered: "the Mac resizes, the app sets each size",
    roomy: "the window stays big and see-through, only the page resizes"
};

const DRAG_SCRIPT = `
    ObjC.import("CoreGraphics");

    function send(type, x, y) {
        $.CGEventPost(0, $.CGEventCreateMouseEvent($(), type, { x: x, y: y }, 0));
    }

    function run(values) {
        const [x, y, moveX] = values.map(Number);

        send(5, x, y);
        delay(0.3);
        send(1, x, y);
        delay(0.2);

        for (let i = 1; i <= 80; i++) {
            send(6, x + ((moveX * i) / 80), y);
            delay(0.02);
        }

        send(2, x + moveX, y);
    }`;

const PAGE = `<!DOCTYPE html>
    <style>
        html { overflow: hidden; }
        body { margin: 0; }
        #panel { position: absolute; width: ${LAYOUT_WIDTH}px; height: ${LAYOUT_WIDTH * SHAPE}px; }
        #panel { background: #ffffff; }
        #bar { position: absolute; left: 310px; top: 0; width: 20px; height: 30px; background: #0000ff; }
        p { margin: 40px 20px 0; font: 14px sans-serif; }
        .edge { position: fixed; z-index: 1; top: 0; bottom: 0; width: 20px; }
        .edge.is-held { inset: 0; width: auto; }
    </style>
    <div id="panel"><div id="bar"></div><p>5-hour limit, 42% used, resets at 11:40 pm</p></div>
    <script>
        const { ipcRenderer } = require("electron");
        const isRoomy = location.hash == "#roomy";
        const panel = document.getElementById("panel");

        function fit() {
            if (!isRoomy) {
                panel.style.zoom = innerWidth / ${LAYOUT_WIDTH};
            }
        }

        function place(side, width) {
            panel.style.zoom = width / ${LAYOUT_WIDTH};
            panel.style.top = ${MARGIN} / panel.style.zoom + "px";
            panel.style.left = "auto";
            panel.style.right = "auto";
            panel.style[side == "left" ? "right" : "left"] = ${MARGIN} / panel.style.zoom + "px";
        }

        addEventListener("resize", fit);
        fit();

        if (isRoomy) {
            place("right", innerWidth - ${MARGIN * 2});
        }

        for (const side of isRoomy ? ["left", "right"] : []) {
            const edge = document.createElement("div");
            let startX = 0;
            let startWidth = 0;
            let width = 0;

            edge.className = "edge";
            edge.style[side] = 0;
            document.body.append(edge);
            edge.onpointerdown = (event) => {
                edge.setPointerCapture(event.pointerId);
                edge.classList.add("is-held");
                startX = event.screenX;
                startWidth = width = innerWidth - ${MARGIN * 2};
                place(side, width);
                ipcRenderer.send("try:start", side);
            };
            edge.onpointermove = (event) => {
                if (edge.hasPointerCapture(event.pointerId)) {
                    const change = side == "right" ? event.screenX - startX : startX - event.screenX;

                    width = Math.min(Math.max(startWidth + change, ${MIN_WIDTH}), ${MAX_WIDTH});
                    place(side, width);
                }
            };
            edge.onlostpointercapture = () => {
                edge.classList.remove("is-held");
                ipcRenderer.send("try:end", Math.round(width));
            };
        }
    </script>`;

for (let event of ["uncaughtException", "unhandledRejection"]) {
    process.on(event, (error) => {
        console.log(`::error title=Resize test::It broke: ${String(error.stack).split("\n").slice(0, 3).join(" ")}`);
        app.exit(1);
    });
}

function wait(time) {
    return new Promise((resolve) => setTimeout(resolve, time));
}

function getHeight(width) {
    return Math.round(width * SHAPE);
}

// ********** Ways to Resize **********

function makeWindow(way) {
    let isRoomy = way == "roomy";
    let window = new BrowserWindow({
        ...START, show: false, frame: false, hasShadow: false, roundedCorners: way == "rounded", type: "panel",
        resizable: !isRoomy, transparent: isRoomy, minimizable: false, maximizable: false, fullscreenable: false,
        alwaysOnTop: true, webPreferences: { nodeIntegration: true, contextIsolation: false }
    });

    if (isRoomy) {
        letPageResize(window);
    }
    else {
        window.setMinimumSize(MIN_WIDTH, 1);
        window.setMaximumSize(MAX_WIDTH, 10000);
    }

    if (way == "shaped" || way == "rounded") {
        window.setAspectRatio(1 / SHAPE);
    }
    else if (way == "steered") {
        steer(window);
    }

    return window;
}

// The Mac runs the drag, but every size it asks for is swapped for the app's own
function steer(window) {
    let start = null;

    window.on("will-resize", (event) => {
        let cursor = screen.getCursorScreenPoint();

        event.preventDefault();

        if (start == null) {
            let bounds = window.getBounds();

            start = { bounds, cursor, isLeft: cursor.x < bounds.x + (bounds.width / 2) };
        }

        let change = cursor.x - start.cursor.x;

        if (start.isLeft) {
            change = -change;
        }

        let width = Math.min(Math.max(start.bounds.width + change, MIN_WIDTH), MAX_WIDTH);
        let x = start.bounds.x;

        if (start.isLeft) {
            x = start.bounds.x + start.bounds.width - width;
        }

        window.setBounds({ x, y: start.bounds.y, width, height: getHeight(width) });
    });
    window.on("resized", () => {
        start = null;
    });
}

// The see-through window grows once as the drag starts and shrinks once as it ends
function letPageResize(window) {
    let start = null;

    window.setBounds({ x: START.x - MARGIN, y: START.y - MARGIN, width: START.width + (MARGIN * 2),
                       height: START.height + (MARGIN * 2) });
    ipcMain.removeAllListeners("try:start");
    ipcMain.removeAllListeners("try:end");
    ipcMain.on("try:start", (_event, side) => {
        let bounds = window.getBounds();
        let width = MAX_WIDTH + (MARGIN * 2);
        let x = bounds.x;

        if (side == "left") {
            x = bounds.x + bounds.width - width;
        }

        start = { side, bounds };
        window.setBounds({ x, y: bounds.y, width, height: getHeight(MAX_WIDTH) + (MARGIN * 2) });
    });
    ipcMain.on("try:end", (_event, panelWidth) => {
        let width = panelWidth + (MARGIN * 2);
        let x = start.bounds.x;

        if (start.side == "left") {
            x = start.bounds.x + start.bounds.width - width;
        }

        window.setBounds({ x, y: start.bounds.y, width, height: getHeight(panelWidth) + (MARGIN * 2) });
    });
}

// ********** Measuring **********

function getIsNear(data, at, color) {
    return Math.abs(data[at] - color[0]) + Math.abs(data[at + 1] - color[1]) + Math.abs(data[at + 2] - color[2]) < 90;
}

// The panel's edges, and where the bar ends, in points
async function measure(file) {
    let { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let scale = info.width / REGION.width;
    let back = [data[0], data[1], data[2]];
    let box = { left: info.width, right: -1, top: info.height, bottom: -1 };

    for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) {
            if (!getIsNear(data, ((y * info.width) + x) * 3, back)) {
                box.left = Math.min(box.left, x);
                box.right = Math.max(box.right, x);
                box.top = Math.min(box.top, y);
                box.bottom = Math.max(box.bottom, y);
            }
        }
    }

    let row = box.top + Math.round(14 * scale);
    let barEnd = -1;
    let strange = 0;

    for (let x = box.left + 3; x < box.right - 3 && box.right > 0; x++) {
        let at = ((row * info.width) + x) * 3;
        let isBlue = data[at + 2] > 150 && data[at] < 110 && data[at + 1] < 110;

        if (isBlue) {
            barEnd = x;
        }
        else if (!getIsNear(data, at, [255, 255, 255])) {
            strange += 1;
        }
    }

    return { left: box.left / scale, right: (box.right + 1) / scale, top: box.top / scale,
             bottom: (box.bottom + 1) / scale, barEnd: (barEnd + 1) / scale, strange };
}

function getRange(values) {
    return Number((Math.max(...values) - Math.min(...values)).toFixed(1));
}

async function takePicture(file) {
    let region = [REGION.x, REGION.y, REGION.width, REGION.height].join(",");

    await promisify(execFile)("screencapture", ["-x", "-R", region, file]);
    return file;
}

// One drag: pressed this far outside the edge, moved so the panel gets wider
async function tryDrag(way, window, side, outside) {
    let before = window.getBounds();
    let inset = 0;
    let sizes = [];
    let files = [];
    let isDone = false;
    let note = () => sizes.push(window.getBounds());

    if (way == "roomy") {
        inset = MARGIN;
    }

    let pressX = before.x + before.width - inset - 1 + outside;
    let moveX = 50;

    if (side == "left") {
        pressX = before.x + inset - outside;
        moveX = -50;
    }

    window.on("resize", note);

    let dragging = promisify(execFile)("osascript", ["-l", "JavaScript", "-e", DRAG_SCRIPT,
                                                     ...[pressX, before.y + 250, moveX].map(String)]);

    dragging.finally(() => {
        isDone = true;
    });

    while (!isDone) {
        files.push(await takePicture(path.join(OUT_DIR, `${way}-${side}-${outside}-${files.length}.png`)));
    }

    await dragging;
    await wait(500);
    window.off("resize", note);
    files.push(await takePicture(path.join(OUT_DIR, `${way}-${side}-${outside}-end.png`)));

    let seen = [];

    for (let i = 0; i < files.length; i++) {
        seen.push(await measure(files[i]));
    }

    let widths = seen.map((item) => item.right - item.left);
    let lags = seen.map((item, i) => Math.abs(((item.barEnd - item.left) * (LAYOUT_WIDTH / BAR_END)) - widths[i]));
    let still = seen.map((item) => item.left);
    let backward = 0;
    let sizesBack = 0;

    if (side == "left") {
        still = seen.map((item) => item.right);
    }

    for (let i = 1; i < widths.length; i++) {
        if (widths[i] < widths[i - 1] - 0.6) {
            backward += 1;
        }
    }

    for (let i = 1; i < sizes.length; i++) {
        if (sizes[i].width < sizes[i - 1].width) {
            sizesBack += 1;
        }
    }

    return `${side} edge, pressed ${outside} outside: width +${(widths.at(-1) - widths[0]).toFixed(0)} of +50; `
        + `${seen.length} pictures, ${backward} backward; still edge moved ${getRange(still)}, top moved `
        + `${getRange(seen.map((item) => item.top))}; page off by up to ${Math.max(...lags).toFixed(1)}; `
        + `strange pixels ${Math.max(...seen.map((item) => item.strange))}; window ${sizes.length} sizes, `
        + `${sizesBack} backward`;
}

// ********** Running **********

async function run() {
    let page = path.join(OUT_DIR, "page.html");

    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(page, PAGE);

    if (IS_MAC) {
        app.setActivationPolicy("accessory");
    }

    let back = new BrowserWindow({ ...REGION, x: REGION.x - 40, width: REGION.width + 80, frame: false,
                                   backgroundColor: "#ff00ff" });

    await back.loadURL("data:text/html,<body style='background:%23ff00ff'>");

    for (let way of Object.keys(WAYS)) {
        let window = makeWindow(way);
        let lines = [];

        await window.loadFile(page, { hash: way });
        window.show();
        await wait(700);

        if (IS_MAC) {
            lines.push(await tryDrag(way, window, "right", 0));
            lines.push(await tryDrag(way, window, "left", 0));
            lines.push(await tryDrag(way, window, "right", 3));
        }
        else {
            fs.writeFileSync(path.join(OUT_DIR, `${way}.png`), (await window.webContents.capturePage()).toPNG());
            lines.push(JSON.stringify(window.getBounds()));
        }

        // %0A starts a new line in GitHub's messages
        console.log(`::notice title=${way} (${WAYS[way]})::${lines.join("%0A")}`);
        window.destroy();
    }

    app.exit();
}

app.on("window-all-closed", () => null);
app.whenReady().then(run);
