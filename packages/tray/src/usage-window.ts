import path from "node:path";

import { BrowserWindow, ipcMain, screen, systemPreferences } from "electron";
import type { BrowserWindowConstructorOptions, Rectangle, WebContents } from "electron";

import { formatResetPhrase } from "@mcu/core";
import type {
    ChatUsage,
    LimitReading,
    LimitUsage,
    LimitView,
    PanelPosition,
    Settings,
    UsageCore,
    UsageView
} from "@mcu/core";

import { applySettingChanges } from "./app-settings.ts";
import { easeBetween, getIsNearCorner } from "./panel-corner.ts";
import {
    getIsBottomFixed,
    getIsResizeSide,
    getIsRightFixed,
    getResizedBounds,
    getResizedWidth,
    getWidestFit
} from "./panel-resize.ts";
import type { PanelResize } from "./panel-resize.ts";
import { getHasFableLimit } from "./limit-choice.ts";
import { describeLoginHelp } from "./login-help.ts";
import { getThemeBackground, loadThemedPage } from "./window-theme.ts";

// The usage panel that opens above the tray icon on a left click

const START_HEIGHT = 260;

// The page is laid out at this width and scales itself to the window's (usage.ts), so resizing scales the whole panel
// and its content together, keeping its shape
const LAYOUT_WIDTH = 340;

// See-through room around the panel on a Mac, as in usage.css and usage.ts. Its resize edges reach into it, so a press
// just outside the panel still counts instead of landing on the desktop
const MAC_ROOM = 10;

// How long the panel and its stage both show while one takes over from the other on a Mac. Two frames weren't always
// enough for the one on top to be on the screen, and for a moment there was no panel at all
const STAGE_WAIT = 120;

// What the stage is doing: see the part about resizing on a Mac
const StageStep = {
    Away: "away",
    Drawing: "drawing",
    Covering: "covering",
    Shown: "shown",
    Settling: "settling",
    Uncovering: "uncovering"
} as const;

// A press that moves less than this is a click, not a drag
const MOVE_START = 3;

// Opening and closing fade at the same speed, per the motion rules; with reduced motion they're instant
const FADE_DURATION = 180;
const FADE_STEP = 15;

// The panel waits, hidden, for the page to report its height before fading in; this long at most, in case it never
// does
const SIZE_WAIT = 500;

// The same for a panel opening for the first time, whose page has to load first; any sooner and it's a blank box
const FIRST_SIZE_WAIT = 5000;

// How often a Mac's unpinned panel checks that it still has focus, and how many checks in a row it has to be gone for
const FOCUS_CHECK_INTERVAL = 75;
const FOCUS_CHECKS_MISSED = 2;

export type PanelLimit = {
    title: string;
    percent: number;
    details: string;
    pace: string | null;
    usedBy: string | null;
};

export type PanelData = {
    limits: PanelLimit[];
    // Whether the plan has a Fable limit at all, shown or not, and whether it's shown
    hasFable: boolean;
    isFableShown: boolean;
    isPinned: boolean;
    // The screen edges the panel touches, such as ["bottom"], which lose their border; snapped, it has none at all
    edges: string[];
    isSnapped: boolean;
    isSizeLocked: boolean;
    lastCheck: string | null;
    isStale: boolean;
    loginHelp: string | null;
    theme: string;
};

// "in about 17 minutes, around 9:47 pm" from the core becomes a sentence; other answers get one too
function describePace(runsOut: string | null): string | null {
    let pace: string | null = null;

    if (runsOut != null && runsOut.startsWith("in ")) {
        pace = `At this pace, it runs out ${runsOut}.`;
    }
    else if (runsOut != null && runsOut.startsWith("not before")) {
        pace = "At this pace, it won't run out before it resets.";
    }

    return pace;
}

// "58% used, resets at 11:40 pm" or "58% used, resets on Sunday at 8:00 am"
function describeLimit(limit: LimitView, usage: LimitUsage | undefined, isAppSplitShown: boolean): PanelLimit {
    let details: string = `${Math.round(limit.percent)}% used`;

    if (limit.isWrappingUp) {
        details = `${Math.round(limit.percent)}% used (wrapping up)`;
    }
    let usedBy: string | null = null;

    if (limit.resetsAt != null) {
        details = `${details}, resets ${formatResetPhrase(Date.parse(limit.resetsAt), Date.now())}`;
    }

    if (isAppSplitShown) {
        usedBy = usage?.usedBy ?? null;
    }

    return {
        title: `${limit.label} limit`,
        percent: limit.percent,
        details: details,
        pace: describePace(usage?.runsOut ?? null),
        usedBy: usedBy
    };
}

export class UsageWindow {
    private core: UsageCore;
    private window: BrowserWindow | null = null;
    private preloadPath: string;
    private pagePath: string;

    // Where the user dragged the panel; it reopens there, after restarts too
    private userPosition: PanelPosition | null = null;
    private isUserMoving: boolean = false;

    // A drag the page is doing, on a Mac: where the panel and the pointer were when it started
    private move: { bounds: Rectangle; cursor: PanelPosition; hasMoved: boolean } | null = null;

    // While pinned the panel sits in a corner of the screen; a bottom corner keeps its bottom edge put as it resizes
    private isSnapped: boolean = false;
    private isAtBottomCorner: boolean = false;
    private isAtRightCorner: boolean = false;
    private snapTimer: NodeJS.Timeout | null = null;

    // An edge or corner being dragged, from the page's own resize edges; null otherwise
    private resize: PanelResize | null = null;

