// Makes dist: the files for a website, and crypto-notepad.html, which has everything inside
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
// New versions of the app are looked for here, only if the user agrees. Own copies can have an empty string to remove it
const originalAddress = 'https://crypto-notepad.github.io/web/';

/** The last commit that changed the app, so a commit that changes only the documentation is not a new version. Empty without git, for example in a ZIP file */
function getCommit() {
    const git = (...args) => execFileSync('git', [...args, '--', 'src', 'static', 'build.mjs', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'LICENSE'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    try {
        const commit = git('log', '-1', '--format=%H');
        return commit && `(<a href="https://github.com/Crypto-Notepad/web/commit/${commit}" target="_blank" rel="noopener noreferrer">${commit.slice(0, 7)}</a>${git('status', '--porcelain') && ', changed'})`;
    } catch {
        return '';
    }
}

const read = (name) => readFileSync(`src/${name}`, 'utf8');
const options = { bundle: true, write: false, minify: true, format: 'esm', target: ['es2022', 'safari16'], legalComments: 'none', charset: 'utf8', logLevel: 'warning', loader: { '.txt': 'text' } };

async function bundle(entry, extra = {}) {
    return (await build({ ...options, ...extra, entryPoints: [`src/${entry}`] })).outputFiles[0].text.trimEnd();
}

const workerSource = await bundle('crypto-worker.ts', { format: 'iife' });
const bundleMain = (isSingleFile) => bundle('main.ts', {
    define: { VERSION: JSON.stringify(version), IS_SINGLE_FILE: String(isSingleFile), ORIGINAL_ADDRESS: JSON.stringify(originalAddress) },
    plugins: [{
        name: 'worker',
        setup(api) {
            api.onResolve({ filter: /^crypto-worker-source$/ }, () => ({ path: 'crypto-worker-source', namespace: 'worker' }));
            api.onLoad({ filter: /.*/, namespace: 'worker' }, () => ({ contents: workerSource, loader: 'text' }));
        }
    }]
});
const css = (await build({ ...options, entryPoints: ['src/style.css'] })).outputFiles[0].text.trimEnd();

// The colors are the same as in the Fluent Color set of the Windows app
const colors = { New: 'green', Open: 'amber', Recent: 'green', Save: 'blue', SaveAs: 'blue', Key: 'amber', Lock: 'amber', Find: 'blue', Export: 'blue', PasswordGenerator: 'amber', Undo: 'blue', Redo: 'blue', DateTime: 'green', ReadOnly: 'gray', More: 'gray', Settings: 'gray', Themes: 'amber', SaveAndClose: 'blue', DeleteFile: 'red', Cut: 'red', Copy: 'blue', Paste: 'blue', SelectAll: 'blue', ClearText: 'red', WordWrap: 'blue', ClearClipboard: 'red', Eye: 'gray', EyeOff: 'gray', LargeKey: 'amber', LargeKeys: 'amber', Update: 'blue', General: 'blue', Editor: 'amber', Security: 'green', About: 'blue' };
const outlines = Object.fromEntries(read('icons.txt').split('\n').filter((line) => line && !line.startsWith('#')).map((line) => {
    const [name, size, ...path] = line.split(' ');
    return [name, { size, path: path.join(' ') }];
}));
const icon = (name, classes = '') =>
    `<svg data-icon="${name}" class="${[colors[name], classes].filter(Boolean).join(' ')}" viewBox="0 0 ${outlines[name].size} ${outlines[name].size}" width="20" height="20" aria-hidden="true"><path d="${outlines[name].path}"/></svg>`;

const values = {
    ...Object.fromEntries(Object.keys(colors).map((name) => [name, icon(name)])),
    LargeLock: icon('Lock'),
    EyeButton: `<button type="button" class="eye" aria-label="Show the password" aria-pressed="false">${icon('Eye', 'shown')}${icon('EyeOff', 'hidden')}</button>`,
    KeyFileField: '<input type="text" name="keyFile" readonly {{private}}>\n' +
        '<button type="button" class="select-key-file" aria-label="Select a key file">…</button>\n' +
        '<button type="button" class="clear-key-file" aria-label="Remove the key file" hidden>✕</button>',
    GeneratorButton: `<button type="button" class="generate-password" aria-label="Generate a password" title="Password Generator">${icon('PasswordGenerator')}</button>`,
    GeneratorDialog: read('generator.html').trimEnd(),
    // Browsers and password managers must not remember what is typed
    private: 'autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore',
    version,
    commit: getCommit()
};

const insert = (html, values) => html.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (values[name] === undefined) {
        throw new Error(`Unknown value ${name}`);
    }
    return values[name];
});

