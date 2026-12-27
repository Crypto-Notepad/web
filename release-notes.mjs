// Prints the notes for the release on GitHub: the section of the changelog and the checksum of the file
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const section = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m).find((text) => text.startsWith(`${version} (`));
if (!section) {
    throw new Error(`CHANGELOG.md has no section with a date for ${version}`);
}
const checksum = createHash('sha256').update(readFileSync('dist/crypto-notepad.html')).digest('hex');
console.log(`**[Open the app](https://crypto-notepad.github.io/web/)**, or download **Crypto.Notepad.html** below and open it from the disk.

${section.slice(section.indexOf('\n')).trim()}

## Checksum of the file
**SHA-256**: \`${checksum}\``);