    // On a Mac, where the panel is while its stage shows it being resized; null otherwise
    private heldBounds: Rectangle | null = null;

    // Opened under the tray icon, as on a Mac's menu bar, the panel hangs from its top edge
    private isBelowTray: boolean = false;

    // The page's height in its own pixels, before scaling, as it last reported it
    private contentHeight: number = START_HEIGHT;

    // onCopyUsage copies; the panel says "Copied!" itself
    public constructor(core: UsageCore, appDir: string, onOpenSettings: () => void, onCopyUsage: () => boolean) {
        this.core = core;
        this.preloadPath = path.join(appDir, "dist", "preload.cjs");
        this.pagePath = path.join(appDir, "ui", "usage.html");
        this.userPosition = core.getSettings().panelPosition;

        ipcMain.on("mcu:hide", () => this.hide());
        ipcMain.on("mcu:set-height", (event, height: unknown) => {
            if (!this.getIsFromStage(event.sender)) {
                this.setHeight(height);
            }
        });
        ipcMain.on("mcu:set-theme", (_event, theme: unknown) => this.setTheme(theme));
        ipcMain.on("mcu:ready", () => this.sendData());
        ipcMain.on("mcu:open-settings", () => {
            this.hide();
            onOpenSettings();
        });
        ipcMain.handle("mcu:copy-usage", (event) => {
            let isFromPanel: boolean = this.window != null && !this.window.isDestroyed()
                && event.sender == this.window.webContents;

            return isFromPanel && onCopyUsage();
        });
        ipcMain.on("mcu:set-fable", (event, isShown: unknown) => {
            let isFromPanel: boolean = this.window != null && !this.window.isDestroyed()
                && event.sender == this.window.webContents;

            if (isFromPanel && typeof isShown === "boolean") {
                applySettingChanges(this.core, { isFableShown: isShown });
            }
        });
        ipcMain.on("mcu:set-pinned", (event, isPinned: unknown) => {
            let isFromPanel: boolean = this.window != null && !this.window.isDestroyed()
                && event.sender == this.window.webContents;

            if (isFromPanel && typeof isPinned === "boolean") {
                this.setPinned(isPinned);
            }
        });
        ipcMain.on("mcu:resize-start", (event, side: unknown) => {
            if (this.window != null && !this.window.isDestroyed() && event.sender == this.window.webContents
                && getIsResizeSide(side) && !this.core.getSettings().isPanelSizeLocked) {
                this.startResize(this.window, side);
            }
        });
        ipcMain.on("mcu:move-start", (event) => {
            if (this.window != null && !this.window.isDestroyed() && event.sender == this.window.webContents) {
                this.startMove(this.window);
            }
        });
        ipcMain.on("mcu:move-follow", () => this.followMove());
        ipcMain.on("mcu:move-end", () => this.endMove());
        ipcMain.on("mcu:resize-held", () => this.showStage());
        ipcMain.on("mcu:resize-settled", () => this.finishSettling());
        ipcMain.on("mcu:resize-move", () => this.followResize());
        ipcMain.on("mcu:resize-end", () => this.endResize());
    }

    // ********** Place and Size **********

    private getRoom(): number {
        let room: number = 0;

        if (process.platform == "darwin") {
            room = MAC_ROOM;
        }

        return room;
    }

    // The panel the user sees, without the see-through room a Mac's window has around it
    private getPanelBounds(window: BrowserWindow): Rectangle {
        let room: number = this.getRoom();
        let bounds: Rectangle = window.getBounds();
        let panel: Rectangle = {
            x: bounds.x + room,
            y: bounds.y + room,
            width: bounds.width - (room * 2),
            height: bounds.height - (room * 2)
        };

        return this.heldBounds ?? panel;
    }

    private setPanelBounds(window: BrowserWindow, panel: Rectangle): void {
        let room: number = this.getRoom();

        window.setBounds({
            x: panel.x - room,
            y: panel.y - room,
            width: panel.width + (room * 2),
            height: panel.height + (room * 2)
        });
    }

    private setPanelPosition(window: BrowserWindow, x: number, y: number): void {
        window.setPosition(x - this.getRoom(), y - this.getRoom());
    }

    // ********** Pinning **********

    // Pinning moves the panel to the nearest corner of its screen, where it stays until it's dragged to another
    private setPinned(isPinned: boolean): void {
        let window: BrowserWindow | null = this.window;
        let isOpen: boolean = window != null && !window.isDestroyed();

        applySettingChanges(this.core, { isPanelPinned: isPinned });

        if (isPinned && isOpen && this.getIsByCorner(window!)) {
            this.snapToCorner(window!);
        }
        else {
            this.isSnapped = false;
            this.isAtBottomCorner = false;
            this.isAtRightCorner = false;
            this.sendData();
        }

        // Clicking something else while it was pinned took its focus, and it needs some to lose
        if (!isPinned && isOpen && window!.isVisible() && process.platform == "darwin") {
            window!.focus();
            this.watchFocus(window!);
        }
    }

    // ********** Clicking Away on a Mac **********

    // A Mac's blur event comes only when the panel was the app's main window. After a click elsewhere, a click on the
    // panel gives it focus without making it main again, so the panel checks its focus itself
    private focusTimer: NodeJS.Timeout | null = null;
    private hadFocus: boolean = false;
    private missedFocusChecks: number = 0;

    private stopWatchingFocus(): void {
        if (this.focusTimer != null) {
            clearInterval(this.focusTimer);
            this.focusTimer = null;
        }
    }

