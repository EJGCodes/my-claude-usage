import path from "node:path";

import { Menu, nativeImage, nativeTheme, screen, Tray } from "electron";
import type { MenuItemConstructorOptions, NativeImage, Rectangle } from "electron";

import type { Account, LimitView, Settings, UsageCore, UsageView } from "@mcu/core";

import { applySettingChanges } from "./app-settings.ts";
import { chooseAutomaticLimit, getIsFable } from "./limit-choice.ts";
import { getNeedsSignIn } from "./sign-in-need.ts";
import type { UpdateCheck } from "./update-check.ts";
import { SignInResult } from "./web-sign-in.ts";
import type { WebSignIn } from "./web-sign-in.ts";

// The tray icon and its menu: usage at a glance, four options (start at login, the Notifications and Settings
// windows, and checking for updates), account, & quit

const BAR_SEGMENTS = 20;
const BAR_STEP = 100 / BAR_SEGMENTS;
const BAR_FILLED = "▰";
const BAR_EMPTY = "▱";

// The pictures before the options that open something, made from Font Awesome by scripts/make-menu-icons.mjs. Start at
// login has its check mark there instead
const MenuIcon = {
    Notifications: "bell",
    Settings: "gear",
    Updates: "arrows-rotate",
    Login: "power-off"
} as const;

type MenuIconValue = (typeof MenuIcon)[keyof typeof MenuIcon];

// What the tray hands off to the app's windows
export type TrayActions = {
    onLeftClick: (bounds: Rectangle) => void;
    onOpenSettings: () => void;
    onOpenNotifications: () => void;
    updateCheck: UpdateCheck;
};

// A menu's width from its longest item, a little over what Windows draws: about 7 pixels a character, plus the check
// column and the edges
const PIXELS_PER_CHARACTER = 7;
const MENU_FRAME = 110;

function estimateMenuWidth(items: MenuItemConstructorOptions[]): number {
    let longest: number = 0;

    for (let i = 0; i < items.length; i++) {
        longest = Math.max(longest, (items[i]!.label ?? "").length);
    }

    return (longest * PIXELS_PER_CHARACTER) + MENU_FRAME;
}

export class TrayMenu {
    private core: UsageCore;
    private webSignIn: WebSignIn;
    private tray: Tray;
    private assetDir: string;
    private iconDir: string;
    private shownMacIcon: string | null = null;

    // A left click opens the usage panel; a right click opens this menu
    private actions: TrayActions;
    private menu: Menu | null = null;
    private menuRoom: number = 0;

    public constructor(core: UsageCore, webSignIn: WebSignIn, iconPath: string, actions: TrayActions) {
        this.core = core;
        this.webSignIn = webSignIn;
        this.actions = actions;
        this.assetDir = path.dirname(iconPath);
        this.iconDir = path.join(this.assetDir, "menu");
        this.tray = new Tray(iconPath);
        this.tray.on("click", (_event, bounds) => actions.onLeftClick(bounds));
        this.tray.on("right-click", () => this.openMenu());

        // The menu follows Windows' light or dark mode, so its pictures do too
        nativeTheme.on("updated", () => this.refresh());
    }

    // Opens the menu at the icon, kept inside the screen on Windows
    public openMenu(): void {
        if (this.menu != null) {
            let bounds: Rectangle = this.tray.getBounds();
            let area: Rectangle = screen.getDisplayNearestPoint({ x: bounds.x, y: bounds.y }).workArea;
            let x: number = Math.min(bounds.x, area.x + area.width - this.menuRoom);

            if (process.platform == "win32") {
                this.tray.popUpContextMenu(this.menu, { x: Math.max(x, area.x), y: bounds.y });
            }
            else {
                this.tray.popUpContextMenu(this.menu);
            }
        }
    }

    public getBounds(): Rectangle {
        return this.tray.getBounds();
    }

    // ********** Usage **********

    // "17% used, resets at 11:40 pm"
    private formatDetails(limit: LimitView): string {
        let details: string = `${Math.round(limit.percent)}% used`;

        if (limit.isWrappingUp) {
            details = `${Math.round(limit.percent)}% used (wrapping up)`;
        }

        if (limit.resetsAt != null) {
            details = `${details}, resets ${this.formatWhen(Date.parse(limit.resetsAt))}`;
        }

        return details;
    }

