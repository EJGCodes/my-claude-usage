import { showTheme } from "./theme.ts";

// The setup page: one step at a time, with progress, Back, and Next. Settings save as they change; file changes
// happen only when the user selects "Apply and continue"

type Settings = Record<string, unknown>;

type LevelSlot = {
    level: number;
    isEnabled: boolean;
};

type LoginState = {
    isFound: boolean;
    email: string | null;
    plan: string | null;
};

type ClaudeCodeState = {
    isReadable: boolean;
    isInstalled: boolean;
    hasOtherStatusLine: boolean;
    changes: string;
};

type DesktopState = {
    isReadable: boolean;
    isInstalled: boolean;
    isCurrent: boolean;
};

// The CLI entry and the mod report the same things
type CliState = {
    isAvailable: boolean;
    isInstalled: boolean;
    isCurrent: boolean;
};

type SetupState = {
    login: LoginState;
    isWebSignedIn: boolean;
    claudeCode: ClaudeCodeState;
    desktop: DesktopState;
    cli: CliState;
    mod: CliState;
    contextMod: CliState;
    settings: Settings;
};

type SetupBridge = {
    getState: () => Promise<SetupState | null>;
    signInInBrowser: () => Promise<boolean | null>;
    signInHere: () => Promise<string | null>;
    apply: (choices: Record<string, unknown>) => Promise<SetupState | null>;
    updateSettings: (changes: Settings) => Promise<Settings | null>;
    finish: () => Promise<boolean | null>;
};

const STEP_COUNT = 6;
const CONNECT_STEP = 2;
const WHERE_STEP = 3;
const LOGIN_CHECK_INTERVAL = 3000;
const DEFAULT_QUIET_START = "23:00";
const DEFAULT_QUIET_END = "08:00";

let bridge: SetupBridge = (window as unknown as { mcuSetup: SetupBridge }).mcuSetup;
let step: number = 1;
let state: SetupState | null = null;
let settings: Settings = {};
let loginTimer: number | null = null;
let hasChosenIntegrations: boolean = false;

function getElement<T extends HTMLElement>(id: string): T {
    return document.getElementById(id) as T;
}

function setText(id: string, text: string): void {
    getElement(id).textContent = text;
}

function showNotice(id: string, text: string | null): void {
    let element: HTMLElement = getElement(id);

    element.textContent = text ?? "";
    element.hidden = text == null;
}

async function saveSettings(changes: Settings): Promise<void> {
    let saved: Settings | null = await bridge.updateSettings(changes);

    if (saved != null) {
        settings = saved;
    }
}

// ********** Connect **********

function formatPlan(plan: string | null): string {
    let text: string = "";

    if (plan != null && plan.length > 0) {
        text = ` (${plan.charAt(0).toUpperCase()}${plan.slice(1)})`;
    }

    return text;
}

function renderConnect(): void {
    let login: LoginState = state!.login;

    getElement("loginFound").hidden = !login.isFound;
    getElement("loginMissing").hidden = login.isFound;
    getElement("backupSignIn").hidden = !login.isFound || state!.isWebSignedIn;
    getElement("webSignedIn").hidden = !state!.isWebSignedIn;

    if (login.isFound) {
        let who: string = login.email ?? "your account";
        setText("loginFound", `Connected through Claude Code as ${who}${formatPlan(login.plan)}.`);
    }
}

async function refreshState(): Promise<void> {
    let fresh: SetupState | null = await bridge.getState();

    if (fresh != null) {
        state = fresh;
        settings = fresh.settings;
        renderConnect();
        renderWhere();
        fillSettings();
    }
}

// While the Connect step is open, a sign-in made in the browser or a console shows up within a few seconds
function watchLogin(isWatching: boolean): void {
    if (loginTimer != null) {
        window.clearInterval(loginTimer);
        loginTimer = null;
    }

    if (isWatching) {
        loginTimer = window.setInterval(() => refreshState(), LOGIN_CHECK_INTERVAL);
    }
}