    private checkFocus(window: BrowserWindow): void {
        if (window.isDestroyed() || !window.isVisible() || this.core.getSettings().isPanelPinned) {
            this.stopWatchingFocus();
        }
        else if (window.isFocused()) {
            this.hadFocus = true;
            this.missedFocusChecks = 0;
        }
        else if (this.hadFocus) {
            this.missedFocusChecks += 1;

            if (this.missedFocusChecks >= FOCUS_CHECKS_MISSED) {
                this.stopWatchingFocus();
                this.hide();
            }
        }
    }

    private watchFocus(window: BrowserWindow): void {
        this.stopWatchingFocus();

        if (process.platform == "darwin") {
            this.hadFocus = false;
            this.missedFocusChecks = 0;
            this.focusTimer = setInterval(() => this.checkFocus(window), FOCUS_CHECK_INTERVAL);
        }
    }

    // ********** Moving **********

    // On a Mac the page follows the pointer (attachMacDrag in usage.ts) and the panel is moved to match
    private startMove(window: BrowserWindow): void {
        this.move = { bounds: this.getPanelBounds(window), cursor: screen.getCursorScreenPoint(), hasMoved: false };
    }

    private followMove(): void {
        if (this.move != null && this.window != null && !this.window.isDestroyed()) {
            let cursor: PanelPosition = screen.getCursorScreenPoint();
            let x: number = cursor.x - this.move.cursor.x;
            let y: number = cursor.y - this.move.cursor.y;

            if (!this.move.hasMoved && Math.hypot(x, y) >= MOVE_START) {
                this.move.hasMoved = true;
                this.holdForUser();
            }

            if (this.move.hasMoved) {
                this.setPanelPosition(this.window, Math.round(this.move.bounds.x + x),
                                      Math.round(this.move.bounds.y + y));
            }
        }
    }

    private endMove(): void {
        this.move = null;

        if (this.window != null && !this.window.isDestroyed()) {
            this.settleMove(this.window);
        }
    }

    // Nothing else may move the panel while the user has it, or it would jump out of their hand
    private holdForUser(): void {
        this.isUserMoving = true;
        this.stopGlide();
        this.stopEasing();
    }

    // Where a dragged panel ends up once it's let go
    private settleMove(window: BrowserWindow): void {
        if (this.isUserMoving) {
            let kept: Rectangle = this.keepOnScreen(this.getPanelBounds(window));

            this.isUserMoving = false;

            // A pinned panel let go near a corner glides into it; anywhere else it stays where it was put, gliding
            // back whole onto the screen holding most of it if it was left partly past an edge
            if (this.core.getSettings().isPanelPinned && this.getIsByCorner(window)) {
                this.snapToCorner(window);
            }
            else {
                this.placeFreely({ x: kept.x, y: kept.y });
                this.glideTo(window, () => kept);
            }
        }
    }

    private getIsByCorner(window: BrowserWindow): boolean {
        let bounds: Rectangle = this.getPanelBounds(window);

        return getIsNearCorner(bounds, screen.getDisplayMatching(bounds).workArea);
    }

    // Where the user put it, kept, out of any corner
    private placeFreely(position: PanelPosition): void {
        this.userPosition = position;
        this.isSnapped = false;
        this.isAtBottomCorner = false;
        this.isAtRightCorner = false;
        applySettingChanges(this.core, { panelPosition: position });
        this.sendData();
    }

    // Where the panel sits in its corner at this size, flush with the screen's work area; worked out again whenever
    // the size changes, so a panel that shrinks or widens never ends up short of the edges
    private getCornerPosition(window: BrowserWindow, width: number, height: number): PanelPosition {
        let area: Rectangle = screen.getDisplayMatching(this.getPanelBounds(window)).workArea;
        let position: PanelPosition = { x: area.x, y: area.y };

        if (this.isAtRightCorner) {
            position.x = area.x + area.width - width;
        }

        if (this.isAtBottomCorner) {
            position.y = area.y + area.height - height;
        }

        return position;
    }

    // The sides of the panel lying on an edge of its screen's work area, such as the taskbar's, pinned or not
    private getTouchedEdges(): string[] {
        let edges: string[] = [];

        if (this.window != null && !this.window.isDestroyed()) {
            let bounds: Rectangle = this.getPanelBounds(this.window);
            let area: Rectangle = screen.getDisplayMatching(bounds).workArea;

            if (Math.abs(bounds.y - area.y) <= 1) {
                edges.push("top");
            }

            if (Math.abs((bounds.y + bounds.height) - (area.y + area.height)) <= 1) {
                edges.push("bottom");
            }

            if (Math.abs(bounds.x - area.x) <= 1) {
                edges.push("left");
            }

            if (Math.abs((bounds.x + bounds.width) - (area.x + area.width)) <= 1) {
                edges.push("right");
            }
        }

        return edges;
    }

    // The corner of the screen's work area nearest the panel's middle, flush with its edges so nothing shows past it
    private findCorner(window: BrowserWindow): PanelPosition {
        let bounds: Rectangle = this.getPanelBounds(window);
        let middle: PanelPosition = {
            x: Math.round(bounds.x + (bounds.width / 2)),
            y: Math.round(bounds.y + (bounds.height / 2))
        };
        let area: Rectangle = screen.getDisplayNearestPoint(middle).workArea;
        let corner: PanelPosition = { x: area.x, y: area.y };

        if (middle.x > area.x + (area.width / 2)) {
            corner.x = area.x + area.width - bounds.width;
        }

        if (middle.y > area.y + (area.height / 2)) {
            corner.y = area.y + area.height - bounds.height;
        }

        return corner;
    }

