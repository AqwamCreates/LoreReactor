// scripts/build-sidecar.mjs
// Packages the desktop server with Node.js (MIT). Bun's compiled binaries statically link LGPL code.
// Usage: node scripts/build-sidecar.mjs <rust-target-triple>
import { build } from 'esbuild';
import { exec } from '@yao-pkg/pkg';
import { mkdirSync, writeFileSync } from 'node:fs';

const TARGETS = {
    'x86_64-pc-windows-msvc': 'node24-win-x64',
    'x86_64-unknown-linux-gnu': 'node24-linux-x64',
    'aarch64-apple-darwin': 'node24-macos-arm64',
    'x86_64-apple-darwin': 'node24-macos-x64',
};
// Packages with compiled addons stay outside the bundle so pkg can copy them whole.
const NATIVE = ['node-pty', '@jitsi/robotjs', 'serialport', '@serialport', 'get-windows'];

const triple = process.argv[2];
const target = TARGETS[triple];
if (!target) throw new Error(`Pass one of: ${Object.keys(TARGETS).join(', ')}`);

mkdirSync('build-sidecar', { recursive: true });
mkdirSync('src-tauri/binaries', { recursive: true });

await build({
    entryPoints: ['src/backend_src/server.ts'],
    outfile: 'build-sidecar/server.cjs',
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    define: { 'import.meta.url': 'importMetaUrl' },
    banner: { js: "const importMetaUrl = require('url').pathToFileURL(__filename).href;" },
    external: ['node-pty', '@jitsi/robotjs', 'serialport', 'vigemclient', 'loopback-capture', '@mapbox/node-pre-gyp', 'mock-aws-s3', 'aws-sdk', 'nock'],
    logLevel: 'warning',
});

writeFileSync('build-sidecar/pkg.json', JSON.stringify({
    name: 'server',
    bin: 'server.cjs',
    pkg: { assets: NATIVE.map((name) => `../node_modules/${name}/**/*`) },
}));

const extension = triple.includes('windows') ? '.exe' : '';
await exec([
    'build-sidecar/server.cjs',
    '--config', 'build-sidecar/pkg.json',
    '--targets', target,
    '--output', `src-tauri/binaries/server-${triple}${extension}`,
    '--fallback-to-source',
]);
