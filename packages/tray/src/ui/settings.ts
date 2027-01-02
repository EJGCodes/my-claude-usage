import { attachPanelSize, fillPanelSize } from "./panel-size.ts";
import { getIsMac, showTheme } from "./theme.ts";

// The settings page: builds the number controls, fills every control from the stored settings, and saves each
// change as it's made

type Settings = Record<string, unknown>;

type LevelSlot = {
    level: number;
    isEnabled: boolean;
};

type SettingsData = {
    settings: Settings;
    limits: { key: string; label: string }[];
    version: string;
};

type FileChanges = {
    claudeCode: string;
    desktop: string;
};

type SettingsBridge = {
    get: () => Promise<SettingsData | null>;
    update: (changes: Settings) => Promise<Settings | null>;
    setShortcut: (accelerator: string | null) => Promise<boolean>;
    clearHistory: () => Promise<boolean>;
    runSetup: () => Promise<void>;
    getFileChanges: () => Promise<FileChanges | null>;
    onChanged: (listener: (data: SettingsData) => void) => void;
};

type PanelBridge = {
    setTheme: (theme: string) => void;
};

// The text box and slider for one number, and where its value is stored. The stored value is the shown one times the
// scale, such as minutes kept as milliseconds
type NumberControl = {
    setting: string;
    slotIndex: number | null;
    minimum: number;
    maximum: number;
    scale: number;
    textInput: HTMLInputElement;
    rangeInput: HTMLInputElement;
    toggle: HTMLInputElement | null;
    error: HTMLParagraphElement;
};

const DEFAULT_MAXIMUM = 100;
const DEFAULT_QUIET_START = "23:00";
const DEFAULT_QUIET_END = "08:00";

let bridge: SettingsBridge = (window as unknown as { mcuSettings: SettingsBridge }).mcuSettings;
let panelBridge: PanelBridge = (window as unknown as { mcu: PanelBridge }).mcu;
let current: Settings = {};
let numberControls: NumberControl[] = [];
let controlCount: number = 0;
let shownTheme: string | null = null;

function getElement<T extends HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

function getSimpleInputs(): HTMLInputElement[] {
    return Array.from(document.querySelectorAll<HTMLInputElement>("input[data-setting]"));
}

async function save(changes: Settings): Promise<void> {
    let saved: Settings | null = await bridge.update(changes);

    if (saved != null) {
        current = saved;
    }
}

// ********** Building Number Controls **********

function createInput(type: string, className: string, name: string, minimum: number,
                     maximum: number): HTMLInputElement {
    let input: HTMLInputElement = document.createElement("input");

    input.type = type;
    input.className = className;
    input.min = String(minimum);
    input.max = String(maximum);
    input.step = "1";
    input.setAttribute("aria-label", name);
    return input;
}

// Slider, text box, and unit, with an error line under them
function buildNumberControl(holder: HTMLElement, setting: string, slotIndex: number | null): NumberControl {
    let name: string = holder.dataset.name ?? setting;
    let minimum: number = Number(holder.dataset.min ?? "1");
    let maximum: number = Number(holder.dataset.max ?? DEFAULT_MAXIMUM);
    let row: HTMLDivElement = document.createElement("div");
    let unit: HTMLSpanElement = document.createElement("span");
    let error: HTMLParagraphElement = document.createElement("p");
    let control: NumberControl = {
        setting: setting,
        slotIndex: slotIndex,
        minimum: minimum,
        maximum: maximum,
        scale: Number(holder.dataset.scale ?? "1"),
        textInput: createInput("number", "text-input", name, minimum, maximum),
        rangeInput: createInput("range", "range-input", `${name} slider`, minimum, maximum),
        toggle: null,
        error: error
    };

    controlCount += 1;
    error.id = `numberError${controlCount}`;
    error.className = "field-error";
    error.hidden = true;
    control.textInput.inputMode = "numeric";
    control.textInput.enterKeyHint = "done";
    control.textInput.setAttribute("aria-describedby", error.id);
    unit.className = "unit";
    unit.textContent = holder.dataset.unit ?? "%";
    row.className = "number-control";
    row.append(control.rangeInput, control.textInput, unit);

    // Level slots look like the other options: a checkbox and its label, with the slider under them
    if (slotIndex != null) {
        let block: HTMLDivElement = document.createElement("div");
        let label: HTMLLabelElement = document.createElement("label");
        let labelText: HTMLSpanElement = document.createElement("span");

        control.toggle = document.createElement("input");
        control.toggle.type = "checkbox";
        labelText.className = "row-label";
        labelText.textContent = holder.dataset.label ?? name;
        label.className = "check-row";
        label.append(control.toggle, labelText);
        row.classList.add("slot-control");
        block.className = "slot-block";
        block.append(label, row, error);
        holder.replaceWith(block);
    }
    else {
        holder.replaceWith(row, error);
    }

    return control;
}

