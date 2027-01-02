import { showTheme } from "./theme.ts";

// The Notifications window's page: quick switches for notifications, and pausing them

type LevelSlot = {
    level: number;
    isEnabled: boolean;
};

type NotificationsData = {
    isTrayToastEnabled: boolean;
    toastSlots: LevelSlot[];
    isPaceAlertEnabled: boolean;
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
    pauseText: string | null;
    theme: string;
};

type Bridge = {
    get: () => Promise<NotificationsData | null>;
    update: (changes: Record<string, unknown>) => Promise<NotificationsData | null>;
    pause: (length: string | null) => Promise<NotificationsData | null>;
    openSettings: () => Promise<void>;
    ready: (height: number) => Promise<void>;
    onChanged: (listener: (data: NotificationsData) => void) => void;
};

// The same times Settings starts quiet hours with
const DEFAULT_QUIET_START = "23:00";
const DEFAULT_QUIET_END = "08:00";

let bridge: Bridge = (window as unknown as { mcuNotifications: Bridge }).mcuNotifications;
let current: NotificationsData | null = null;
let shownTheme: string | null = null;

function getElement<T extends HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

// "23:00" becomes "11:00 pm"
function formatClock(time: string): string {
    let parts: string[] = time.split(":");
    let date: Date = new Date(2000, 0, 1, Number(parts[0]), Number(parts[1]));

    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).toLowerCase();
}

// ********** Filling **********

function buildLevel(slot: LevelSlot, index: number): HTMLLabelElement {
    let label: HTMLLabelElement = document.createElement("label");
    let input: HTMLInputElement = document.createElement("input");
    let text: HTMLSpanElement = document.createElement("span");

    label.className = "check-row";
    input.type = "checkbox";
    input.checked = slot.isEnabled;
    input.addEventListener("change", () => onLevelChange(index, input.checked));
    text.className = "row-label";
    text.textContent = `${slot.level}%`;
    label.append(input, text);
    return label;
}

function fillQuietHours(data: NotificationsData): void {
    let isOn: boolean = data.quietHoursStart != null && data.quietHoursEnd != null;
    let label: string = "Quiet hours";

    if (isOn) {
        label = `Quiet hours, ${formatClock(data.quietHoursStart!)} to ${formatClock(data.quietHoursEnd!)}`;
    }

    getElement<HTMLInputElement>("quietEnabled").checked = isOn;
    getElement("quietLabel").textContent = label;
}

function fillPause(data: NotificationsData): void {
    let isPaused: boolean = data.pauseText != null && data.isTrayToastEnabled;
    let buttons: HTMLButtonElement[] = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-pause]"));
    let status: string = data.pauseText ?? "Notifications are currently on.";

    if (!data.isTrayToastEnabled) {
        status = "Notifications are currently off.";
    }

    getElement("pauseSection").classList.toggle("is-off", !data.isTrayToastEnabled);

    for (let i = 0; i < buttons.length; i++) {
        buttons[i]!.disabled = !data.isTrayToastEnabled;
    }

    getElement("pauseStatus").textContent = status;
    getElement("pauseButtons").hidden = isPaused;
    getElement("resumeButton").hidden = !isPaused;
}

function fill(data: NotificationsData): void {
    let levels: HTMLLabelElement[] = data.toastSlots.map((slot, index) => buildLevel(slot, index));

    current = data;
    getElement<HTMLInputElement>("toastsEnabled").checked = data.isTrayToastEnabled;
    getElement("levelList").replaceChildren(...levels);
    getElement<HTMLFieldSetElement>("levelGroup").disabled = !data.isTrayToastEnabled;
    getElement<HTMLInputElement>("paceEnabled").checked = data.isPaceAlertEnabled;
    fillQuietHours(data);
    fillPause(data);

    if (data.theme != shownTheme) {
        showTheme(data.theme, shownTheme != null);
        shownTheme = data.theme;
    }
}

// ********** Saving **********

async function save(changes: Record<string, unknown>): Promise<void> {
    let saved: NotificationsData | null = await bridge.update(changes);

    if (saved != null) {
        fill(saved);
    }
}

function onLevelChange(index: number, isEnabled: boolean): void {
    if (current != null) {
        let slots: LevelSlot[] = current.toastSlots.map((slot) => ({ level: slot.level, isEnabled: slot.isEnabled }));

        slots[index]!.isEnabled = isEnabled;
        save({ toastSlots: slots });
    }
}

function onQuietChange(isOn: boolean): void {
    let start: string | null = null;
    let end: string | null = null;

    if (isOn) {
        start = DEFAULT_QUIET_START;
        end = DEFAULT_QUIET_END;
    }

    save({ quietHoursStart: start, quietHoursEnd: end });
}

async function pause(length: string | null): Promise<void> {
    let saved: NotificationsData | null = await bridge.pause(length);

    if (saved != null) {
        fill(saved);
    }
}

// ********** Lifecycle **********

function attachListeners(): void {
    let pauseButtons: HTMLButtonElement[] = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-pause]"));

    getElement<HTMLInputElement>("toastsEnabled").addEventListener("change", (event) => {
        save({ isTrayToastEnabled: (event.target as HTMLInputElement).checked });
    });
    getElement<HTMLInputElement>("paceEnabled").addEventListener("change", (event) => {
        save({ isPaceAlertEnabled: (event.target as HTMLInputElement).checked });
    });
    getElement<HTMLInputElement>("quietEnabled").addEventListener("change", (event) => {
        onQuietChange((event.target as HTMLInputElement).checked);
    });

    for (let i = 0; i < pauseButtons.length; i++) {
        let button: HTMLButtonElement = pauseButtons[i]!;

        button.addEventListener("click", () => {
            pause(button.dataset.pause ?? null);
        });
    }

    getElement("resumeButton").addEventListener("click", () => {
        pause(null);
    });
    getElement("openSettings").addEventListener("click", () => {
        bridge.openSettings();
    });
}

async function start(): Promise<void> {
    attachListeners();
    bridge.onChanged((data) => fill(data));

    let data: NotificationsData | null = await bridge.get();

    if (data != null) {
        fill(data);
    }

    // Filled in, so this is its full height: the window opens to fit it, and grows when there's more to show
    new ResizeObserver(() => bridge.ready(document.body.getBoundingClientRect().height)).observe(document.body);
}

start();
