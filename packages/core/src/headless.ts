import { LocalAPI } from "./local-api.ts";
import { getDefaultDataDir } from "./paths.ts";
import { UsageCore } from "./usage-core.ts";

// Runs the core without the tray app: node dist/headless.js

async function runHeadless(): Promise<void> {
    let dataDir: string = getDefaultDataDir();
    let core: UsageCore = new UsageCore(dataDir);
    let api: LocalAPI = new LocalAPI(core, dataDir);
    let isAPIRunning: boolean = await api.start();

    if (isAPIRunning) {
        console.log(`My Claude Usage core is running on 127.0.0.1:${api.getPort()}; data in ${dataDir}`);
        await core.start();

        function shutDown(): void {
            api.stop();
            core.stop();
            process.exit(0);
        }

        process.on("SIGINT", shutDown);
        process.on("SIGTERM", shutDown);
    }
    else {
        core.stop();
        process.exitCode = 1;
    }
}

runHeadless();
