import { DataSource, StaleReason } from "@mcu/core";
import type { Settings, UsageView } from "@mcu/core";

// Whether the app has no working login, so the menu should offer signing in to claude.ai
export function getNeedsSignIn(view: UsageView, settings: Settings, isWebSignedIn: boolean): boolean {
    let isLoginMissing: boolean = view.accountID == null || view.staleReason == StaleReason.NoLogin
        || view.staleReason == StaleReason.LoginExpired;
    let isWebRequired: boolean = settings.dataSource == DataSource.SignInOnly;

    return !isWebSignedIn && (isLoginMissing || isWebRequired);
}
