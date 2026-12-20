import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import type { UsageCore } from "./usage-core.ts";
import type { UsageView } from "./types.ts";

// The port clients try first; if it's taken, the API takes any free port and api.json says which
const PREFERRED_PORT = 47821;
const HOST = "127.0.0.1";
const MAX_BODY = 1024 * 1024;
const API_VERSION = "1";

// Clients find the port and the per-install token here
export type APIDetails = {
    version: string;
    port: number;
    token: string;
    pid: number;
};

type RouteResult = {
    status: number;
    body: unknown;
};

// The local HTTP API on 127.0.0.1; every request needs the token from api.json
export class LocalAPI {
    private core: UsageCore;
    private dataDir: string;
    private server: http.Server | null = null;
    private token: string = "";
    private port: number = 0;
    private eventStreams: http.ServerResponse[] = [];
    private unsubscribe: (() => void) | null = null;

    public constructor(core: UsageCore, dataDir: string) {
        this.core = core;
        this.dataDir = dataDir;
    }

    public getPort(): number {
        return this.port;
    }

    // ********** Security **********

    // Reject other hosts and browser pages, so a website can't reach the API through DNS rebinding
    private getIsTrustedRequest(request: http.IncomingMessage): boolean {
        let host: string = request.headers.host ?? "";
        let isLocalHost: boolean = host == `${HOST}:${this.port}` || host == `localhost:${this.port}`;
        let isFromBrowser: boolean = request.headers.origin != null;
        let expected: Buffer = Buffer.from(`Bearer ${this.token}`);
        let given: Buffer = Buffer.from(request.headers.authorization ?? "");
        let hasToken: boolean = given.length == expected.length && crypto.timingSafeEqual(given, expected);

        return isLocalHost && !isFromBrowser && hasToken;
    }

    private async writeDetailsFile(): Promise<void> {
        let details: APIDetails = { version: API_VERSION, port: this.port, token: this.token, pid: process.pid };
        let detailsPath: string = path.join(this.dataDir, "api.json");

        await fs.mkdir(this.dataDir, { recursive: true });
        await fs.writeFile(detailsPath, `${JSON.stringify(details, null, 4)}\n`, { mode: 0o600 });
    }

    // ********** Requests **********

    private readBody(request: http.IncomingMessage): Promise<unknown> {
        return new Promise((resolve) => {
            let chunks: Buffer[] = [];
            let size: number = 0;

            request.on("data", (chunk: Buffer) => {
                size += chunk.length;

                if (size <= MAX_BODY) {
                    chunks.push(chunk);
                }
            });

            request.on("end", () => {
                let body: unknown = null;

                if (size <= MAX_BODY && chunks.length > 0) {
                    try {
                        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
                    }
                    catch (error) {
                        body = null;
                    }
                }

                resolve(body);
            });
        });
    }

    private getSessionID(body: unknown): string | null {
        let sessionID: string | null = null;

        if (body != null && typeof body === "object") {
            let value: unknown = (body as Record<string, unknown>).sessionID;

            if (typeof value === "string" && value.length > 0 && value.length <= 200) {
                sessionID = value;
            }
        }

        return sessionID;
    }

    // Hooks and the MCP server send the ID of the Claude process they run under, so toasts can stay quiet while
    // that window is in front
    private async noteTaskOrigin(body: unknown, isNewSession: boolean): Promise<void> {
        let originPid: unknown = null;

        if (body != null && typeof body === "object") {
            originPid = (body as Record<string, unknown>).originPid;
        }

        if (typeof originPid === "number" && Number.isInteger(originPid) && originPid > 0) {
            let key: string = this.getSessionID(body) ?? `process ${originPid}`;

            await this.core.noteTaskOrigin(key, originPid, isNewSession);
        }
    }

    private sendJSON(response: http.ServerResponse, status: number, body: unknown): void {
        response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        response.end(JSON.stringify(body));
    }

