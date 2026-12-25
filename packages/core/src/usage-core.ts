import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { evaluateAlerts } from "./alert-rules.ts";
import type { AlertDecision, LimitAlertInput, LimitAlertState } from "./alert-rules.ts";
import { getIsLoginExpired, readClaudeCodeAccount, readClaudeCodeLogin } from "./credentials.ts";
import { LoginRenewal, RenewalOutcome } from "./login-renewal.ts";
import type { RenewalOutcomeValue, RenewalStatusValue } from "./login-renewal.ts";
import type { ClaudeCodeLogin } from "./credentials.ts";
import { GLOBAL_ACCOUNT, HistoryStore } from "./history-store.ts";
import type { PercentPoint } from "./history-store.ts";
import { DataSource, getAlertSettings, getEnabledLevels, mergeSettings } from "./settings.ts";
import type { Settings } from "./settings.ts";
import { mergeStatusLine, parseStatusLineLimits } from "./status-line-input.ts";
import type { StatusLineLimit } from "./status-line-input.ts";
import { LimitKind, StaleReason } from "./types.ts";
import type {
    Account,
    LimitReading,
    LimitView,
    StaleReasonValue,
    SurfaceShare,
    UsageReading,
    UsageView
} from "./types.ts";
import { FetchOutcome, fetchOAuthUsage } from "./usage-client.ts";
import type { FetchResult } from "./usage-client.ts";
import { buildChatUsage } from "./chat-usage.ts";
import type { ChatUsage } from "./chat-usage.ts";
import { buildLimitPattern, getPatternSince } from "./usage-patterns.ts";
import { forecastLimit, getForecastWindow } from "./forecast.ts";
import { applyPassedResets, getIsEarlyReset, getNextReset } from "./limit-window.ts";
import type { Forecast } from "./forecast.ts";
import type { LimitPattern, PatternPoint } from "./usage-patterns.ts";
import { getBackgroundRise, moveBackgroundShare } from "./background-work.ts";
import { estimateSessionSplit, getSplitSince, getWeeklySplit } from "./usage-split.ts";
import type { UsageSplit } from "./usage-split.ts";
import { buildPaceAlert, checkPace } from "./pace-alert.ts";
import type { PaceCheck, PaceLeads } from "./pace-alert.ts";
import { buildModView } from "./mod-view.ts";
import type { ModView } from "./mod-view.ts";
import { createSessionState, measureSession } from "./session-measure.ts";
import type { SessionRise, SessionState } from "./session-measure.ts";
import {
    formatCopyText,
    formatQuickNote,
    formatSessionContext,
    formatStatusLine,
    formatUsageLine,
    pickRandomPhrasing
} from "./usage-line.ts";
import { AlertKind, buildLevelAlert, buildResetAlert, checkToastLevels } from "./toast-rules.ts";
import type { ToastCheck, UsageAlert } from "./toast-rules.ts";
import type { WebFetchResult, WebUsageSource } from "./web-source.ts";

const MINUTE = 60 * 1000;
const WEEK = 7 * 24 * 60 * MINUTE;
const ACTIVE_POLL_INTERVAL = 5 * MINUTE;
const IDLE_POLL_INTERVAL = 15 * MINUTE;
const MAX_BACKOFF = 30 * MINUTE;
const CLAUDE_CODE_ACTIVE_WINDOW = 10 * MINUTE;
const USAGE_CHANGE_ACTIVE_WINDOW = 60 * MINUTE;
const CHAT_TASK_WINDOW = 10 * MINUTE;
const HEARTBEAT_INTERVAL = 30 * 1000;
const PRUNE_INTERVAL = 24 * 60 * MINUTE;
const STATUS_LINE_SAVE_GAP = MINUTE;
const VIEW_VERSION = 1;
const CACHE_FILE = "usage-cache.json";
const MOD_FILE = "mod.json";
const PATTERN_DAYS = 90;
const TASK_ORIGIN_WINDOW = 10 * MINUTE;

// Hooks give the core two seconds in all, so the lookup stops waiting before that
const ORIGIN_TIMEOUT = 1500;

// Checks just after a reset, so the server has started the new window
const RESET_CHECK_DELAY = 5 * 1000;

// Reading Claude Code's login file costs nothing, so a renewed one is noticed quickly
const LOGIN_CHECK_INTERVAL = MINUTE;
const OFFLINE_RETRY_INTERVAL = 2 * MINUTE;

// A heartbeat gap this long means the computer slept
const WAKE_GAP = 3 * HEARTBEAT_INTERVAL;

export type UsageListener = (view: UsageView) => void;
export type AlertListener = (alert: UsageAlert) => void;
export type LoginRenewer = () => Promise<RenewalOutcomeValue>;
export type OriginResolver = (originPid: number) => Promise<number[]>;

export type StatusLineResult = {
    isShown: boolean | null;
    line: string | null;
};


// Fetches, stores, & serves usage; the only part of the app that reads Claude Code's token
export class UsageCore {
    private dataDir: string;
    private store: HistoryStore;
    private settings: Settings;
    private listeners: UsageListener[] = [];
    private alertListeners: AlertListener[] = [];

