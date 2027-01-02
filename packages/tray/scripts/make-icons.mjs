// Builds the app and tray icons from the mascot's pixel grid, edge to edge and with sharp edges at every size.
// Run with: node scripts/make-icons.mjs
import fs from "node:fs";
import path from "node:path";

import sharp from "sharp";

const ASSET_DIR = path.join(import.meta.dirname, "..", "assets");
const ORANGE = [217, 119, 87, 255];
const BLACK = [0, 0, 0, 255];
const CLEAR = [0, 0, 0, 0];

// The mascot, one character per cell: o for orange, # for the eyes, . for empty
const GRID = [
    "..oooooooo..",
    "..o#oooo#o..",
    "oooooooooooo",
    "oooooooooooo",
    "..oooooooo..",
    "..oooooooo..",
    "..o.o..o.o..",
    "..o.o..o.o.."
];

// The 16 px tray icon, drawn by hand pixel for pixel; stretching the grid can't get the eyes and legs right
const TRAY_16 = [
    "..oooooooooooo..",
    "..oo##oooo##oo..",
    "..oo##oooo##oo..",
    "oooooooooooooooo",
    "oooooooooooooooo",
    "oooooooooooooooo",
    "..oooooooooooo..",
    "..oooooooooooo..",
    "..oooooooooooo..",
    "..oo.oo..oo.oo..",
    "..oo.oo..oo.oo.."
];

const APP_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

// Tray sizes for 100%, 125%, 150%, 200%, 250%, & 300% display scaling
const TRAY_SIZES = [16, 20, 24, 32, 40, 48];

// Each of the mascot's cells on a Mac's menu bar, where icons are about 16 points tall: 24 by 16 in all
const MAC_CELL = 2;

function getCellColor(character) {
    let color = CLEAR;

    switch (character) {
        case "o":
            color = ORANGE;
            break;

        case "#":
            color = BLACK;
            break;
    }

    return color;
}

function setPixel(pixels, size, x, y, color) {
    let index = ((y * size) + x) * 4;

    pixels[index] = color[0];
    pixels[index + 1] = color[1];
    pixels[index + 2] = color[2];
    pixels[index + 3] = color[3];
}

// When an icon is stretched to fill its width, these cells get the extra pixels first: mirrored pairs of
// columns (eyes, then arms) and single rows spread over eyes, body, & legs, so the mascot keeps its shape
const WIDE_COLUMN_PAIRS = [[3, 8], [0, 11], [2, 9], [4, 7], [1, 10], [5, 6]];
const TALL_ROWS = [1, 4, 6, 2, 7, 0, 3, 5];

function getColumnWidths(size) {
    let columns = GRID[0].length;
    let base = Math.floor(size / columns);
    let widths = new Array(columns).fill(base);
    let extra = size - (base * columns);

    for (let i = 0; i < WIDE_COLUMN_PAIRS.length && extra >= 2; i++) {
        widths[WIDE_COLUMN_PAIRS[i][0]] += 1;
        widths[WIDE_COLUMN_PAIRS[i][1]] += 1;
        extra -= 2;
    }

    return widths;
}

function getRowHeights(height) {
    let rows = GRID.length;
    let base = Math.floor(height / rows);
    let heights = new Array(rows).fill(base);
    let extra = height - (base * rows);

    for (let i = 0; i < TALL_ROWS.length && extra > 0; i++) {
        heights[TALL_ROWS[i]] += 1;
        extra -= 1;
    }

    return heights;
}

