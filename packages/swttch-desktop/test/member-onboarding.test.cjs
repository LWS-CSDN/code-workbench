const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join, dirname } = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const React = require('react');
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query');
const { JSDOM } = require(require.resolve('jsdom', { paths: [join(__dirname, '../../../webview')] }));

async function fixture(t, legacyInstallation, licenseLink, manualSplash = false, options = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost', pretendToBeVisual: true });
  const names = ['window', 'document', 'navigator', 'HTMLElement', 'Node'];
  const saved = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: dom.window[name] });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } });
  const empty = { activeAccountId: null, accounts: [], legacyInstallation };
  const signedIn = { activeAccountId: 'member-a', accounts: [{ id: 'member-a', email: 'a@example.test' }], legacyInstallation };
  let finish, opened = [], notices = [], startedProviders = [];
  const poll = new Promise(resolve => { finish = () => resolve({ ...signedIn, licenseLink }); });
  const api = {
    memberEmailAuth: options.emailAuth,
    memberAccounts: () => options.accounts || Promise.resolve(options.signedIn ? signedIn : empty),
    memberAuthConfig: async () => ({ ready: true, providers: { google: true, github: true, email: true } }),
    beginMemberLogin: async provider => { startedProviders.push(provider); return ({ id: 'request-a', userCode: 'ABCD1234', url: 'https://just-swttch.com/login?user_code=ABCD1234', interval: 1 }); },
    pollMemberLogin: () => options.denied ? Promise.resolve({ denied: true }) : poll,
    cancelMemberLogin: async () => {},
  };
  let now = 0, nextTimer = 0; const timers = new Map();
  dom.window.setTimeout = (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, at: now + delay }); return id; };
  dom.window.clearTimeout = id => timers.delete(id);
  dom.window.setInterval = (callback, delay) => { const id = ++nextTimer; timers.set(id, { callback, at: now + delay, interval: delay }); return id; };
  dom.window.clearInterval = id => timers.delete(id);
  async function advance(ms) { now += ms; await React.act(async () => { for (const [id, timer] of timers) if (timer.at <= now) { if (timer.interval) timer.at = now + timer.interval; else timers.delete(id); timer.callback(); } }); await flush(); }
  if (options.reducedMotion) dom.window.matchMedia = query => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} });
  dom.window.open = url => { opened.push(url); };
  const filename = join(__dirname, '../renderer/src/MemberAuth.tsx');
  const loaded = new Module(filename, module);
  loaded.filename = filename; loaded.paths = Module._nodeModulePaths(dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  const general = { language: 'korean', direction: 'auto' };
  const state = { values: { general }, load: async () => {} };
  loaded.require = name => {
    if (name.endsWith('.png') || name.endsWith('.svg') || name.endsWith('.jpg')) return { default: name };
    if (name === './api') return { desktopApi: api };
    if (name === './query-client') return { queryClient };
    if (name === './settings/store') return { initializeDeviceSettings: async () => {}, settingsStore: { getState: () => state }, useSettingsStore: selector => selector(state) };
    if (name === './i18n') return require('./i18n-fixture.cjs');
    if (name === 'react-hot-toast') return { __esModule: true, default: { success: message => notices.push(message) } };
    return originalRequire(name);
  };
  loaded._compile(ts.transpileModule(readFileSync(filename, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
  const { createRoot } = require('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  const flush = () => React.act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  t.after(async () => {
    await React.act(() => root.unmount()); queryClient.clear(); dom.window.close(); delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; }
  });
  await React.act(async () => { root.render(React.createElement(QueryClientProvider, { client: queryClient }, React.createElement(loaded.exports.MemberAuth, null, React.createElement('div', { 'data-workspace': true }, 'Workspace')))); });
  await flush();
  if (!manualSplash) { await advance(2000); await advance(800); }
  return { dom, flush, advance, opened, notices, startedProviders, finish, begin: async () => { const button = [...document.querySelectorAll('button')].find(button => button.textContent === 'Google로 계속'); assert.ok(button && !button.disabled); await React.act(async () => button.click()); await flush(); } };
}

for (const legacy of [false, true]) test(`start and browser-wait screens focus on a new Swttch user (legacy installation: ${legacy})`, async t => {
  const f = await fixture(t, legacy, null);
  assert.notEqual(document.querySelector('h1').textContent, 'Swttch 로그인');
  assert.match(document.querySelector('h1').textContent, /아침|반가워요|저녁|밤/);
  const legalLinks = [...document.querySelectorAll('a')].map(a => a.href);
  assert.ok(legalLinks.includes('https://just-swttch.com/en/desktop/terms'));
  assert.ok(legalLinks.includes('https://just-swttch.com/en/desktop/privacy'));
  assert.doesNotMatch(document.body.textContent, /JetBrains|제트브레인|플러그인|라이선스|Allround|올라운더/);
  assert.doesNotMatch(document.body.textContent, /무료 플랜|에이전트 계정/);
  await f.begin();
  assert.equal(f.opened.length, 1);
  assert.doesNotMatch(document.body.textContent, /ABCD1234|같은지 확인/);
  assert.match(document.querySelector('h1').textContent, /Google.*로그인/);
  assert.doesNotMatch(document.body.textContent, /JetBrains|제트브레인|플러그인|라이선스|Allround|올라운더/);
  assert.deepEqual(f.notices, []);
});

for (const linked of [true, false]) test(`legacy license result is announced only after successful linking (${linked})`, async t => {
  const f = await fixture(t, true, linked ? { linked: true } : { error: 'verification-unavailable' });
  await f.begin();
  assert.deepEqual(f.notices, []);
  await React.act(async () => f.finish());
  for (let attempt = 0; attempt < 25 && !document.querySelector('[data-workspace]'); attempt++) await f.flush();
  assert.ok(document.querySelector('[data-workspace]'));
  assert.equal(f.notices.length, linked ? 1 : 0);
  if (linked) assert.match(f.notices[0], /JetBrains.*올라운더.*연결/);
});

test('splash holds for two seconds then reveals in-app login without opening a browser', async t => {
 const f = await fixture(t, false, null, true);
 assert.ok(document.querySelector('[data-splash]'));
 assert.equal(document.querySelector('input[type=email]'), null);
 await f.advance(1999); assert.equal(document.querySelector('input[type=email]'), null);
 await f.advance(1); await f.advance(800);
 assert.equal(document.querySelector('[data-splash]'), null);
 assert.ok(document.querySelector('input[type=email]'));
 assert.ok(document.querySelector('input[type=password]'));
 assert.equal(f.opened.length, 0);
});

test('slow account loading holds the splash beyond the minimum', async t => {
 let resolveAccounts;
 const accounts = new Promise(resolve => { resolveAccounts = resolve; });
 const f = await fixture(t, false, null, true, { accounts });
 await f.advance(5000);
 assert.ok(document.querySelector('[data-splash]'));
 assert.equal(document.querySelector('input[type=email]'), null);
 await React.act(async () => resolveAccounts({ activeAccountId: null, accounts: [], legacyInstallation: false }));
 await f.flush(); await f.advance(800);
 assert.equal(document.querySelector('[data-splash]'), null);
 assert.ok(document.querySelector('input[type=email]'));
});
test('a valid saved session goes from splash directly to the workspace', async t => {
 const f = await fixture(t, false, null, true, { signedIn: true });
 assert.equal(document.querySelector('[data-workspace]'), null);
 await f.advance(2000); await f.advance(800);
 assert.ok(document.querySelector('[data-workspace]'));
 assert.equal(document.querySelector('input[type=email]'), null);
 assert.equal(f.opened.length, 0);
});

test('the GitHub button starts GitHub authentication independently of Google', async t => {
 const f = await fixture(t, false, null);
 const button = [...document.querySelectorAll('button')].find(button => button.textContent === 'GitHub로 계속');
 assert.ok(button && !button.disabled);
 await React.act(async () => button.click()); await f.flush();
 assert.deepEqual(f.startedProviders, ['github']);
});

test('example reviews advance automatically without navigation or playback buttons', async t => {
 const f = await fixture(t, false, null);
 const current = () => document.querySelector('[data-review-active="true"] blockquote')?.textContent;
 assert.doesNotMatch(document.querySelector('[data-review-carousel]')?.textContent || '', /예시 리뷰/);
 assert.equal(document.querySelector('[data-review-carousel]').querySelectorAll('button').length, 0);
 const first = current(); assert.ok(first);
 await f.advance(7000); const second = current(); assert.notEqual(second, first);
 const button = label => [...document.querySelectorAll('button')].find(b => b.textContent === label);
 await React.act(async () => button('회원가입').click()); await f.flush();
 assert.equal(current(), second);
 assert.equal(document.querySelector('h1').textContent, 'Swttch 회원가입');
 await f.advance(7000); assert.notEqual(current(), second);
});

test('review autoplay pauses while the review area has keyboard focus', async t => {
 const f = await fixture(t, false, null);
 const current = () => document.querySelector('[data-review-active="true"] blockquote')?.textContent;
 const area = document.querySelector('[data-review-carousel]');
 await React.act(async () => area.focus());
 assert.equal(document.activeElement, area);
 const first = current(); await f.advance(14000); assert.equal(current(), first);
 await React.act(async () => area.blur());
 await f.advance(7000); assert.notEqual(current(), first);
});

test('reduced motion keeps reviews stationary without playback controls', async t => {
 const f = await fixture(t, false, null, false, { reducedMotion: true });
 const current = () => document.querySelector('[data-review-active="true"] blockquote')?.textContent;
 const first = current(); await f.advance(21000); assert.equal(current(), first);
 assert.equal(document.querySelector('[data-review-carousel]').querySelectorAll('button').length, 0);
});

test('review text, roles and sign-in errors have entries in every supported shell locale', async () => {
 const { shellCatalogs } = await import('../src/shell-catalogs.mjs');
 const keys = [
  'Reviews', 'Carousel', 'Independent developer', 'Full-stack developer', 'Product engineer',
  'My conversations and projects finally have a place together. It is easier to pick up where I left off.',
  'A chat beside my terminal, another task in the next tab. I can arrange my workspace around the way I work.',
  'Less jumping between windows. More room to focus on the thing I am building.',
  'The email or password is incorrect. Try again or reset your password.',
  'Could not verify this sign-in request. Restart Swttch and try again.',
 ];
 for (const [locale, catalog] of Object.entries(shellCatalogs)) for (const key of keys) assert.ok(catalog[key]?.trim(), `${locale}: ${key}`);
});

test('a hidden document pauses reviews until it becomes visible again', async t => {
 const f = await fixture(t, false, null);
 const current = () => document.querySelector('[data-review-active="true"] blockquote')?.textContent;
 const first = current();
 await React.act(async () => {
   Object.defineProperty(document, 'hidden', { configurable: true, value: true });
   document.dispatchEvent(new f.dom.window.Event('visibilitychange'));
 });
 await f.advance(21000); assert.equal(current(), first);
 await React.act(async () => {
   Object.defineProperty(document, 'hidden', { configurable: true, value: false });
   document.dispatchEvent(new f.dom.window.Event('visibilitychange'));
 });
 await f.advance(7000); assert.notEqual(current(), first);
});

test('password visibility is reversible and recovery and signup are placed in context', async t => {
 const f = await fixture(t, false, null);
 const button = text => [...document.querySelectorAll('button')].find(b => b.textContent === text);
 const password = document.querySelector('input[autocomplete="current-password"]');
 const show = document.querySelector('button[aria-label="비밀번호 표시"]');
 assert.ok(show);
 await React.act(async () => show.click()); assert.equal(password.type, 'text');
 await React.act(async () => document.querySelector('button[aria-label="비밀번호 숨기기"]').click()); assert.equal(password.type, 'password');
 assert.match(document.querySelector('[data-signup-prompt]').textContent, /계정이 없으신가요/);
 assert.ok(document.querySelector('[data-password-heading]').contains(button('비밀번호를 잊으셨나요?')));
 assert.match(document.querySelector('footer').textContent, /계속 진행하면/);
 assert.ok(document.querySelector('footer a[href$="/desktop/terms"]'));
 await React.act(async () => button('회원가입').click()); await f.flush();
 const toggles = [...document.querySelectorAll('button[aria-label="비밀번호 표시"]')];
 assert.equal(toggles.length, 2);
 await React.act(async () => toggles[1].click());
 assert.equal(document.querySelector('input[autocomplete="new-password"]').type, 'password');
 assert.equal(document.querySelectorAll('input[autocomplete="new-password"]')[1].type, 'text');
});

test('review profiles include names and local portraits without dot indicators', async t => {
 await fixture(t, false, null);
 const review = document.querySelector('[data-review-active="true"]');
 assert.match(review.textContent, /박지나/);
 assert.match(review.querySelector('img').getAttribute('src'), /jina-park/);
 assert.equal(document.querySelector('.member-review-dots'), null);
});

test('GitHub browser wait names the selected provider without showing a device code', async t => {
 const f = await fixture(t, false, null);
 await React.act(async () => [...document.querySelectorAll('button')].find(b => b.textContent === 'GitHub로 계속').click()); await f.flush();
 assert.match(document.querySelector('h1').textContent, /GitHub.*로그인/);
 assert.doesNotMatch(document.body.textContent, /ABCD1234|같은지 확인/);
});

test('a browser denial returns to sign-in with an explanation', async t => {
 const f = await fixture(t, false, null, false, { denied: true });
 await f.begin(); await f.flush();
 assert.ok(document.querySelector('input[type=email]'));
 assert.match(document.body.textContent, /계정 연결을 거절했습니다/);
 assert.doesNotMatch(document.querySelector('h1').textContent, /로그인하는 중/);
});

test('email link waiting shows server deadline, expiry and a refreshed timer after resending without a code field', async t => {
 const actions = [];
 let clock = Date.now(), deadline = clock + 2000, ticket = 'a'.repeat(64);
 t.mock.method(Date, 'now', () => clock);
 const f = await fixture(t, false, null, false, { emailAuth: async input => {
  actions.push(input.action);
  if (input.action === 'resend') { ticket = 'b'.repeat(64); deadline = clock + 300000; }
  const verification = { ticket, expiresAt: new Date(deadline).toISOString(), status: 'pending' };
  return input.action === 'verification-status' ? { verification } : { verifyEmail: true, verification, sent: input.action === 'resend' };
 } });
 await React.act(async () => document.querySelector('form').dispatchEvent(new f.dom.window.Event('submit', { bubbles: true, cancelable: true }))); await f.flush();
 assert.equal(document.querySelector('input[autocomplete="one-time-code"]'), null);
 assert.match(document.body.textContent, /이 계정은 아직 이메일 인증이 완료되지 않았습니다/);
 assert.match(document.body.textContent, /로그인하려면 한 번만 인증해 주세요/);
 assert.match(document.body.textContent, /00:02/);
 assert.equal(actions.filter(action => action === 'ensure-verification').length, 1);
 clock += 3000; await f.advance(3000);
 assert.match(document.body.textContent, /인증 링크가 만료/);
 await React.act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === '인증 이메일 다시 보내기').click()); await f.flush();
 assert.match(document.body.textContent, /05:00/);
});
