// The usage panel's page: draws each limit with a bar, and asks the app to fit the window to the content

type PanelLimit = {
    title: string;
    percent: number;
    details: string;
    pace: string | null;
};

type PanelData = {
    limits: PanelLimit[];
    lastCheck: string | null;
    isStale: boolean;
    theme: string;
};

type Bridge = {
    onPanel: (listener: (data: PanelData) => void) => void;
    ready: () => void;
    hide: () => void;
    setHeight: (height: number) => void;
    setTheme: (theme: string) => void;
};

let bridge: Bridge = (window as unknown as { mcu: Bridge }).mcu;
let currentTheme: string = "light";

function getElement(id: string): HTMLElement {
    return document.getElementById(id)!;
}

// ********** Limits **********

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

    if (limit.pace != null) {
        let pace: HTMLParagraphElement = document.createElement("p");
        pace.className = "limit-pace muted-text";
        pace.textContent = limit.pace;
        item.append(pace);
    }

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
}

// ********** Theme **********

// The button shows the mode it switches to
function applyTheme(theme: string): void {
    let isDark: boolean = theme == "dark";
    let button: HTMLElement = getElement("themeToggle");
    let icon: HTMLElement = getElement("themeIcon");

    currentTheme = theme;
    document.documentElement.className = `theme-${theme}`;
    icon.className = "icon icon-moon";
    button.setAttribute("aria-label", "Switch to dark mode");

    if (isDark) {
        icon.className = "icon icon-sun";
        button.setAttribute("aria-label", "Switch to light mode");
    }
}

function toggleTheme(): void {
    let next: string = "dark";

    if (currentTheme == "dark") {
        next = "light";
    }

    applyTheme(next);
    bridge.setTheme(next);
}

// ********** Closing **********

// A short pause before closing, so brushing past the edge doesn't hide the panel
const LEAVE_DELAY = 400;

let leaveTimer: number | null = null;

function cancelLeave(): void {
    if (leaveTimer != null) {
        window.clearTimeout(leaveTimer);
        leaveTimer = null;
    }
}

function startLeave(): void {
    cancelLeave();
    leaveTimer = window.setTimeout(() => bridge.hide(), LEAVE_DELAY);
}

// ********** Lifecycle **********

function fitWindow(): void {
    bridge.setHeight(document.documentElement.scrollHeight);
}

function render(data: PanelData): void {
    applyTheme(data.theme);
    renderLimits(data);
    renderLastCheck(data);
    requestAnimationFrame(() => fitWindow());
}

document.addEventListener("keydown", (event) => {
    if (event.key == "Escape") {
        bridge.hide();
    }
});

document.documentElement.addEventListener("mouseleave", () => startLeave());
document.documentElement.addEventListener("mouseenter", () => cancelLeave());
getElement("closeButton").addEventListener("click", () => bridge.hide());
getElement("themeToggle").addEventListener("click", () => toggleTheme());
bridge.onPanel((data) => render(data));
bridge.ready();
