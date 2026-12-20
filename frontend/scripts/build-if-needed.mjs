import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    writeFileSync
} from 'node:fs';
import {dirname, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const frontendDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const projectDir = resolve(frontendDir, '..');
const staticDir = resolve(projectDir, 'src', 'main', 'resources', 'static');
const outputMarker = resolve(frontendDir, 'node_modules', '.lan-streamer-build.sha256');
const dependencyMarker = resolve(frontendDir, 'node_modules', '.lan-streamer-lock.sha256');

function filesIn(directory) {
    if (!existsSync(directory)) return [];

    return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
        const path = resolve(directory, entry.name);
        return entry.isDirectory() ? filesIn(path) : entry.isFile() ? [path] : [];
    });
}

function fingerprint(files, environment = false) {
    const hash = createHash('sha256');

    for (const path of [...new Set(files)].sort()) {
        hash.update(relative(frontendDir, path).replaceAll('\\', '/'));
        hash.update('\0');
        hash.update(readFileSync(path));
        hash.update('\0');
    }

    if (environment) {
        for (const [key, value] of Object.entries(process.env)
            .filter(([name]) => name.startsWith('VITE_'))
            .sort(([a], [b]) => a.localeCompare(b))) {
            hash.update(`${key}=${value}\0`);
        }
    }

    return hash.digest('hex');
}

function hasBuiltAssets() {
    const indexPath = resolve(staticDir, 'index.html');
    if (!existsSync(indexPath)) return false;

    const html = readFileSync(indexPath, 'utf8');
    const js = html.match(/<script\b[^>]*\bsrc="([^"]+\.js)"/i)?.[1];
    const css = html.match(/<link\b[^>]*\bhref="([^"]+\.css)"/i)?.[1];

    return [js, css].every(asset =>
        asset && existsSync(resolve(staticDir, asset.replace(/^\/+/, '')))
    );
}

function runNpm(args) {
    const isWindows = process.platform === 'win32';
    const result = spawnSync(
        isWindows ? `npm.cmd ${args.join(' ')}` : 'npm',
        isWindows ? [] : args,
        {cwd: frontendDir, shell: isWindows, stdio: 'inherit'}
    );

    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}

const manifestFiles = ['package.json', 'package-lock.json']
    .map(name => resolve(frontendDir, name));
const dependencyHash = fingerprint(manifestFiles);
const installHash = existsSync(dependencyMarker)
    ? readFileSync(dependencyMarker, 'utf8').trim()
    : '';
const vitePath = resolve(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js');

if (installHash !== dependencyHash || !existsSync(vitePath)) {
    console.log('[frontend] Installing locked dependencies.');
    runNpm(['ci']);
    mkdirSync(dirname(dependencyMarker), {recursive: true});
    writeFileSync(dependencyMarker, `${dependencyHash}\n`);
}

const envFiles = readdirSync(frontendDir)
    .filter(name => name.startsWith('.env'))
    .map(name => resolve(frontendDir, name));
const inputs = [
    ...manifestFiles,
    ...['index.html', 'vite.config.js'].map(name => resolve(frontendDir, name)),
    ...['src', 'public', 'scripts'].flatMap(name => filesIn(resolve(frontendDir, name))),
    ...envFiles
];
const buildHash = fingerprint(inputs, true);
const previousHash = existsSync(outputMarker)
    ? readFileSync(outputMarker, 'utf8').trim()
    : '';

if (buildHash === previousHash && hasBuiltAssets()) {
    console.log('[frontend] Inputs unchanged; skipping Vite build.');
    process.exit(0);
}

console.log('[frontend] Inputs changed; building production assets.');
runNpm(['run', 'build']);
if (!hasBuiltAssets()) {
    throw new Error('Vite build completed without producing the expected JavaScript and CSS assets.');
}

mkdirSync(dirname(outputMarker), {recursive: true});
writeFileSync(outputMarker, `${buildHash}\n`);
