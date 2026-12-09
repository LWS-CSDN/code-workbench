import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { desktopApi, type MemberAccounts, type MemberLoginRequest } from './api';
import { queryClient } from './query-client';
import { t, i18n, useShellTranslation } from './i18n';
import { settingsStore, useSettingsStore, initializeDeviceSettings } from './settings/store';
import { interfaceLocale, interfaceDirection } from '../../src/interface-languages.mjs';
import appIcon from '../../assets/app-icon.png';
import googleIcon from '../../assets/auth/google-g.png';
import githubIcon from '../../assets/auth/github-white.svg';
import jinaPortrait from '../../assets/auth/reviews/jina-park.jpg';
import lucasPortrait from '../../assets/auth/reviews/lucas-martin.jpg';
import ashaPortrait from '../../assets/auth/reviews/asha-patel.jpg';
import { memberGreeting } from '../../src/member-greeting.mjs';

const exampleReviews = [
  { quote: 'My conversations and projects finally have a place together. It is easier to pick up where I left off.', role: 'Independent developer', name: 'Jina Park', image: jinaPortrait },
  { quote: 'A chat beside my terminal, another task in the next tab. I can arrange my workspace around the way I work.', role: 'Full-stack developer', name: 'Lucas Martin', image: lucasPortrait },
  { quote: 'Less jumping between windows. More room to focus on the thing I am building.', role: 'Product engineer', name: 'Asha Patel', image: ashaPortrait },
];

function ExampleReviews() {
  const [index, setIndex] = useState(0);
  const [engaged, setEngaged] = useState(false);
  const [focused, setFocused] = useState(false);
  const [canPlay, setCanPlay] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const narrow = window.matchMedia?.('(max-width: 720px)');
    const update = () => setCanPlay(!document.hidden && !reduced?.matches && !narrow?.matches);
    update();
    document.addEventListener('visibilitychange', update);
    reduced?.addEventListener('change', update);
    narrow?.addEventListener('change', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      reduced?.removeEventListener('change', update);
      narrow?.removeEventListener('change', update);
    };
  }, []);
  useEffect(() => {
    if (!canPlay || engaged || focused) return;
    const timer = window.setTimeout(() => setIndex(value => (value + 1) % exampleReviews.length), 7000);
    return () => window.clearTimeout(timer);
  }, [canPlay, engaged, focused, index]);
  return <aside data-review-carousel className="member-reviews" tabIndex={0} aria-label={t('Reviews')} aria-roledescription={t('Carousel')}
    onMouseEnter={() => setEngaged(true)} onMouseLeave={() => setEngaged(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false); }}>
    <div className="member-review-window">
      <div className="member-review-track" style={{ transform: `translateX(${(document.documentElement.dir === 'rtl' ? 1 : -1) * index * 100}%)` }} aria-live="off">
        {exampleReviews.map((review, reviewIndex) => <figure key={review.name} className="member-review" data-review-active={reviewIndex === index} aria-hidden={reviewIndex !== index} inert={reviewIndex !== index}>
          <svg className="member-review-quote-mark" width="56" height="44" viewBox="0 0 56 44" fill="currentColor" aria-hidden="true"><path d="M0 27C0 12 7 4 22 0v8C13 11 10 16 10 22h12v22H0V27Zm32 0C32 12 39 4 54 0v8c-9 3-12 8-12 14h12v22H32V27Z"/></svg>
          <blockquote>{t(review.quote)}</blockquote>
          <figcaption>
            <img className="member-review-avatar" src={review.image} alt="" width={42} height={42} />
            <span><span className="member-review-role">{t(review.name)}</span><span className="member-review-sample">{t(review.role)}</span></span>
          </figcaption>
        </figure>)}
      </div>
    </div>
  </aside>;
}

