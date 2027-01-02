// Turns Font Awesome icons into the small pictures the tray menu shows, since a native menu can't use SVGs or an icon
// font. Each comes in a light color for dark menus and a dark one for light menus, at every display scale.
// Run with: node scripts/make-menu-icons.mjs
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import sharp from "sharp";

const MENU_DIR = path.join(import.meta.dirname, "..", "assets", "menu");
const FONT_AWESOME = createRequire(import.meta.url).resolve("@fortawesome/fontawesome-free/package.json");
const ICON_DIR = path.join(path.dirname(FONT_AWESOME), "svgs", "solid");
const ICONS = ["bell", "gear", "arrows-rotate", "power-off"];

// A menu gives each picture 16 px; drawn at 12 in the middle of it, an icon is about as tall as the text beside it
const SIZE = 16;
const DRAWN_SIZE = 12;

// Electron picks the file whose suffix matches the display's scaling
const SCALES = [1, 1.25, 1.5, 2, 2.5, 3];

// The same colors Windows' menus draw their text in
const COLORS = { dark: "#e3e3e3", light: "#1f1f1f" };

async function writeIcon(name, theme, scale) {
    let source = fs.readFileSync(path.join(ICON_DIR, `${name}.svg`), "utf8").replaceAll("currentColor", COLORS[theme]);
    let size = Math.round(SIZE * scale);
    let drawnSize = Math.round(DRAWN_SIZE * scale);
    let before = Math.floor((size - drawnSize) / 2);
    let after = size - drawnSize - before;
    let clear = { r: 0, g: 0, b: 0, alpha: 0 };
    let suffix = "";

    if (scale != 1) {
        suffix = `@${scale}x`;
    }

    await sharp(Buffer.from(source), { density: 300 })
        .resize(drawnSize, drawnSize, { fit: "contain", background: clear })
        .extend({ top: before, bottom: after, left: before, right: after, background: clear })
        .png()
        .toFile(path.join(MENU_DIR, `${name}-${theme}${suffix}.png`));
}

fs.mkdirSync(MENU_DIR, { recursive: true });

for (let i = 0; i < ICONS.length; i++) {
    for (let theme in COLORS) {
        for (let j = 0; j < SCALES.length; j++) {
            await writeIcon(ICONS[i], theme, SCALES[j]);
        }
    }
}