async function onSignInBrowser(): Promise<void> {
    let isStarted: boolean | null = await bridge.signInInBrowser();

    if (isStarted === true) {
        showNotice("signInMessage", "Finish signing in in your browser. This page updates when you're done.");
    }
    else {
        showNotice("signInMessage", "Claude Code isn't installed, so its install page opened in your browser. "
            + "Install it, then choose “Sign in with Google or Apple” again.");
    }
}

async function onSignInHere(): Promise<void> {
    let result: string | null = await bridge.signInHere();

    if (result == "providerBlocked") {
        showNotice("signInMessage", "Google and Apple don't allow signing in inside an app's window. Choose “Sign "
            + "in with Google or Apple” instead, which uses your browser.");
    }
    else if (result == "signedIn") {
        showNotice("signInMessage", null);
    }

    await refreshState();
}

// ********** Where Claude Sees Usage **********

function describeStatus(isInstalled: boolean, isCurrent: boolean, isReadable: boolean,
                        unreadableText: string): string {
    let text: string = "";

    if (!isReadable) {
        text = unreadableText;
    }
    else if (!isInstalled && settings.setupCompletedAt != null) {
        // Worth saying only to someone who has been through setup before; the first time, nothing is set up
        text = "Not set up yet.";
    }
    else if (isInstalled && isCurrent) {
        text = "Already set up.";
    }
    else if (isInstalled) {
        text = "Set up for another copy of My Claude Usage. Applying switches it to this one.";
    }

    return text;
}

function renderWhere(): void {
    let claudeCode: ClaudeCodeState = state!.claudeCode;
    let desktop: DesktopState = state!.desktop;
    let cli: CliState = state!.cli;
    let claudeCodeBox: HTMLInputElement = getElement<HTMLInputElement>("claudeCodeWanted");
    let desktopBox: HTMLInputElement = getElement<HTMLInputElement>("desktopWanted");
    let cliBox: HTMLInputElement = getElement<HTMLInputElement>("cliWanted");
    let mod: CliState = state!.mod;
    let modBox: HTMLInputElement = getElement<HTMLInputElement>("modWanted");
    let contextMod: CliState = state!.contextMod;
    let contextModBox: HTMLInputElement = getElement<HTMLInputElement>("contextModWanted");
    let isClaudeCodeCurrent: boolean = claudeCode.changes == "";
    let claudeCodeStatus: string = describeStatus(claudeCode.isInstalled, isClaudeCodeCurrent, claudeCode.isReadable,
                                                  "Claude Code's settings.json isn't valid JSON, so it's left alone.");

    if (claudeCode.hasOtherStatusLine) {
        claudeCodeStatus = `${claudeCodeStatus} Your current status line stays; you can switch to ours in Settings.`
            .trim();
    }

    // First time through, everything starts on; after that the boxes keep what the user chose
    if (!hasChosenIntegrations) {
        claudeCodeBox.checked = claudeCode.isReadable;
        desktopBox.checked = desktop.isReadable;
        cliBox.checked = cli.isAvailable;
        modBox.checked = mod.isAvailable;

        // The context panel starts off, unless it's already set up
        contextModBox.checked = contextMod.isAvailable && contextMod.isInstalled;
    }

    claudeCodeBox.disabled = !claudeCode.isReadable;
    desktopBox.disabled = !desktop.isReadable;
    cliBox.disabled = !cli.isAvailable;
    modBox.disabled = !mod.isAvailable;
    contextModBox.disabled = !contextMod.isAvailable;
    setText("claudeCodeStatus", claudeCodeStatus);
    setText("desktopStatus", describeStatus(desktop.isInstalled, desktop.isCurrent, desktop.isReadable,
                                            "Claude Desktop's config isn't valid JSON, so it's left alone."));
    setText("contextModStatus", describeStatus(contextMod.isInstalled, contextMod.isCurrent, contextMod.isAvailable,
                                               "The claude command isn't installed, so this is skipped."));
    setText("modStatus", describeStatus(mod.isInstalled, mod.isCurrent, mod.isAvailable,
                                        "The claude command isn't installed, so this is skipped."));
    setText("cliStatus", describeStatus(cli.isInstalled, cli.isCurrent, cli.isAvailable,
                                        "The claude command isn't installed, so this is skipped."));
}