// The mascot spans the full width at every size, with sharp edges, so it's as large as a square icon allows
function drawFilledIcon(size) {
    let widths = getColumnWidths(size);
    let heights = getRowHeights(Math.round((size * GRID.length) / GRID[0].length));
    let spriteWidth = widths.reduce((total, width) => total + width, 0);
    let spriteHeight = heights.reduce((total, height) => total + height, 0);
    let pixels = Buffer.alloc(size * size * 4);
    let y = Math.floor((size - spriteHeight) / 2);

    for (let row = 0; row < GRID.length; row++) {
        let x = Math.floor((size - spriteWidth) / 2);

        for (let column = 0; column < GRID[0].length; column++) {
            let color = getCellColor(GRID[row][column]);

            for (let dy = 0; dy < heights[row]; dy++) {
                for (let dx = 0; dx < widths[column]; dx++) {
                    setPixel(pixels, size, x + dx, y + dy, color);
                }
            }

            x += widths[column];
        }

        y += heights[row];
    }

    return sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

// One character per pixel, centered vertically on a square canvas as wide as the drawing
function drawPixelRows(rows) {
    let size = rows[0].length;
    let top = Math.floor((size - rows.length) / 2);
    let pixels = Buffer.alloc(size * size * 4);

    for (let y = 0; y < rows.length; y++) {
        for (let x = 0; x < size; x++) {
            setPixel(pixels, size, x, top + y, getCellColor(rows[y][x]));
        }
    }

    return sharp(pixels, { raw: { width: size, height: size, channels: 4 } }).png().toBuffer();
}

// The hand-drawn version at 16 px, where stretching can't get the eyes and legs right; edge to edge elsewhere
function drawIconAt(size) {
    let data = null;

    if (size == 16) {
        data = drawPixelRows(TRAY_16);
    }
    else {
        data = drawFilledIcon(size);
    }

    return data;
}

// A Windows .ico holding PNG images, which every Windows version since Vista reads
function buildICO(images) {
    let header = Buffer.alloc(6 + (16 * images.length));
    let offset = header.length;

    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(images.length, 4);

    for (let i = 0; i < images.length; i++) {
        let entry = 6 + (i * 16);
        let size = images[i].size;

        header.writeUInt8(size % 256, entry);
        header.writeUInt8(size % 256, entry + 1);
        header.writeUInt16LE(1, entry + 4);
        header.writeUInt16LE(32, entry + 6);
        header.writeUInt32LE(images[i].data.length, entry + 8);
        header.writeUInt32LE(offset, entry + 12);
        offset += images[i].data.length;
    }

    return Buffer.concat([header, ...images.map((image) => image.data)]);
}

// Windows picks the size for the display from tray.ico; macOS and Linux use the PNGs and their @ scale names
async function makeTrayIcons() {
    let trayImages = [];
    let scaleNames = {
        16: "tray.png",
        20: "tray@1.25x.png",
        24: "tray@1.5x.png",
        32: "tray@2x.png",
        40: "tray@2.5x.png",
        48: "tray@3x.png"
    };

    for (let i = 0; i < TRAY_SIZES.length; i++) {
        let size = TRAY_SIZES[i];
        let data = await drawIconAt(size);

        fs.writeFileSync(path.join(ASSET_DIR, scaleNames[size]), data);
        trayImages.push({ size: size, data: data });
    }

    fs.writeFileSync(path.join(ASSET_DIR, "tray.ico"), buildICO(trayImages));
}

// A Mac's menu bar icon, as wide as the mascot rather than square, so it's as tall as its neighbors. The template is
// only a shape with the eyes cut out; macOS draws it white or black to match the menu bar
function drawMacIcon(cell, isTemplate) {
    let width = GRID[0].length * cell;
    let height = GRID.length * cell;
    let pixels = Buffer.alloc(width * height * 4);

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            let character = GRID[Math.floor(y / cell)][Math.floor(x / cell)];
            let color = getCellColor(character);

            if (isTemplate && character == "o") {
                color = BLACK;
            }
            else if (isTemplate) {
                color = CLEAR;
            }

            setPixel(pixels, width, x, y, color);
        }
    }

    return sharp(pixels, { raw: { width: width, height: height, channels: 4 } }).png();
}

async function makeMacIcons() {
    await drawMacIcon(MAC_CELL, true).toFile(path.join(ASSET_DIR, "macTemplate.png"));
    await drawMacIcon(MAC_CELL * 2, true).toFile(path.join(ASSET_DIR, "macTemplate@2x.png"));
    await drawMacIcon(MAC_CELL, false).toFile(path.join(ASSET_DIR, "mac-color.png"));
    await drawMacIcon(MAC_CELL * 2, false).toFile(path.join(ASSET_DIR, "mac-color@2x.png"));
}

async function makeIcons() {
    let icoImages = [];

    fs.mkdirSync(ASSET_DIR, { recursive: true });

    for (let i = 0; i < APP_SIZES.length; i++) {
        let size = APP_SIZES[i];
        let data = await drawIconAt(size);

        fs.writeFileSync(path.join(ASSET_DIR, `icon-${size}.png`), data);

        if (ICO_SIZES.includes(size)) {
            icoImages.push({ size: size, data: data });
        }
    }

    fs.copyFileSync(path.join(ASSET_DIR, "icon-512.png"), path.join(ASSET_DIR, "icon.png"));
    fs.writeFileSync(path.join(ASSET_DIR, "icon.ico"), buildICO(icoImages));
    await makeTrayIcons();
    await makeMacIcons();
}

makeIcons();