    public constructor(dataDir: string) {
        this.dataDir = dataDir;
        this.store = new HistoryStore(path.join(dataDir, "history.sqlite"));
        this.settings = mergeSettings(this.store.getSettingValues(GLOBAL_ACCOUNT));
    }

    // ********** Accounts **********

    private account: Account | null = null;

    public getAccount(): Account | null {
        return this.account;
    }

    // Without a matching .claude.json, fall back to the organization in the login so readings still have an owner
    private async resolveAccount(login: ClaudeCodeLogin): Promise<Account> {
        let account: Account | null = await readClaudeCodeAccount(login);

        if (account == null) {
            account = {
                accountID: login.organizationID ?? "default",
                email: null,
                plan: login.subscriptionType,
                rateLimitTier: login.rateLimitTier,
                organizationID: login.organizationID,
                organizationName: null
            };
        }

        if (this.account != null && this.account.accountID != account.accountID) {
            this.latest = this.store.getLatestReading(account.accountID);
        }

        this.store.saveAccount(account, Date.now());
        this.account = account;
        return account;
    }

    // ********** Readings **********

    private latest: UsageReading | null = null;
    private lastCheckAt: number | null = null;
    private lastUsageChangeAt: number | null = null;
    private staleReason: StaleReasonValue = StaleReason.None;

    public getLatestReading(): UsageReading | null {
        return this.latest;
    }

    // The latest limits as they stand now: one whose reset has passed since the last check is back at 0%
    private getCurrentLimits(now: number): LimitReading[] {
        return applyPassedResets(this.latest?.limits ?? [], now);
    }

    private getHasUsageChanged(next: UsageReading): boolean {
        let hasChanged: boolean = this.latest == null || this.latest.limits.length != next.limits.length;

        if (!hasChanged && this.latest != null) {
            for (let i = 0; i < next.limits.length; i++) {
                let previous: LimitReading | undefined = this.latest.limits.find((limit) => {
                    return limit.key == next.limits[i]!.key;
                });

                if (previous == null || previous.percent != next.limits[i]!.percent) {
                    hasChanged = true;
                }
            }
        }

        return hasChanged;
    }

    // Limits the user can see that dropped back before their reset time, such as after a free "limit reset"
    private findEarlyResets(reading: UsageReading): LimitReading[] {
        let resets: LimitReading[] = [];
        let previous: LimitReading[] = this.latest?.limits ?? [];

        for (let i = 0; i < reading.limits.length; i++) {
            let next: LimitReading = reading.limits[i]!;
            let before: LimitReading | undefined = previous.find((limit) => limit.key == next.key);

            if (before != null && this.getIsLimitShown(next) && getIsEarlyReset(before, next, reading.takenAt)) {
                resets.push(next);
            }
        }

        return resets;
    }

    private applyReading(accountID: string, reading: UsageReading): void {
        let earlyResets: LimitReading[] = this.findEarlyResets(reading);
        let isCodeActive: boolean = this.lastClaudeCodeActivityAt != null
            && (reading.takenAt - this.lastClaudeCodeActivityAt) < CLAUDE_CODE_ACTIVE_WINDOW;
        let backgroundRise: number | null = null;

        if (this.latest != null) {
            backgroundRise = getBackgroundRise(this.latest.limits, reading.limits, isCodeActive);
        }

        if (backgroundRise != null) {
            this.store.saveBackgroundRise(accountID, reading.takenAt, backgroundRise);
        }

        if (this.getHasUsageChanged(reading)) {
            this.lastUsageChangeAt = reading.takenAt;
        }

        this.store.saveReading(accountID, reading);
        this.store.saveLatestReading(accountID, reading);
        this.latest = reading;
        this.lastCheckAt = reading.takenAt;
        this.staleReason = StaleReason.None;

        for (let i = 0; i < earlyResets.length; i++) {
            this.emitAlert(buildResetAlert(earlyResets[i]!));
        }

        this.checkToastLevels(accountID);
        this.checkPaceAlerts(accountID);
    }

    // Takes the stdin JSON Claude Code gives the status line; it costs no request, so it eases polling
    public applyStatusLine(payload: unknown): StatusLineResult {
        let now: number = Date.now();
        let pushed: StatusLineLimit[] = parseStatusLineLimits(payload);

        this.lastClaudeCodeActivityAt = now;

        if (pushed.length > 0 && this.account != null) {
            let merged: UsageReading = mergeStatusLine(this.latest, pushed, now);
            let isWorthSaving: boolean = this.getHasUsageChanged(merged) || this.lastCheckAt == null
                || (now - this.lastCheckAt) >= STATUS_LINE_SAVE_GAP;

            if (isWorthSaving) {
                this.applyReading(this.account.accountID, merged);
                this.publish();
            }
        }

        return this.getStatusLine();
    }

    // ********** Polling **********

    private pollTimer: NodeJS.Timeout | null = null;
    private heartbeatTimer: NodeJS.Timeout | null = null;
    private lastHeartbeatAt: number = 0;
    private backoff: number = 0;
    private backoffUntil: number = 0;
    private webSource: WebUsageSource | null = null;
    private isPolling: boolean = false;
    private isWaitingForLogin: boolean = false;
    private lastClaudeCodeActivityAt: number | null = null;
    private lastPruneAt: number = 0;