    // A text bar, since a native menu can't draw one; each of the 20 segments is 5%
    private formatBar(percent: number): string {
        let filled: number = Math.min(Math.max(Math.round(percent / BAR_STEP), 0), BAR_SEGMENTS);

        return `${BAR_FILLED.repeat(filled)}${BAR_EMPTY.repeat(BAR_SEGMENTS - filled)}`;
    }

    private formatWhen(time: number): string {
        let date: Date = new Date(time);
        let clock: string = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
        let text: string = `at ${clock}`;

        if (date.toDateString() != new Date().toDateString()) {
            text = `${date.toLocaleDateString("en-US", { weekday: "long" })} at ${clock}`;
        }

        return text;
    }

    // The limit the user picked, or the automatic choice
    private chooseShownLimit(view: UsageView, settings: Settings): LimitView | null {
        let fable: LimitView | null = view.limits.find(getIsFable) ?? null;
        let hasUsedFable: boolean = fable != null && this.core.getHasUsedLimit(fable.key);
        let shown: LimitView | null = chooseAutomaticLimit(view.limits, hasUsedFable, settings.menuWeeklySwitchLevel);

        for (let i = 0; i < view.limits.length; i++) {
            if (view.limits[i]!.key == settings.menuLimitKey) {
                shown = view.limits[i]!;
            }
        }

        return shown;
    }

    // A line of the summary. Windows shows one that does nothing in readable gray; a Mac fades it until it looks
    // broken, so there it's an ordinary line that opens the usage panel
    private buildLine(label: string): MenuItemConstructorOptions {
        let line: MenuItemConstructorOptions = { label: label, enabled: false };

        if (process.platform == "darwin") {
            line = { label: label, click: () => this.actions.onLeftClick(this.tray.getBounds()) };
        }

        return line;
    }

    // One limit: its name, a bar, then the details; the tooltip still lists every limit
    private buildUsageItems(view: UsageView, settings: Settings): MenuItemConstructorOptions[] {
        let items: MenuItemConstructorOptions[] = [];
        let limit: LimitView | null = this.chooseShownLimit(view, settings);

        if (limit != null) {
            items.push(this.buildLine(`${limit.label} limit`));
            items.push(this.buildLine(this.formatBar(limit.percent)));
            items.push(this.buildLine(this.formatDetails(limit)));
        }
        else {
            items.push(this.buildLine("No usage numbers yet"));
        }

        if (view.isStale && view.lastCheckAt != null) {
            items.push(this.buildLine(`Last checked ${this.formatWhen(Date.parse(view.lastCheckAt))}`));
        }

        return items;
    }

    private getTooltip(view: UsageView): string {
        let parts: string[] = [];

        for (let i = 0; i < view.limits.length; i++) {
            parts.push(`${view.limits[i]!.label}: ${Math.round(view.limits[i]!.percent)}%`);
        }

        return `My Claude Usage\n${parts.join(", ")}`;
    }

    // ********** Settings **********

    private changeSettings(changes: Partial<Settings>): void {
        applySettingChanges(this.core, changes);
        this.refresh();
    }

    // ********** Account **********

    // Either who's signed in or a way to sign in, never both; setup still offers claude.ai as a backup
    private buildAccountItems(view: UsageView, settings: Settings): MenuItemConstructorOptions[] {
        let items: MenuItemConstructorOptions[] = [];
        let account: Account | null = this.core.getAccount();
        let isWebSignedIn: boolean = this.webSignIn.getIsSignedIn();
        let needsSignIn: boolean = getNeedsSignIn(view, settings, isWebSignedIn);

        if (needsSignIn) {
            items.push({ label: "Sign in to claude.ai…", click: () => this.signInToWeb() });
        }
        else if (account != null && account.email != null) {
            let plan: string = "";

            if (account.plan != null) {
                plan = ` (${account.plan.charAt(0).toUpperCase()}${account.plan.slice(1)})`;
            }

            items.push({ label: `${account.email}${plan}`, enabled: false });
        }

        if (isWebSignedIn) {
            items.push({ label: "Sign out from My Claude Usage", click: () => this.signOutOfWeb() });
        }

        return items;
    }

