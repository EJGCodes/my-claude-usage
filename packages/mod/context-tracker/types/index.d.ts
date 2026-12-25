// One category in the context window, with its share of the whole window
export type ContextPart = {
    name: string;
    color: string;
    share: number;
};

export type ContextView = {
    percent: number;
    parts: ContextPart[];
    reserveShare: number;
};

declare module "claude-code" {
    interface PluginState {
        "context-tracker": { context: ContextView | null; isShown: boolean };
    }
}