async function applyIntegrations(): Promise<boolean> {
    let applied: SetupState | null = await bridge.apply({
        isClaudeCodeWanted: getElement<HTMLInputElement>("claudeCodeWanted").checked,
        isDesktopWanted: getElement<HTMLInputElement>("desktopWanted").checked,
        isCliWanted: getElement<HTMLInputElement>("cliWanted").checked,
        isModWanted: getElement<HTMLInputElement>("modWanted").checked,
        isContextModWanted: getElement<HTMLInputElement>("contextModWanted").checked
    });

    if (applied != null) {
        state = applied;
        renderWhere();
        showNotice("applyMessage", null);
    }
    else {
        showNotice("applyMessage", "Those changes couldn't be made. Check that the files aren't open elsewhere, "
            + "then try again.");
    }

    return applied != null;
}

// ********** Alerts and Startup **********

function getHeadsUpSlots(isEnabled: boolean): LevelSlot[] {
    let slots: LevelSlot[] = (settings.headsUpSlots as LevelSlot[] | undefined) ?? [];

    return slots.map((slot) => ({ level: slot.level, isEnabled: isEnabled }));
}

function fillSettings(): void {
    let inputs: HTMLInputElement[] = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-setting]"));
    let slots: LevelSlot[] = (settings.headsUpSlots as LevelSlot[] | undefined) ?? [];
    let isQuietEnabled: boolean = settings.quietHoursStart != null && settings.quietHoursEnd != null;

    for (let i = 0; i < inputs.length; i++) {
        let input: HTMLInputElement = inputs[i]!;
        let value: unknown = settings[input.dataset.setting!];

        if (input.type == "checkbox") {
            input.checked = value === true;
        }
        else if (document.activeElement != input) {
            input.value = String(value ?? "");
        }
    }

    getElement<HTMLInputElement>("headsUpWanted").checked = slots.some((slot) => slot.isEnabled);
    getElement<HTMLInputElement>("quietHoursEnabled").checked = isQuietEnabled;
    getElement<HTMLInputElement>("quietHoursStart").disabled = !isQuietEnabled;
    getElement<HTMLInputElement>("quietHoursEnd").disabled = !isQuietEnabled;

    if (document.activeElement != getElement("quickNoteSize")) {
        getElement<HTMLInputElement>("quickNoteSize").value = String(settings.quickNoteSize ?? 20);
        getElement<HTMLInputElement>("quickNoteRange").value = String(settings.quickNoteSize ?? 20);
    }
}

function onQuickNoteText(): void {
    let input: HTMLInputElement = getElement<HTMLInputElement>("quickNoteSize");
    let value: number = Number(input.value.trim());
    let isValid: boolean = Number.isInteger(value) && value >= 1 && value <= 100;

    input.setAttribute("aria-invalid", String(!isValid));
    showNotice("quickNoteError", null);

    if (isValid) {
        getElement<HTMLInputElement>("quickNoteRange").value = String(value);
        saveSettings({ quickNoteSize: value });
    }
    else {
        showNotice("quickNoteError", "Use a whole number from 1 to 100.");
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
    saveSettings({ quietHoursStart: start, quietHoursEnd: end });
}

// ********** Steps **********

function showStep(next: number): void {
    let sections: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>(".setup-step"));
    let bar: HTMLElement = document.querySelector<HTMLElement>(".step-bar")!;

    step = next;

    for (let i = 0; i < sections.length; i++) {
        sections[i]!.hidden = Number(sections[i]!.dataset.step) != step;
    }

    setText("stepCount", `Step ${step} of ${STEP_COUNT}`);
    bar.setAttribute("aria-valuenow", String(step));
    getElement("stepFill").style.transform = `scaleX(${step / STEP_COUNT})`;
    getElement("backButton").hidden = step == 1;
    setText("nextButton", "Next");

    if (step == WHERE_STEP) {
        setText("nextButton", "Apply and continue");
    }
    else if (step == STEP_COUNT) {
        setText("nextButton", "Finish");
    }

    watchLogin(step == CONNECT_STEP);
    window.scrollTo(0, 0);
}

