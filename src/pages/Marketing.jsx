import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errText, money, setCsrf } from '../api.js';
import { ErrorBanner, Field, Loading, Notice, useLoad, useMutation } from '../components.jsx';
import { useAuth } from '../App.jsx';

export function Brand() {
  return (
    <Link to="/" className="brand-mark" style={{ textDecoration: 'none' }}>
      <span className="dot">M</span> Menvilo
    </Link>
  );
}

export function Landing() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/public/plans'), []);
  const plans = data?.plans || [];
  const addons = data?.addons || [];
  const [cycle, setCycle] = useState(12);
  return (
    <div>
      <header className="container">
        <nav className="marketing-nav">
          <Brand />
          <div className="row">
            <a href="#pricing">Pricing</a>
            <a href="#modules">Modules</a>
            <Link to="/demo">Try the demo</Link>
            <Link to="/login" className="btn btn-sm">Restaurant sign in</Link>
            <Link to="/platform/login" className="btn btn-sm btn-dark">Platform owner</Link>
          </div>
        </nav>
      </header>

      <section className="container hero">
        <div>
          <span className="eyebrow">Restaurant OS for independent restaurants</span>
          <h1>Run the whole floor from one calm screen.</h1>
          <p className="lead">
            QR ordering, counter POS, kitchen displays, bills and GST-ready reports — with subscriptions, add-ons and AutoPay managed from one platform owner portal.
          </p>
          <div className="row" style={{ marginTop: 18 }}>
            <Link to="/demo" className="btn btn-primary">Try the live demo</Link>
            <Link to="/reset-password" className="btn">Have an invitation or reset link?</Link>
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>Synthetic demo data. No real payments are processed.</p>
        </div>
        <div className="hero-art" aria-label="Menvilo product preview">
          <div className="ticket">
            <div className="row-between"><strong>Table 4 · Dine-in</strong><span className="pill pill-accent">Accepted</span></div>
            <div className="row-between small muted"><span>2× Paneer Tikka</span><span>₹560.00</span></div>
            <div className="row-between small muted"><span>1× Masala Chai</span><span>₹90.00</span></div>
            <div className="row-between bold" style={{ marginTop: 6 }}><span>Total</span><span>₹650.00</span></div>
          </div>
          <div className="ticket">
            <div className="row-between"><strong>Kitchen · KDS</strong><span className="pill pill-warn">Preparing</span></div>
            <div className="small muted">Ticket K-014 · ETA 15 min</div>
          </div>
          <div className="ticket">
            <div className="row-between"><strong>Subscription</strong><span className="pill pill-ok">Paid until 12 Jan</span></div>
            <div className="small muted">Growth plan · AutoPay active</div>
          </div>
        </div>
      </section>

      <section id="modules" className="section section-alt">
        <div className="container">
          <h2>Everything a service shift needs</h2>
          <div className="grid grid-3" style={{ marginTop: 16 }}>
            {[
              ['Guest QR menu', 'Guests scan the table QR, order, ask for a waiter and view their receipt — no app install.'],
              ['POS & KDS', 'Waiters and cashiers take orders, kitchen tickets move from preparing to ready with live ETAs.'],
              ['Billing & reports', 'Configurable GST, service charge, discounts with manager approval, and exportable reports.'],
              ['Plans & entitlements', 'Feature flags are enforced on the server from plan, add-on and trial entitlements.'],
              ['AutoPay', 'Sandbox mandate authorization with immutable terms, webhook processing and collection retries.'],
              ['Platform control', 'Invites, lifecycle, billing, announcements, support, audit and data controls for the owner.']
            ].map(([t, d]) => (
              <div className="card" key={t}><h3>{t}</h3><p className="muted small" style={{ marginBottom: 0 }}>{d}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section id="pricing" className="section">
        <div className="container">
          <div className="row-between">
            <div>
              <h2>Simple plans</h2>
              <p className="muted">Prices shown are configurable plan defaults in Indian rupees, billed per cycle.</p>
            </div>
            <div className="row" role="group" aria-label="Billing cycle">
              {[1, 3, 6, 12].map((m) => (
                <button key={m} className={`btn btn-sm ${cycle === m ? 'btn-primary' : ''}`} onClick={() => setCycle(m)}>{m} {m === 1 ? 'month' : 'months'}</button>
              ))}
            </div>
          </div>
          <ErrorBanner error={error} onRetry={reload} />
          {loading && <Loading />}
          {!loading && (
            <div className="grid grid-3" style={{ marginTop: 16 }}>
              {plans.map((p) => {
                const price = p.prices?.[String(cycle)] ?? p.prices?.[cycle] ?? 0;
                return (
                  <div key={p.id} className={`price-card ${p.plan_code === 'growth' ? 'featured' : ''}`}>
                    <div className="row-between">
                      <h3 style={{ margin: 0 }}>{p.name}</h3>
                      {p.plan_code === 'growth' && <span className="pill pill-info">Popular</span>}
                    </div>
                    <div className="amount">{money(price)}<span className="small muted" style={{ fontFamily: 'var(--font)', fontWeight: 500 }}> / {cycle} {cycle === 1 ? 'month' : 'months'}</span></div>
                    <p className="small muted">{p.description}</p>
                    <ul className="feature-list">
                      {(p.feature_labels || []).map((f) => <li key={f}>{f}</li>)}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
          {addons.length > 0 && (
            <>
              <h3 style={{ marginTop: 28 }}>Optional add-ons</h3>
              <p className="muted small">Start with a free trial, then decide. Prices are configurable per add-on.</p>
              <div className="grid grid-3">
                {addons.map((a) => (
                  <div className="card-flat" key={a.code}>
                    <div className="row-between"><strong>{a.name}</strong><span className="pill">{a.duration_months} mo</span></div>
                    <p className="small muted" style={{ margin: '6px 0' }}>{a.description}</p>
                    <div className="small"><strong>{money(a.price_paise)}</strong> {a.trial_days > 0 && <span className="pill pill-ok">{a.trial_days}-day free trial</span>}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </section>

      <footer className="footer">
        <div className="container row-between">
          <span>© Menvilo Restaurant OS</span>
          <span className="row"><Link to="/login">Restaurant sign in</Link><Link to="/platform/login">Platform owner</Link><Link to="/demo">Demo</Link></span>
        </div>
      </footer>
    </div>
  );
}

export function Login({ platform = false }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh, setMe } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const m = useMutation();
  const submit = async (e) => {
    e.preventDefault();
    try {
      const data = await m.run(() => api.post('/api/auth/login', form), null);
      setCsrf(data.csrf_token);
      await refresh();
      const isPlatform = data.user?.role === 'platform_owner';
      if (platform && !isPlatform) throw new Error('This account is not a platform owner account.');
      if (!platform && isPlatform) throw new Error('This is a platform owner account. Use the Platform owner sign in.');
      const next = params.get('next');
      navigate(next || (isPlatform ? '/platform' : '/app'), { replace: true });
    } catch { /* shown in banner */ }
  };
  const signInForm = (
    <>
      <form onSubmit={submit}>
        <ErrorBanner error={m.error} />
        <Field label="Work email">
          <input className="input" type="email" autoComplete="username" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="Password">
          <input className="input" type="password" autoComplete="current-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <button className="btn btn-primary btn-block" disabled={m.busy}>{m.busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="row-between small" style={{ marginTop: 14 }}>
        <Link to="/reset-password">Forgot password?</Link>
        <Link to={platform ? '/login' : '/platform/login'}>{platform ? 'Restaurant sign in' : 'Platform owner sign in'}</Link>
      </div>
      <div className="divider" />
      <p className="small muted" style={{ marginBottom: 0 }}>No account? <Link to="/demo">Explore the demo</Link></p>
    </>
  );

  if (platform) {
    return (
      <div className="platform-auth">
        <section className="platform-auth-intro" aria-label="Menvilo platform console">
          <Link to="/" className="platform-auth-brand">
            <span className="platform-mark">M</span>
            <span><strong>Menvilo</strong><small>Platform console</small></span>
          </Link>
          <div className="platform-auth-pitch">
            <span className="platform-eyebrow">Platform owner access</span>
            <h1>One book for every restaurant.</h1>
            <p>Collected, outstanding and net in one band. Renewals, failed AutoPay and entitlements sit beside the tenant list, so the call never catches you cold.</p>
            <ul>
              <li><span>01</span>Restaurants, plans and invitations</li>
              <li><span>02</span>Billing, AutoPay and failed collections</li>
              <li><span>03</span>Entitlements and platform controls</li>
            </ul>
          </div>
          <p className="platform-auth-foot">Restricted to Menvilo platform owners. Restaurant teams sign in from the restaurant portal.</p>
        </section>
        <section className="platform-auth-main">
          <div className="platform-auth-card">
            <span className="platform-eyebrow">Secure sign in</span>
            <h1>Platform owner sign in</h1>
            <p className="platform-muted">Use the owner account issued for this Menvilo deployment.</p>
            {signInForm}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <Brand />
        <h1 style={{ marginTop: 14 }}>Restaurant sign in</h1>
        <p className="muted small">For restaurant owners, managers, waiters, cashiers and kitchen staff.</p>
        {signInForm}
      </div>
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const initialToken = params.get('token') || '';
  const { data: invite, loading, error } = useLoad(() => (initialToken ? api.get(`/api/invites/${encodeURIComponent(initialToken)}`) : Promise.resolve(null)), [initialToken]);
  const [form, setForm] = useState({ token: initialToken, password: '', confirm: '' });
  const [done, setDone] = useState(false);
  const m = useMutation();
  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) { m.run(() => { throw new Error('Passwords do not match'); }); return; }
    try {
      await m.run(() => api.post('/api/auth/reset-password', { token: form.token, password: form.password }));
      setDone(true);
    } catch { /* shown */ }
  };
  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <Brand />
        <h1 style={{ marginTop: 14 }}>{invite ? 'Create your password' : 'Reset your password'}</h1>
        {done ? (
          <>
            <Notice kind="ok">Your password has been updated. You can sign in now.</Notice>
            <Link className="btn btn-primary btn-block" to="/login">Go to sign in</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <ErrorBanner error={error || m.error} />
            {loading && <Loading />}
            {invite && <Notice kind="info">{invite.kind === 'invite' ? `Welcome, ${invite.name || invite.email}. Set a password for ${invite.email} (${invite.restaurant_name || 'your restaurant'}).` : `Password reset for ${invite.email}.`}</Notice>}
            {!form.token && (
              <Field label="Reset token from your link">
                <input className="input" required value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })} />
              </Field>
            )}
            <Field label="New password" hint="At least 10 characters with letters and numbers.">
              <input className="input" type="password" autoComplete="new-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </Field>
            <Field label="Confirm password">
              <input className="input" type="password" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
            </Field>
            <button className="btn btn-primary btn-block" disabled={m.busy}>{m.busy ? 'Saving…' : 'Set password'}</button>
          </form>
        )}
      </div>
    </div>
  );
}

export function InviteAccept() {
  const { code } = useParams();
  const { refresh, setMe } = useAuth();
  const [form, setForm] = useState({ password: '', confirm: '' });
  const [accepted, setAccepted] = useState(null);
  const { data, loading, error } = useLoad(() => api.get(`/api/invites/${encodeURIComponent(code)}`), [code]);
  const m = useMutation();
  const submit = async (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) { m.run(() => { throw new Error('Passwords do not match'); }); return; }
    try {
      const res = await m.run(() => api.post('/api/invites/accept', { code, password: form.password }));
      setAccepted(res);
      await refresh();
      if (res.csrf_token) setCsrf(res.csrf_token);
    } catch { /* shown */ }
  };
  return (
    <div className="auth-wrap">
      <div className="auth-card card">
        <Brand />
        <h1 style={{ marginTop: 14 }}>Accept your invitation</h1>
        <ErrorBanner error={error || m.error} />
        {loading && <Loading />}
        {accepted ? (
          <>
            <Notice kind="ok">Your restaurant workspace is ready. Sign in with your email and the password you just set.</Notice>
            <Link className="btn btn-primary btn-block" to="/login">Continue to sign in</Link>
          </>
        ) : data && (
          <>
            <Notice kind="info">Hello {data.name || data.email}, you're invited to set up <strong>{data.restaurant_name || 'your restaurant'}</strong>. Enter a password to accept.</Notice>
            <form onSubmit={submit}>
              <Field label="Password" hint="At least 10 characters with letters and numbers.">
                <input className="input" type="password" autoComplete="new-password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </Field>
              <Field label="Confirm password">
                <input className="input" type="password" autoComplete="new-password" required value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
              </Field>
              <button className="btn btn-primary btn-block" disabled={m.busy}>{m.busy ? 'Creating workspace…' : 'Accept & create workspace'}</button>
            </form>
          </>
        )}
        {!form && !loading && !data && <Link to="/login">Back to sign in</Link>}
      </div>
    </div>
  );
}

export function DemoEntry() {
  const { refresh } = useAuth();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get('/api/demo/info'), []);
  const [busyRole, setBusyRole] = useState(null);
  const [err, setErr] = useState(null);
  const enter = async (role, target) => {
    setBusyRole(role); setErr(null);
    try {
      await api.post('/api/demo/session', { role });
      await refresh();
      navigate(target || (role === 'kitchen' ? '/kds' : '/app'));
    } catch (e) { setErr(e); } finally { setBusyRole(null); }
  };
  const reset = async () => {
    setErr(null);
    try { await api.post('/api/demo/reset', {}); reload(); } catch (e) { setErr(e); }
  };
  const labels = { owner: 'Restaurant owner', manager: 'Manager', cashier: 'Cashier', waiter: 'Waiter', kitchen: 'Kitchen (KDS)' };
  return (
    <div className="auth-wrap">
      <div className="auth-card card" style={{ maxWidth: 520 }}>
        <Brand />
        <h1 style={{ marginTop: 14 }}>Menvilo live demo</h1>
        <p className="muted small">Pick a role to sign in to the synthetic demo restaurant. Demo data resets on demand.</p>
        <ErrorBanner error={error || err} />
        {loading && <Loading />}
        {data && !data.enabled && <Notice kind="warn">The demo is not available on this server.</Notice>}
        {data?.enabled && (
          <div className="stack">
            {data.roles.map((r) => (
              <button key={r.role} className="btn btn-block" disabled={busyRole !== null} onClick={() => enter(r.role)}>
                {busyRole === r.role ? 'Signing in…' : `${labels[r.role] || r.role} — ${r.name}`}
              </button>
            ))}
            <button className="btn btn-sm btn-ghost" onClick={reset}>Reset demo data</button>
          </div>
        )}
        <div className="divider" />
        <div className="row-between small">
          <Link to="/">Back to home</Link>
          <Link to="/login">Sign in with an account</Link>
        </div>
      </div>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="auth-wrap">
      <div className="auth-card card center">
        <h1>Page not found</h1>
        <p className="muted">The page you were looking for doesn't exist.</p>
        <Link to="/" className="btn btn-primary">Go home</Link>
      </div>
    </div>
  );
}
