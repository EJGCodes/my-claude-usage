// What the app writes to mod.json, kept the same as ModView in packages/core/src/mod-view.ts
export type ModLimit = {
    label: string;
    percent: number;
    tone: string;
    resets: string | null;
};

export type ModView = {
    version: number;
    updatedAt: number;
    isShown: boolean;
    isLimitsOn: boolean;
    isFull: boolean;
    isContextShown: boolean;
    limits: ModLimit[];
    note: string | null;
};

declare module "claude-code" {
    interface PluginState {
        "plan-limits-tracker": { view: ModView | null };
    }
}