    // The tray app supplies the claude.ai sign-in; headless runs have none
    public setWebSource(source: WebUsageSource | null): void {
        this.webSource = source;
    }

    // Hooks call this so the core polls faster while Claude Code is in use
    public markClaudeCodeActivity(): void {
        this.lastClaudeCodeActivityAt = Date.now();
    }

    private getIsClaudeInUse(now: number): boolean {
        let isCodeActive: boolean = this.lastClaudeCodeActivityAt != null
            && (now - this.lastClaudeCodeActivityAt) < CLAUDE_CODE_ACTIVE_WINDOW;
        let hasRecentChange: boolean = this.lastUsageChangeAt != null
            && (now - this.lastUsageChangeAt) < USAGE_CHANGE_ACTIVE_WINDOW;

        return isCodeActive || hasRecentChange;
    }

    private getPollInterval(now: number): number {
        let interval: number = IDLE_POLL_INTERVAL;

        if (this.getIsClaudeInUse(now)) {
            interval = ACTIVE_POLL_INTERVAL;
        }

        // Without a sign-in to fall back on, a 429 slows every poll
        if (this.webSource == null || !this.webSource.getIsSignedIn()) {
            interval = Math.max(interval, this.backoff);
        }

        return interval;
    }

    // Sooner than usual at a reset, while Claude Code's login needs renewing, and while offline
    private getNextPollDelay(now: number): number {
        let delay: number = this.getPollInterval(now);
        let nextReset: number | null = getNextReset(this.latest?.limits ?? [], now);
        let isWebSignedIn: boolean = this.webSource != null && this.webSource.getIsSignedIn();

        if (this.isWaitingForLogin && !isWebSignedIn) {
            delay = Math.min(delay, LOGIN_CHECK_INTERVAL);
        }
        else if (this.staleReason == StaleReason.Offline) {
            delay = Math.min(delay, OFFLINE_RETRY_INTERVAL);
        }

        if (nextReset != null) {
            delay = Math.min(delay, (nextReset - now) + RESET_CHECK_DELAY);
        }

        return delay;
    }

    // On a 429, wait as long as the server asks, or double the wait up to 30 minutes
    private applyBackoff(result: FetchResult, now: number): void {
        let wait: number = Math.min(Math.max(this.backoff * 2, ACTIVE_POLL_INTERVAL * 2), MAX_BACKOFF);

        if (result.retryAfter != null) {
            wait = Math.min(Math.max(result.retryAfter * 1000, ACTIVE_POLL_INTERVAL), MAX_BACKOFF);
        }

        this.backoff = wait;
        this.backoffUntil = now + wait;
    }

    private getStaleReasonFor(result: FetchResult): StaleReasonValue {
        let reason: StaleReasonValue = StaleReason.Offline;

        switch (result.outcome) {
            case FetchOutcome.Ok:
                reason = StaleReason.None;
                break;

            case FetchOutcome.RateLimited:
                reason = StaleReason.RateLimited;
                break;

            case FetchOutcome.Unauthorized:
                reason = StaleReason.LoginExpired;
                break;

            case FetchOutcome.FormatChanged:
                reason = StaleReason.FormatChanged;
                break;
        }

        return reason;
    }

    // Returns why Claude Code's login gave no numbers, or None when it did
    private async pollClaudeCode(now: number): Promise<StaleReasonValue> {
        let login: ClaudeCodeLogin | null = await readClaudeCodeLogin();
        let reason: StaleReasonValue = StaleReason.NoLogin;

        this.isWaitingForLogin = login == null || getIsLoginExpired(login, now);

        if (login != null && getIsLoginExpired(login, now)) {
            reason = StaleReason.LoginExpired;
            this.renewLoginIfDue(now);
        }
        else {
            this.loginRenewal.reset();
        }

        if (login != null && !this.isWaitingForLogin && now < this.backoffUntil) {
            reason = StaleReason.RateLimited;
        }
        else if (login != null && !this.isWaitingForLogin) {
            let account: Account = await this.resolveAccount(login);
            let result: FetchResult = await fetchOAuthUsage(login.accessToken, path.join(this.dataDir, "debug"));

            reason = this.getStaleReasonFor(result);

            if (result.outcome == FetchOutcome.Ok) {
                this.backoff = 0;
                this.applyReading(account.accountID, result.reading!);
            }
            else if (result.outcome == FetchOutcome.RateLimited) {
                this.applyBackoff(result, now);
            }
        }

        return reason;
    }

    // The claude.ai sign-in covers a missing, expired, or rate-limited Claude Code login
    private getShouldUseWeb(claudeCodeReason: StaleReasonValue): boolean {
        let isSignedIn: boolean = this.webSource != null && this.webSource.getIsSignedIn();
        let needsFallback: boolean = claudeCodeReason == StaleReason.NoLogin
            || claudeCodeReason == StaleReason.LoginExpired || claudeCodeReason == StaleReason.RateLimited;

        return isSignedIn && needsFallback;
    }

    private async pollWeb(): Promise<StaleReasonValue> {
        let web: WebFetchResult = await this.webSource!.fetchUsage(path.join(this.dataDir, "debug"));
        let reason: StaleReasonValue = this.getStaleReasonFor(web.result);

        if (web.account != null) {
            this.store.saveAccount(web.account, Date.now());
        }

        if (web.result.outcome == FetchOutcome.Ok) {
            let account: Account | null = this.account ?? web.account;

            // Readings go to the Claude Code account when there is one; v1 shows a single account
            if (account != null) {
                this.account = account;
                this.applyReading(account.accountID, web.result.reading!);
            }
        }

        return reason;
    }