    // Eases there at the fade's speed, or jumps with reduced motion, then keeps the corner as the panel's place
    private snapToCorner(window: BrowserWindow): void {
        let start: PanelPosition = { x: this.getPanelBounds(window).x, y: this.getPanelBounds(window).y };
        let target: PanelPosition = this.findCorner(window);
        let startedAt: number = Date.now();
        let area: Rectangle = screen.getDisplayNearestPoint(target).workArea;

        this.isSnapped = true;
        this.isAtBottomCorner = target.y != area.y;
        this.isAtRightCorner = target.x != area.x;
        this.userPosition = target;
        applySettingChanges(this.core, { panelPosition: target });
        this.sendData();

        // Aimed at the corner for the panel's size right now, since it may shrink as it moves
        this.glideTo(window, () => {
            let bounds: Rectangle = this.getPanelBounds(window);

            return this.getCornerPosition(window, bounds.width, bounds.height);
        });
    }

    private stopGlide(): void {
        if (this.snapTimer != null) {
            clearInterval(this.snapTimer);
            this.snapTimer = null;
        }
    }

    // Eases the panel to a spot at the fade's speed, or moves it at once with reduced motion. Once there, the sides
    // now on a screen edge drop their outline
    private glideTo(window: BrowserWindow, getTarget: () => PanelPosition): void {
        let start: Rectangle = this.getPanelBounds(window);
        let startedAt: number = Date.now();

        this.stopGlide();

        if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
            let target: PanelPosition = getTarget();

            this.setPanelPosition(window, target.x, target.y);
            this.sendData();
        }
        else {
            this.snapTimer = setInterval(() => {
                let progress: number = Math.min((Date.now() - startedAt) / FADE_DURATION, 1);

                if (!window.isDestroyed()) {
                    let target: PanelPosition = getTarget();

                    this.setPanelPosition(window, easeBetween(start.x, target.x, progress),
                                       easeBetween(start.y, target.y, progress));
                }

                if (progress >= 1) {
                    this.stopGlide();
                    this.sendData();
                }
            }, FADE_STEP);
        }
    }

    // ********** Resizing **********

    // The panel has its own resize edges: Windows' sit mostly outside the window, so in a corner they're off screen
    private startResize(window: BrowserWindow, side: string): void {
        this.dropStage();
        this.stopGlide();
        this.stopEasing();
        this.resize = this.describeResize(window, side);

        if (process.platform == "darwin") {
            this.raiseStage(this.resize);
        }
    }

    // With no side, only what stays put matters: the corner it's in, or the taskbar under it
    private describeResize(window: BrowserWindow, side: string): PanelResize {
        let bounds: Rectangle = this.getPanelBounds(window);
        let settings: Settings = this.core.getSettings();

        return {
            side: side,
            startBounds: bounds,
            startCursor: screen.getCursorScreenPoint(),
            workArea: screen.getDisplayMatching(bounds).workArea,
            minWidth: settings.panelMinWidth,
            maxWidth: settings.panelMaxWidth,
            isRightKept: this.isSnapped && this.isAtRightCorner,
            isBottomKept: (this.userPosition == null && !this.isBelowTray) || (this.isSnapped && this.isAtBottomCorner)
        };
    }

    // A size chosen in Settings applies to the panel right away, kept whole on its screen
    private applySavedSize(window: BrowserWindow): void {
        let area: Rectangle = screen.getDisplayMatching(this.getPanelBounds(window)).workArea;
        let tallest: number = Math.floor((area.height / this.contentHeight) * LAYOUT_WIDTH);
        let width: number = Math.min(this.core.getSettings().panelWidth, tallest);

        let isBusy: boolean = this.resize != null || this.stageStep != StageStep.Away || this.isUserMoving;

        if (!isBusy && this.getPanelBounds(window).width != width) {
            let height: number = Math.ceil(this.contentHeight * (width / LAYOUT_WIDTH));
            let kept: Rectangle = this.keepOnScreen(getResizedBounds(this.describeResize(window, ""), width, height));

            this.stopGlide();
            this.stopEasing();
            this.setPanelBounds(window, kept);

            if (this.userPosition != null) {
                this.userPosition = { x: kept.x, y: kept.y };
            }
        }
    }

    private followResize(): void {
        if (this.resize != null) {
            let width: number = getResizedWidth(this.resize, this.letGoAt ?? screen.getCursorScreenPoint());

            if (this.catchUpTimer != null) {
                let progress: number = Math.min((Date.now() - this.catchUpStartedAt) / FADE_DURATION, 1);

                width = easeBetween(this.resize.startBounds.width, width, progress);
            }

            this.applyResize(width);
        }
    }

    // The height is the page's at this width's scale, so the content always fills the panel exactly
    private applyResize(width: number): void {
        if (this.resize != null && this.window != null && !this.window.isDestroyed()) {
            let height: number = Math.ceil(this.contentHeight * (width / LAYOUT_WIDTH));

            if (process.platform != "darwin") {
                this.setPanelBounds(this.window, getResizedBounds(this.resize, width, height));
            }
            else if (this.heldBounds != null) {
                this.heldBounds = getResizedBounds(this.resize, width, height);
                this.stage!.webContents.send("mcu:resize-width", width);
            }
        }
    }

    private endResize(): void {
        let isOpen: boolean = this.window != null && !this.window.isDestroyed();

        if (this.resize != null && isOpen && this.letGoAt == null && this.getIsStillCatchingUp()) {
            this.letGoAt = screen.getCursorScreenPoint();

            // A stage whose page is still loading never says it's drawn
            if (this.stageStep == StageStep.Drawing) {
                this.stageTimer = setTimeout(() => this.dropStage(), SIZE_WAIT);
            }
        }
        else if (this.resize != null && this.window != null && isOpen && this.letGoAt == null) {
            this.resize = null;

            if (process.platform == "darwin") {
                this.lowerStage(this.window);
            }
            else {
                this.keepSize(this.window);
            }
        }
    }

    // Keeps the new size; a snapped panel is still in its corner, and one over the tray icon still opens there
    private keepSize(window: BrowserWindow): void {
        let bounds: Rectangle = this.getPanelBounds(window);

        applySettingChanges(this.core, { panelWidth: bounds.width });

        // Resized up close to a corner, a pinned panel snaps into it just as when it's let go there
        if (this.core.getSettings().isPanelPinned && !this.isSnapped && this.getIsByCorner(window)) {
            this.snapToCorner(window);
        }
        else if (this.isSnapped || this.userPosition != null) {
            this.userPosition = { x: bounds.x, y: bounds.y };
            applySettingChanges(this.core, { panelPosition: this.userPosition });
        }

        this.sendData();
    }

    // ********** Resizing on a Mac **********

    // A Mac shows the old picture in the new window for a moment whenever a window's size changes, so the panel would
    // jump or leave a strip behind. So while it's resized, a second copy of it, the stage, covers it in a see-through
    // window with room for the widest it can get. Only the stage's page resizes, and the panel's own window changes
    // size unseen. Each is always drawn before the other goes, so there's never a moment without one
    private stage: BrowserWindow | null = null;
    private stageStep: string = StageStep.Away;
    private stageTimer: NodeJS.Timeout | null = null;

    // The pointer is already on its way when the stage takes over, so the panel eases up to it instead of jumping
    private catchUpTimer: NodeJS.Timeout | null = null;
    private catchUpStartedAt: number = 0;

    // Where the pointer let go, if that was before the panel had caught up with it
    private letGoAt: PanelPosition | null = null;

    private getIsFromStage(sender: WebContents): boolean {
        return this.stage != null && !this.stage.isDestroyed() && sender == this.stage.webContents;
    }

    // Made once the panel has opened, so it's ready before the first resize
    private prepareStage(): void {
        if (process.platform == "darwin" && (this.stage == null || this.stage.isDestroyed())) {
            this.stage = this.buildWindow();
            this.stage.setIgnoreMouseEvents(true);
            this.applyLayer(this.stage);
        }
    }

    private placeStage(stage: BrowserWindow, resize: PanelResize): void {
        let width: number = Math.max(Math.ceil(getWidestFit(resize)), resize.minWidth, resize.startBounds.width);
        let height: number = Math.ceil(this.contentHeight * (width / LAYOUT_WIDTH));

        this.setPanelBounds(stage, getResizedBounds(resize, width, height));
    }

    // Draws the stage exactly over the panel, still unseen
    private raiseStage(resize: PanelResize): void {
        this.prepareStage();

        let stage: BrowserWindow = this.stage!;

        this.stageStep = StageStep.Drawing;
        this.placeStage(stage, resize);
        stage.setOpacity(0);
        this.applyLayer(stage);
        stage.showInactive();
        stage.webContents.send("mcu:panel", this.buildData());
        stage.webContents.send("mcu:resize-hold", {
            width: resize.startBounds.width,
            isRightFixed: getIsRightFixed(resize),
            isBottomFixed: getIsBottomFixed(resize)
        });
    }

    // The stage is drawn: it shows first, and only then does the panel under it go
    private showStage(): void {
        if (this.stageStep == StageStep.Drawing && this.resize != null && this.window != null) {
            let window: BrowserWindow = this.window;
            let start: Rectangle = this.resize.startBounds;

            this.stageStep = StageStep.Covering;
            this.stage!.setOpacity(1);
            this.stage!.moveTop();
            this.setStageTimer(() => {
                window.setOpacity(0);
                this.stageStep = StageStep.Shown;
                this.heldBounds = start;
                this.startCatchUp();
            });
        }
    }

    private startCatchUp(): void {
        this.stopCatchUp();

        if (!systemPreferences.getAnimationSettings().prefersReducedMotion) {
            this.catchUpStartedAt = Date.now();
            this.catchUpTimer = setInterval(() => {
                let isCaughtUp: boolean = Date.now() - this.catchUpStartedAt >= FADE_DURATION;

                this.followResize();

                if (isCaughtUp) {
                    this.stopCatchUp();
                    this.finishLetGo();
                }
            }, FADE_STEP);
        }
        else {
            this.followResize();
            this.finishLetGo();
        }
    }

    private stopCatchUp(): void {
        if (this.catchUpTimer != null) {
            clearInterval(this.catchUpTimer);
            this.catchUpTimer = null;
        }
    }

    private finishLetGo(): void {
        if (this.letGoAt != null) {
            this.followResize();
            this.letGoAt = null;
            this.endResize();
        }
    }

    // Let go of before the panel has caught up, a resize still has some way to go; a plain click has none
    private getIsStillCatchingUp(): boolean {
        let isBehind: boolean = this.stageStep == StageStep.Drawing || this.stageStep == StageStep.Covering
            || this.catchUpTimer != null;
        let isChanged: boolean = this.resize != null
            && getResizedWidth(this.resize, screen.getCursorScreenPoint()) != this.resize.startBounds.width;

        return isBehind && isChanged;
    }

    private setStageTimer(next: () => void): void {
        this.stopStageTimer();
        this.stageTimer = setTimeout(() => {
            this.stageTimer = null;

            if (this.window != null && !this.window.isDestroyed()) {
                next();
            }
        }, STAGE_WAIT);
    }

    private stopStageTimer(): void {
        if (this.stageTimer != null) {
            clearTimeout(this.stageTimer);
            this.stageTimer = null;
        }
    }

    // Let go: the panel takes its new size under the stage, and its page says when it's drawn
    private lowerStage(window: BrowserWindow): void {
        let isShown: boolean = this.stageStep == StageStep.Shown;

        this.stopStageTimer();

        if (isShown && this.heldBounds != null) {
            let bounds: Rectangle = this.heldBounds;

            this.stageStep = StageStep.Settling;
            this.heldBounds = null;
            this.setPanelBounds(window, bounds);
            window.webContents.send("mcu:resize-settle");
        }
        else {
            this.clearStage(window);
        }
    }

    private finishSettling(): void {
        if (this.stageStep == StageStep.Settling && this.window != null && !this.window.isDestroyed()) {
            let window: BrowserWindow = this.window;

            this.stageStep = StageStep.Uncovering;
            window.setOpacity(1);
            this.setStageTimer(() => this.clearStage(window));
        }
    }

    // Only now may the panel move, such as into a corner, since the stage would stay where it was
    private clearStage(window: BrowserWindow): void {
        let wasUsed: boolean = this.stageStep != StageStep.Away;

        this.stopStageTimer();
        this.stopCatchUp();
        this.letGoAt = null;
        this.stageStep = StageStep.Away;
        this.heldBounds = null;

        if (wasUsed) {
            window.setOpacity(1);

            if (this.stage != null && !this.stage.isDestroyed()) {
                this.stage.hide();
            }

            this.keepSize(window);
        }
    }

    // For when something else happens first, such as another press or the panel closing
    private dropStage(): void {
        if (this.stageStep != StageStep.Away && this.window != null && !this.window.isDestroyed()) {
            if (this.heldBounds != null) {
                this.setPanelBounds(this.window, this.heldBounds);
            }

            this.resize = null;
            this.clearStage(this.window);
        }
    }

    // ********** Layers **********

    // Above other windows unless it's pinned with that option off
    private applyLayer(window: BrowserWindow): void {
        let settings: Settings = this.core.getSettings();
        let isOnTop: boolean = !settings.isPanelPinned || settings.isPanelOnTop;

        if (process.platform == "darwin") {
            this.applyMacLayer(window, isOnTop);
        }
        else {
            window.setAlwaysOnTop(isOnTop);
        }
    }

    // On a Mac, a window above the others also has to join every space to show over a fullscreen app. Changed only
    // when it's different, since joining the spaces takes the window away for a moment
    private applyMacLayer(window: BrowserWindow, isOnTop: boolean): void {
        let isPinned: boolean = this.core.getSettings().isPanelPinned;

        // A click on the desktop sweeps windows to the screen's edges. An unpinned panel is like an open menu, so it's
        // hidden then instead of being left there out of reach
        if (window.isHiddenInMissionControl() == isPinned) {
            window.setHiddenInMissionControl(!isPinned);
        }

        if (window.isAlwaysOnTop() != isOnTop || window.isVisibleOnAllWorkspaces() != isOnTop) {
            window.setAlwaysOnTop(isOnTop);
            window.setVisibleOnAllWorkspaces(isOnTop, {
                visibleOnFullScreen: isOnTop,
                skipTransformProcessType: true
            });
        }
    }

    // ********** Data **********

    private buildData(): PanelData {
        let view: UsageView = this.core.getView();
        let usage: ChatUsage | null = this.core.getChatUsage(false, false);
        let settings: Settings = this.core.getSettings();
        let limits: PanelLimit[] = [];
        let lastCheck: string | null = null;

        // Both lists come from the same shown limits in the same order
        for (let i = 0; i < view.limits.length; i++) {
            limits.push(describeLimit(view.limits[i]!, usage?.limits[i], settings.isAppSplitShown));
        }

        if (usage != null) {
            lastCheck = usage.lastCheck;
        }

        // From the latest reading, not the shown limits, so the switch stays while Fable is hidden
        let latestLimits: LimitReading[] = this.core.getLatestReading()?.limits ?? [];
        let hasFable: boolean = getHasFableLimit(latestLimits);

        return {
            limits: limits,
            hasFable: hasFable,
            isFableShown: settings.isFableShown,
            isPinned: settings.isPanelPinned,
            edges: this.getTouchedEdges(),
            isSnapped: settings.isPanelPinned && this.isSnapped,
            isSizeLocked: settings.isPanelSizeLocked,
            lastCheck: lastCheck,
            isStale: view.isStale,
            loginHelp: describeLoginHelp(view.staleReason, this.core.getLoginRenewalStatus()),
            theme: settings.theme
        };
    }

    public sendData(): void {
        if (this.window != null && !this.window.isDestroyed()) {
            this.applyLayer(this.window);
            this.applySavedSize(this.window);

            // A Mac's window is see-through, and the page draws the color
            if (process.platform != "darwin") {
                this.window.setBackgroundColor(getThemeBackground(this.core.getSettings().theme));
            }

            this.window.webContents.send("mcu:panel", this.buildData());

            if (this.stageStep != StageStep.Away) {
                this.stage!.webContents.send("mcu:panel", this.buildData());
            }
        }
    }

    private setTheme(theme: unknown): void {
        if (theme === "light" || theme === "dark") {
            this.core.updateSettings({ theme: theme });
            this.sendData();
        }
    }

    // ********** Window **********

    // The panel's window, and on a Mac its stage's
    private buildWindow(): BrowserWindow {
        let macOptions: BrowserWindowConstructorOptions = {};

        // A panel can float over a fullscreen app without taking its place in front. The last option lets the room
        // around it reach past the screen's edges, such as under the menu bar, so the panel itself can sit flush
        if (process.platform == "darwin") {
            macOptions = {
                type: "panel",
                transparent: true,
                backgroundColor: "#00000000",
                enableLargerThanScreen: true
            };
        }

        let window: BrowserWindow = new BrowserWindow({
            width: this.core.getSettings().panelWidth + (this.getRoom() * 2),
            height: START_HEIGHT + (this.getRoom() * 2),
            show: false,
            frame: false,
            // No frame from Windows at all: it draws its own line just outside the panel's outline, and its shadow
            // and resize borders reach past the screen's edges. The page has its own resize edges instead
            thickFrame: false,
            roundedCorners: false,
            hasShadow: false,
            resizable: false,
            movable: true,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            backgroundColor: getThemeBackground(this.core.getSettings().theme),
            title: "My Claude Usage",
            ...macOptions,
            webPreferences: {
                preload: this.preloadPath,
                contextIsolation: true,
                sandbox: true,
                nodeIntegration: false,
                // While a Mac resizes the panel, it and its stage both have to keep drawing unseen
                backgroundThrottling: process.platform != "darwin"
            }
        });

        window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        window.webContents.on("will-navigate", (event) => event.preventDefault());
        loadThemedPage(window, this.pagePath, this.core.getSettings().theme);
        return window;
    }

    private createWindow(): BrowserWindow {
        let window: BrowserWindow = this.buildWindow();

        // A pinned panel stays open when the user clicks elsewhere
        window.on("blur", () => {
            if (!this.core.getSettings().isPanelPinned) {
                this.hide();
            }
        });

        // will-move comes only from the user dragging, not from the app placing the panel. A Mac sends "moved" for
        // every step and never says when a drag ends, so there the page does the dragging instead
        if (process.platform != "darwin") {
            window.on("will-move", () => this.holdForUser());
            window.on("moved", () => this.settleMove(window));
        }

        return window;
    }

    // Right on the taskbar above the tray icon (below it on a top taskbar), inside the screen's work area, so no gap
    // shows the taskbar's edge under it
    private placeNear(trayBounds: Rectangle): void {
        let window: BrowserWindow = this.window!;
        let size: Rectangle = this.getPanelBounds(window);
        let area: Rectangle = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y }).workArea;
        let x: number = Math.round(trayBounds.x + (trayBounds.width / 2) - (size.width / 2));
        let y: number = area.y + area.height - size.height;

        this.isBelowTray = trayBounds.y < area.y + (area.height / 2);

        if (this.isBelowTray) {
            y = area.y;
        }

        x = Math.min(Math.max(x, area.x), area.x + area.width - size.width);
        this.setPanelPosition(window, x, y);
    }

    // Back where the user left it, kept inside the screen in case the displays changed
    private placeAtUserPosition(position: PanelPosition): void {
        let window: BrowserWindow = this.window!;
        let size: Rectangle = this.getPanelBounds(window);
        let area: Rectangle = screen.getDisplayNearestPoint(position).workArea;
        let x: number = Math.min(Math.max(position.x, area.x), area.x + area.width - size.width);
        let y: number = Math.min(Math.max(position.y, area.y), area.y + area.height - size.height);

        this.setPanelPosition(window, x, y);
    }

    private resizeTimer: NodeJS.Timeout | null = null;

    private stopEasing(): void {
        if (this.resizeTimer != null) {
            clearInterval(this.resizeTimer);
            this.resizeTimer = null;
        }
    }

    private sizeWaitTimer: NodeJS.Timeout | null = null;

    // Whether this window's page has reported a height yet
    private hasHeight: boolean = false;

    // True from a click that opens the panel until its fade-in ends; heights then apply at once, never eased, so the
    // panel never resizes while it fades
    private isOpening: boolean = false;

    // Next to the tray, or pinned in a bottom corner, the bottom edge stays put; otherwise the top edge does
    private applyHeight(window: BrowserWindow, height: number): void {
        let bounds: Rectangle = this.getPanelBounds(window);
        let top: number = bounds.y + bounds.height - height;
        let isBottomAnchored: boolean = (this.userPosition == null && !this.isBelowTray)
            || (this.core.getSettings().isPanelPinned && this.isAtBottomCorner);

        if (!isBottomAnchored) {
            top = bounds.y;
        }

        // A panel snapped into a corner stays flush with it at its new height, unless it's still gliding there
        if (this.core.getSettings().isPanelPinned && this.isSnapped && this.snapTimer == null) {
            let corner: PanelPosition = this.getCornerPosition(window, bounds.width, height);

            this.setPanelBounds(window, { x: corner.x, y: corner.y, width: bounds.width, height: height });
        }
        else {
            let next: Rectangle = { x: bounds.x, y: top, width: bounds.width, height: height };

            this.setPanelBounds(window, this.keepOnScreen(next));
        }
    }

    // While the panel is open, a change in height (such as Fable shown or hidden) eases in at the fade's speed;
    // opening, and reduced motion, set it at once
    private getScale(window: BrowserWindow): number {
        return this.getPanelBounds(window).width / LAYOUT_WIDTH;
    }

    // A rectangle moved as little as needed to lie wholly inside the work area of the screen holding most of it
    private keepOnScreen(bounds: Rectangle): Rectangle {
        let area: Rectangle = screen.getDisplayMatching(bounds).workArea;
        let x: number = Math.min(Math.max(bounds.x, area.x), area.x + area.width - bounds.width);
        let y: number = Math.min(Math.max(bounds.y, area.y), area.y + area.height - bounds.height);

        return { x: x, y: y, width: bounds.width, height: bounds.height };
    }

    // The page reports its height in its own pixels; the window is that times the scale
    private setHeight(height: unknown): void {
        if (this.window != null && typeof height === "number" && height > 0 && height < 2000) {
            let window: BrowserWindow = this.window;
            let from: number = this.getPanelBounds(window).height;
            let to: number = Math.ceil(height * this.getScale(window));
            let start: number = Date.now();
            let isEased: boolean = window.isVisible() && !this.isClosing && !this.isOpening && this.resize == null
                && !systemPreferences.getAnimationSettings().prefersReducedMotion;

            let isTaller: boolean = height > this.contentHeight + 1;

            this.contentHeight = height;
            this.hasHeight = true;
            this.stopEasing();

            // While the panel is being dragged, its height waits until it's let go
            if (this.resize != null) {
                this.applyResize(this.getPanelBounds(window).width);

                // Numbers that arrive in the middle of a resize can make the panel taller than its stage
                if (this.stageStep != StageStep.Away && isTaller) {
                    this.placeStage(this.stage!, this.resize);
                }
            }
            else if (this.isUserMoving) {
                this.stopEasing();
            }
            else if (isEased && from != to) {
                this.resizeTimer = setInterval(() => {
                    let progress: number = Math.min((Date.now() - start) / FADE_DURATION, 1);
                    let eased: number = 1 - Math.pow(1 - progress, 3);

                    if (!window.isDestroyed()) {
                        this.applyHeight(window, Math.round(from + ((to - from) * eased)));
                    }

                    if (progress >= 1 && this.resizeTimer != null) {
                        clearInterval(this.resizeTimer);
                        this.resizeTimer = null;
                    }
                }, FADE_STEP);
            }
            else {
                this.applyHeight(window, to);
            }

            this.tryFinishOpening();
        }
    }

    // ********** Fading **********

    private fadeTimer: NodeJS.Timeout | null = null;
    private isClosing: boolean = false;

    private stopFade(): void {
        if (this.fadeTimer != null) {
            clearInterval(this.fadeTimer);
            this.fadeTimer = null;
        }
    }

    // Moves the window's opacity along an ease-out curve, then calls done
    private fade(window: BrowserWindow, from: number, to: number, done: () => void): void {
        let start: number = Date.now();

        this.stopFade();

        if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
            window.setOpacity(to);
            done();
        }
        else {
            this.fadeTimer = setInterval(() => {
                let progress: number = Math.min((Date.now() - start) / FADE_DURATION, 1);
                let eased: number = 1 - Math.pow(1 - progress, 3);

                if (!window.isDestroyed()) {
                    window.setOpacity(from + ((to - from) * eased));
                }

                if (progress >= 1) {
                    this.stopFade();
                    done();
                }
            }, FADE_STEP);
        }
    }

    // ********** Showing **********

    // Opens the panel if it's closed, such as after Settings was opened from it and then closed
    public reopen(trayBounds: Rectangle): void {
        let isOpen: boolean = this.window != null && !this.window.isDestroyed() && this.window.isVisible();

        if (!isOpen) {
            this.toggle(trayBounds);
        }
    }

    public toggle(trayBounds: Rectangle): void {
        if (this.window == null || this.window.isDestroyed()) {
            this.window = this.createWindow();
            this.hasHeight = false;
        }

        if (this.window.isVisible()) {
            this.hide();
        }
        else {
            let window: BrowserWindow = this.window;

            // Closed in the middle of a resize, it never heard the end of it
            this.dropStage();
            this.isClosing = false;

            if (this.userPosition != null) {
                this.placeAtUserPosition(this.userPosition);
            }
            else {
                this.placeNear(trayBounds);
            }

            // Sized first, while still hidden, then the same fade as closing in reverse
            this.isOpening = true;
            window.setOpacity(0);
            this.sendData();

            if (this.sizeWaitTimer != null) {
                clearTimeout(this.sizeWaitTimer);
            }

            let longest: number = FIRST_SIZE_WAIT;

            if (this.hasHeight) {
                longest = SIZE_WAIT;
            }

            this.sizeWaitTimer = setTimeout(() => this.tryFinishOpening(), longest);
        }
    }

    // Shows the hidden panel once it has its height (or the wait ran out) and fades it in
    private tryFinishOpening(): void {
        let window: BrowserWindow | null = this.window;
        let isWaiting: boolean = this.isOpening && window != null && !window.isDestroyed() && !window.isVisible();

        if (this.sizeWaitTimer != null) {
            clearTimeout(this.sizeWaitTimer);
            this.sizeWaitTimer = null;
        }

        if (isWaiting) {
            window!.show();
            window!.focus();
            this.watchFocus(window!);
            this.fade(window!, 0, 1, () => {
                this.isOpening = false;
                this.prepareStage();
            });
        }
    }

    public hide(): void {
        let isOpen: boolean = this.window != null && !this.window.isDestroyed() && this.window.isVisible();

        if (isOpen && !this.isClosing) {
            let window: BrowserWindow = this.window!;

            this.dropStage();
            this.isClosing = true;
            this.isOpening = false;
            this.fade(window, window.getOpacity(), 0, () => {
                window.hide();
                this.isClosing = false;
            });
        }
    }
}
