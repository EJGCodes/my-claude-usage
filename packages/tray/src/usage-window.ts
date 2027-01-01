import path from "node:path";

import { BrowserWindow, ipcMain, screen, systemPreferences } from "electron";
import type { Rectangle } from "electron";

import { formatResetPhrase, MAX_PANEL_WIDTH, MIN_PANEL_WIDTH } from "@mcu/core";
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
import { getHasFableLimit } from "./limit-choice.ts";
import { describeLoginHelp } from "./login-help.ts";
import { getThemeBackground, loadThemedPage } from "./window-theme.ts";

// The usage panel that opens above the tray icon on a left click

const START_HEIGHT = 260;

// A pinned panel let go this close to a corner, on both sides, snaps into it; anywhere else it stays put
const SNAP_DISTANCE = 48;

// Opening and closing fade at the same speed, per the motion rules; with reduced motion they're instant
const FADE_DURATION = 180;
const FADE_STEP = 15;

// The panel waits, hidden, for the page to report its height before fading in; this long at most, in case it never
// does
const SIZE_WAIT = 500;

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

    // While pinned the panel sits in a corner of the screen; a bottom corner keeps its bottom edge put as it resizes
    private isSnapped: boolean = false;
    private isAtBottomCorner: boolean = false;
    private isAtRightCorner: boolean = false;
    private snapTimer: NodeJS.Timeout | null = null;

    // True while the user drags a side; heights then follow the content at once instead of easing
    private isUserResizing: boolean = false;

    // onCopyUsage copies; the panel says "Copied!" itself
    public constructor(core: UsageCore, appDir: string, onOpenSettings: () => void, onCopyUsage: () => boolean) {
        this.core = core;
        this.preloadPath = path.join(appDir, "dist", "preload.cjs");
        this.pagePath = path.join(appDir, "ui", "usage.html");
        this.userPosition = core.getSettings().panelPosition;

        ipcMain.on("mcu:hide", () => this.hide());
        ipcMain.on("mcu:set-height", (_event, height: unknown) => this.setHeight(height));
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
    }

    // ********** Pinning **********

    // Pinning moves the panel to the nearest corner of its screen, where it stays until it's dragged to another
    private setPinned(isPinned: boolean): void {
        let window: BrowserWindow | null = this.window;
        let isOpen: boolean = window != null && !window.isDestroyed();

        applySettingChanges(this.core, { isPanelPinned: isPinned });

        if (isPinned && isOpen && this.getIsNearCorner(window!)) {
            this.snapToCorner(window!);
        }
        else {
            this.isSnapped = false;
            this.isAtBottomCorner = false;
            this.isAtRightCorner = false;
            this.sendData();
        }
    }

    // Whether the panel is within SNAP_DISTANCE of a corner of its screen's work area, on both sides
    private getIsNearCorner(window: BrowserWindow): boolean {
        let bounds: Rectangle = window.getBounds();
        let area: Rectangle = screen.getDisplayMatching(bounds).workArea;
        let sideGap: number = Math.min(Math.abs(bounds.x - area.x),
                                       Math.abs((area.x + area.width) - (bounds.x + bounds.width)));
        let endGap: number = Math.min(Math.abs(bounds.y - area.y),
                                      Math.abs((area.y + area.height) - (bounds.y + bounds.height)));

        return sideGap <= SNAP_DISTANCE && endGap <= SNAP_DISTANCE;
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
        let area: Rectangle = screen.getDisplayMatching(window.getBounds()).workArea;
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
            let bounds: Rectangle = this.window.getBounds();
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
        let bounds: Rectangle = window.getBounds();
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
        let start: PanelPosition = { x: window.getBounds().x, y: window.getBounds().y };
        let target: PanelPosition = this.findCorner(window);
        let startedAt: number = Date.now();
        let area: Rectangle = screen.getDisplayNearestPoint(target).workArea;

        this.isSnapped = true;
        this.isAtBottomCorner = target.y != area.y;
        this.isAtRightCorner = target.x != area.x;
        this.userPosition = target;
        applySettingChanges(this.core, { panelPosition: target });
        this.sendData();

        if (this.snapTimer != null) {
            clearInterval(this.snapTimer);
            this.snapTimer = null;
        }

        if (systemPreferences.getAnimationSettings().prefersReducedMotion) {
            window.setPosition(target.x, target.y);
        }
        else {
            this.snapTimer = setInterval(() => {
                let progress: number = Math.min((Date.now() - startedAt) / FADE_DURATION, 1);
                let eased: number = 1 - Math.pow(1 - progress, 3);

                // Aimed at the corner for the panel's size right now, since it may shrink as it moves
                if (!window.isDestroyed()) {
                    let bounds: Rectangle = window.getBounds();
                    let corner: PanelPosition = this.getCornerPosition(window, bounds.width, bounds.height);

                    window.setPosition(Math.round(start.x + ((corner.x - start.x) * eased)),
                                       Math.round(start.y + ((corner.y - start.y) * eased)));
                }

                if (progress >= 1 && this.snapTimer != null) {
                    clearInterval(this.snapTimer);
                    this.snapTimer = null;
                }
            }, FADE_STEP);
        }
    }

    // Above other windows unless it's pinned with that option off
    private applyLayer(window: BrowserWindow): void {
        let settings: Settings = this.core.getSettings();

        window.setAlwaysOnTop(!settings.isPanelPinned || settings.isPanelOnTop);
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
            lastCheck: lastCheck,
            isStale: view.isStale,
            loginHelp: describeLoginHelp(view.staleReason, this.core.getLoginRenewalStatus()),
            theme: settings.theme
        };
    }

    public sendData(): void {
        if (this.window != null && !this.window.isDestroyed()) {
            this.applyLayer(this.window);
            this.window.setBackgroundColor(getThemeBackground(this.core.getSettings().theme));
            this.window.webContents.send("mcu:panel", this.buildData());
        }
    }

    private setTheme(theme: unknown): void {
        if (theme === "light" || theme === "dark") {
            this.core.updateSettings({ theme: theme });
            this.sendData();
        }
    }

    // ********** Window **********

    private createWindow(): BrowserWindow {
        let window: BrowserWindow = new BrowserWindow({
            width: this.core.getSettings().panelWidth,
            height: START_HEIGHT,
            minWidth: MIN_PANEL_WIDTH,
            maxWidth: MAX_PANEL_WIDTH,
            show: false,
            frame: false,
            // Square, so a panel snapped into a corner leaves no gaps where Windows 11 would round it
            roundedCorners: false,
            resizable: true,
            movable: true,
            minimizable: false,
            maximizable: false,
            fullscreenable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            backgroundColor: getThemeBackground(this.core.getSettings().theme),
            title: "My Claude Usage",
            webPreferences: {
                preload: this.preloadPath,
                contextIsolation: true,
                sandbox: true,
                nodeIntegration: false
            }
        });

        // A pinned panel stays open when the user clicks elsewhere
        window.on("blur", () => {
            if (!this.core.getSettings().isPanelPinned) {
                this.hide();
            }
        });

        // will-move comes only from the user dragging, not from the app placing the panel
        window.on("will-move", () => {
            this.isUserMoving = true;
        });
        window.on("moved", () => {
            if (this.isUserMoving) {
                let position: number[] = window.getPosition();

                this.isUserMoving = false;

                // A pinned panel let go near a corner glides into it; anywhere else, it stays where it was put
                if (this.core.getSettings().isPanelPinned && this.getIsNearCorner(window)) {
                    this.snapToCorner(window);
                }
                else {
                    this.placeFreely({ x: position[0]!, y: position[1]! });
                }
            }
        });
        // Only the width is the user's to drag; the height follows the content (see applyHeight). The width is kept,
        // and a pinned panel goes back to its corner
        window.on("will-resize", () => {
            this.isUserResizing = true;
        });
        window.on("resized", () => {
            this.isUserResizing = false;
            applySettingChanges(this.core, { panelWidth: window.getBounds().width });

            if (this.core.getSettings().isPanelPinned && this.isSnapped) {
                this.snapToCorner(window);
            }
            else {
                this.sendData();
            }
        });
        window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        window.webContents.on("will-navigate", (event) => event.preventDefault());
        loadThemedPage(window, this.pagePath, this.core.getSettings().theme);
        return window;
    }

    // Right on the taskbar above the tray icon (below it on a top taskbar), inside the screen's work area, so no gap
    // shows the taskbar's edge under it
    private placeNear(trayBounds: Rectangle): void {
        let window: BrowserWindow = this.window!;
        let size: number[] = window.getSize();
        let area: Rectangle = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y }).workArea;
        let x: number = Math.round(trayBounds.x + (trayBounds.width / 2) - (size[0]! / 2));
        let y: number = area.y + area.height - size[1]!;

        if (trayBounds.y < area.y + (area.height / 2)) {
            y = area.y;
        }

        x = Math.min(Math.max(x, area.x), area.x + area.width - size[0]!);
        window.setPosition(x, y);
    }

    // Back where the user left it, kept inside the screen in case the displays changed
    private placeAtUserPosition(position: PanelPosition): void {
        let window: BrowserWindow = this.window!;
        let size: number[] = window.getSize();
        let area: Rectangle = screen.getDisplayNearestPoint(position).workArea;
        let x: number = Math.min(Math.max(position.x, area.x), area.x + area.width - size[0]!);
        let y: number = Math.min(Math.max(position.y, area.y), area.y + area.height - size[1]!);

        window.setPosition(x, y);
    }

    private resizeTimer: NodeJS.Timeout | null = null;
    private sizeWaitTimer: NodeJS.Timeout | null = null;

    // True from a click that opens the panel until its fade-in ends; heights then apply at once, never eased, so the
    // panel never resizes while it fades
    private isOpening: boolean = false;

    // Next to the tray, or pinned in a bottom corner, the bottom edge stays put; otherwise the top edge does
    private applyHeight(window: BrowserWindow, height: number): void {
        let bounds: Rectangle = window.getBounds();
        let top: number = bounds.y + bounds.height - height;
        let isBottomAnchored: boolean = this.userPosition == null
            || (this.core.getSettings().isPanelPinned && this.isAtBottomCorner);

        if (!isBottomAnchored) {
            top = bounds.y;
        }

        // The height is locked to the content, so dragging the top or bottom edge does nothing
        window.setMinimumSize(MIN_PANEL_WIDTH, height);
        window.setMaximumSize(MAX_PANEL_WIDTH, height);

        // A panel snapped into a corner stays flush with it at its new height, unless it's still gliding there
        if (this.core.getSettings().isPanelPinned && this.isSnapped && this.snapTimer == null) {
            let corner: PanelPosition = this.getCornerPosition(window, bounds.width, height);

            window.setBounds({ x: corner.x, y: corner.y, width: bounds.width, height: height });
        }
        else {
            window.setBounds({ x: bounds.x, y: top, width: bounds.width, height: height });
        }
    }

    // While the panel is open, a change in height (such as Fable shown or hidden) eases in at the fade's speed;
    // opening, and reduced motion, set it at once
    private setHeight(height: unknown): void {
        if (this.window != null && typeof height === "number" && height > 0 && height < 2000) {
            let window: BrowserWindow = this.window;
            let from: number = window.getBounds().height;
            let to: number = Math.ceil(height);
            let start: number = Date.now();
            let isEased: boolean = window.isVisible() && !this.isClosing && !this.isOpening && !this.isUserResizing
                && !systemPreferences.getAnimationSettings().prefersReducedMotion;

            if (this.resizeTimer != null) {
                clearInterval(this.resizeTimer);
                this.resizeTimer = null;
            }

            if (isEased && from != to) {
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
        }

        if (this.window.isVisible()) {
            this.hide();
        }
        else {
            let window: BrowserWindow = this.window;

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

            this.sizeWaitTimer = setTimeout(() => this.tryFinishOpening(), SIZE_WAIT);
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
            this.fade(window!, 0, 1, () => {
                this.isOpening = false;
            });
        }
    }

    public hide(): void {
        let isOpen: boolean = this.window != null && !this.window.isDestroyed() && this.window.isVisible();

        if (isOpen && !this.isClosing) {
            let window: BrowserWindow = this.window!;

            this.isClosing = true;
            this.isOpening = false;
            this.fade(window, window.getOpacity(), 0, () => {
                window.hide();
                this.isClosing = false;
            });
        }
    }
}
