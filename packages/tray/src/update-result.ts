// What "Check for updates" tells the user, whatever it finds

export const UpdateOutcome = {
    NewVersion: "newVersion",
    UpToDate: "upToDate",
    Failed: "failed"
} as const;

export type UpdateOutcomeValue = (typeof UpdateOutcome)[keyof typeof UpdateOutcome];

export type UpdateResult = {
    outcome: UpdateOutcomeValue;
    newVersion: string | null;
};

export type UpdateMessage = {
    title: string;
    details: string;
    hasDownload: boolean;
};

export function getUpdateMessage(result: UpdateResult, currentVersion: string): UpdateMessage {
    let message: UpdateMessage = {
        title: "You're up to date!",
        details: `You have version ${currentVersion}, and nothing newer has been released.`,
        hasDownload: false
    };

    if (result.outcome == UpdateOutcome.NewVersion) {
        message = {
            title: `Version ${result.newVersion} is available`,
            details: `You have version ${currentVersion}. Download the new version and run it to update; your `
                + "settings and usage history stay.",
            hasDownload: true
        };
    }
    else if (result.outcome == UpdateOutcome.Failed) {
        message = {
            title: "Couldn't check for updates",
            details: "GitHub didn't answer. Check your internet connection, then try again.",
            hasDownload: false
        };
    }

    return message;
}
