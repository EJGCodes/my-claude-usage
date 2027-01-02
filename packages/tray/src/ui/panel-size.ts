// The Panel size section in Settings: ready-made sizes, sizes the user saved, and putting it all back to normal. The
// size itself and its limits are ordinary number controls, built by settings.ts

type Settings = Record<string, unknown>;

type Save = (changes: Settings) => Promise<void>;

type Preset = {
    name: string;
    percent: number;
};

// The panel's normal width in pixels, 100%; the other widths are stored in pixels too
const DEFAULT_WIDTH = 340;
const SMALLEST_WIDTH = 272;
const LARGEST_WIDTH = 680;
const MAX_SAVED = 6;

const PRESETS: Preset[] = [
    { name: "Small", percent: 85 },
    { name: "Default", percent: 100 },
    { name: "Large", percent: 125 },
    { name: "Extra large", percent: 150 }
];

function getElement<T extends HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

function toPercent(width: number): number {
    return Math.round((width / DEFAULT_WIDTH) * 100);
}

function toWidth(percent: number): number {
    return Math.round((percent / 100) * DEFAULT_WIDTH);
}

function getSaved(settings: Settings): number[] {
    let saved: number[] = [];

    if (Array.isArray(settings.panelPresets)) {
        saved = settings.panelPresets as number[];
    }

    return saved;
}

// ********** Buttons **********

// Pressed when it's the size in use; off when it's outside the limits set below it
function buildSizeButton(label: string, width: number, settings: Settings, save: Save): HTMLButtonElement {
    let button: HTMLButtonElement = document.createElement("button");
    let isInUse: boolean = toPercent(Number(settings.panelWidth)) == toPercent(width);

    button.type = "button";
    button.className = "text-button size-button";
    button.textContent = label;
    button.disabled = width < Number(settings.panelMinWidth) || width > Number(settings.panelMaxWidth);
    button.setAttribute("aria-pressed", String(isInUse));
    button.addEventListener("click", () => {
        save({ panelWidth: width });
    });
    return button;
}

function buildSavedSize(width: number, settings: Settings, save: Save): HTMLLIElement {
    let item: HTMLLIElement = document.createElement("li");
    let remove: HTMLButtonElement = document.createElement("button");
    let icon: HTMLSpanElement = document.createElement("span");
    let label: string = `${toPercent(width)}%`;

    item.className = "saved-size";
    icon.className = "icon icon-close";
    icon.setAttribute("aria-hidden", "true");
    remove.type = "button";
    remove.className = "icon-button quiet-button";
    remove.title = `Remove ${label}`;
    remove.setAttribute("aria-label", `Remove ${label}`);
    remove.append(icon);
    remove.addEventListener("click", () => {
        save({ panelPresets: getSaved(settings).filter((saved) => saved != width) });
        getElement("saveSize").focus();
    });
    item.append(buildSizeButton(label, width, settings, save), remove);
    return item;
}

// ********** Filling **********

// Saving a size makes sense only when it isn't already one of the buttons, and there's room for it
function fillSaveButton(settings: Settings, saved: number[]): void {
    let percent: number = toPercent(Number(settings.panelWidth));
    let isReadyMade: boolean = PRESETS.some((preset) => preset.percent == percent);
    let isSaved: boolean = saved.some((width) => toPercent(width) == percent);
    let hint: string = "Keeps the panel's size now as a button here, so you can switch back to it.";

    if (isReadyMade || isSaved) {
        hint = `${percent}% already has a button. Change the size first to save another one.`;
    }
    else if (saved.length >= MAX_SAVED) {
        hint = `You can keep ${MAX_SAVED} sizes. Remove one to save another.`;
    }

    getElement<HTMLButtonElement>("saveSize").disabled = isReadyMade || isSaved || saved.length >= MAX_SAVED;
    getElement<HTMLButtonElement>("saveSize").textContent = `Save ${percent}% as a preset`;
    getElement("saveSizeHint").textContent = hint;
}

export function fillPanelSize(settings: Settings, save: Save): void {
    let saved: number[] = getSaved(settings);
    let ready: HTMLButtonElement[] = PRESETS.map((preset) => {
        return buildSizeButton(preset.name, toWidth(preset.percent), settings, save);
    });
    let own: HTMLLIElement[] = saved.map((width) => buildSavedSize(width, settings, save));

    // The buttons are built again on every change, so keyboard focus is put back on the same one
    let focused: number = Array.from(getElement("sizePresets").children).indexOf(document.activeElement!);

    getElement("sizePresets").replaceChildren(...ready);
    ready[focused]?.focus();
    getElement("savedSizes").replaceChildren(...own);
    getElement("savedSizes").hidden = saved.length == 0;
    fillSaveButton(settings, saved);
}

// ********** Lifecycle **********

export function attachPanelSize(getSettings: () => Settings, save: Save): void {
    getElement("saveSize").addEventListener("click", () => {
        let saved: number[] = [...getSaved(getSettings()), Number(getSettings().panelWidth)];

        save({ panelPresets: saved.sort((a, b) => a - b) });
    });

    // Saved sizes stay; everything else about the size goes back to how the app came
    getElement("resetSize").addEventListener("click", () => {
        save({
            panelWidth: DEFAULT_WIDTH,
            panelMinWidth: SMALLEST_WIDTH,
            panelMaxWidth: LARGEST_WIDTH,
            isPanelSizeLocked: false
        });
    });
}