function buildNumberControls(): void {
    let numberHolders: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>("[data-number]"));
    let slotHolders: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>("[data-slot]"));

    for (let i = 0; i < numberHolders.length; i++) {
        numberControls.push(buildNumberControl(numberHolders[i]!, numberHolders[i]!.dataset.number!, null));
    }

    for (let i = 0; i < slotHolders.length; i++) {
        let holder: HTMLElement = slotHolders[i]!;
        numberControls.push(buildNumberControl(holder, holder.dataset.slot!, Number(holder.dataset.index)));
    }
}

// ********** Filling the Controls **********

function getSlots(setting: string): LevelSlot[] {
    let slots: unknown = current[setting];
    let copies: LevelSlot[] = [];

    if (Array.isArray(slots)) {
        copies = slots.map((slot: LevelSlot) => ({ level: slot.level, isEnabled: slot.isEnabled }));
    }

    return copies;
}

function getControlValue(control: NumberControl): number | null {
    let value: number | null = null;

    if (control.slotIndex != null) {
        value = getSlots(control.setting)[control.slotIndex]?.level ?? null;
    }
    else if (typeof current[control.setting] === "number") {
        value = Math.round((current[control.setting] as number) / control.scale);
    }

    return value;
}

// The panel's size stays between its limits, and neither limit can pass the other
function setPanelLimits(control: NumberControl): void {
    let smallest: number = Math.round(Number(current.panelMinWidth) / control.scale);
    let largest: number = Math.round(Number(current.panelMaxWidth) / control.scale);

    if (control.setting == "panelWidth" || control.setting == "panelMaxWidth") {
        control.minimum = smallest;
    }

    if (control.setting == "panelWidth" || control.setting == "panelMinWidth") {
        control.maximum = largest;
    }

    control.rangeInput.min = String(control.minimum);
    control.rangeInput.max = String(control.maximum);
    control.textInput.min = String(control.minimum);
    control.textInput.max = String(control.maximum);
}

function fillNumberControl(control: NumberControl): void {
    let value: number | null = getControlValue(control);

    if (control.setting.startsWith("panel")) {
        setPanelLimits(control);
    }

    // A box the user is typing in keeps what they typed
    if (value != null && document.activeElement != control.textInput) {
        control.textInput.value = String(value);
        control.rangeInput.value = String(value);
    }

    if (control.toggle != null && control.slotIndex != null) {
        let isEnabled: boolean = getSlots(control.setting)[control.slotIndex]?.isEnabled === true;

        control.toggle.checked = isEnabled;
        control.textInput.disabled = !isEnabled;
        control.rangeInput.disabled = !isEnabled;
    }
}

function fillSimpleInput(input: HTMLInputElement, value: unknown): void {
    if (input.type == "checkbox") {
        input.checked = value === true;
    }
    else if (input.type == "radio") {
        input.checked = input.value == value;
    }
    else if (document.activeElement != input) {
        input.value = String(value ?? "");
    }
}

function fillLimitChoices(data: SettingsData): void {
    let select: HTMLSelectElement = getElement<HTMLSelectElement>("menuLimitKey");
    let options: HTMLOptionElement[] = [new Option("Automatic", "")];

    for (let i = 0; i < data.limits.length; i++) {
        options.push(new Option(data.limits[i]!.label, data.limits[i]!.key));
    }

    select.replaceChildren(...options);
    select.value = String(data.settings.menuLimitKey ?? "");
}

function fillQuietHours(): void {
    let isEnabled: boolean = current.quietHoursStart != null && current.quietHoursEnd != null;

    getElement<HTMLInputElement>("quietHoursEnabled").checked = isEnabled;
    getElement<HTMLInputElement>("quietHoursStart").disabled = !isEnabled;
    getElement<HTMLInputElement>("quietHoursEnd").disabled = !isEnabled;
}

function fill(data: SettingsData): void {
    let inputs: HTMLInputElement[] = getSimpleInputs();

    current = data.settings;

    for (let i = 0; i < inputs.length; i++) {
        fillSimpleInput(inputs[i]!, current[inputs[i]!.dataset.setting!]);
    }

    for (let i = 0; i < numberControls.length; i++) {
        fillNumberControl(numberControls[i]!);
    }

    fillLimitChoices(data);
    fillQuietHours();
    showSavedTheme(String(current.theme ?? "light"));
    fillHistoryRepair();
    fillShortcut();
    fillPanelSize(current, save);
    getElement("versionText").textContent = `Version: My Claude Usage ${data.version}`;
}

// ********** Copy Usage Shortcut **********