    private loginRenewer: LoginRenewer | null = null;
    private loginRenewal: LoginRenewal = new LoginRenewal();

    // The tray supplies this; it runs a claude command, which renews the login on its own
    public setLoginRenewer(renewer: LoginRenewer): void {
        this.loginRenewer = renewer;
    }

    public getLoginRenewalStatus(): RenewalStatusValue {
        return this.loginRenewal.getStatus();
    }

    // Runs beside the poll, since the command can take a while, then checks again with the renewed login
    private async renewLogin(): Promise<void> {
        let outcome: RenewalOutcomeValue = RenewalOutcome.Ran;

        try {
            outcome = await this.loginRenewer!();
        }
        catch (error) {
            console.error(`UsageCore: Couldn't have Claude Code renew its login: ${(error as Error).message}`);
        }

        this.loginRenewal.finish(outcome, Date.now());

        if (!this.isStopped) {
            await this.pollNow();
        }
    }

    // Not needed while the claude.ai sign-in covers for an expired login
    private renewLoginIfDue(now: number): void {
        let isWebSignedIn: boolean = this.webSource != null && this.webSource.getIsSignedIn();
        let isWanted: boolean = this.loginRenewer != null && this.settings.isLoginRenewalEnabled && !isWebSignedIn;

        if (!isWanted) {
            this.loginRenewal.reset();
        }
        else if (this.loginRenewal.tryBegin(now)) {
            this.renewLogin();
        }
    }

    // Never refreshes the token itself: an expired login marks the numbers stale until Claude Code renews it
    private async pollOnce(): Promise<void> {
        let now: number = Date.now();
        let reason: StaleReasonValue = StaleReason.NoLogin;

        if (this.settings.dataSource != DataSource.SignInOnly) {
            reason = await this.pollClaudeCode(now);
        }

        if (this.settings.dataSource == DataSource.SignInOnly || this.getShouldUseWeb(reason)) {
            if (this.webSource != null && this.webSource.getIsSignedIn()) {
                reason = await this.pollWeb();
            }
        }

        this.staleReason = reason;

        if ((now - this.lastPruneAt) >= PRUNE_INTERVAL) {
            this.store.pruneHistory(now);
            this.lastPruneAt = now;
        }
    }

    private schedulePoll(delay: number): void {
        if (this.pollTimer != null) {
            clearTimeout(this.pollTimer);
        }

        this.pollTimer = setTimeout(() => this.pollNow(), delay);
    }

    // Polls right away unless a poll is already running; a 429 backoff only skips the Claude Code login
    public async pollNow(): Promise<void> {
        if (!this.isPolling) {
            this.isPolling = true;

            try {
                await this.pollOnce();
            }
            catch (error) {
                console.error(`UsageCore: Poll failed: ${(error as Error).message}`);
            }
            finally {
                this.isPolling = false;
            }

            this.publish();
        }

        this.schedulePoll(this.getNextPollDelay(Date.now()));
    }

    // Electron calls this from powerMonitor; headless runs notice the heartbeat gap instead
    public onWake(): void {
        this.loginRenewal.reset();
        this.pollNow();
    }

    private onHeartbeat(): void {
        let now: number = Date.now();

        if (this.lastHeartbeatAt > 0 && (now - this.lastHeartbeatAt) > WAKE_GAP) {
            this.onWake();
        }

        this.lastHeartbeatAt = now;
    }

    // ********** Alerts **********

    private getIsLimitShown(limit: LimitReading): boolean {
        let isFable: boolean = limit.kind == LimitKind.WeeklyScoped && limit.scopeModel != null
            && limit.scopeModel.toLowerCase() == "fable";

        return !isFable || this.settings.isFableShown;
    }

    // Rise since the window's lowest point in the last 10 minutes, ignoring anything a jump line already covered
    private getChatRise(accountID: string, limit: LimitReading, state: LimitAlertState | undefined,
                        now: number): number {
        let since: number = now - CHAT_TASK_WINDOW;

        if (state != null && state.lastJumpAt != null) {
            since = Math.max(since, state.lastJumpAt);
        }

        let points: PercentPoint[] = this.store.getLimitHistory(accountID, limit.key, since);
        let lowest: number = limit.percent;

        for (let i = 0; i < points.length; i++) {
            lowest = Math.min(lowest, points[i]!.percent);
        }

        return limit.percent - lowest;
    }

