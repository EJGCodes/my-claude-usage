import { showTheme } from "./theme.ts";

// The usage panel's page: draws each limit with a bar, and asks the app to fit the window to the content

type PanelLimit = {
    title: string;
    percent: number;
    details: string;
    pace: string | null;
    usedBy: string | null;
};

type PanelData = {
    limits: PanelLimit[];
    lastCheck: string | null;
    isStale: boolean;
    loginHelp: string | null;
    theme: string;
};

type Bridge = {
    onPanel: (listener: (data: PanelData) => void) => void;
    ready: () => void;
    hide: () => void;
    openSettings: () => void;
    setHeight: (height: number) => void;
    setTheme: (theme: string) => void;
};

let bridge: Bridge = (window as unknown as { mcu: Bridge }).mcu;
let currentTheme: string = "light";

function getElement(id: string): HTMLElement {
    return document.getElementById(id)!;
}

// ********** Limits **********

// A smaller line under the limit, when there's something to say
function appendNote(item: HTMLLIElement, text: string | null): void {
    if (text != null) {
        let note: HTMLParagraphElement = document.createElement("p");

        note.className = "limit-note muted-text";
        note.textContent = text;
        item.append(note);
    }
}

function buildLimitItem(limit: PanelLimit): HTMLLIElement {
    let item: HTMLLIElement = document.createElement("li");
    let title: HTMLParagraphElement = document.createElement("p");
    let bar: HTMLDivElement = document.createElement("div");
    let fill: HTMLDivElement = document.createElement("div");
    let details: HTMLParagraphElement = document.createElement("p");
    let percent: number = Math.min(Math.max(limit.percent, 0), 100);

    title.className = "limit-title";
    title.textContent = limit.title;
    bar.className = "limit-bar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", limit.title);
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", String(Math.round(percent)));
    fill.className = "limit-fill";
    fill.style.transform = `scaleX(${percent / 100})`;
    details.className = "limit-details";
    details.textContent = limit.details;

    bar.append(fill);
    item.append(title, bar, details);
    appendNote(item, limit.usedBy);
    appendNote(item, limit.pace);

    return item;
}

function renderLimits(data: PanelData): void {
    let list: HTMLElement = getElement("limitList");
    let items: HTMLLIElement[] = [];

    for (let i = 0; i < data.limits.length; i++) {
        items.push(buildLimitItem(data.limits[i]!));
    }

    list.replaceChildren(...items);
    getElement("emptyNote").hidden = data.limits.length > 0;
}

function renderLastCheck(data: PanelData): void {
    let text: string = "";

    if (data.lastCheck != null && data.isStale) {
        text = `Last checked at ${data.lastCheck}. The numbers may be higher now.`;
    }
    else if (data.lastCheck != null) {
        text = `Last checked at ${data.lastCheck}`;
    }

    getElement("lastCheck").textContent = text;
    getElement("loginHelp").textContent = data.loginHelp ?? "";
    getElement("loginHelp").hidden = data.loginHelp == null;
}

// ********** Theme **********

// The button shows the mode it switches to
function applyTheme(theme: string, isFading: boolean): void {
    let isDark: boolean = theme == "dark";
    let button: HTMLElement = getElement("themeToggle");
    let icon: HTMLElement = getElement("themeIcon");
    let label: string = "Switch to dark mode";

    currentTheme = theme;
    showTheme(theme, isFading);
    icon.className = "icon icon-moon";

    if (isDark) {
        icon.className = "icon icon-sun";
        label = "Switch to light mode";
    }

    // The tooltip and the screen-reader label say the same thing
    button.setAttribute("aria-label", label);
    button.title = label;
}

function toggleTheme(): void {
    let next: string = "dark";

    if (currentTheme == "dark") {
        next = "light";
    }

    applyTheme(next, true);
    bridge.setTheme(next);
}

// ********** Lifecycle **********

function fitWindow(): void {
    bridge.setHeight(document.documentElement.scrollHeight);
}

function render(data: PanelData): void {
    // Repeating the theme that's already showing would cut the user's own fade short
    if (data.theme != currentTheme) {
        applyTheme(data.theme, false);
    }

    renderLimits(data);
    renderLastCheck(data);
    requestAnimationFrame(() => fitWindow());
}

document.addEventListener("keydown", (event) => {
    if (event.key == "Escape") {
        bridge.hide();
    }
});

getElement("closeButton").addEventListener("click", () => bridge.hide());
getElement("settingsButton").addEventListener("click", () => bridge.openSettings());
getElement("themeToggle").addEventListener("click", () => toggleTheme());
bridge.onPanel((data) => render(data));
bridge.ready();
