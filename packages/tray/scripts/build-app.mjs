import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { build } from "esbuild";

// Prepares build/app for the installer: every script bundled into one dist folder, with the pages, images, &
// license texts beside it. The hook, status line, & MCP scripts sit next to main.js, where the install code looks

const TRAY_DIR = path.join(import.meta.dirname, "..");
const PACKAGES_DIR = path.join(TRAY_DIR, "..");
const APP_DIR = path.join(TRAY_DIR, "build", "app");
const DIST_DIR = path.join(APP_DIR, "dist");
const PRODUCT_NAME = "My Claude Usage";
const LICENSE_FILE = "THIRD-PARTY-LICENSES.txt";

const ENTRY_POINTS = {
    "main": path.join(TRAY_DIR, "dist", "main.js"),
    "mcu-hook": path.join(PACKAGES_DIR, "claude-code", "dist", "mcu-hook.js"),
    "mcu-statusline": path.join(PACKAGES_DIR, "claude-code", "dist", "mcu-statusline.js"),
    "mcu-mcp": path.join(PACKAGES_DIR, "mcp", "dist", "mcu-mcp.js")
};

// The mods' folders and files that Claude Code reads; their tests stay behind
const MOD_FILTER = (filePath) => !filePath.split(path.sep).includes("tests");
const SHIPPED_SCRIPTS = ["get-ancestors.ps1", "is-focused.ps1"];

// Icon sets the app copies files from, so no bundle mentions them
const ICON_PACKAGES = ["@tabler/icons", "lucide-static", "@fortawesome/fontawesome-free"];

// Some bundled packages still call require, which ES modules don't have
const REQUIRE_BANNER = "import { createRequire as mcuCreateRequire } from \"node:module\"; "
    + "const require = mcuCreateRequire(import.meta.url);";

// ********** Licenses **********

// The package folder a bundled file came from, or null for the app's own code
function findPackageDir(filePath) {
    let marker = `${path.sep}node_modules${path.sep}`;
    let index = filePath.lastIndexOf(marker);
    let packageDir = null;

    if (index >= 0) {
        let parts = filePath.slice(index + marker.length).split(path.sep);
        let depth = 1;

        if (parts[0].startsWith("@")) {
            depth = 2;
        }

        packageDir = path.join(filePath.slice(0, index + marker.length), ...parts.slice(0, depth));
    }

    return packageDir;
}

function readLicense(packageDir) {
    let details = JSON.parse(fs.readFileSync(path.join(packageDir, "package.json"), "utf8"));
    let fileName = fs.readdirSync(packageDir).find((name) => /^(licen[sc]e|copying)/i.test(name));
    let text = `Licensed under ${details.license}`;

    if (fileName != null) {
        text = fs.readFileSync(path.join(packageDir, fileName), "utf8").trim();
    }

    return `${details.name} ${details.version} (${details.license})\n\n${text}`;
}

function writeLicenses(inputPaths) {
    let packageDirs = new Set();
    let require = createRequire(import.meta.url);
    let sections = [];

    for (let i = 0; i < inputPaths.length; i++) {
        let packageDir = findPackageDir(path.resolve(inputPaths[i]));

        if (packageDir != null) {
            packageDirs.add(packageDir);
        }
    }

    for (let i = 0; i < ICON_PACKAGES.length; i++) {
        packageDirs.add(path.dirname(require.resolve(`${ICON_PACKAGES[i]}/package.json`)));
    }

    for (let packageDir of packageDirs) {
        sections.push(readLicense(packageDir));
    }

    sections.sort();
    fs.writeFileSync(path.join(APP_DIR, LICENSE_FILE), `${sections.join(`\n\n${"=".repeat(80)}\n\n`)}\n`);
    console.log(`Licenses collected for ${sections.length} packages`);
}

// ********** App Folder **********

function writePackageFile() {
    let source = JSON.parse(fs.readFileSync(path.join(TRAY_DIR, "package.json"), "utf8"));
    let details = {
        name: "my-claude-usage",
        productName: PRODUCT_NAME,
        version: source.version,
        description: "Unofficial tracker for Claude plan limits",
        author: "My Claude Usage contributors",
        license: source.license,
        type: "module",
        main: "dist/main.js"
    };

    fs.writeFileSync(path.join(APP_DIR, "package.json"), `${JSON.stringify(details, null, 4)}\n`);
}

// Runs one of the scripts in dist by name, using the app's own Electron as plain Node. Taking a name instead of a path
// keeps quotes out of the commands in Claude Code's settings, which Git Bash and PowerShell each break differently
function writeLaunchers() {
    let binDir = path.join(APP_DIR, "bin");
    let windowsLauncher = [
        "@echo off",
        "setlocal",
        "set ELECTRON_RUN_AS_NODE=1",
        `"%~dp0..\\..\\..\\${PRODUCT_NAME}.exe" "%~dp0..\\dist\\%~1" %2 %3 %4`,
        ""
    ].join("\r\n");
    let macLauncher = [
        "#!/bin/sh",
        "dir=$(cd \"$(dirname \"$0\")\" && pwd)",
        "script=$1",
        "shift",
        `ELECTRON_RUN_AS_NODE=1 exec "$dir/../../../MacOS/${PRODUCT_NAME}" "$dir/../dist/$script" "$@"`,
        ""
    ].join("\n");

    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(path.join(binDir, "mcu-node.cmd"), windowsLauncher);
    fs.writeFileSync(path.join(binDir, "mcu-node"), macLauncher, { mode: 0o755 });
}

function copyAppFiles() {
    let pageFilter = (filePath) => !filePath.endsWith(".map") && !filePath.endsWith(".d.ts");

    fs.cpSync(path.join(TRAY_DIR, "dist", "ui"), path.join(DIST_DIR, "ui"), { recursive: true, filter: pageFilter });
    fs.copyFileSync(path.join(TRAY_DIR, "dist", "preload.cjs"), path.join(DIST_DIR, "preload.cjs"));
    fs.cpSync(path.join(TRAY_DIR, "ui"), path.join(APP_DIR, "ui"), { recursive: true });
    fs.cpSync(path.join(TRAY_DIR, "assets"), path.join(APP_DIR, "assets"), { recursive: true });
    fs.mkdirSync(path.join(APP_DIR, "scripts"), { recursive: true });

    fs.cpSync(path.join(PACKAGES_DIR, "mod"), path.join(APP_DIR, "mod"), { recursive: true, filter: MOD_FILTER });

    for (let i = 0; i < SHIPPED_SCRIPTS.length; i++) {
        fs.copyFileSync(path.join(TRAY_DIR, "scripts", SHIPPED_SCRIPTS[i]),
                        path.join(APP_DIR, "scripts", SHIPPED_SCRIPTS[i]));
    }
}

async function buildApp() {
    fs.rmSync(APP_DIR, { recursive: true, force: true });
    fs.mkdirSync(DIST_DIR, { recursive: true });

    let result = await build({
        entryPoints: ENTRY_POINTS,
        outdir: DIST_DIR,
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node24",
        external: ["electron"],
        banner: { js: REQUIRE_BANNER },
        metafile: true,
        logLevel: "warning"
    });

    copyAppFiles();
    writeLaunchers();
    writePackageFile();
    writeLicenses(Object.keys(result.metafile.inputs));
}

await buildApp();