    // Evaluates the rules for one chat message; the levels it reports won't be reported again
    private takeChatDecision(): AlertDecision | null {
        let decision: AlertDecision | null = null;

        if (this.latest != null && this.account != null) {
            let accountID: string = this.account.accountID;
            let now: number = Date.now();
            let states: Map<string, LimitAlertState> = this.store.getAlertStates(accountID);
            let inputs: LimitAlertInput[] = [];

            let limits: LimitReading[] = this.getCurrentLimits(now);

            for (let i = 0; i < limits.length; i++) {
                let limit: LimitReading = limits[i]!;

                if (this.getIsLimitShown(limit)) {
                    let rise: number = this.getChatRise(accountID, limit, states.get(limit.key), now);

                    inputs.push({
                        key: limit.key,
                        percent: limit.percent,
                        resetsAt: limit.resetsAt,
                        jumpRise: rise,
                        quickNoteRise: rise
                    });
                }
            }

            decision = evaluateAlerts(inputs, states, getAlertSettings(this.settings), now);

            for (let i = 0; i < decision.results.length; i++) {
                this.store.saveAlertState(accountID, decision.results[i]!.key, decision.results[i]!.state);
            }
        }

        return decision;
    }

    // Desktop chat asks after every response unless automatic checks are off; Claude Code asks without taking the
    // line, since its Stop hook shows it. A routine check takes the line only while automatic checks are on
    public getChatUsage(isTakingLine: boolean, isRoutine: boolean): ChatUsage | null {
        let usage: ChatUsage | null = null;
        let decision: AlertDecision | null = null;
        let now: number = Date.now();
        let isRoutineAllowed: boolean = !isRoutine || this.settings.isDesktopChatAutoCheckEnabled;

        if (isTakingLine && isRoutineAllowed) {
            decision = this.takeChatDecision();

            if (decision != null) {
                this.emitQuickNote("That task", decision);
            }
        }

        if (this.latest != null) {
            let limits: LimitReading[] = this.getShownLimits();

            usage = buildChatUsage({
                picker: pickRandomPhrasing,
                forecasts: this.getForecasts(limits, now),
                splits: this.getSplits(limits, isRoutine),
                limits: limits,
                decision: decision,
                isLineEnabled: this.settings.isDesktopChatLineEnabled,
                isStale: this.getStaleReason(now) != StaleReason.None,
                lastCheckAt: this.lastCheckAt,
                now: now
            });
        }

        return usage;
    }

    // Which apps used the weekly and 5-hour limits; the server doesn't split the others. Routine checks skip it
    private getSplits(limits: LimitReading[], isRoutine: boolean): Map<string, UsageSplit> {
        let splits: Map<string, UsageSplit> = new Map();

        if (this.account != null && this.latest != null && !isRoutine) {
            let surfaces: SurfaceShare[] | null = this.latest.surfaces;

            for (let i = 0; i < limits.length; i++) {
                let limit: LimitReading = limits[i]!;
                let split: UsageSplit | null = null;

                if (limit.kind == LimitKind.WeeklyAll && limit.percent > 0) {
                    split = getWeeklySplit(surfaces);
                }
                else if (limit.kind == LimitKind.Session && limit.resetsAt != null) {
                    let since: number = getSplitSince(limit.resetsAt);
                    split = estimateSessionSplit(limit, surfaces,
                                                 this.store.getSplitHistory(this.account.accountID, since),
                                                 this.store.getBackgroundPoints(this.account.accountID, since));
                }

                // Background work, such as Claude Duet's, gets its own entry instead of counting as chats
                if (split != null && limit.kind == LimitKind.WeeklyAll && limit.resetsAt != null) {
                    split = moveBackgroundShare(split, this.store.getBackgroundPoints(this.account.accountID,
                                                                                       limit.resetsAt - WEEK));
                }

                if (split != null) {
                    splits.set(limit.key, split);
                }
            }
        }

        return splits;
    }

    // Stored habits per limit over the last 90 days; served only when the user asks about them
    public getUsagePatterns(): LimitPattern[] {
        let patterns: LimitPattern[] = [];

        if (this.account != null) {
            let limits: LimitReading[] = this.getShownLimits();
            let since: number = getPatternSince(Date.now(), PATTERN_DAYS);

            for (let i = 0; i < limits.length; i++) {
                let name: string = limits[i]!.label;

                if (limits[i]!.kind == LimitKind.WeeklyAll) {
                    name = "weekly";
                }

                // Readings from a promotion would make habits look lighter than they are
                patterns.push(buildLimitPattern(name,
                                                this.store.getHabitHistory(this.account.accountID,
                                                                           limits[i]!.key, since)));
            }
        }

        return patterns;
    }

    // ********** Claude Code **********

    // Each limit's run-out forecast from its recent pace; limits without enough history are left out
    private getForecasts(limits: LimitReading[], now: number): Map<string, Forecast> {
        let forecasts: Map<string, Forecast> = new Map();

        if (this.account != null) {
            let session: LimitReading | null = limits.find((limit) => limit.kind == LimitKind.Session) ?? null;

            for (let i = 0; i < limits.length; i++) {
                let since: number = now - getForecastWindow(limits[i]!);
                let points: PatternPoint[] = this.store.getPatternHistory(this.account.accountID, limits[i]!.key,
                                                                          since);
                let sessionPoints: PatternPoint[] = [];

                // A weekly limit can't outrun the 5-hour windows, so it's capped by them when there is a 5-hour limit
                if (session != null && limits[i]!.kind != LimitKind.Session) {
                    sessionPoints = this.store.getPatternHistory(this.account.accountID, session.key, since);
                }

                let forecast: Forecast | null = forecastLimit(limits[i]!, points, session, sessionPoints, now);

                if (forecast != null) {
                    forecasts.set(limits[i]!.key, forecast);
                }
            }
        }

        return forecasts;
    }

