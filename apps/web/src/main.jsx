import { ShopLocation } from './ShopLocation.jsx';
import { openPhoneVerification } from './phone-email.js';
import { OverviewVoice } from './OverviewVoice.jsx';
import { WhatsAppStaff } from './WhatsAppStaff.jsx';
import { Inventory } from './Inventory.jsx';
import { TomorrowPrep } from './TomorrowPrep.jsx';
import { ReportingPeriod } from './ReportingPeriod.jsx';
import { Profile } from './Profile.jsx';
import { Wordmark } from './Wordmark.jsx';
import { BillReceipt } from './BillReceipt.jsx';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Boxes, Menu as MenuIcon, UserRound, Banknote, BookOpen, ClipboardList, Truck, ArrowRight, ArrowUpRight, ChartNoAxesColumn, LogOut, ReceiptText, RefreshCw, Utensils } from 'lucide-react';
import '@fontsource-variable/bricolage-grotesque';
import './style.css';
import { SignupVoice } from './SignupVoice.jsx';

import { request, asRupees } from './api.js';
import { Orders, Vendors, Menu, Bank } from './Operations.jsx';
import './dashboard.css';

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', dateStyle: 'short' });
const billDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const time = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
});
const today = () => day.format(new Date());

const voiceWords = [
  ['en', 'voice'],
  ['hi', 'आवाज़'],
  ['bn', 'কণ্ঠ'],
  ['ta', 'குரல்'],
  ['te', 'స్వరం'],
];

const helloWords = [
  ['en', 'hello'],
  ['hi', 'नमस्ते'],
  ['bn', 'নমস্কার'],
  ['ta', 'வணக்கம்'],
  ['te', 'నమస్కారం'],
];

function AccountHeadline({ firstLine, lead, words }) {
  const [active, setActive] = useState(0);

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer;
    function syncRotation() {
      window.clearInterval(timer);
      if (preference.matches) setActive(0);
      else timer = window.setInterval(() => setActive((index) => (index + 1) % words.length), 2600);
    }
    syncRotation();
    preference.addEventListener('change', syncRotation);
    return () => {
      window.clearInterval(timer);
      preference.removeEventListener('change', syncRotation);
    };
  }, [words]);

  return (
    <h1 aria-label={firstLine + ' ' + lead + ' ' + words[0][1] + '.'}>
      <span aria-hidden="true" className="counter-line">{firstLine}</span>
      <span aria-hidden="true" className="voice-line">
        {lead}{' '}
        <span className="rotating-word">
          {words.map(([language, word], index) => (
            <span key={language} lang={language} className={index === active ? 'is-current' : undefined}>
              {word}.
            </span>
          ))}
        </span>
      </span>
    </h1>
  );
}