const key = ['desktop', 'member-accounts'] as const;
const MemberContext = createContext({ data: undefined as MemberAccounts | undefined, addAccount: () => {}, select: (_id: string) => {}, logout: (_id: string) => {}, busy: false, error: '' });
export const useMemberAuth = () => useContext(MemberContext);
export function MemberAuth({ children }: { children: ReactNode }) {
  useShellTranslation();
  const general = useSettingsStore(state => state.values.general);
  const [settingsReady, setSettingsReady] = useState(false);
  const [minimumElapsed, setMinimumElapsed] = useState(false);
  const [splashVisible, setSplashVisible] = useState(true);
  const splashLogo = useRef<HTMLDivElement>(null);
  const entry = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  useEffect(() => {
    let mounted = true;
    void settingsStore.getState().load().catch(() => {}).finally(() => { if (mounted) setSettingsReady(true); });
    const timer = window.setTimeout(() => setMinimumElapsed(true), 2000);
    return () => { mounted = false; window.clearTimeout(timer); };
  }, []);
  useEffect(() => { void i18n.changeLanguage(interfaceLocale(general.language)); document.documentElement.lang = interfaceLocale(general.language); document.documentElement.dir = interfaceDirection(general.language, general.direction); }, [general.language, general.direction]);
  const query = useQuery({ queryKey: key, queryFn: desktopApi.memberAccounts, refetchInterval: 15000 });
  const revealing = minimumElapsed && settingsReady && !query.isPending;
  useLayoutEffect(() => {
    if (!revealing || !splashVisible) return;
    const logo = splashLogo.current;
    const target = entry.current?.querySelector<HTMLImageElement>('.member-auth-brand img');
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let animation: Animation | undefined;
    if (logo && target && logo.animate && !reduceMotion) {
      const from = logo.getBoundingClientRect(), to = target.getBoundingClientRect();
      if (from.width && to.width) {
        const scale = to.width / from.width;
        const x = to.left + to.width / 2 - from.left - from.width / 2;
        const y = to.top + to.height / 2 - from.top - from.height / 2;
        animation = logo.animate([
          { transform: 'translate(0, 0) scale(1)', borderRadius: '24px' },
          { transform: `translate(${x}px, ${y}px) scale(${scale})`, borderRadius: `${parseFloat(window.getComputedStyle(target).borderRadius) / scale}px` },
        ], { duration: 720, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'forwards' });
        animation.onfinish = () => setSplashVisible(false);
      }
    }
    if (logo && !target && logo.animate && !reduceMotion) {
      animation = logo.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 480, fill: 'forwards' });
      animation.onfinish = () => setSplashVisible(false);
    }
    const timer = window.setTimeout(() => setSplashVisible(false), reduceMotion ? 160 : animation ? 5000 : 760);
    return () => { window.clearTimeout(timer); animation?.cancel(); };
  }, [revealing, splashVisible]);
  const [adding, setAdding] = useState(false);
  const everSignedIn = useRef(false);
  if (query.data?.activeAccountId) everSignedIn.current = true;
  const action = useMutation({ mutationFn: ({ id, logout }: { id: string; logout: boolean }) => logout ? desktopApi.logoutMemberAccount(id) : desktopApi.selectMemberAccount(id), onSuccess: data => queryClient.setQueryData(key, data) });
  const active = Boolean(query.data?.activeAccountId);
  useEffect(() => { if (active) void initializeDeviceSettings(); }, [active]);
  return <MemberContext.Provider value={{ data: query.data, addAccount: () => setAdding(true), select: id => action.mutate({ id, logout: false }), logout: id => action.mutate({ id, logout: true }), busy: action.isPending, error: action.error?.message || '' }}>
    {splashVisible && <main data-splash className={`member-splash ${revealing ? 'member-splash-exit' : ''}`} role="status" aria-label={t('Checking your Swttch account…')}>
      <div ref={splashLogo} className="member-splash-logo" aria-hidden="true"><img src={appIcon} alt="" width={96} height={96} /><span className="member-splash-light" style={{ animationPlayState: visible ? 'running' : 'paused' }} /></div>
    </main>}
    <div ref={entry} className={revealing ? `member-entry h-full ${splashVisible ? 'member-entry-arriving' : ''}` : 'hidden'} inert={!revealing} aria-hidden={!revealing}>
    {revealing && everSignedIn.current && <div className="h-full" hidden={!active} inert={adding || !active}>{children}</div>}
    {revealing && (query.isPending ? <main className="grid h-dvh place-items-center bg-canvas text-muted" role="status">{t('Checking your Swttch account…')}</main> : query.isError ? <main className="grid h-dvh place-items-center bg-canvas text-foreground"><div><p role="alert">{query.error.message}</p><button type="button" className="mt-4 rounded-lg bg-selected px-4 py-2" onClick={() => void query.refetch()}>{t('Try again')}</button></div></main> : (!active || adding) && <div className={active ? 'fixed inset-0 z-[100] overflow-y-auto bg-canvas' : 'h-dvh overflow-y-auto bg-canvas'}><MemberSignIn canCancel={active} onClose={() => setAdding(false)} /></div>)}
    </div>
  </MemberContext.Provider>;
}
function PasswordInput({ label, value, onChange, autoComplete, recovery }: { label: string; value: string; onChange: (value: string) => void; autoComplete: string; recovery?: ReactNode }) {
  const [shown, setShown] = useState(false);
  return <div>
    <div data-password-heading className="member-password-heading"><label htmlFor={autoComplete === 'current-password' ? 'member-password' : label}>{label}</label>{recovery}</div>
    <div className="member-password-field">
      <input id={autoComplete === 'current-password' ? 'member-password' : label} className="member-auth-input" type={shown ? 'text' : 'password'} required minLength={8} maxLength={128} autoComplete={autoComplete} value={value} onChange={event => onChange(event.target.value)} />
      <button type="button" className="member-password-toggle" aria-label={t(shown ? 'Hide password' : 'Show password')} aria-pressed={shown} onClick={() => setShown(value => !value)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {shown ? <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></> : <><path d="m3 3 18 18M10.6 5.1A12 12 0 0 1 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3.1 4M6.2 6.2A20 20 0 0 0 2 12s3.5 7 10 7a12 12 0 0 0 5.8-1.5M9.9 9.9a3 3 0 0 0 4.2 4.2"/></>}
        </svg>
      </button>
    </div>
  </div>;
}
enum EmailMode { SignIn, SignUp, Verify, Reset }
function MemberSignIn({ canCancel, onClose }: { canCancel: boolean; onClose: () => void }) {
  const [mode, setMode] = useState(EmailMode.SignIn);
  const [hour, setHour] = useState(() => new Date().getHours());
  useEffect(() => {
    const timer = window.setInterval(() => setHour(new Date().getHours()), 60000);
    return () => window.clearInterval(timer);
  }, []);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [name, setName] = useState(''), [confirmation, setConfirmation] = useState(''), [notice, setNotice] = useState('');
  const [verification, setVerification] = useState<{ ticket: string; expiresAt: string }>();
  const [now, setNow] = useState(Date.now);
  const remaining = verification ? Math.max(0, Math.ceil((Date.parse(verification.expiresAt) - now) / 1000)) : 0;
  const countdown = `${Math.floor(remaining / 60).toString().padStart(2, '0')}:${(remaining % 60).toString().padStart(2, '0')}`;
  useEffect(() => { if (mode !== EmailMode.Verify) return; const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, [mode]);
  const emailAuth = useMutation({
    mutationFn: desktopApi.memberEmailAuth,
    onSuccess: data => {
      if (data.activeAccountId) {
        queryClient.setQueryData(key, data);
        if (data.licenseLink?.linked) toast.success(t('Your Allround license from the JetBrains plugin is now linked to your Swttch account.'), { duration: 6000 });
        setPassword(''); setConfirmation(''); onClose();
      } else if (data.verifyEmail) setMode(EmailMode.Verify);
      if (data.verification) { setVerification(data.verification); setNow(Date.now()); }
      if (data.sent) setNotice(t(mode === EmailMode.Reset ? 'Check your email for a password reset link.' : 'A new verification email has been sent.'));
    },
  });
  const verificationEntry = useRef(false);
  useEffect(() => {
    if (mode !== EmailMode.Verify) { verificationEntry.current = false; return; }
    if (verificationEntry.current) return;
    verificationEntry.current = true;
    emailAuth.mutate({ action: 'ensure-verification', email });
  }, [mode, email]);
  function changeMode(next: EmailMode) { setMode(next); setPassword(''); setConfirmation(''); setVerification(undefined); setNotice(''); emailAuth.reset(); }
  const verificationStatus = useQuery({ queryKey: ['desktop', 'email-verification', verification?.ticket], queryFn: () => desktopApi.memberEmailAuth({ action: 'verification-status', email, ticket: verification!.ticket }), enabled: mode === EmailMode.Verify && Boolean(verification), refetchInterval: query => query.state.data?.verification?.status === 'verified' || query.state.data?.verification?.status === 'expired' ? false : 3000, retry: false });
  const resumedTicket = useRef('');
  const verified = verificationStatus.data?.verification?.status === 'verified';
  useEffect(() => { if (mode !== EmailMode.Verify || !verified || !verification || resumedTicket.current === verification.ticket) return; resumedTicket.current = verification.ticket; if (password) emailAuth.mutate({ action: 'sign-in', email, password }); }, [verified, verification, mode]);
  const [pending, setPending] = useState<MemberLoginRequest>();
  const [pendingProvider, setPendingProvider] = useState('');
  const config = useQuery({ queryKey: ['desktop', 'member-auth-config'], queryFn: desktopApi.memberAuthConfig });
  const start = useMutation({ mutationFn: desktopApi.beginMemberLogin, onSuccess: (request, provider) => { setPendingProvider(provider === 'google' ? 'Google' : provider === 'github' ? 'GitHub' : ''); setPending(request); window.open(request.url, '_blank', 'noopener,noreferrer'); } });
  const poll = useQuery({ queryKey: ['desktop', 'member-login', pending?.id], queryFn: () => desktopApi.pollMemberLogin(pending!.id), enabled: Boolean(pending), refetchInterval: Math.max(1000, (pending?.interval || 5) * 1000), retry: false });
  useEffect(() => {
    if (poll.data?.denied) { setPending(undefined); setNotice(t('Account connection was declined. You can sign in again.')); return; }
    if (!poll.data || poll.data.pending || !poll.data.activeAccountId) return;
    queryClient.setQueryData(key, poll.data);
    if (poll.data.licenseLink?.linked) toast.success(t('Your Allround license from the JetBrains plugin is now linked to your Swttch account.'), { duration: 6000 });
    setPending(undefined); onClose();
  }, [poll.data]);
  const requestRef = useRef(pending); requestRef.current = pending;
  useEffect(() => () => { if (requestRef.current) void desktopApi.cancelMemberLogin(requestRef.current.id); }, []);
  const available = config.data?.ready && Object.values(config.data.providers).some(Boolean);
  async function cancel() { if (pending) await desktopApi.cancelMemberLogin(pending.id); setPending(undefined); }
  return <main className="member-auth-layout text-foreground">
    <div className="member-auth-form-column">
      <div className="member-auth-brand"><img src={appIcon} alt="" width={36} height={36} /><span>Swttch</span></div>
      <section className="member-auth-form">
      <h1 className="text-[1.75rem] leading-snug font-semibold tracking-tight">{pending ? t('Signing in with {{provider}}…', { provider: pendingProvider || t('your browser') }) : t(mode === EmailMode.SignUp ? 'Create your Swttch account' : mode === EmailMode.Verify ? 'Verify your email' : mode === EmailMode.Reset ? 'Reset your password' : memberGreeting(hour, canCancel))}</h1>
      {pending ? <div className="mt-9 space-y-4">
        <p role="status" className="text-sm leading-6 text-muted">{t('Complete sign-in in the browser that opened. You will return to Swttch automatically.')}</p>
        {!poll.isError && <a className="block rounded-lg bg-foreground px-4 py-3 text-center font-medium text-canvas" href={pending.url} target="_blank" rel="noreferrer">{t('Open browser again')}</a>}
        <button type="button" className="rounded-lg bg-selected px-4 py-2" onClick={() => void cancel()}>{t(poll.isError ? 'Try again' : 'Cancel sign-in')}</button>
      </div> : <div className="mt-8 space-y-5 text-start">
        {(mode === EmailMode.SignIn || mode === EmailMode.SignUp) && <div className="space-y-3">
          <button type="button" className="member-social-button member-social-google" disabled={!config.data?.ready || !config.data.providers.google || start.isPending || emailAuth.isPending} onClick={() => start.mutate('google')}>
            <img src={googleIcon} alt="" width={20} height={20} /><span>{t('Continue with Google')}</span>
          </button>
          <button type="button" className="member-social-button member-social-github" disabled={!config.data?.ready || !config.data.providers.github || start.isPending || emailAuth.isPending} onClick={() => start.mutate('github')}>
            <img src={githubIcon} alt="" width={20} height={20} /><span>{t('Continue with GitHub')}</span>
          </button>
          <div className="member-auth-divider"><span>{t('or')}</span></div>
        </div>}
        <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (mode === EmailMode.Verify) return; setNotice(''); if (mode === EmailMode.SignUp && password !== confirmation) { setNotice(t('The passwords do not match.')); return; } emailAuth.mutate({ action: mode === EmailMode.SignUp ? 'sign-up' : mode === EmailMode.Reset ? 'reset' : 'sign-in', email, password, name }); }}>
          <fieldset disabled={!config.data?.providers.email || emailAuth.isPending || start.isPending} className="space-y-4 disabled:opacity-50">
          {mode === EmailMode.SignUp && <label className="block text-sm">{t('Name')}<input className="member-auth-input" required autoComplete="name" maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>}
          <label className="block text-sm">{t('Email address')}<input className="member-auth-input" type="email" required autoComplete="username" maxLength={254} readOnly={mode === EmailMode.Verify} value={email} onChange={e => setEmail(e.target.value)} /></label>
          {(mode === EmailMode.SignIn || mode === EmailMode.SignUp) && <PasswordInput key={mode} label={t('Password')} value={password} onChange={setPassword} autoComplete={mode === EmailMode.SignUp ? 'new-password' : 'current-password'} recovery={mode === EmailMode.SignIn ? <button type="button" className="member-auth-text-link" disabled={emailAuth.isPending || start.isPending} onClick={() => changeMode(EmailMode.Reset)}>{t('Forgot password?')}</button> : undefined} />}
          {mode === EmailMode.SignUp && <PasswordInput label={t('Confirm password')} value={confirmation} onChange={setConfirmation} autoComplete="new-password" />}
          {mode === EmailMode.Verify && <div className="space-y-3 text-sm text-muted">{!verified && <p>{t("This account's email address has not been verified yet. Verify it once to sign in.")}</p>}<p>{t('Click the verification button in the email we sent you. This screen updates automatically.')}</p><p role={verified || !remaining ? 'status' : 'timer'}>{verified ? t(emailAuth.isError ? 'Email verified. Sign in again to continue.' : 'Email verified. Signing in…') : verification && remaining > 0 ? t('Verification link expires in {{time}}', { time: countdown }) : t('This verification link has expired. Request a new email.')}</p><p>{t('Each verification link is valid for 5 minutes.')}</p></div>}
          {mode !== EmailMode.Verify && <button className="min-h-12 w-full rounded-lg bg-foreground px-5 py-3 font-medium text-canvas hover:opacity-90" disabled={!available}>{t(emailAuth.isPending ? 'Please wait…' : mode === EmailMode.SignUp ? 'Create an account' : mode === EmailMode.Reset ? 'Send reset link' : 'Sign in')}</button>}
          </fieldset>
        </form>
        {mode === EmailMode.SignIn ? <p data-signup-prompt className="member-signup-prompt">{t("Don't have an account?")} <button className="member-auth-text-link" disabled={emailAuth.isPending || start.isPending} onClick={() => changeMode(EmailMode.SignUp)}>{t('Create an account')}</button></p> : <div className="flex justify-between gap-4 text-sm text-muted"><button disabled={emailAuth.isPending || start.isPending} onClick={() => changeMode(EmailMode.SignIn)}>{t('Back to sign-in')}</button>{mode === EmailMode.Verify && <button disabled={emailAuth.isPending} onClick={() => emailAuth.mutate({ action: 'resend', email })}>{t('Resend verification email')}</button>}</div>}
        {verificationStatus.isError && mode === EmailMode.Verify && <p role="alert" className="text-sm text-red-300">{t('Could not check verification. Try again or request a new email.')} <button className="underline" onClick={() => void verificationStatus.refetch()}>{t('Try again')}</button></p>}

        {notice && <p role="status" className="text-sm text-muted">{notice}</p>}
        {emailAuth.error && <p role="alert" className="text-sm text-red-300">{t(emailAuth.error.message)}</p>}
      </div>}
      {(start.error || poll.error || config.error) && <p className="mt-4 text-sm text-red-300" role="alert">{(start.error || poll.error || config.error)?.message}</p>}
      {config.data && !available && <p className="mt-4 text-sm leading-6 text-muted" role="status">{t('Sign-in is being configured. Please try again later.')}</p>}
      {canCancel && <button type="button" className="mt-6 text-sm text-muted underline underline-offset-4" onClick={() => { void cancel(); onClose(); }}>{t('Back to your workspace')}</button>}
      </section>
      <footer className="member-auth-legal">
        {t('By continuing, you agree to our')} <a href="https://just-swttch.com/en/desktop/terms" target="_blank" rel="noreferrer">{t('Terms of service')}</a> {t('and')} <a href="https://just-swttch.com/en/desktop/privacy" target="_blank" rel="noreferrer">{t('Privacy policy')}</a>{t('.')}
      </footer>
    </div>
    <ExampleReviews />
  </main>;
}
