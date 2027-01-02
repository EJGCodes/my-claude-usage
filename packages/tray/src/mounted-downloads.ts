// Finds the app's own downloads among a Mac's open disk images, from what "hdiutil info -plist" prints

// How electron-builder names the .dmg, and the volume it opens as
const IMAGE_NAME = "My-Claude-Usage-";
const VOLUME_PATH = "/Volumes/My Claude Usage";

function decodeText(text: string): string {
    return text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

// Each image's file is listed before the places it's open at. Both names have to match, so nothing else is ejected
export function findOwnVolumes(info: string): string[] {
    let entries: RegExpMatchArray[] = Array.from(
        info.matchAll(/<key>(image-path|mount-point)<\/key>\s*<string>([^<]*)<\/string>/g)
    );
    let volumes: string[] = [];
    let isOwnImage: boolean = false;

    for (let i = 0; i < entries.length; i++) {
        let value: string = decodeText(entries[i]![2]!);

        if (entries[i]![1] == "image-path") {
            let fileName: string = value.slice(value.lastIndexOf("/") + 1);

            isOwnImage = fileName.startsWith(IMAGE_NAME) && fileName.endsWith(".dmg");
        }
        else if (isOwnImage && value.startsWith(VOLUME_PATH)) {
            volumes.push(value);
        }
    }

    return volumes;
}
