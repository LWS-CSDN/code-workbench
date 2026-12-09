const { cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync, chmodSync } = require('node:fs');
const { resolve, join, relative } = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = resolve(__dirname, '..');

async function standaloneNode({ version = process.version, platform = process.platform, arch = process.arch, cacheRoot = join(root, 'artifacts/node-runtime'), fetcher = fetch, extractArchive } = {}) {
  const distribution = platform === 'win32' ? 'win' : platform;
  const name = `node-${version}-${distribution}-${arch}`;
  const cache = join(cacheRoot, name);
  const binary = platform === 'win32' ? join(cache, 'node.exe') : join(cache, 'bin/node');
  if (existsSync(binary)) return binary;
  mkdirSync(cacheRoot, { recursive: true });
  const archiveName = name + (platform === 'win32' ? '.zip' : '.tar.gz');
  const base = `https://nodejs.org/dist/${version}/`;
  const sums = await fetcher(base + 'SHASUMS256.txt'); if (!sums.ok) throw new Error(`Cannot read official Node checksums (${sums.status})`);
  const entry = (await sums.text()).split('\n').map(line => line.trim().split(/\s+/)).find(parts => parts[1] === archiveName);
  if (!entry) throw new Error(`No official Node archive for ${platform}/${arch}`);
  const response = await fetcher(base + archiveName); if (!response.ok) throw new Error(`Cannot download official Node (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== entry[0]) throw new Error('Official Node archive checksum mismatch');
  const archive = join(cacheRoot, archiveName); writeFileSync(archive, bytes);
  if (extractArchive) await extractArchive({ archive, destination: cacheRoot, platform });
  else if (platform === 'win32') {
    const quote = value => "'" + value.replaceAll("'", "''") + "'";
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(resolve(cache, '..'))} -Force`]);
  } else execFileSync('tar', ['-xzf', archive, '-C', resolve(cache, '..')]);
  if (!existsSync(binary)) throw new Error('The official Node archive did not contain its executable');
  return binary;
}

async function prepareRuntime({ backend = resolve(root, '../../backend/dist'), webview = resolve(root, '../../webview/dist'), nodeBinary, output = join(root, 'artifacts/tauri-runtime') } = {}) {
  if (!existsSync(join(backend, 'backend.mjs')) || !existsSync(join(webview, 'index.html'))) throw new Error('Build the plugin runtime first: bash ./scripts/build.sh runtime-build');
  nodeBinary ||= process.env.SWTTCH_NODE_BINARY || await standaloneNode();
  rmSync(output, { recursive: true, force: true }); mkdirSync(output, { recursive: true });
  cpSync(backend, join(output, 'backend'), { recursive: true, filter: path => !path.endsWith('.map') });
  cpSync(webview, join(output, 'webview'), { recursive: true, filter: path => !path.endsWith('.map') });
  const executable = process.platform === 'win32' ? 'node.exe' : 'node'; cpSync(nodeBinary, join(output, executable));
  if (process.platform !== 'win32') chmodSync(join(output, executable), 0o755);
  const files = {};
  function collect(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) collect(path);
      else if (entry.isFile()) files[relative(output, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  }
  collect(output);
  const pluginVersion = readFileSync(resolve(root, '../../gradle.properties'), 'utf8').match(/^pluginVersion=(.+)$/m)?.[1]?.trim();
  const report = { pluginVersion, node: executable, nodeVersion: process.version, platform: process.platform, arch: process.arch, files };
  writeFileSync(join(output, 'manifest.json'), JSON.stringify(report, null, 2) + '\n');
  return report;
}
if (require.main === module) prepareRuntime().then(report => console.log(`Prepared external chat runtime: ${Object.keys(report.files).length} files, Node ${report.nodeVersion}`)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { prepareRuntime, standaloneNode };