// The new step's title takes focus, so screen readers announce it
function moveToStep(next: number): void {
    showStep(next);
    document.querySelector<HTMLElement>(`.setup-step[data-step="${step}"] .step-title`)?.focus();
}

async function onNext(): Promise<void> {
    let button: HTMLButtonElement = getElement<HTMLButtonElement>("nextButton");

    button.disabled = true;

    try {
        if (step == WHERE_STEP && await applyIntegrations()) {
            moveToStep(step + 1);
        }
        else if (step == STEP_COUNT) {
            await bridge.finish();
        }
        else if (step != WHERE_STEP) {
            moveToStep(step + 1);
        }
    }
    finally {
        button.disabled = false;
    }
}

// ********** Lifecycle **********

function attachListeners(): void {
    let inputs: HTMLInputElement[] = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-setting]"));

    for (let i = 0; i < inputs.length; i++) {
        let input: HTMLInputElement = inputs[i]!;

        input.addEventListener("change", () => {
            if (input.type == "checkbox") {
                saveSettings({ [input.dataset.setting!]: input.checked });
            }
            else if (input.value.length > 0) {
                saveSettings({ [input.dataset.setting!]: input.value });
            }
        });
    }

    let integrationBoxes: string[] = [
        "claudeCodeWanted",
        "desktopWanted",
        "cliWanted",
        "modWanted",
        "contextModWanted"
    ];

    for (let i = 0; i < integrationBoxes.length; i++) {
        getElement(integrationBoxes[i]!).addEventListener("change", () => {
            hasChosenIntegrations = true;
        });
    }

    getElement<HTMLInputElement>("headsUpWanted").addEventListener("change", (event) => {
        saveSettings({ headsUpSlots: getHeadsUpSlots((event.target as HTMLInputElement).checked) });
    });
    getElement<HTMLInputElement>("quietHoursEnabled").addEventListener("change", (event) => {
        onQuietHoursToggle((event.target as HTMLInputElement).checked);
    });
    getElement("quickNoteSize").addEventListener("blur", () => onQuickNoteText());
    getElement<HTMLInputElement>("quickNoteRange").addEventListener("input", (event) => {
        getElement<HTMLInputElement>("quickNoteSize").value = (event.target as HTMLInputElement).value;
    });
    getElement<HTMLInputElement>("quickNoteRange").addEventListener("change", (event) => {
        saveSettings({ quickNoteSize: Number((event.target as HTMLInputElement).value) });
    });
    getElement("signInBrowser").addEventListener("click", () => onSignInBrowser());
    getElement("signInHere").addEventListener("click", () => onSignInHere());
    getElement("signInBackup").addEventListener("click", () => onSignInHere());
    getElement("backButton").addEventListener("click", () => moveToStep(step - 1));
    getElement("nextButton").addEventListener("click", () => onNext());
}

async function start(): Promise<void> {
    let titles: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>(".step-title"));

    // Titles take focus when their step opens, so screen readers announce each step
    for (let i = 0; i < titles.length; i++) {
        titles[i]!.tabIndex = -1;
    }

    attachListeners();
    showStep(1);
    await refreshState();
    showTheme(String(settings.theme ?? "light"), false);
    getElement("trayTip").hidden = !navigator.userAgent.includes("Windows");
}

start();
