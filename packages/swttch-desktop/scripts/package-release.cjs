const { readdirSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = resolve(__dirname, '..');
const version = require('../src-tauri/tauri.conf.json').version;
const output = join(root, 'artifacts/release');
mkdirSync(output, { recursive: true });
const bundle = join(root, 'src-tauri/target/release/bundle');
let filename, minimumOS, label;
const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
if (process.platform === 'darwin') {
  filename = `Swttch_${version}_${arch}.zip`;
  const app = join(bundle, 'macos/Swttch.app');
  if (!existsSync(app)) throw new Error('Build the production .app first');
  // Ad-hoc sealing makes the bundle internally valid without claiming Developer ID notarization.
  execFileSync('codesign', ['--force', '--sign', '-', app]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, join(output, filename)]);
  minimumOS = 'macOS 13.5'; label = process.arch === 'arm64' ? 'macOS · Apple silicon' : 'macOS · Intel';
} else {
  if (process.platform === 'win32') {
    const main = readFileSync(join(root, 'src-tauri/target/release/swttch-desktop.exe'));
    const pe = main.readUInt32LE(0x3c);
    if (main.readUInt32LE(pe) !== 0x4550 || main.readUInt16LE(pe + 24 + 68) !== 2) throw new Error('The production app must use the Windows GUI subsystem');
  }
  const format = process.platform === 'linux' ? 'deb' : process.platform === 'win32' ? 'nsis' : null;
  if (!format) throw new Error('Unsupported release platform');
  const files = readdirSync(join(bundle, format)).filter(name => name.endsWith(format === 'deb' ? '.deb' : '.exe'));
  if (files.length !== 1) throw new Error('Expected exactly one production installer');
  filename = files[0]; copyFileSync(join(bundle, format, filename), join(output, filename));
  minimumOS = format === 'deb' ? 'Ubuntu 24.04 or later · WebKitGTK 4.1' : 'Windows 10 or later';
  label = format === 'deb' ? `Linux · ${process.arch}` : `Windows · ${process.arch}`;
}
const bytes = readFileSync(join(output, filename));
const platform = `${{ darwin:'macos', win32:'windows', linux:'linux' }[process.platform]}-${process.arch}`;
const metadata = { platform, label, filename, url:`https://github.com/Swttch/swttch-desktop/releases/download/v${version}/${filename}`, sha256:createHash('sha256').update(bytes).digest('hex'), bytes:bytes.length, minimumOS, signed:false };
writeFileSync(join(output, `${platform}.json`), JSON.stringify(metadata, null, 2) + '\n');
writeFileSync(join(output, `${filename}.sha256`), `${metadata.sha256}  ${filename}\n`);
console.log(JSON.stringify(metadata));