    private getShownLimits(): LimitReading[] {
        return this.getCurrentLimits(Date.now()).filter((limit) => this.getIsLimitShown(limit));
    }

    // The summary "Copy usage" puts on the clipboard; null before the first reading
    public getCopyText(): string | null {
        let text: string | null = null;
        let now: number = Date.now();

        if (this.latest != null && this.lastCheckAt != null) {
            let isStale: boolean = this.getStaleReason(now) != StaleReason.None;

            text = formatCopyText(this.getShownLimits(), this.lastCheckAt, isStale, now);
        }

        return text;
    }

    // Null means no choice was made yet: the status line script then defers to an existing status line
    public getStatusLine(): StatusLineResult {
        let now: number = Date.now();
        let line: string | null = null;

        if (this.latest != null) {
            line = formatStatusLine(this.getShownLimits(), this.getStaleReason(now) != StaleReason.None,
                                    this.lastCheckAt, now);
        }

        return { isShown: this.settings.isStatusLineShown, line: line };
    }

    // Records where each limit stood when the session started; a resumed session keeps its first starting point
    public startClaudeCodeSession(sessionID: string, hasOtherStatusLine: boolean): string | null {
        let now: number = Date.now();
        let context: string | null = null;
        let isStatusLineHidden: boolean = hasOtherStatusLine && this.settings.isStatusLineShown !== true;

        this.lastClaudeCodeActivityAt = now;

        if (this.account != null && this.latest != null) {
            if (this.store.getSession(sessionID) == null) {
                let state: SessionState = createSessionState(sessionID, this.account.accountID,
                                                             this.getCurrentLimits(now), now);
                this.store.saveSession(state, now);
            }

            context = formatSessionContext(this.getShownLimits(), isStatusLineHidden,
                                           this.getStaleReason(now) != StaleReason.None, this.lastCheckAt, now);
        }

        return context;
    }

    // Shown after each reply in Claude Code when the rules call for it, measured since the session started
    public finishClaudeCodeTurn(sessionID: string): string | null {
        let now: number = Date.now();
        let state: SessionState | null = this.store.getSession(sessionID);
        let message: string | null = null;

        this.lastClaudeCodeActivityAt = now;

        if (state != null && this.account != null && this.latest != null) {
            let limits: LimitReading[] = this.getShownLimits();
            let sessionRises: SessionRise[] = measureSession(state, limits, this.settings.jumpSize,
                                                             this.settings.quickNoteSize);
            let alertStates: Map<string, LimitAlertState> = this.store.getAlertStates(this.account.accountID);
            let inputs: LimitAlertInput[] = [];

            for (let i = 0; i < limits.length; i++) {
                inputs.push({
                    key: limits[i]!.key,
                    percent: limits[i]!.percent,
                    resetsAt: limits[i]!.resetsAt,
                    jumpRise: sessionRises[i]!.jumpRise,
                    quickNoteRise: sessionRises[i]!.quickNoteRise
                });
            }

            let decision: AlertDecision = evaluateAlerts(inputs, alertStates, getAlertSettings(this.settings), now);
            let isLineDue: boolean = this.settings.isClaudeCodeLineEnabled && decision.shouldShow;

            for (let i = 0; i < decision.results.length; i++) {
                this.store.saveAlertState(this.account.accountID, decision.results[i]!.key,
                                          decision.results[i]!.state);
            }

            // The user hears about a subagent warning even when the usage line itself is off
            this.emitQuickNote("This session", decision);

            if (isLineDue || state.pendingWarning != null) {
                message = formatUsageLine({
                    subject: "This session",
                    picker: pickRandomPhrasing,
                    limits: limits,
                    forecasts: this.getForecasts(limits, now),
                    decision: decision,
                    warning: state.pendingWarning,
                    lastCheckAt: this.lastCheckAt,
                    isStale: this.getStaleReason(now) != StaleReason.None,
                    now: now
                });
            }

            state.pendingWarning = null;
            this.store.saveSession(state, now);
        }

        return message;
    }

    // Before subagents launch at 75% or more, Claude gets a short note; it never blocks the launch
    public warnBeforeSubagents(sessionID: string): string | null {
        let now: number = Date.now();
        let limits: LimitReading[] = this.getShownLimits();
        let highest: LimitReading | null = null;
        let note: string | null = null;

        this.lastClaudeCodeActivityAt = now;

        for (let i = 0; i < limits.length; i++) {
            if (highest == null || limits[i]!.percent > highest.percent) {
                highest = limits[i]!;
            }
        }

        let isHighEnough: boolean = highest != null && highest.percent >= this.settings.subagentWarningLevel;

        if (this.settings.isSubagentWarningEnabled && highest != null && isHighEnough) {
            let name: string = highest.label;
            let percent: number = Math.round(highest.percent);
            let state: SessionState | null = this.store.getSession(sessionID);

            if (highest.kind == LimitKind.WeeklyAll) {
                name = "weekly";
            }

            note = `My Claude Usage: the user's ${name} limit is at ${percent}%; prefer fewer subagents.`;

            if (state != null) {
                let warnings: string[] = [
                    `Claude was warned your ${name} limit was at ${percent}% before launching subagents.`,
                    `Before launching subagents, Claude was told your ${name} limit was at ${percent}%.`,
                    `Claude got a note that your ${name} limit was at ${percent}% before it launched subagents.`
                ];

                state.pendingWarning = warnings[pickRandomPhrasing(warnings.length)]!;
                this.store.saveSession(state, now);
            }
        }

        return note;
    }