// The placeholder of the key file is set on its block, because the same field is used in different windows
const page = insert(insert(read('index.html').replace(/\{\{(csp|icon|head|script|licenses)\}\}/g, '[[$1]]'), values), values)
    .replace(/data-placeholder="([^"]+)">(\s*)<input/g, (_, text, space) => `>${space}<input placeholder="${text}" aria-label="${text}"`)
    .replace(/\[\[(\w+)\]\]/g, '{{$1}}');

const getChecksum = (content) => `sha256-${createHash('sha256').update(content).digest('base64')}`;
const getHash = (text) => `'${getChecksum(text)}'`;
// In the addresses, so after an update the browser doesn't mix new files with the old ones it remembers
const getVersion = (content) => createHash('sha256').update(content).digest('hex').slice(0, 16);
// Nothing can be loaded from other websites. Only the file about the latest version can be requested. WebAssembly is needed for Argon2id
const getPolicy = (parts) => Object.entries({ 'default-src': "'none'", 'base-uri': "'none'", 'form-action': "'none'", 'require-trusted-types-for': "'script'", 'trusted-types': 'crypto-notepad', ...originalAddress && { 'connect-src': `${originalAddress}version.json` }, ...parts }).map((part) => part.join(' ')).join('; ');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('static', 'dist', { recursive: true });

// The licenses require their texts in every copy
const licenses = [
    ['Crypto Notepad', readFileSync('LICENSE', 'utf8')],
    ['hash-wasm, https://github.com/Daninet/hash-wasm', readFileSync('node_modules/hash-wasm/LICENSE', 'utf8')],
    ['EFF Long Wordlist for Passphrases, https://www.eff.org/dice', 'Copyright Electronic Frontier Foundation (EFF), https://www.eff.org/copyright\n' +
        'Licensed under the Creative Commons Attribution License (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/\n' +
        'The list is used without changes, as a file with one word in a line.'],
    ['Fluent UI System Icons, https://github.com/microsoft/fluentui-system-icons', read('icons.txt').split('\n').filter((line) => line.startsWith('#')).slice(3).map((line) => line.slice(2)).join('\n')],
    ['Tabler Icons, https://github.com/tabler/tabler-icons', read('icon-sets.txt').split('\n').filter((line) => line.startsWith('#')).slice(4).map((line) => line.slice(2)).join('\n')]
].map(([name, text]) => `${name}\n\n${text.trim()}`).join('\n\n\n').replaceAll('--', '- -');

const js = await bundleMain(false);
writeFileSync('dist/main.js', js);
writeFileSync('dist/style.css', css);
writeFileSync('dist/index.html', insert(page, {
    licenses,
    csp: getPolicy({ 'script-src': "'self' 'wasm-unsafe-eval'", 'style-src': "'self'", 'img-src': "'self'", 'manifest-src': "'self'", 'worker-src': "'self' blob:" }),
    icon: 'icon-192.png',
    head: '<link rel="icon" href="icon-192.png">\n    <link rel="apple-touch-icon" href="apple-touch-icon.png">\n    <link rel="manifest" href="manifest.webmanifest">\n    <link rel="stylesheet" href="style.css?v=' + getVersion(css) + '">',
    script: `<script type="module" src="main.js?v=${getVersion(js)}"></script>`
}));

const singleJs = await bundleMain(true);
const iconData = `data:image/png;base64,${readFileSync('static/icon-192.png').toString('base64')}`;
writeFileSync('dist/crypto-notepad.html', insert(page, {
    licenses,
    csp: getPolicy({ 'script-src': `${getHash(singleJs)} 'wasm-unsafe-eval'`, 'style-src': getHash(css), 'img-src': 'data:', 'worker-src': 'blob:' }),
    icon: iconData,
    head: `<link rel="icon" href="${iconData}">\n    <style>${css}</style>`,
    script: `<script type="module">${singleJs}</script>`
}));

const paths = ['./', 'main.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'shortcut-new.png', 'shortcut-open.png'];
const files = paths.map((path) => [path, getChecksum(readFileSync(`dist/${path === './' ? 'index.html' : path}`))]);
const changes = (readFileSync('CHANGELOG.md', 'utf8').split(/^## /m).find((section) => section.split(/\s/)[0] === version) ?? '')
    .split('\n').filter((line) => line.startsWith('* ')).map((line) => line.slice(2).replace(/\*\*|`/g, ''));
writeFileSync('dist/version.json', JSON.stringify({
    version,
    changes,
    sha256: createHash('sha256').update(readFileSync('dist/crypto-notepad.html')).digest('hex'),
    hash: getVersion(JSON.stringify(files)),
    files
}, null, 4));
writeFileSync('dist/service-worker.js', read('service-worker.js').replace('{{paths}}', JSON.stringify(paths)));
