const { resolve, join, dirname } = require('node:path');
const { readFile } = require('node:fs/promises');
const root = resolve(__dirname, '..');
const plugin = resolve(root, '../..');
const esbuild = require(join(plugin, 'backend/node_modules/esbuild'));
const source = join(plugin, 'backend/src/core/features');
// Bundle the plugin's exact parser; expose its head scan only in this generated bundle.
esbuild.build({ stdin: { contents: `export { extractSessionInfo, scanTail, scanHead } from ${JSON.stringify(join(source, 'extractSessionInfo.ts'))}; export { getProjectSessionsPath } from ${JSON.stringify(join(source, 'getProjectSessionsPath.ts'))}; export { readSessionTitleOverrides } from ${JSON.stringify(join(source, 'sessionTitleOverrides.ts'))}; export { readRegistry, readSnapshot, writeSnapshot } from ${JSON.stringify(join(source, 'account-store.ts'))}; export { readUsageSnapshot, writeUsageSnapshot, readCooldownUntil, armCooldown, clearCooldown } from ${JSON.stringify(join(source, 'usage-cache.ts'))};`, resolveDir: root, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: join(root, 'dist/session-source.mjs'),
  plugins: [{ name: 'expose-source-head', setup(build) { build.onLoad({ filter: /extractSessionInfo\.ts$/ }, async ({ path }) => ({ contents: await readFile(path, 'utf8') + '\nexport { scanHead };', loader: 'ts' })); } }],
}).catch(error => { console.error(error.message); process.exitCode = 1; });
// Reuse the exact composer binding rules in Desktop forms and API validation.
esbuild.build({stdin:{contents:`export { conflictingBinding } from ${JSON.stringify(join(plugin,'webview/src/utils/composerShortcut.ts'))}; export { resolveComposerShortcuts, resolveFollowUpBehavior } from ${JSON.stringify(join(plugin,'backend/src/shared/composer-shortcut.ts'))}; export { formatShortcut, parseShortcut, matchesShortcut } from ${JSON.stringify(join(plugin,'webview/src/utils/shortcut.ts'))};`,resolveDir:root,loader:'ts'},bundle:true,platform:'neutral',format:'esm',outfile:join(root,'dist/chat-shortcuts.mjs'),alias:{'@/shared':join(plugin,'backend/src/shared/composer-shortcut.ts'),'@/config/environment':join(plugin,'webview/src/config/environment.ts')}}).catch(error=>{console.error(error.message);process.exitCode=1;});

require('./build-chat-settings-copy.cjs');

esbuild.build({stdin:{contents:'export {QRCodeSVG} from '+JSON.stringify(join(dirname(require.resolve('qrcode.react',{paths:[join(plugin,'webview')]})),'esm/index.js'))+';',resolveDir:root,loader:'js'},bundle:true,platform:'browser',format:'esm',external:['react','react/jsx-runtime'],outfile:join(root,'dist/tunnel-qr.mjs')}).catch(error=>{console.error(error.message);process.exitCode=1;});

// Copy only literal upstream voice catalogs; no plugin UI or runtime is executed here.
const {writeFileSync,mkdirSync}=require('node:fs');
mkdirSync(join(root,'dist'),{recursive:true});
writeFileSync(join(root,'dist/read-aloud-catalog.mjs'),'export const readAloudLanguages = '+JSON.stringify(require('./settings-inventory.cjs').inventory().readAloudLanguages)+';\n');