    // For the tray: verified Ultra accounts show Fable in the menu once they've used it
    public getHasUsedLimit(limitKey: string): boolean {
        let hasUsed: boolean = false;

        if (this.account != null) {
            hasUsed = this.store.getHasUsedLimit(this.account.accountID, limitKey);
        }

        return hasUsed;
    }

    // ********** Settings **********

    public getSettings(): Settings {
        return { ...this.settings };
    }

    // Unknown keys and values of the wrong type are ignored
    public updateSettings(changes: Record<string, unknown>): Settings {
        let next: Settings = mergeSettings({ ...this.settings, ...changes });

        for (let key in changes) {
            if (key in next) {
                this.store.saveSettingValue(GLOBAL_ACCOUNT, key, (next as Record<string, unknown>)[key]);
            }
        }

        this.settings = next;
        this.publish();
        return this.getSettings();
    }

    public clearHistory(): void {
        this.store.clearHistory();
        this.updateSettings({ historyRepairedAt: null });
    }

    // Settings keeps showing the repair, since the toast may come during quiet hours
    private reportHistoryRepair(): void {
        if (this.store.getRepair() != null) {
            this.updateSettings({ historyRepairedAt: Date.now() });
            this.emitAlert({
                kind: AlertKind.HistoryRepaired,
                title: "Usage history repaired",
                body: "The history file was damaged, so everything readable was moved to a new one. The old file is "
                    + "kept as a backup.",
                originPids: []
            });
        }
    }

    // ********** View **********

    private getStaleReason(now: number): StaleReasonValue {
        let reason: StaleReasonValue = this.staleReason;
        let isOld: boolean = this.lastCheckAt != null && (now - this.lastCheckAt) > (2 * this.getPollInterval(now));

        let hasReset: boolean = this.latest != null
            && this.latest.limits.some((limit) => limit.resetsAt != null && limit.resetsAt <= now);

        if (reason == StaleReason.None && (isOld || hasReset)) {
            reason = StaleReason.Old;
        }

        return reason;
    }

    private getLimitViews(): LimitView[] {
        let views: LimitView[] = [];
        let limits: LimitReading[] = this.getShownLimits();

        for (let i = 0; i < limits.length; i++) {
            let limit: LimitReading = limits[i]!;

            views.push({
                key: limit.key,
                kind: limit.kind,
                label: limit.label,
                percent: limit.percent,
                resetsAt: this.toISO(limit.resetsAt),
                isActive: limit.isActive,
                isWrappingUp: limit.isWrappingUp === true
            });
        }

        return views;
    }

    private toISO(time: number | null): string | null {
        let text: string | null = null;

        if (time != null) {
            text = new Date(time).toISOString();
        }

        return text;
    }

    public getView(): UsageView {
        let now: number = Date.now();
        let staleReason: StaleReasonValue = this.getStaleReason(now);

        return {
            version: VIEW_VERSION,
            accountID: this.account?.accountID ?? null,
            email: this.account?.email ?? null,
            plan: this.account?.plan ?? null,
            source: this.latest?.source ?? null,
            updatedAt: this.toISO(this.latest?.takenAt ?? null),
            lastCheckAt: this.toISO(this.lastCheckAt),
            isStale: staleReason != StaleReason.None,
            staleReason: staleReason,
            limits: this.getLimitViews(),
            surfaces: this.latest?.surfaces ?? null,
            credits: this.latest?.credits ?? null
        };
    }

    // ********** Toasts **********

    // The tray shows these as toasts when the user's settings allow it
    public subscribeAlerts(listener: AlertListener): () => void {
        this.alertListeners.push(listener);

        return () => {
            this.alertListeners = this.alertListeners.filter((other) => other != listener);
        };
    }

    private originResolver: OriginResolver | null = null;
    private taskOrigins: Map<string, number[]> = new Map();
    private lastTaskOrigin: number[] = [];
    private lastTaskOriginAt: number = 0;

    // The tray supplies this; it needs the system's process list
    public setOriginResolver(resolver: OriginResolver): void {
        this.originResolver = resolver;
    }

    // Finds the Claude app or terminal above a hook while the hook still runs, since its shell is gone right after.
    // That takes about half a second, so it happens once per session and is remembered
    public async noteTaskOrigin(key: string, originPid: number, isNewSession: boolean): Promise<void> {
        if (this.originResolver != null && (isNewSession || !this.taskOrigins.has(key))) {
            let lookup: Promise<void> = this.originResolver(originPid).then((pids) => {
                if (pids.length > 0) {
                    this.taskOrigins.set(key, pids);
                }
            });
            let limit: Promise<void> = new Promise((resolve) => setTimeout(resolve, ORIGIN_TIMEOUT));

            await Promise.race([lookup, limit]);
        }

        this.lastTaskOrigin = this.taskOrigins.get(key) ?? [originPid];
        this.lastTaskOriginAt = Date.now();
    }

