// The only bridge between the app's pages and the app; each page gets these few functions and nothing else
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mcu", {
    onPanel: (listener: (data: unknown) => void) => {
        ipcRenderer.on("mcu:panel", (_event: unknown, data: unknown) => listener(data));
    },
    ready: () => ipcRenderer.send("mcu:ready"),
    hide: () => ipcRenderer.send("mcu:hide"),
    openSettings: () => ipcRenderer.send("mcu:open-settings"),
    copyUsage: () => ipcRenderer.invoke("mcu:copy-usage"),
    setFableShown: (isShown: boolean) => ipcRenderer.send("mcu:set-fable", isShown),
    setPinned: (isPinned: boolean) => ipcRenderer.send("mcu:set-pinned", isPinned),
    startMove: () => ipcRenderer.send("mcu:move-start"),
    followMove: () => ipcRenderer.send("mcu:move-follow"),
    endMove: () => ipcRenderer.send("mcu:move-end"),
    startResize: (side: string) => ipcRenderer.send("mcu:resize-start", side),
    onResizeHold: (listener: (hold: unknown) => void) => {
        ipcRenderer.on("mcu:resize-hold", (_event: unknown, hold: unknown) => listener(hold));
    },
    onResizeWidth: (listener: (width: number) => void) => {
        ipcRenderer.on("mcu:resize-width", (_event: unknown, width: number) => listener(width));
    },
    onResizeSettle: (listener: () => void) => ipcRenderer.on("mcu:resize-settle", () => listener()),
    sayResizeHeld: () => ipcRenderer.send("mcu:resize-held"),
    sayResizeSettled: () => ipcRenderer.send("mcu:resize-settled"),
    moveResize: () => ipcRenderer.send("mcu:resize-move"),
    endResize: () => ipcRenderer.send("mcu:resize-end"),
    setHeight: (height: number) => ipcRenderer.send("mcu:set-height", height),
    setTheme: (theme: string) => ipcRenderer.send("mcu:set-theme", theme)
});

// For the setup window; the main process only answers these when they come from that window
contextBridge.exposeInMainWorld("mcuSetup", {
    getState: () => ipcRenderer.invoke("mcu:setup:state"),
    signInInBrowser: () => ipcRenderer.invoke("mcu:setup:sign-in-browser"),
    signInHere: () => ipcRenderer.invoke("mcu:setup:sign-in-here"),
    apply: (choices: Record<string, unknown>) => ipcRenderer.invoke("mcu:setup:apply", choices),
    updateSettings: (changes: Record<string, unknown>) => ipcRenderer.invoke("mcu:setup:settings", changes),
    finish: () => ipcRenderer.invoke("mcu:setup:finish")
});

// For the Notifications window; the main process only answers these when they come from that window
contextBridge.exposeInMainWorld("mcuNotifications", {
    get: () => ipcRenderer.invoke("mcu:notifications:get"),
    update: (changes: Record<string, unknown>) => ipcRenderer.invoke("mcu:notifications:update", changes),
    pause: (length: string | null) => ipcRenderer.invoke("mcu:notifications:pause", length),
    openSettings: () => ipcRenderer.invoke("mcu:notifications:open-settings"),
    ready: (height: number) => ipcRenderer.invoke("mcu:notifications:ready", height),
    onChanged: (listener: (data: unknown) => void) => {
        ipcRenderer.on("mcu:notifications:changed", (_event: unknown, data: unknown) => listener(data));
    }
});

// For the settings window; the main process only answers these when they come from that window
contextBridge.exposeInMainWorld("mcuSettings", {
    get: () => ipcRenderer.invoke("mcu:settings:get"),
    update: (changes: Record<string, unknown>) => ipcRenderer.invoke("mcu:settings:update", changes),
    setShortcut: (accelerator: string | null) => ipcRenderer.invoke("mcu:settings:shortcut", accelerator),
    clearHistory: () => ipcRenderer.invoke("mcu:history:clear"),
    runSetup: () => ipcRenderer.invoke("mcu:settings:run-setup"),
    getFileChanges: () => ipcRenderer.invoke("mcu:settings:file-changes"),
    onChanged: (listener: (data: unknown) => void) => {
        ipcRenderer.on("mcu:settings:changed", (_event: unknown, data: unknown) => listener(data));
    }
});