function Login({ onSignIn, mode, phoneEmailClientId }) {
  const localPhoneOnly = mode === 'phone-only';
  const allowSignup = localPhoneOnly || Boolean(phoneEmailClientId);
  const verification = useRef(null);
  useEffect(() => () => verification.current?.abort(), []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [location, setLocation] = useState(null);
  const [locationPending, setLocationPending] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestInFlight = useRef(false);
  const signupNotes = useRef([]);

  async function submit(event) {
    event.preventDefault();
    if (requestInFlight.current || voiceBusy || (creating && locationPending)) return;
    requestInFlight.current = true;
    setBusy(true);
    setError('');
    try {
      if (phoneEmailClientId) {
        verification.current = new AbortController();
        const receipt = await openPhoneVerification(phoneEmailClientId, phone, verification.current.signal);
        await request('/auth/phone-email', { body: { receipt, phone: '+91' + phone,
          ...(creating && { signup: { name, businessName, ...(location && { location }), signupNotes: signupNotes.current } }) } });
        await onSignIn();
      } else if (localPhoneOnly) {
        const form = { phone: '+91' + phone, client: 'web' };
        const body = creating ? { ...form, name, businessName, ...(location && { location }), signupNotes: signupNotes.current } : form;
        await request(creating ? '/auth/signup' : '/auth/login', { body });
        onSignIn();
      } else if (confirmation) {
        await request('/auth/verify', { body: { challenge: confirmation, code, client: 'web' } });
        onSignIn();
      } else {
        const { challenge } = await request('/auth/send', { body: { phone: '+91' + phone } });
        setConfirmation(challenge);
      }
    } catch (failure) {
      setError(failure.message || 'Could not sign in. Try again.');
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  }

  const status = busy
    ? phoneEmailClientId ? `In the verification window, use the number ending in ${phone.slice(-4)}. If another number appears, choose “Use Other Phone”.` : localPhoneOnly ? (creating ? 'Creating your account…' : 'Signing in…')
      : confirmation ? 'Checking your code…' : 'Sending your code…'
    : voiceStatus;
  const locked = busy || voiceBusy;

  async function fillSignup(audio) {
    const body = new FormData();
    const extension = audio.type.startsWith('audio/mp4') ? 'm4a'
      : audio.type.startsWith('audio/ogg') ? 'ogg' : 'webm';
    body.append('audio', audio, 'signup.' + extension);
    const details = await request('/signup/voice', { body });
    if (details.noteId) signupNotes.current.push(details.noteId);
    if (details.phone) setPhone(details.phone.slice(3));
    if (details.name) setName(details.name);
    if (details.businessName) setBusinessName(details.businessName);
    setVoiceStatus(details.phone || phone.length === 10
      ? 'Review your details before continuing.'
      : 'Say your mobile number again, one digit at a time, or type it below.');
  }

  return (
    <main className={creating ? "login is-signup" : "login"}>
      <section className="login-visual" aria-label={creating ? "Across the counter artwork" : "Calling the order artwork"}>
        <img
          src={creating ? "/across-the-counter.webp" : "/calling-the-order.webp"}
          alt={creating ? "Two ink silhouettes pass a receipt across a counter" : "Two abstract profiles face each other as one calls an order"}
        />
        <div className="photo-caption">
          <span className="caption-rule" /> {creating ? "Across the counter" : "Calling the order"}
        </div>
      </section>
      <section className="login-content">
        <header className="account-header">
          <Wordmark />
          {allowSignup && (
            <button className="account-switch" type="button" disabled={locked}
              onClick={() => {
                setCreating(!creating);
                setLocationPending(false);
                setError('');
                setVoiceStatus('');
              }}>
              {creating ? 'Back to sign in' : 'Create an account'} <ArrowUpRight size={16} aria-hidden="true" />
            </button>
          )}
        </header>
        <div className="login-form">
          {creating
            ? <AccountHeadline key="signup" firstLine="Before the rush," lead="say" words={helloWords} />
            : <AccountHeadline key="signin" firstLine="Your restaurant." lead="Your" words={voiceWords} />}
          <p className="account-intro">{creating
            ? 'Speak your details or write them below.'
            : 'Call out an order. Catch a short delivery. Ask what’s still unpaid.'}</p>
          <form onSubmit={submit}>
            {creating && (
              <>
                <SignupVoice disabled={busy} onBusy={setVoiceBusy} onRecording={fillSignup}
                  onError={(message) => { setError(message); setVoiceStatus(''); }} />
                <div className="entry-line">
                  <label htmlFor="account-name">Your name</label>
                  <input id="account-name" autoComplete="name" required maxLength={96}
                    readOnly={locked} value={name} onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="entry-line">
                  <label htmlFor="business-name">Business name</label>
                  <input id="business-name" autoComplete="organization" required maxLength={96}
                    readOnly={locked} value={businessName} onChange={(event) => setBusinessName(event.target.value)} />
                </div>
              </>
            )}
            <div className="entry-line">
              <label htmlFor={confirmation ? 'code' : 'phone'}>
                {confirmation ? 'Verification code' : 'Mobile number'}
              </label>
              {confirmation ? (
                <input id="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
                  maxLength={6} required readOnly={busy} value={code} autoFocus key="otp"
                  onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} />
              ) : (
                <div className="phone-entry">
                  <span>+91</span>
                  <input id="phone" type="tel" autoComplete="tel-national" pattern="[0-9]{10}"
                    maxLength={10} required readOnly={locked} placeholder="98765 43210" value={phone}
                    onChange={(event) => { setPhone(event.target.value.replace(/\D/g, '')); setError(''); }} />
                </div>
              )}
            </div>
            {creating && <ShopLocation value={location} onChange={setLocation} onPending={setLocationPending} disabled={locked}/>}
            {confirmation && <p className="account-hint" role="status">Code sent to +91 {phone}.</p>}
            <button className="account-submit" disabled={locked || (creating && locationPending)} aria-busy={busy}>
              {creating ? 'Create account' : allowSignup ? 'Sign in' : confirmation ? 'Verify code' : 'Send code'}
              <ArrowRight size={22} aria-hidden="true" />
            </button>
            {confirmation && (
              <button type="button" className="plain" disabled={busy}
                onClick={() => { setConfirmation(null); setCode(''); setError(''); }}>
                Change number
              </button>
            )}
            {error && (
              <p className="feedback" role="alert">
                {error}
              </p>
            )}
            <div role="status" className="account-hint auth-status">{status}</div>
          </form>
        </div>
      </section>
    </main>
  );
}

function HourlyChart({ values }) {
  const maximum = Math.max(1, ...values);
  return (
    <div className="sales-chart" role="group" aria-label="Paid sales by hour, India time">
      <div className="chart-level">
        <span>{maximum === 1 && !values.some(Boolean) ? '₹0' : asRupees(maximum)}</span>
        <span>₹0</span>
      </div>
      <div className="chart-inner">
        <div className="chart-bars">
          {values.map((value, hour) => (
            <div
              className="bar-slot"
              key={hour}
              title={hour.toString().padStart(2, '0') + ':00 · ' + asRupees(value)}
              aria-label={hour + ':00, ' + asRupees(value)}
            >
              <div
                style={{ height: Math.max(1, (value / maximum) * 100) + '%' }}
                className={value ? 'bar' : 'bar empty-bar'}
              />
            </div>
          ))}
        </div>
        <div className="chart-labels">
          <span>12 am</span>
          <span>6 am</span>
          <span>12 pm</span>
          <span>6 pm</span>
          <span>11 pm</span>
        </div>
      </div>
    </div>
  );
}

const destinations = [
  ['overview','Overview', ChartNoAxesColumn], ['orders','Orders', ReceiptText],
  ['prep','Tomorrow’s Prep', ClipboardList], ['inventory','Inventory', Boxes], ['vendors','Vendors', Truck], ['menu','Menu', BookOpen], ['bank','Bank details', Banknote],
];
function currentView() {
  const hash = window.location.hash.slice(1);
  if (hash === 'profile') return hash;
  if (hash === 'bills') return 'orders';
  return destinations.some(([id]) => id === hash) ? hash : 'overview';
}

function Ledger({ onSignOut, onSessionExpired }) {
  const [view,setView] = useState(currentView);
  const ledger = useRef(null);
  const previousView = useRef(view);

  useLayoutEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const entrance = ledger.current.animate(
      [{ opacity: 0.55, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
      { duration: 240, easing: 'cubic-bezier(.2,.7,.25,1)' },
    );
    return () => entrance.cancel();
  }, [view]);
  useEffect(() => {
    const navigate = () => {setView(currentView()); window.scrollTo(0,0);};
    window.addEventListener('hashchange',navigate);
    return () => window.removeEventListener('hashchange',navigate);
  }, []);
  const [period, setPeriod] = useState('7');
  const [customDate, setCustomDate] = useState(today);
  const date = period === 'custom' ? customDate : today();
  const days = period === 'custom' ? '1' : period;
  const [accountOpen, setAccountOpen] = useState(false);
  const account = useRef(null);
  const accountButton = useRef(null);
  useEffect(() => {
    if (!accountOpen) return;
    const dismiss = event => {
      if (!account.current?.contains(event.target)) setAccountOpen(false);
    };
    const escape = event => {
      if (event.key === 'Escape') {
        setAccountOpen(false);
        accountButton.current?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [accountOpen]);
  const [revision, setRevision] = useState(0);
  const [prepToolbar, setPrepToolbar] = useState(null);
  const [state, setState] = useState({ loading: true });
  const [openBill, setOpenBill] = useState(null);
  const dialog = useRef(null);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    request('/workspace', { signal: controller.signal })
      .then(async ({ restaurant, menu, profile }) => {
        const analytics = restaurant
          ? await request('/analytics?date=' + date + '&days=' + days, { signal: controller.signal })
          : null;
        if (!controller.signal.aborted) setState({ restaurant, menu, profile, analytics, date, days, revision });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error.status === 401) onSessionExpired();
        else setState({ error: error.message, date, days, revision });
      });
    return () => controller.abort();
  }, [onSessionExpired, date, days, revision]);

  function showBill(id) {
    setOpenBill({id});
    dialog.current?.showModal();
    request('/bills/' + id)
      .then(({ bill }) => setOpenBill(current => current?.id === id ? { id, bill } : current))
      .catch((error) => {
        if (error.status === 401) onSessionExpired();
        else setOpenBill(current => current?.id === id ? { id, error:error.message } : current);
      });
  }

  const { restaurant, analytics, error } = state;
  const shopId = restaurant?.id;
  useEffect(() => {
    if (!shopId) return;
    const controller = new AbortController();
    let timer, attempts = 0;
    async function check() {
      try {
        await request('/menu/recipes/check', {method:'POST',signal:controller.signal});
      } catch (error) {
        if (!controller.signal.aborted && error.status !== 401 && ++attempts < 4)
          timer = setTimeout(check, attempts * 10000);
      }
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [shopId,revision]);
  const loading = state.loading || date !== state.date || days !== state.days || revision !== state.revision;
  return (
    <div className="layout">
      <aside className="sidebar">
        <Wordmark />
        <nav aria-label="Ledger navigation">
          {destinations.map(([id,label,Icon]) => <a href={'#'+id} key={id} aria-current={id === view ? 'page' : undefined}>
            <Icon size={19} aria-hidden="true" /><span className={id === 'prep' ? 'prep-nav-full' : undefined}>{label}</span>{id === 'prep' && <span className="prep-nav-short">Prep</span>}</a>)}
        </nav>
        <div className="account-area" ref={account}>
          <button type="button" ref={accountButton} className="account-toggle" aria-label="Account menu"
            aria-expanded={accountOpen} aria-controls="account-actions" onClick={() => setAccountOpen(!accountOpen)}>
            <MenuIcon size={22} aria-hidden="true" />
          </button>
          <div id="account-actions" className="account-links" data-open={accountOpen}>
          <a href="#profile" onClick={() => setAccountOpen(false)} aria-current={view === 'profile' ? 'page' : undefined}><UserRound size={17} /> Profile</a>
        <button className="signout" onClick={() => void onSignOut().catch((error) => setSignOutError(error.message))}>
          <LogOut size={17} /> Sign out
        </button>
        </div>
        </div>
        {signOutError && <p role="alert">{signOutError}</p>}
      </aside>
      <main ref={ledger} className="ledger" data-view={view}>
        <div className="page-heading"><header className="ledger-header">
          <div>
            {restaurant && (
              <p className="restaurant-name">
                {restaurant.name} <span>{restaurant.city}</span>
              </p>
            )}
            <h1>{view === 'profile' ? 'Your profile' : destinations.find(([id]) => id === view)[1]}</h1>
            {view === 'overview' && !loading && analytics && <div className="daily-sales">
              <span>Paid sales</span><strong>{asRupees(analytics.revenue)}</strong>
            </div>}
          </div>
          {view === 'overview' && <img className="masthead-print" src="/serving-hatch.webp"
            alt="An indigo print of a shopkeeper surveying the counter beneath a raised shutter" />}
        </header>
        <div className="ledger-tools">
          <div className="ledger-controls">
            {(view === 'overview' || view === 'orders') && <ReportingPeriod
              key={view} period={period} date={customDate} max={today()} onPeriod={setPeriod} onDate={setCustomDate}
            />}
            {view === 'prep' ? <div ref={setPrepToolbar}/> :
              <button className="ledger-refresh" aria-label="Refresh ledger" disabled={loading} onClick={() => setRevision(value => value + 1)}>
                <RefreshCw size={15} aria-hidden="true"/><span>Refresh</span>
              </button>}
          </div>
        </div>
        </div>
        {loading && (
          <p className="notice" role="status">
            Loading the ledger…
          </p>
        )}
        {!loading && error && (
          <p className="notice feedback" role="alert">
            {error}
          </p>
        )}
        {view === 'profile' && state.profile && (
          <Profile profile={state.profile} restaurant={restaurant} onSaved={details => {
            setState(current => ({ ...current, ...details }));
            setRevision(value => value + 1);
          }} />
        )}
        {view === 'profile' && restaurant && <WhatsAppStaff key={restaurant.id}/>}
        {!loading && view !== 'profile' && !restaurant && !error && (
          <div className="notice">
            <Utensils size={22} />
            <h2>Set up your restaurant</h2>
            <p>
              Open <a href="#profile">Profile</a>, select Edit details and save your business name.
            </p>
          </div>
        )}
        {restaurant && <div hidden={view !== 'orders'}><Orders gstBps={restaurant.gstBps ?? 0} menu={state.menu || []} onBill={(bill,proposal) => {
          setOpenBill({id:bill.id,bill,proposal}); dialog.current?.showModal(); setRevision(v => v+1);
        }}/></div>}
        {restaurant && <div className="menu-spread" hidden={view !== 'menu'}><Menu shopName={restaurant.name} revision={revision} menu={state.menu || []}
          onMenu={menu => setState(s => ({...s,menu}))}/></div>}
        {restaurant && <div className="vendor-spread" hidden={view !== 'vendors'}><Vendors revision={revision}/></div>}
        {restaurant && <div hidden={view !== 'bank'}><Bank restaurant={restaurant}
          onSave={restaurant => setState(s => ({...s,restaurant}))}/></div>}
        {view === 'inventory' && restaurant && <Inventory key={restaurant.id} revision={revision} onSessionExpired={onSessionExpired}/>}
        {view === 'prep' && restaurant && <TomorrowPrep toolbar={prepToolbar} onReload={() => setRevision(value => value + 1)} restaurantId={restaurant.id} revision={revision} onSessionExpired={onSessionExpired}/>}
        <OverviewVoice onMenuChanged={()=>setRevision(v=>v+1)} date={date} days={days} visible={view === 'overview' && !!restaurant}/>
        {!loading && analytics && (
          <>
            {view === 'overview' && <><div className="metrics">
              <div>
                <span>Bills created</span>
                <strong>{analytics.orders}</strong>
              </div>
              <div>
                <span>Payments recorded</span>
                <strong>{analytics.paidCount}</strong>
              </div>
              <div>
                <span>Average paid bill</span>
                <strong>{asRupees(analytics.average)}</strong>
              </div>
            </div>
            {!analytics.orders && date === today() && <section className="overview-next">
              <div><h2>{state.menu?.length ? 'Take the first order' : 'Bring your menu to the counter'}</h2>
              <p>{state.menu?.length ? 'Your dishes are ready for voice billing.' : 'A photo of the printed menu is enough to get started.'}</p></div>
              <a href={state.menu?.length ? '#orders' : '#menu'}>{state.menu?.length ? 'Open orders' : 'Add menu'} <ArrowRight size={16}/></a>
            </section>}
            <section className="overview-next"><div><h2>Tomorrow’s Prep</h2><p>Choose tomorrow’s batch sizes and estimate the ingredient budget.</p></div><a href="#prep">Plan portions <ArrowRight size={16}/></a></section>
            <div className="report-grid">
              <section>
                <h2>Sales by hour</h2>
                {analytics.hourly.some(value => value !== 0) ? <HourlyChart values={analytics.hourly} /> : <p className="subtle">Hourly sales appear when you record the first payment in this period.</p>}
              </section>
              <section>
                <h2>Top dishes</h2>
                {analytics.items.length ? (
                  <ol className="dishes">
                    {analytics.items.map((item, index) => (
                      <li key={item.name + item.variant}>
                        <span className="rank">{index + 1}</span>
                        <span>
                          {item.name} {item.variant}
                        </span>
                        <strong>{item.quantity} sold</strong>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="subtle">Dishes appear when their bills are paid.</p>
                )}
              </section>
            </div>
            </>}
            {view === 'orders' && <section className="bills" id="bills">
              <h2>Bills</h2>
              {analytics.bills.length ? (
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th scope="col">Bill</th>
                        <th scope="col">{days === '1' ? 'Time' : 'Date & time'}</th>
                        <th scope="col">Payment</th>
                        <th scope="col">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {analytics.bills.map((bill) => (
                        <tr key={bill.id}>
                          <td>
                            <button className="bill-link" onClick={() => showBill(bill.id)}>
                              #{String(bill.number).padStart(4, '0')}
                            </button>
                          </td>
                          <td>{days !== '1' && billDay.format(new Date(bill.created)) + ' · '}{time.format(new Date(bill.created))}</td>
                          <td>
                            {bill.paid
                              ? bill.movements?.some(m => m.amount > 0 && m.method !== bill.method) ? 'Paid' : bill.method === 'upi' ? 'UPI · Paid' : 'Cash · Paid'
                              : bill.received ? asRupees(bill.total-bill.received)+' due' : 'Awaiting payment'}
                          </td>
                          <td>{asRupees(bill.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="subtle">Bills created during this period appear here.</p>
              )}
            </section>}
          </>
        )}
        <dialog
          ref={dialog}
          className="bill-dialog"
          onClose={() => setOpenBill(null)}
          aria-labelledby="bill-title"
        >
          <BillReceipt openBill={openBill} restaurant={restaurant} onPayment={async (method,change) => {
                  const id = openBill.bill.id;
                  setOpenBill(b => ({...b,saving:true,error:null}));
                  try {
                    const {bill} = await request('/bills/'+id+'/payment',{body:{method,...change}});
                    setOpenBill(b => b?.id === id ? {id,bill} : b); setRevision(v => v+1);
                  } catch(e) {setOpenBill(b => b?.id === id ? {...b,error:e.message,saving:false} : b);}
                }}/>
        </dialog>
      </main>
    </div>
  );
}

function App() {
  const [signedIn, setSignedIn] = useState(undefined);
  const [sessionError, setSessionError] = useState('');
  const [mode, setMode] = useState('otp');
  const [phoneEmailClientId, setPhoneEmailClientId] = useState('');
  const [expiresAt, setExpiresAt] = useState(null);
  const sessionExpired = React.useCallback(() => setSignedIn(false), []);
  const loadSession = React.useCallback(async () => {
    setSessionError('');
    try {
      const session = await request('/auth/session');
      setMode(session.mode);
      setPhoneEmailClientId(session.phoneEmailClientId || '');
      setExpiresAt(session.expiresAt || null);
      setSignedIn(session.authenticated);
    } catch (error) {
      setSessionError(error.message);
    }
  }, []);
  useEffect(() => { void loadSession(); }, [loadSession]);

  useEffect(() => {
    if (!signedIn || !expiresAt) return;
    let timer;
    function checkExpiry() {
      clearTimeout(timer);
      const remaining = Date.parse(expiresAt) - Date.now();
      if (remaining <= 0) setSignedIn(false);
      else timer = setTimeout(checkExpiry, Math.min(remaining, 2147483647));
    }
    checkExpiry();
    document.addEventListener('visibilitychange', checkExpiry);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', checkExpiry); };
  }, [signedIn, expiresAt]);

  async function signOut() {
    await request('/auth/logout', { body: {} });
    setSignedIn(false);
  }

  if (signedIn === undefined)
    return (
      <main className="startup">
        <Wordmark />
        {sessionError ? (
          <>
            <p role="alert">{sessionError}</p>
            <button className="plain" onClick={loadSession}>Retry</button>
          </>
        ) : <p role="status">Opening your ledger…</p>}
      </main>
    );
  return signedIn
    ? <Ledger onSignOut={signOut} onSessionExpired={sessionExpired} />
    : <Login mode={mode} phoneEmailClientId={phoneEmailClientId} onSignIn={loadSession} />;
}

createRoot(document.getElementById('root')).render(<App />);
