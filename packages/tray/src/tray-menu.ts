import { Menu, screen, Tray } from "electron";
import type { MenuItemConstructorOptions, Rectangle } from "electron";

import type { Account, LevelSlot, LimitView, Settings, UsageCore, UsageView } from "@mcu/core";

import { applySettingChanges } from "./app-settings.ts";
import { chooseAutomaticLimit, getIsFable } from "./limit-choice.ts";
import { getIsPaused } from "./notifier.ts";
import { getNeedsSignIn } from "./sign-in-need.ts";
import type { UpdateCheck } from "./update-check.ts";
import { SignInResult } from "./web-sign-in.ts";
import type { WebSignIn } from "./web-sign-in.ts";

// The tray icon and its menu: usage at a glance, quick toggles, pause, account, & quit

const HOUR = 60 * 60 * 1000;
const BAR_SEGMENTS = 20;
const BAR_STEP = 100 / BAR_SEGMENTS;
const BAR_FILLED = "▰";
const BAR_EMPTY = "▱";
// The menu switches every "Heads up!" level on or off together, keeping each level's value
function setAllSlots(slots: LevelSlot[], isEnabled: boolean): LevelSlot[] {
    return slots.map((slot) => ({ level: slot.level, isEnabled: isEnabled }));
}

// What the tray hands off to the app's windows
export type TrayActions = {
    onLeftClick: (bounds: Rectangle) => void;
    onOpenSettings: () => void;
    onRunSetup: () => void;
    updateCheck: UpdateCheck;
};

type ToggleSpec = {
    label: string;
    isChecked: (settings: Settings) => boolean;
    getChange: (isChecked: boolean, settings: Settings) => Partial<Settings>;
};

// Each toggle is the same stored setting as in the settings window, so either place updates the other.
// These three stay at the top of the menu; the rest sit under Settings
const MAIN_TOGGLES: ToggleSpec[] = [
    {
        label: "Check usage after every chat reply",
        isChecked: (settings) => settings.isDesktopChatAutoCheckEnabled,
        getChange: (isChecked) => ({ isDesktopChatAutoCheckEnabled: isChecked })
    },
    {
        label: "Desktop notifications",
        isChecked: (settings) => settings.isTrayToastEnabled,
        getChange: (isChecked) => ({ isTrayToastEnabled: isChecked })
    },
    {
        label: "Start at login",
        isChecked: (settings) => settings.isStartAtLoginEnabled,
        getChange: (isChecked) => ({ isStartAtLoginEnabled: isChecked })
    }
];

const SETTINGS_TOGGLES: ToggleSpec[] = [
    {
        label: "Claude Code line",
        isChecked: (settings) => settings.isClaudeCodeLineEnabled,
        getChange: (isChecked) => ({ isClaudeCodeLineEnabled: isChecked })
    },
    {
        label: "Desktop chat line",
        isChecked: (settings) => settings.isDesktopChatLineEnabled,
        getChange: (isChecked) => ({ isDesktopChatLineEnabled: isChecked })
    },
    {
        label: "Fable in lines",
        isChecked: (settings) => settings.isFableShown,
        getChange: (isChecked) => ({ isFableShown: isChecked })
    },
    {
        label: "Heads up!",
        isChecked: (settings) => settings.headsUpSlots.some((slot) => slot.isEnabled),
        getChange: (isChecked, settings) => ({ headsUpSlots: setAllSlots(settings.headsUpSlots, isChecked) })
    },
    {
        label: "Quick Notes",
        isChecked: (settings) => settings.isQuickNoteEnabled,
        getChange: (isChecked) => ({ isQuickNoteEnabled: isChecked })
    },
    {
        label: "Pace alerts",
        isChecked: (settings) => settings.isPaceAlertEnabled,
        getChange: (isChecked) => ({ isPaceAlertEnabled: isChecked })
    },
    {
        label: "Subagent warning",
        isChecked: (settings) => settings.isSubagentWarningEnabled,
        getChange: (isChecked) => ({ isSubagentWarningEnabled: isChecked })
    },
    {
        label: "Limits panel",
        isChecked: (settings) => settings.isModEnabled,
        getChange: (isChecked) => ({ isModEnabled: isChecked })
    },
    {
        label: "Context panel",
        isChecked: (settings) => settings.isModContextShown,
        getChange: (isChecked) => ({ isModContextShown: isChecked })
    },
    {
        label: "Status line",
        isChecked: (settings) => settings.isStatusLineShown === true,
        getChange: (isChecked) => ({ isStatusLineShown: isChecked })
    },
    {
        label: "Daily update check",
        isChecked: (settings) => settings.isUpdateCheckEnabled,
        getChange: (isChecked) => ({ isUpdateCheckEnabled: isChecked })
    }
];

