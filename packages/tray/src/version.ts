// Compares release versions such as 0.2.0

// "v0.2.0" becomes "0.2.0"; null for anything that isn't a plain release version
export function parseVersion(tag: unknown): string | null {
    let version: string | null = null;

    if (typeof tag === "string") {
        version = tag.match(/^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/)?.[1] ?? null;
    }

    return version;
}

export function getIsNewerVersion(candidate: string, current: string): boolean {
    let candidateParts: number[] = candidate.split(".").map((part) => Number(part));
    let currentParts: number[] = current.split(".").map((part) => Number(part));
    let difference: number = 0;

    // The first part that differs decides
    for (let i = 0; i < candidateParts.length; i++) {
        if (difference == 0) {
            difference = candidateParts[i]! - (currentParts[i] ?? 0);
        }
    }

    return difference > 0;
}