    private openEventStream(request: http.IncomingMessage, response: http.ServerResponse): void {
        response.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            "Connection": "keep-alive"
        });
        response.write(`event: usage\ndata: ${JSON.stringify(this.core.getView())}\n\n`);
        this.eventStreams.push(response);

        request.on("close", () => {
            this.eventStreams = this.eventStreams.filter((stream) => stream != response);
        });
    }

    private broadcast(view: UsageView): void {
        let message: string = `event: usage\ndata: ${JSON.stringify(view)}\n\n`;

        for (let i = 0; i < this.eventStreams.length; i++) {
            this.eventStreams[i]!.write(message);
        }
    }

    private async route(method: string, pathname: string, request: http.IncomingMessage): Promise<RouteResult> {
        let routeKey: string = `${method} ${pathname}`;
        let isTakingLine: boolean = false;
        let isRoutine: boolean = false;
        let changes: unknown = null;
        let body: unknown = null;
        let sessionID: string | null = null;
        let hasOtherStatusLine: boolean = false;

        switch (routeKey) {
            case "GET /v1/health":
                return { status: 200, body: { isOK: true, version: API_VERSION } };

            case "GET /v1/usage":
                return { status: 200, body: this.core.getView() };

            case "POST /v1/statusline":
                return { status: 200, body: this.core.applyStatusLine(await this.readBody(request)) };

            case "POST /v1/claude-code/session-start":
                body = await this.readBody(request);
                sessionID = this.getSessionID(body);
                await this.noteTaskOrigin(body, true);

                if (sessionID != null) {
                    hasOtherStatusLine = (body as Record<string, unknown>).hasOtherStatusLine === true;
                    return {
                        status: 200,
                        body: { context: this.core.startClaudeCodeSession(sessionID, hasOtherStatusLine) }
                    };
                }

                return { status: 400, body: { error: "Expected a sessionID" } };

            case "POST /v1/claude-code/stop":
                body = await this.readBody(request);
                sessionID = this.getSessionID(body);
                await this.noteTaskOrigin(body, false);

                if (sessionID != null) {
                    return { status: 200, body: { message: this.core.finishClaudeCodeTurn(sessionID) } };
                }

                return { status: 400, body: { error: "Expected a sessionID" } };

            case "POST /v1/claude-code/pre-tool-use":
                body = await this.readBody(request);
                sessionID = this.getSessionID(body);
                await this.noteTaskOrigin(body, false);

                if (sessionID != null) {
                    return { status: 200, body: { context: this.core.warnBeforeSubagents(sessionID) } };
                }

                return { status: 400, body: { error: "Expected a sessionID" } };

            case "POST /v1/activity":
                this.core.markClaudeCodeActivity();
                return { status: 204, body: null };

            case "POST /v1/chat/usage":
                body = await this.readBody(request);
                await this.noteTaskOrigin(body, false);
                isTakingLine = body != null && typeof body === "object"
                    && (body as Record<string, unknown>).isTakingLine === true;
                isRoutine = body != null && typeof body === "object"
                    && (body as Record<string, unknown>).isRoutine === true;
                return {
                    status: 200,
                    body: {
                        usage: this.core.getChatUsage(isTakingLine, isRoutine),
                        isAutoCheckEnabled: this.core.getSettings().isDesktopChatAutoCheckEnabled
                    }
                };

            case "GET /v1/patterns":
                return { status: 200, body: { patterns: this.core.getUsagePatterns() } };

            case "GET /v1/settings":
                return { status: 200, body: this.core.getSettings() };

            case "PATCH /v1/settings":
                changes = await this.readBody(request);

                if (changes != null && typeof changes === "object" && !Array.isArray(changes)) {
                    return { status: 200, body: this.core.updateSettings(changes as Record<string, unknown>) };
                }

                return { status: 400, body: { error: "Expected a JSON object of settings" } };

            default:
                return { status: 404, body: { error: "Not found" } };
        }
    }

    private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
        let method: string = request.method ?? "GET";
        let pathname: string = new URL(request.url ?? "/", `http://${HOST}`).pathname;

        if (this.getIsTrustedRequest(request)) {
            if (method == "GET" && pathname == "/v1/events") {
                this.openEventStream(request, response);
            }
            else {
                let result: RouteResult = await this.route(method, pathname, request);

                if (result.status == 204) {
                    response.writeHead(204);
                    response.end();
                }
                else {
                    this.sendJSON(response, result.status, result.body);
                }
            }
        }
        else {
            this.sendJSON(response, 403, { error: "Forbidden" });
        }
    }

    // ********** Lifecycle **********

    private listen(server: http.Server, port: number): Promise<boolean> {
        return new Promise((resolve) => {
            server.once("error", () => resolve(false));
            server.listen(port, HOST, () => resolve(true));
        });
    }

    public async start(): Promise<boolean> {
        let server: http.Server = http.createServer((request, response) => {
            this.handleRequest(request, response).catch((error: Error) => {
                console.error(`LocalAPI: Request failed: ${error.message}`);
                this.sendJSON(response, 500, { error: "Internal error" });
            });
        });
        let isListening: boolean = await this.listen(server, PREFERRED_PORT);

        if (!isListening) {
            isListening = await this.listen(server, 0);
        }

        if (isListening) {
            let address: ReturnType<http.Server["address"]> = server.address();

            if (address != null && typeof address === "object") {
                this.port = address.port;
            }

            this.server = server;
            this.token = crypto.randomBytes(32).toString("hex");
            await this.writeDetailsFile();
            this.unsubscribe = this.core.subscribe((view) => this.broadcast(view));
            return true;
        }

        console.error("LocalAPI: Couldn't open a port on 127.0.0.1");
        return false;
    }

    public stop(): void {
        if (this.unsubscribe != null) {
            this.unsubscribe();
        }

        for (let i = 0; i < this.eventStreams.length; i++) {
            this.eventStreams[i]!.end();
        }

        if (this.server != null) {
            this.server.close();
        }
    }
}
