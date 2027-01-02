import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findOwnVolumes } from "../src/mounted-downloads.ts";

// One image as hdiutil lists it: a part that isn't open anywhere, then the one that is
function describeImage(file: string, volume: string): string {
    return `<dict>
        <key>icon-path</key>
        <string>/System/Library/PrivateFrameworks/DiskImages.framework/Resources/CDiskImage.icns</string>
        <key>image-path</key>
        <string>${file}</string>
        <key>system-entities</key>
        <array>
            <dict><key>dev-entry</key><string>/dev/disk4</string></dict>
            <dict>
                <key>dev-entry</key>
                <string>/dev/disk4s1</string>
                <key>mount-point</key>
                <string>${volume}</string>
            </dict>
        </array>
    </dict>`;
}

describe("finding the download to eject", () => {
    it("shouldFindTheAppsOwnDownload", () => {
        let info: string = describeImage("/Users/sam/Downloads/My-Claude-Usage-0.1.0-arm64.dmg",
                                         "/Volumes/My Claude Usage 0.1.0-arm64");

        assert.deepEqual(findOwnVolumes(info), ["/Volumes/My Claude Usage 0.1.0-arm64"]);
    });

    it("shouldFindEveryCopy", () => {
        let info: string = describeImage("/Users/sam/R&amp;D/My-Claude-Usage-0.1.0-arm64.dmg",
                                         "/Volumes/My Claude Usage 0.1.0")
            + describeImage("/Users/sam/Downloads/My-Claude-Usage-0.2.0-x64 (1).dmg",
                            "/Volumes/My Claude Usage 0.2.0 1");

        assert.deepEqual(findOwnVolumes(info), ["/Volumes/My Claude Usage 0.1.0", "/Volumes/My Claude Usage 0.2.0 1"]);
    });

    it("shouldLeaveOtherDisksAlone", () => {
        let info: string = describeImage("/Users/sam/Downloads/Other.dmg", "/Volumes/Other")
            + describeImage("/Users/sam/Backup.dmg", "/Volumes/My Claude Usage backup")
            + describeImage("/Users/sam/My-Claude-Usage-0.1.0-arm64.dmg", "/Volumes/Renamed");

        assert.deepEqual(findOwnVolumes(info), []);
        assert.deepEqual(findOwnVolumes(""), []);
    });
});