// Electron's names for keys a shortcut can end with: letters, digits, and F keys
function getShortcutKey(event: KeyboardEvent): string | null {
    let key: string | null = null;

    if (/^Key[A-Z]$/.test(event.code)) {
        key = event.code.slice(3);
    }
    else if (/^Digit[0-9]$/.test(event.code)) {
        key = event.code.slice(5);
    }
    else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(event.code)) {
        key = event.code;
    }

    return key;
}

// "Ctrl+Shift+U" from a key press; null until it has Ctrl or Alt and a key, since Shift alone would take a letter
function readShortcut(event: KeyboardEvent): string | null {
    let parts: string[] = [];
    let key: string | null = getShortcutKey(event);
    let shortcut: string | null = null;

    if (event.ctrlKey) {
        parts.push("Ctrl");
    }

    if (event.altKey) {
        parts.push("Alt");
    }

    if (event.shiftKey) {
        parts.push("Shift");
    }

    if (key != null && (event.ctrlKey || event.altKey)) {
        shortcut = [...parts, key].join("+");
    }

    return shortcut;
}

function showShortcutError(text: string | null): void {
    let error: HTMLElement = getElement("copyShortcutError");
    let input: HTMLInputElement = getElement<HTMLInputElement>("copyShortcut");

    error.textContent = text ?? "";
    error.hidden = text == null;
    input.setAttribute("aria-invalid", String(text != null));
}

function fillShortcut(): void {
    let shortcut: unknown = current.copyUsageShortcut;
    let hasShortcut: boolean = typeof shortcut === "string";

    getElement<HTMLInputElement>("copyShortcut").value = String(shortcut ?? "");
    getElement<HTMLButtonElement>("clearShortcut").disabled = !hasShortcut;
}

async function saveShortcut(shortcut: string | null): Promise<void> {
    if (await bridge.setShortcut(shortcut)) {
        current = { ...current, copyUsageShortcut: shortcut };
        showShortcutError(null);
    }
    else {
        showShortcutError("Another app already uses that shortcut. Try a different one.");
    }

    fillShortcut();
}

function onShortcutKey(event: KeyboardEvent): void {
    let shortcut: string | null = readShortcut(event);

    // Tab still moves on; every other key is read as part of the shortcut
    if (event.key != "Tab") {
        event.preventDefault();
    }

    if (shortcut != null) {
        saveShortcut(shortcut);
    }
}

// Says when a damaged history file was last repaired, until the history is cleared
function fillHistoryRepair(): void {
    let element: HTMLElement = getElement("historyRepaired");
    let repairedAt: unknown = current.historyRepairedAt;

    element.hidden = typeof repairedAt !== "number";

    if (typeof repairedAt === "number") {
        let day: string = new Date(repairedAt).toLocaleDateString("en-US", { month: "long", day: "numeric" });
        element.textContent = `The history file was damaged and repaired on ${day}. The old file is kept as a backup `
            + "in the app's data folder.";
    }
}

// ********** Saving Number Controls **********

function showError(control: NumberControl, message: string | null): void {
    control.error.textContent = message ?? "";
    control.error.hidden = message == null;
    control.textInput.setAttribute("aria-invalid", String(message != null));
}

function saveNumberValue(control: NumberControl, value: number): void {
    if (control.slotIndex != null) {
        let slots: LevelSlot[] = getSlots(control.setting);

        slots[control.slotIndex]!.level = value;
        save({ [control.setting]: slots });
    }
    else {
        save({ [control.setting]: Math.round(value * control.scale) });
    }
}

// The text box is checked when the user leaves it; an invalid number isn't saved, and the error says why
function onTextLeave(control: NumberControl): void {
    let value: number = Number(control.textInput.value.trim());
    let isValid: boolean = Number.isInteger(value) && value >= control.minimum && value <= control.maximum;

    if (isValid) {
        showError(control, null);
        control.rangeInput.value = String(value);

        // Leaving it as it was saves nothing, since a stored size can be finer than the whole number shown
        if (value != getControlValue(control)) {
            saveNumberValue(control, value);
        }
    }
    else {
        showError(control, `Use a whole number from ${control.minimum} to ${control.maximum}.`);
    }
}

// The slider updates the text box as it moves, and saves once it's let go
function attachNumberControl(control: NumberControl): void {
    control.textInput.addEventListener("blur", () => onTextLeave(control));
    control.textInput.addEventListener("keydown", (event) => {
        if (event.key == "Enter") {
            control.textInput.blur();
        }
    });
    control.rangeInput.addEventListener("input", () => {
        control.textInput.value = control.rangeInput.value;
        showError(control, null);
    });
    control.rangeInput.addEventListener("change", () => saveNumberValue(control, Number(control.rangeInput.value)));

    if (control.toggle != null) {
        control.toggle.addEventListener("change", () => {
            let slots: LevelSlot[] = getSlots(control.setting);

            slots[control.slotIndex!]!.isEnabled = control.toggle!.checked;
            control.textInput.disabled = !control.toggle!.checked;
            control.rangeInput.disabled = !control.toggle!.checked;
            save({ [control.setting]: slots });
        });
    }
}