    private async signInToWeb(): Promise<void> {
        if ((await this.webSignIn.openSignInWindow()) == SignInResult.SignedIn) {
            await this.core.pollNow();
        }

        this.refresh();
    }

    private async signOutOfWeb(): Promise<void> {
        await this.webSignIn.signOut();
        this.refresh();
    }

    // ********** Updates **********

    // At the top of the menu, and only when there's a newer version
    private buildUpdateItems(): MenuItemConstructorOptions[] {
        let items: MenuItemConstructorOptions[] = [];
        let version: string | null = this.actions.updateCheck.getNewVersion();

        if (version != null) {
            items.push({
                label: `Update available: ${version}`,
                click: () => this.actions.updateCheck.openDownload()
            });
            items.push({ type: "separator" });
        }

        return items;
    }

    private buildCheckItem(): MenuItemConstructorOptions {
        let item: MenuItemConstructorOptions = {
            label: "Check for updates",
            icon: this.getIcon(MenuIcon.Updates),
            click: () => this.actions.updateCheck.checkNow()
        };

        if (this.actions.updateCheck.getIsAsking()) {
            item = { label: "Checking for updates…", icon: this.getIcon(MenuIcon.Updates), enabled: false };
        }

        return item;
    }

    // ********** Menu **********

    // The same color as the menu's text: a dark or light picture on Windows, and on a Mac a shape that macOS colors
    // itself. Electron picks the size for the display's scaling
    private getIcon(name: MenuIconValue): NativeImage {
        let theme: string = "light";

        if (process.platform != "darwin" && nativeTheme.shouldUseDarkColors) {
            theme = "dark";
        }

        let icon: NativeImage = nativeImage.createFromPath(path.join(this.iconDir, `${name}-${theme}.png`));

        icon.setTemplateImage(process.platform == "darwin");
        return icon;
    }

    // White or black like the menu bar's other icons, unless the user wants the mascot's own colors
    private showMacIcon(settings: Settings): void {
        let fileName: string = "macTemplate.png";

        if (settings.isMacIconColored) {
            fileName = "mac-color.png";
        }

        if (this.shownMacIcon != fileName) {
            let icon: NativeImage = nativeImage.createFromPath(path.join(this.assetDir, fileName));

            icon.setTemplateImage(!settings.isMacIconColored);
            this.tray.setImage(icon);
            this.shownMacIcon = fileName;
        }
    }

    private buildLoginItem(settings: Settings): MenuItemConstructorOptions {
        let item: MenuItemConstructorOptions = {
            label: "Start at login",
            type: "checkbox",
            checked: settings.isStartAtLoginEnabled,
            click: (clicked) => this.changeSettings({ isStartAtLoginEnabled: clicked.checked })
        };

        // Windows draws the check mark in the icons' column. A Mac has a column for each, so without an icon here the
        // other options would look indented
        if (process.platform == "darwin") {
            item.icon = this.getIcon(MenuIcon.Login);
        }

        return item;
    }

    public refresh(): void {
        let view: UsageView = this.core.getView();
        let settings: Settings = this.core.getSettings();
        let template: MenuItemConstructorOptions[] = [
            ...this.buildUpdateItems(),
            ...this.buildUsageItems(view, settings),
            { type: "separator" },
            this.buildLoginItem(settings),
            {
                label: "Notifications",
                icon: this.getIcon(MenuIcon.Notifications),
                click: () => this.actions.onOpenNotifications()
            },
            {
                label: "Settings",
                icon: this.getIcon(MenuIcon.Settings),
                click: () => this.actions.onOpenSettings()
            },
            this.buildCheckItem(),
            { type: "separator" },
            ...this.buildAccountItems(view, settings),
            { type: "separator" },
            { label: "Exit", role: "quit" }
        ];

        // Kept rather than attached, so a right click can choose where it opens
        this.menu = Menu.buildFromTemplate(template);
        this.menuRoom = estimateMenuWidth(template);
        this.tray.setToolTip(this.getTooltip(view));

        if (process.platform == "darwin") {
            this.showMacIcon(settings);
        }
    }
}