// A menu's width from its longest item, a little over what Windows draws: about 7 pixels a character, plus the check
// column, the arrow, and the edges. Windows opens a submenu on the left when there's no room on the right, as there
// isn't beside a tray icon near the screen's edge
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

    // A left click opens the usage panel; a right click opens this menu
    private actions: TrayActions;
    private menu: Menu | null = null;
    private menuRoom: number = 0;

    public constructor(core: UsageCore, webSignIn: WebSignIn, iconPath: string, actions: TrayActions) {
        this.core = core;
        this.webSignIn = webSignIn;
        this.actions = actions;
        this.tray = new Tray(iconPath);
        this.tray.on("click", (_event, bounds) => actions.onLeftClick(bounds));
        this.tray.on("right-click", () => this.openMenu());
    }

    // Opens the menu far enough from the screen's right edge that Settings opens on the right; on a Mac, or with room
    // to spare, it opens at the icon as usual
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

    // One limit: its name, a bar, then the details; the tooltip still lists every limit
    private buildUsageItems(view: UsageView, settings: Settings): MenuItemConstructorOptions[] {
        let items: MenuItemConstructorOptions[] = [];
        let limit: LimitView | null = this.chooseShownLimit(view, settings);

        if (limit != null) {
            items.push({ label: `${limit.label} limit`, enabled: false });
            items.push({ label: this.formatBar(limit.percent), enabled: false });
            items.push({ label: this.formatDetails(limit), enabled: false });
        }
        else {
            items.push({ label: "No usage numbers yet", enabled: false });
        }

        if (view.isStale && view.lastCheckAt != null) {
            items.push({ label: `Last checked ${this.formatWhen(Date.parse(view.lastCheckAt))}`, enabled: false });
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

    private buildToggleItems(toggles: ToggleSpec[], settings: Settings): MenuItemConstructorOptions[] {
        let items: MenuItemConstructorOptions[] = [];

        for (let i = 0; i < toggles.length; i++) {
            let toggle: ToggleSpec = toggles[i]!;

            items.push({
                label: toggle.label,
                type: "checkbox",
                checked: toggle.isChecked(settings),
                click: (item) => this.changeSettings(toggle.getChange(item.checked, this.core.getSettings()))
            });
        }

        return items;
    }

    // ********** Pause **********

    private getTomorrowMorning(): number {
        let morning: Date = new Date();
        morning.setDate(morning.getDate() + 1);
        morning.setHours(8, 0, 0, 0);
        return morning.getTime();
    }

    private buildPauseItem(settings: Settings): MenuItemConstructorOptions {
        let item: MenuItemConstructorOptions = {
            label: "Pause notifications",
            submenu: [
                { label: "For 1 hour", click: () => this.changeSettings({ pausedUntil: Date.now() + HOUR }) },
                {
                    label: "Until tomorrow",
                    click: () => this.changeSettings({ pausedUntil: this.getTomorrowMorning() })
                },
                {
                    label: "Until I turn them back on",
                    click: () => this.changeSettings({ pausedUntil: Number.MAX_SAFE_INTEGER })
                }
            ]
        };

        if (getIsPaused(settings, Date.now())) {
            item = { label: "Resume notifications", click: () => this.changeSettings({ pausedUntil: null }) };
        }

        return item;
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
            click: () => this.actions.updateCheck.checkNow()
        };

        if (this.actions.updateCheck.getIsAsking()) {
            item = { label: "Checking for updates…", enabled: false };
        }

        return item;
    }

    // ********** Menu **********

    // Under Settings: which limit the menu shows, chosen automatically by default
    private buildShownLimitItem(view: UsageView, settings: Settings): MenuItemConstructorOptions {
        let choices: MenuItemConstructorOptions[] = [{
            label: "Automatic",
            type: "radio",
            checked: settings.menuLimitKey == null,
            click: () => this.changeSettings({ menuLimitKey: null })
        }];

        for (let i = 0; i < view.limits.length; i++) {
            let limit: LimitView = view.limits[i]!;

            choices.push({
                label: `${limit.label} limit`,
                type: "radio",
                checked: settings.menuLimitKey == limit.key,
                click: () => this.changeSettings({ menuLimitKey: limit.key })
            });
        }

        return { label: "Limit shown here", submenu: choices };
    }

    public refresh(): void {
        let view: UsageView = this.core.getView();
        let settings: Settings = this.core.getSettings();
        let template: MenuItemConstructorOptions[] = [
            ...this.buildUpdateItems(),
            ...this.buildUsageItems(view, settings),
            { type: "separator" },
            ...this.buildToggleItems(MAIN_TOGGLES, settings),
            this.buildPauseItem(settings),
            {
                label: "Settings",
                submenu: [
                    { label: "All settings…", click: () => this.actions.onOpenSettings() },
                    { label: "Run setup again…", click: () => this.actions.onRunSetup() },
                    { type: "separator" },
                    this.buildShownLimitItem(view, settings),
                    { type: "separator" },
                    ...this.buildToggleItems(SETTINGS_TOGGLES, settings)
                ]
            },
            this.buildCheckItem(),
            { type: "separator" },
            ...this.buildAccountItems(view, settings),
            { type: "separator" },
            { label: "Exit", role: "quit" }
        ];

        let settingsItem: MenuItemConstructorOptions | undefined = template.find((item) => item.label == "Settings");

        // Kept rather than attached, so a right click can choose where it opens, with room for Settings beside it
        this.menu = Menu.buildFromTemplate(template);
        this.menuRoom = estimateMenuWidth(template)
            + estimateMenuWidth((settingsItem?.submenu ?? []) as MenuItemConstructorOptions[]);
        this.tray.setToolTip(this.getTooltip(view));
    }
}
