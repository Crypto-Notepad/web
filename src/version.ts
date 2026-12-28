/** The description of a version that is published next to the app */
export interface VersionInfo {
    version: string;
    changes: string[];
    /** The checksum of the HTML file */
    sha256: string;
}

/** The window of a new version is short: the first changes of the changelog are the most important ones */
export const maxChanges = 6;
export const maxLength = 90;

const pattern = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9a-z.-]{1,30}))?$/;

/** The file comes from the internet, so everything in it is checked */
export function parseVersionInfo(value: unknown): VersionInfo {
    const { version, changes, sha256 } = Object(value) as Record<string, unknown>;
    if (typeof version !== 'string' || !pattern.test(version) || !Array.isArray(changes) || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
        throw new Error('The description of the latest version is damaged.');
    }
    return { version, sha256, changes: changes.filter((change) => typeof change === 'string').slice(0, maxChanges).map((change) => change.length > maxLength ? `${change.slice(0, maxLength - 1).trimEnd()}…` : change) };
}

/** By the rules of semver.org: 1.0.0-beta.2 < 1.0.0-beta.10 < 1.0.0 */
export function isNewer(version: string, than: string): boolean {
    const [first, second] = [version, than].map((text) => {
        const [, major, minor, patch, stage] = pattern.exec(text) ?? [];
        return { numbers: [major, minor, patch].map(Number), stage: stage?.split('.') };
    });
    for (let i = 0; i < 3; i++) {
        if (first.numbers[i] !== second.numbers[i]) {
            return first.numbers[i] > second.numbers[i];
        }
    }
    if (!first.stage || !second.stage) {
        return !first.stage && second.stage !== undefined;
    }
    for (let i = 0; i < Math.max(first.stage.length, second.stage.length); i++) {
        const [a, b] = [first.stage[i], second.stage[i]];
        if (a === b) {
            continue;
        }
        if (a === undefined || b === undefined) {
            return b === undefined;
        }
        const [isNumberA, isNumberB] = [a, b].map((part) => /^\d+$/.test(part));
        return isNumberA && isNumberB ? Number(a) > Number(b) : isNumberA === isNumberB ? a > b : isNumberB;
    }
    return false;
}