// ********** Saving Other Controls **********

function onSimpleChange(input: HTMLInputElement): void {
    let setting: string = input.dataset.setting!;

    if (input.type == "checkbox") {
        save({ [setting]: input.checked });
    }
    else if (input.type == "radio" && input.checked) {
        save({ [setting]: input.value });
    }
    else if (input.type == "time" && input.value.length > 0) {
        save({ [setting]: input.value });
    }
}

function onQuietHoursToggle(isEnabled: boolean): void {
    let startInput: HTMLInputElement = getElement<HTMLInputElement>("quietHoursStart");
    let endInput: HTMLInputElement = getElement<HTMLInputElement>("quietHoursEnd");
    let start: string | null = null;
    let end: string | null = null;

    if (isEnabled) {
        start = startInput.value || DEFAULT_QUIET_START;
        end = endInput.value || DEFAULT_QUIET_END;
        startInput.value = start;
        endInput.value = end;
    }

    startInput.disabled = !isEnabled;
    endInput.disabled = !isEnabled;
    save({ quietHoursStart: start, quietHoursEnd: end });
}

async function onClearHistory(): Promise<void> {
    let button: HTMLButtonElement = getElement<HTMLButtonElement>("clearHistory");

    button.disabled = true;

    try {
        if (await bridge.clearHistory()) {
            getElement("clearHistoryResult").textContent = "Usage history cleared.";
        }
    }
    finally {
        button.disabled = false;
    }
}

// ********** File Changes **********

async function fillFileChanges(): Promise<void> {
    let changes: FileChanges | null = await bridge.getFileChanges();

    if (changes != null) {
        getElement("claudeCodeChanges").textContent = changes.claudeCode;
        getElement("desktopChanges").textContent = changes.desktop;
    }
}

// ********** Theme **********

// The button shows the mode it switches to
function applyTheme(theme: string, isFading: boolean): void {
    let button: HTMLElement = getElement("themeToggle");
    let icon: HTMLElement = getElement("themeIcon");

    shownTheme = theme;
    showTheme(theme, isFading);
    icon.className = "icon icon-moon";
    button.setAttribute("aria-label", "Switch to dark mode");

    if (theme == "dark") {
        icon.className = "icon icon-sun";
        button.setAttribute("aria-label", "Switch to light mode");
    }
}

// The theme only changes here when it was switched somewhere else; repeating it would cut this window's own fade short
function showSavedTheme(theme: string): void {
    if (theme != shownTheme) {
        applyTheme(theme, false);
    }
}

function toggleTheme(): void {
    let next: string = "dark";

    if (current.theme == "dark") {
        next = "light";
    }

    applyTheme(next, true);
    panelBridge.setTheme(next);
    current.theme = next;
}

// ********** Lifecycle **********

function attachListeners(): void {
    getElement("macIconSection").hidden = !getIsMac();
    attachPanelSize(() => current, save);
    let inputs: HTMLInputElement[] = getSimpleInputs();

    for (let i = 0; i < inputs.length; i++) {
        let input: HTMLInputElement = inputs[i]!;
        input.addEventListener("change", () => onSimpleChange(input));
    }

    for (let i = 0; i < numberControls.length; i++) {
        attachNumberControl(numberControls[i]!);
    }

    getElement<HTMLSelectElement>("menuLimitKey").addEventListener("change", (event) => {
        save({ menuLimitKey: (event.target as HTMLSelectElement).value || null });
    });
    getElement<HTMLInputElement>("quietHoursEnabled").addEventListener("change", (event) => {
        onQuietHoursToggle((event.target as HTMLInputElement).checked);
    });
    getElement("clearHistory").addEventListener("click", () => onClearHistory());
    getElement("runSetup").addEventListener("click", () => bridge.runSetup());
    getElement<HTMLInputElement>("copyShortcut").addEventListener("keydown", (event) => onShortcutKey(event));
    getElement("clearShortcut").addEventListener("click", () => {
        saveShortcut(null);
    });
    getElement("themeToggle").addEventListener("click", () => toggleTheme());
}

async function start(): Promise<void> {
    buildNumberControls();
    attachListeners();
    bridge.onChanged((data) => fill(data));

    let data: SettingsData | null = await bridge.get();

    if (data != null) {
        fill(data);
    }

    await fillFileChanges();

    // Always open at the top, whatever was scrolled last time
    window.scrollTo(0, 0);
}

start();
