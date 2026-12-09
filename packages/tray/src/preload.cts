// The only bridge between the app's pages and the app; each page gets these few functions and nothing else
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mcu", {
    onPanel: (listener: (data: unknown) => void) => {
        ipcRenderer.on("mcu:panel", (_event: unknown, data: unknown) => listener(data));
    },
    ready: () => ipcRenderer.send("mcu:ready"),
    hide: () => ipcRenderer.send("mcu:hide"),
    setHeight: (height: number) => ipcRenderer.send("mcu:set-height", height),
    setTheme: (theme: string) => ipcRenderer.send("mcu:set-theme", theme)
});

// For the settings window; the main process only answers these when they come from that window
contextBridge.exposeInMainWorld("mcuSettings", {
    get: () => ipcRenderer.invoke("mcu:settings:get"),
    update: (changes: Record<string, unknown>) => ipcRenderer.invoke("mcu:settings:update", changes),
    clearHistory: () => ipcRenderer.invoke("mcu:history:clear"),
    onChanged: (listener: (data: unknown) => void) => {
        ipcRenderer.on("mcu:settings:changed", (_event: unknown, data: unknown) => listener(data));
    }
});