    // An alert belongs to wherever the last task ran, if that was recent enough to still be the user's window
    private emitAlert(alert: UsageAlert): void {
        if ((Date.now() - this.lastTaskOriginAt) < TASK_ORIGIN_WINDOW) {
            alert.originPids = this.lastTaskOrigin;
        }

        for (let i = 0; i < this.alertListeners.length; i++) {
            try {
                this.alertListeners[i]!(alert);
            }
            catch (error) {
                console.error(`UsageCore: An alert listener failed: ${(error as Error).message}`);
            }
        }
    }

    // One toast per level per window, for the highest level each new reading crosses
    private checkToastLevels(accountID: string): void {
        let limits: LimitReading[] = this.getShownLimits();
        let now: number = Date.now();

        for (let i = 0; i < limits.length; i++) {
            let check: ToastCheck = checkToastLevels(limits[i]!, this.store.getToastState(accountID, limits[i]!.key),
                                                     getEnabledLevels(this.settings.toastSlots));

            this.store.saveToastState(accountID, limits[i]!.key, check.state);

            if (check.level != null) {
                this.emitAlert(buildLevelAlert(limits[i]!, check.level, now));
            }
        }
    }

    // Once per limit per window. While alerts are off nothing is marked as warned, so turning them on works right away
    private checkPaceAlerts(accountID: string): void {
        if (this.settings.isPaceAlertEnabled) {
            let limits: LimitReading[] = this.getShownLimits();
            let now: number = Date.now();
            let forecasts: Map<string, Forecast> = this.getForecasts(limits, now);
            let leads: PaceLeads = { session: this.settings.paceLeadSession, weekly: this.settings.paceLeadWeekly };

            for (let i = 0; i < limits.length; i++) {
                let limit: LimitReading = limits[i]!;
                let forecast: Forecast | null = forecasts.get(limit.key) ?? null;
                let points: PatternPoint[] = this.store.getPatternHistory(accountID, limit.key,
                                                                          now - getForecastWindow(limit));
                let check: PaceCheck = checkPace(limit, forecast, points,
                                                 this.store.getPaceState(accountID, limit.key), leads, now);

                this.store.savePaceState(accountID, limit.key, check.state);

                if (check.isWarning) {
                    this.emitAlert(buildPaceAlert(limit, forecast!.runsOutAt!, now));
                }
            }
        }
    }

    private emitQuickNote(subject: string, decision: AlertDecision): void {
        if (decision.isQuickNote && this.settings.isQuickNoteEnabled) {
            this.emitAlert({
                kind: AlertKind.QuickNote,
                title: "Quick Note",
                body: formatQuickNote(subject, this.getShownLimits(), decision, pickRandomPhrasing),
                originPids: []
            });
        }
    }

    // ********** Updates **********

    public subscribe(listener: UsageListener): () => void {
        this.listeners.push(listener);

        return () => {
            this.listeners = this.listeners.filter((other) => other != listener);
        };
    }

    // Write to a temporary file first, so readers never see a half-written cache
    private async writeFile(name: string, value: unknown): Promise<void> {
        let cachePath: string = path.join(this.dataDir, name);
        let temporaryPath: string = `${cachePath}.${process.pid}.tmp`;

        try {
            await fs.writeFile(temporaryPath, `${JSON.stringify(value, null, 4)}\n`);
            await fs.rename(temporaryPath, cachePath);
        }
        catch (error) {
            console.error(`UsageCore: Couldn't write ${name}: ${(error as Error).message}`);
        }
    }

    private getModView(): ModView {
        let now: number = Date.now();
        let limits: LimitReading[] = this.getShownLimits();

        return buildModView({
            limits: limits,
            forecasts: this.getForecasts(limits, now),
            settings: this.settings,
            isStale: this.getStaleReason(now) != StaleReason.None,
            lastCheckAt: this.lastCheckAt,
            now: now
        });
    }

    private publish(): void {
        let view: UsageView = this.getView();

        this.writeFile(CACHE_FILE, view);
        this.writeFile(MOD_FILE, this.getModView());

        for (let i = 0; i < this.listeners.length; i++) {
            try {
                this.listeners[i]!(view);
            }
            catch (error) {
                console.error(`UsageCore: A usage listener failed: ${(error as Error).message}`);
            }
        }
    }

    // ********** Lifecycle **********

    private isStopped: boolean = false;

    // Restores the last good numbers first, so clients have something to show before the first poll ends
    public async start(): Promise<void> {
        let login: ClaudeCodeLogin | null = await readClaudeCodeLogin();

        if (login != null) {
            let account: Account = await this.resolveAccount(login);
            this.latest = this.store.getLatestReading(account.accountID);
            this.lastCheckAt = this.latest?.takenAt ?? null;
        }

        this.reportHistoryRepair();
        this.heartbeatTimer = setInterval(() => this.onHeartbeat(), HEARTBEAT_INTERVAL);
        await this.pollNow();
    }

    public stop(): void {
        this.isStopped = true;

        // The mod hides itself while the app isn't running
        rmSync(path.join(this.dataDir, MOD_FILE), { force: true });

        if (this.pollTimer != null) {
            clearTimeout(this.pollTimer);
        }

        if (this.heartbeatTimer != null) {
            clearInterval(this.heartbeatTimer);
        }

        this.store.close();
    }
}
