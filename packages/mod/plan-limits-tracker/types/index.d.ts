// What the app writes to mod.json, kept the same as ModView in packages/core/src/mod-view.ts
export type ModLimit = {
    // Absent from older versions of the app
    kind?: string;
    label: string;
    percent: number;
    tone: string;
    resets: string | null;
    // Absent from older versions of the app
    isWrappingUp?: boolean;
};

export type ModView = {
    version: number;
    updatedAt: number;
    isShown: boolean;
    isLimitsOn: boolean;
    isFull: boolean;
    isContextShown: boolean;
    // Absent from older versions of the app
    weeklySwitchLevel?: number;
    limits: ModLimit[];
    note: string | null;
};

declare module "claude-code" {
    interface PluginState {
        "plan-limits-tracker": { view: ModView | null; model: string | null };
    }
}
