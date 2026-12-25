import path from "node:path";

import { BrowserWindow, ipcMain, screen, systemPreferences } from "electron";
import type { Rectangle } from "electron";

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
import { getHasFableLimit } from "./limit-choice.ts";
import { describeLoginHelp } from "./login-help.ts";
import { getThemeBackground, loadThemedPage } from "./window-theme.ts";

// The usage panel that opens above the tray icon on a left click

const WIDTH = 340;
const START_HEIGHT = 260;
const EDGE_GAP = 8;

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

    // A pinned panel stays where it is, so that spot is kept as its place even if it was never dragged
    private setPinned(isPinned: boolean): void {
        let changes: Partial<Settings> = { isPanelPinned: isPinned };

        if (isPinned && this.window != null && !this.window.isDestroyed()) {
            let position: number[] = this.window.getPosition();

            this.userPosition = { x: position[0]!, y: position[1]! };
            changes.panelPosition = this.userPosition;
        }

        applySettingChanges(this.core, changes);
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
            width: WIDTH,
            height: START_HEIGHT,
            show: false,
            frame: false,
            resizable: false,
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

                this.userPosition = { x: position[0]!, y: position[1]! };
                this.isUserMoving = false;
                applySettingChanges(this.core, { panelPosition: this.userPosition });
            }
        });
        window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        window.webContents.on("will-navigate", (event) => event.preventDefault());
        loadThemedPage(window, this.pagePath, this.core.getSettings().theme);
        return window;
    }

    // Above the tray icon on a bottom taskbar, below it on a top one, always inside the screen's work area
    private placeNear(trayBounds: Rectangle): void {
        let window: BrowserWindow = this.window!;
        let size: number[] = window.getSize();
        let area: Rectangle = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y }).workArea;
        let x: number = Math.round(trayBounds.x + (trayBounds.width / 2) - (size[0]! / 2));
        let y: number = trayBounds.y - size[1]! - EDGE_GAP;

        if (trayBounds.y < area.y + (area.height / 2)) {
            y = trayBounds.y + trayBounds.height + EDGE_GAP;
        }

        x = Math.min(Math.max(x, area.x + EDGE_GAP), area.x + area.width - size[0]! - EDGE_GAP);
        y = Math.min(Math.max(y, area.y + EDGE_GAP), area.y + area.height - size[1]! - EDGE_GAP);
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

    // Next to the tray the bottom edge stays put; once dragged, the top edge does
    private applyHeight(window: BrowserWindow, height: number): void {
        let bounds: Rectangle = window.getBounds();
        let top: number = bounds.y + bounds.height - height;

        if (this.userPosition != null) {
            top = bounds.y;
        }

        window.setBounds({ x: bounds.x, y: top, width: bounds.width, height: height });
    }

    // While the panel is open, a change in height (such as Fable shown or hidden) eases in at the fade's speed;
    // opening, and reduced motion, set it at once
    private setHeight(height: unknown): void {
        if (this.window != null && typeof height === "number" && height > 0 && height < 2000) {
            let window: BrowserWindow = this.window;
            let from: number = window.getBounds().height;
            let to: number = Math.ceil(height);
            let start: number = Date.now();
            let isEased: boolean = window.isVisible() && !this.isClosing && !this.isOpening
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
