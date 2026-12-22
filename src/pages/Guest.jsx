import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, errText, money, hasFeature } from '../api.js';
import { ErrorBanner, Field, Loading, Notice, Pill } from '../components.jsx';
import { useAuth } from '../App.jsx';

function useVisitSession(storageKey) {
  const [session, setSessionState] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null'); } catch { return null; }
  });
  const setSession = useCallback((s) => {
    setSessionState(s);
    try { if (s) sessionStorage.setItem(storageKey, JSON.stringify(s)); else sessionStorage.removeItem(storageKey); } catch { /* ignore */ }
  }, [storageKey]);
  return [session, setSession];
}

function OrderStatus({ status, order }) {
  const tone = { pending: 'warn', confirmed: 'info', accepted: 'info', preparing: 'warn', ready: 'ok', served: 'ok', settled: 'ok', void: 'danger', rejected: 'danger' }[status] || '';
  return <Pill tone={tone}>{order?.status_label || status}</Pill>;
}

function VisitPanel({ slug, tableToken, visit, setVisit, mode, takeaway, taxEnabled, onNewVisit }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const active = visit && visit.visit_id;

  const load = useCallback(async () => {
    if (!active) return;
    try {
      const res = await api.get(`/api/public/visits/${visit.visit_id}?token=${encodeURIComponent(visit.visit_token)}`);
      setData(res); setError(null);
    } catch (e) { setError(e); }
  }, [active, visit?.visit_id, visit?.visit_token]);

  useEffect(() => {
    if (!active) return undefined;
    load();
    const id = setInterval(load, 5000);
    return () => clearInterval(id);
  }, [active, load]);

  const assist = async (type) => {
    setBusy(true); setMsg(null);
    try {
      const res = await api.post(`/api/public/visits/${visit.visit_id}/assistance`, { visit_token: visit.visit_token, type });
      setMsg(res.duplicate ? 'Your request is already with the staff.' : 'Staff have been notified.');
      load();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  const finish = () => {
    setVisit(null); setData(null); setMsg(null);
    if (onNewVisit) onNewVisit();
  };

  if (!visit) return null;
  if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
  if (!data) return <Loading />;
  const open = data.visit.status === 'open';
  const orders = data.orders || [];
  return (
    <div className="stack">
      <ErrorBanner error={error} />
      <div className="card">
        <div className="row-between">
          <h3 style={{ margin: 0 }}>{data.visit.table_label ? `Table ${data.visit.table_label}` : takeaway ? 'Takeaway order' : 'Your visit'}</h3>
          <Pill tone={open ? 'ok' : ''}>{open ? 'Open' : 'Closed'}</Pill>
        </div>
        {orders.length === 0 && <p className="muted small" style={{ marginTop: 8 }}>No orders yet. Add something from the menu.</p>}
        {orders.map((o) => (
          <div key={o.id} className="card-flat" style={{ marginTop: 10 }}>
            <div className="row-between">
              <strong>Order {o.number}</strong>
              <OrderStatus status={o.status} order={o} />
            </div>
            <ul className="feature-list" style={{ marginTop: 6 }}>
              {(o.items || []).map((it) => <li key={it.id}>{it.qty}× {it.name} — {money(it.line_total_paise)}</li>)}
            </ul>
            <div className="row-between small" style={{ marginTop: 6 }}>
              <span className="muted">{o.eta_at ? `Expected by ${new Date(o.eta_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
              <strong>{money(o.subtotal_paise)}</strong>
            </div>
            {o.status === 'pending' && <p className="tiny muted" style={{ margin: '6px 0 0' }}>Waiting for the restaurant to accept your order.</p>}
          </div>
        ))}
        {open && orders.length > 0 && (
          <p className="small muted" style={{ marginTop: 10 }}>
            Estimated subtotal {money(data.preview_subtotal_paise)}{taxEnabled ? ' before tax' : ''}. Pay at the counter or with your waiter.
          </p>
        )}
        {!open && data.bill && (
          <div className="alert alert-ok" style={{ marginTop: 12 }}>
            <div className="row-between">
              <span>Paid {money(data.bill.total_paise)} · Bill {data.bill.bill_number}</span>
              <Link className="btn btn-sm btn-primary" to={data.bill.receipt_path}>View receipt</Link>
            </div>
          </div>
        )}
        {!open && !data.bill && <Notice kind="info">This visit was closed. Scan the table QR code again to start a new visit.</Notice>}
      </div>
      {open && (
        <div className="card">
          <h3>Need something?</h3>
          <div className="row">
            <button className="btn btn-sm" disabled={busy} onClick={() => assist('waiter')}>Call waiter</button>
            <button className="btn btn-sm" disabled={busy} onClick={() => assist('water')}>Water</button>
            <button className="btn btn-sm" disabled={busy} onClick={() => assist('bill')}>Request bill</button>
            <button className="btn btn-sm" disabled={busy} onClick={() => assist('other')}>Other help</button>
          </div>
          {msg && <p className="small" style={{ color: 'var(--ok)', marginTop: 8 }}>{msg}</p>}
          {(data.assistance || []).filter((a) => a.status === 'open').length > 0 && (
            <p className="tiny muted" style={{ marginTop: 8 }}>Open requests: {(data.assistance || []).filter((a) => a.status === 'open').map((a) => a.type).join(', ')}</p>
          )}
        </div>
      )}
      {!open && (
        <button className="btn btn-block" onClick={finish}>Start a new order</button>
      )}
    </div>
  );
}

export function GuestMenu() {
  const { slug, token } = useParams();
  const [menuData, setMenuData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cart, setCart] = useState({});
  const [note, setNote] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState(null);
  const [session, setSession] = useVisitSession(`menvilo-visit-${slug}-${token}`);
  const [tab, setTab] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await api.get(`/api/public/r/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}`);
      setMenuData(res);
      setTab((t) => t || (res.menu[0]?.id || null));
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [slug, token]);
  useEffect(() => { load(); }, [load]);

  const items = useMemo(() => Object.values(cart).filter((x) => x.qty > 0), [cart]);
  const total = items.reduce((s, i) => s + i.price_paise * i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);

  const add = (item, delta) => {
    setCart((c) => {
      const cur = c[item.id]?.qty || 0;
      const qty = Math.max(0, Math.min(99, cur + delta));
      const next = { ...c };
      if (qty === 0) delete next[item.id]; else next[item.id] = { ...item, qty };
      return next;
    });
  };

  const startVisit = async () => {
    try {
      const res = await api.post('/api/public/visits', { slug, table_token: token, customer_name: name || undefined, customer_phone: phone || undefined });
      setSession(res);
      return res;
    } catch (e) { setPlaceError(e); return null; }
  };

  const placeOrder = async () => {
    setPlacing(true); setPlaceError(null);
    try {
      let v = session;
      if (!v || v.visit_status === 'closed') v = await startVisit();
      if (!v) return;
      const idem = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      await api.post(`/api/public/visits/${v.visit_id}/orders`, {
        visit_token: v.visit_token, idempotency_key: idem, note: note || undefined,
        items: items.map((i) => ({ menu_item_id: i.id, qty: i.qty }))
      });
      setCart({}); setNote('');
    } catch (e) { setPlaceError(e); } finally { setPlacing(false); }
  };

  if (loading) return <div className="guest-shell"><Loading /></div>;
  if (error) {
    return (
      <div className="guest-shell" style={{ paddingTop: 30 }}>
        <ErrorBanner error={error} onRetry={load} />
        <p className="small muted">If this QR code looks old, ask the restaurant for the current table QR code.</p>
      </div>
    );
  }
  const { restaurant, table, menu, settings, features } = menuData;
  const activeSession = session && session.visit_status !== 'closed' && !(session.type === 'dine_in' && session.visit_status === 'closed');
  return (
    <div className="guest-shell">
      <div className="guest-head">
        <h1>{restaurant.name}</h1>
        <div className="row">
          <span className="pill">Table {table.label}</span>
          {restaurant.is_demo && <span className="pill">Demo</span>}
        </div>
        <p className="small" style={{ margin: '8px 0 0', opacity: 0.9 }}>Order from your phone. No app or sign-up needed.</p>
      </div>

      {activeSession ? (
        <>
          <VisitPanel slug={slug} tableToken={token} visit={session} setVisit={setSession} taxEnabled={settings.tax_enabled} onNewVisit={() => setSession(null)} />
          <div className="cart-bar">
            <div className="cart-bar-inner">
              <span className="small muted">{count > 0 ? `${count} item${count > 1 ? 's' : ''} ready to add` : 'Browse the menu to add more'}</span>
              <button className="btn btn-primary" disabled={placing || count === 0} onClick={placeOrder}>{placing ? 'Placing…' : `Add to table · ${money(total)}`}</button>
            </div>
          </div>
          {placeError && <div className="alert alert-error" style={{ marginTop: 10 }}>{errText(placeError)}</div>}
        </>
      ) : (
        <div className="card">
          <h3>Before you order</h3>
          <div className="form-grid">
            <Field label="Your name (optional)"><input className="input" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Phone for the bill (optional)"><input className="input" inputMode="tel" value={phone} maxLength={30} onChange={(e) => setPhone(e.target.value)} /></Field>
          </div>
          <button className="btn btn-primary" onClick={() => startVisit()}>Start ordering</button>
          {placeError && <div className="alert alert-error" style={{ marginTop: 10 }}>{errText(placeError)}</div>}
          {features.table_assistance && <p className="tiny muted" style={{ marginTop: 10 }}>You can call a waiter, ask for water or request the bill once you're seated.</p>}
        </div>
      )}

      <div className="step-tabs" style={{ marginTop: 16, overflowX: 'auto' }}>
        {menu.map((c) => (
          <button key={c.id} className={`btn btn-sm ${tab === c.id ? 'btn-dark' : ''}`} onClick={() => setTab(c.id)}>{c.name}</button>
        ))}
      </div>
      {menu.filter((c) => c.id === tab).map((c) => (
        <div key={c.id}>
          {c.description && <p className="small muted">{c.description}</p>}
          {c.items.length === 0 && <p className="muted small">No items in this category right now.</p>}
          {c.items.map((it) => {
            const q = cart[it.id]?.qty || 0;
            return (
              <div className="menu-item" key={it.id}>
                <div className="grow">
                  <div className="name">
                    <span className={it.diet === 'veg' ? 'dot-veg' : it.diet === 'non_veg' ? 'dot-nv' : ''} />
                    {it.name}
                  </div>
                  {it.description && <div className="small muted">{it.description}</div>}
                  <div className="small"><strong>{money(it.price_paise)}</strong>{!it.available && <span className="pill pill-danger" style={{ marginLeft: 8 }}>Unavailable</span>}</div>
                </div>
                {it.available ? (
                  <div className="qty-ctrl">
                    {q > 0 && <button aria-label={`Remove one ${it.name}`} onClick={() => add(it, -1)}>−</button>}
                    {q > 0 && <span className="bold" aria-live="polite">{q}</span>}
                    <button aria-label={`Add ${it.name}`} onClick={() => add(it, 1)}>+</button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}

      {count > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Your selection</h3>
          {items.map((i) => (
            <div key={i.id} className="row-between small" style={{ padding: '4px 0' }}>
              <span>{i.qty}× {i.name}</span><span>{money(i.price_paise * i.qty)}</span>
            </div>
          ))}
          <div className="divider" />
          <div className="row-between bold"><span>Subtotal</span><span>{money(total)}</span></div>
          {settings.tax_enabled && <p className="tiny muted" style={{ marginTop: 4 }}>Taxes are applied on your bill by the restaurant.</p>}
          <Field label="Note for the kitchen (optional)">
            <input className="input" value={note} maxLength={300} placeholder="e.g. less spicy" onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
      )}
      {(!activeSession || count > 0) && (
        <div className="cart-bar">
          <div className="cart-bar-inner">
            <span><strong>{count ? `${count} item${count > 1 ? 's' : ''}` : 'Cart empty'}</strong> · {money(total)}</span>
            <button className="btn btn-primary" disabled={placing || count === 0} onClick={placeOrder}>{placing ? 'Placing…' : activeSession ? 'Add to table order' : 'Place order'}</button>
          </div>
        </div>
      )}
      {placeError && <div className="alert alert-error" style={{ marginTop: 10 }}>{errText(placeError)}</div>}
      <p className="tiny muted center" style={{ marginTop: 18 }}>Powered by Menvilo</p>
    </div>
  );
}

export function GuestHome() {
  const { slug } = useParams();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cart, setCart] = useState({});
  const [visitor, setVisitor] = useState({ name: '', phone: '' });
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState(null);
  const [session, setSession] = useVisitSession(`menvilo-takeaway-${slug}`);
  const [tab, setTab] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const res = await api.get(`/api/public/r/${encodeURIComponent(slug)}`);
      setInfo(res); setTab(res.menu?.[0]?.id || null);
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, [slug]);
  useEffect(() => { load(); }, [load]);

  const items = Object.values(cart).filter((x) => x.qty > 0);
  const total = items.reduce((s, i) => s + i.price_paise * i.qty, 0);
  const count = items.reduce((s, i) => s + i.qty, 0);
  const add = (item, delta) => setCart((c) => {
    const qty = Math.max(0, Math.min(99, (c[item.id]?.qty || 0) + delta));
    const next = { ...c };
    if (qty === 0) delete next[item.id]; else next[item.id] = { ...item, qty };
    return next;
  });

  const placeTakeaway = async () => {
    setPlacing(true); setPlaceError(null);
    try {
      let v = session;
      if (!v || v.visit_status === 'closed') {
        v = await api.post('/api/public/visits', { slug, type: 'takeaway', customer_name: visitor.name || undefined, customer_phone: visitor.phone || undefined });
        v.visit_status = 'open';
        setSession(v);
      }
      const idem = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      await api.post(`/api/public/visits/${v.visit_id}/orders`, { visit_token: v.visit_token, idempotency_key: idem, items: items.map((i) => ({ menu_item_id: i.id, qty: i.qty })) });
      setCart({});
    } catch (e) { setPlaceError(e); } finally { setPlacing(false); }
  };

  if (loading) return <div className="guest-shell"><Loading /></div>;
  if (error) return <div className="guest-shell" style={{ paddingTop: 30 }}><ErrorBanner error={error} onRetry={load} /></div>;
  const { restaurant, features, menu, settings } = info;
  return (
    <div className="guest-shell">
      <div className="guest-head">
        <h1>{restaurant.name}</h1>
        <div className="row">
          <span className="pill">{restaurant.city || 'Restaurant'}</span>
          {restaurant.is_demo && <span className="pill">Demo</span>}
        </div>
        {restaurant.address && <p className="small" style={{ margin: '8px 0 0', opacity: 0.9 }}>{restaurant.address}</p>}
      </div>
      {!features.qr_menu && !features.takeaway && <Notice kind="info">Online ordering is currently disabled for this restaurant.</Notice>}
      {features.qr_menu && <Notice kind="info">Dine-in? Scan the QR code on your table to open the menu and order.</Notice>}
      {features.takeaway && (
        <>
          <h2>Takeaway ordering</h2>
          <p className="small muted">Order ahead and pay at the counter when you collect.</p>
          {session && session.visit_status !== 'closed' && (
            <VisitPanel slug={slug} visit={session} setVisit={setSession} takeaway taxEnabled={settings.tax_enabled} onNewVisit={() => setSession(null)} />
          )}
          <div className="step-tabs" style={{ marginTop: 12, overflowX: 'auto' }}>
            {menu.map((c) => <button key={c.id} className={`btn btn-sm ${tab === c.id ? 'btn-dark' : ''}`} onClick={() => setTab(c.id)}>{c.name}</button>)}
          </div>
          {menu.filter((c) => c.id === tab).map((c) => c.items.map((it) => {
            const q = cart[it.id]?.qty || 0;
            return (
              <div className="menu-item" key={it.id}>
                <div className="grow">
                  <div className="name"><span className={it.diet === 'veg' ? 'dot-veg' : it.diet === 'non_veg' ? 'dot-nv' : ''} />{it.name}</div>
                  <div className="small"><strong>{money(it.price_paise)}</strong>{!it.available && <span className="pill pill-danger" style={{ marginLeft: 8 }}>Unavailable</span>}</div>
                </div>
                {it.available && (
                  <div className="qty-ctrl">
                    {q > 0 && <button aria-label={`Remove one ${it.name}`} onClick={() => add(it, -1)}>−</button>}
                    {q > 0 && <span className="bold">{q}</span>}
                    <button aria-label={`Add ${it.name}`} onClick={() => add(it, 1)}>+</button>
                  </div>
                )}
              </div>
            );
          }))}
          {count > 0 && (
            <div className="card" style={{ marginTop: 14 }}>
              <div className="form-grid">
                <Field label="Name"><input className="input" value={visitor.name} onChange={(e) => setVisitor({ ...visitor, name: e.target.value })} /></Field>
                <Field label="Phone"><input className="input" inputMode="tel" value={visitor.phone} onChange={(e) => setVisitor({ ...visitor, phone: e.target.value })} /></Field>
              </div>
            </div>
          )}
          {placeError && <div className="alert alert-error" style={{ marginTop: 10 }}>{errText(placeError)}</div>}
          {features.takeaway && (
            <div className="cart-bar">
              <div className="cart-bar-inner">
                <span><strong>{count ? `${count} item${count > 1 ? 's' : ''}` : 'Cart empty'}</strong> · {money(total)}</span>
                <button className="btn btn-primary" disabled={placing || count === 0} onClick={placeTakeaway}>{placing ? 'Placing…' : 'Place takeaway order'}</button>
              </div>
            </div>
          )}
        </>
      )}
      <p className="tiny muted center" style={{ marginTop: 18 }}>Powered by Menvilo</p>
    </div>
  );
}

export function ReceiptPage() {
  const { token } = useParams();
  const { data, loading, error, reload } = useLoadOnce(() => api.get(`/api/public/receipts/${encodeURIComponent(token)}`), [token]);
  return (
    <div className="guest-shell" style={{ paddingTop: 20 }}>
      <div className="row-between" style={{ marginBottom: 12 }}>
        <Link to="/">Menvilo</Link>
        <div className="row">
          <a className="btn btn-sm" href={`/api/public/receipts/${encodeURIComponent(token)}/html`} target="_blank" rel="noreferrer">Printable view</a>
          <button className="btn btn-sm" onClick={() => window.print()}>Print</button>
        </div>
      </div>
      <ErrorBanner error={error} onRetry={reload} />
      {loading && <Loading />}
      {data && <ReceiptView data={data} />}
    </div>
  );
}

function useLoadOnce(fn, deps) {
  const [s, setS] = useState({ loading: true, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setS({ loading: true, data: null, error: null });
    fn().then((d) => alive && setS({ loading: false, data: d, error: null })).catch((e) => alive && setS({ loading: false, data: null, error: e }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...s, reload: () => setTick((t) => t + 1) };
}

export function ReceiptView({ data }) {
  const snap = data.snapshot || {};
  const t = snap.totals || {};
  return (
    <div className="card">
      <div className="center" style={{ marginBottom: 10 }}>
        <h2 style={{ marginBottom: 2 }}>{snap.restaurant?.name || data.restaurant?.name}</h2>
        {snap.restaurant?.address && <div className="small muted">{snap.restaurant.address}</div>}
        {snap.restaurant?.phone && <div className="small muted">{snap.restaurant.phone}</div>}
      </div>
      <div className="row-between small">
        <span>Bill <strong>{data.bill_number}</strong></span>
        <span>{data.paid_at ? new Date(data.paid_at).toLocaleString('en-IN') : ''}</span>
      </div>
      {snap.visit?.table_label && <div className="small muted">Table {snap.visit.table_label} · {String(snap.visit.type || '').replace('_', '-')}</div>}
      <div className="divider" />
      {(snap.orders || []).map((o) => (
        <div key={o.id} style={{ marginBottom: 8 }}>
          {(o.items || []).map((i, idx) => (
            <div key={idx} className="row-between small"><span>{i.qty}× {i.name}{i.notes ? ` (${i.notes})` : ''}</span><span>{money(i.line_total_paise)}</span></div>
          ))}
        </div>
      ))}
      <div className="divider" />
      <div className="row-between small"><span>Subtotal</span><span>{money(t.subtotal_paise)}</span></div>
      {t.discount_paise > 0 && <div className="row-between small"><span>Discount{snap.discount_reason ? ` (${snap.discount_reason})` : ''}</span><span>−{money(t.discount_paise)}</span></div>}
      {t.tax_paise > 0 && <div className="row-between small"><span>Tax{snap.tax?.tax_mode === 'included' ? ' (included)' : ''}</span><span>{money(t.tax_paise)}</span></div>}
      <div className="row-between bold" style={{ fontSize: '1.1rem', marginTop: 6 }}><span>Total</span><span>{money(t.total_paise ?? data.total_paise)}</span></div>
      <div className="row-between small" style={{ marginTop: 6 }}><span>Payment</span><span>{snap.payment?.method === 'cash' ? 'Cash' : snap.payment?.method === 'upi' ? 'UPI' : snap.payment?.method}</span></div>
      {snap.loyalty?.points_earned > 0 && <div className="small muted">Loyalty points earned: {snap.loyalty.points_earned}</div>}
      {snap.receipt_footer && <p className="small muted center" style={{ marginTop: 12 }}>{snap.receipt_footer}</p>}
    </div>
  );
}

export function SandboxAuthorize() {
  const [params] = useSearchParams();
  const ref = params.get('ref') || '';
  const navigate = useNavigate();
  const { me, loading: authLoading, refresh } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!me || me.user?.role !== 'owner') return;
    api.get(`/api/staff/subscription/autopay/authorize?ref=${encodeURIComponent(ref)}`)
      .then(setData).catch(setError);
  }, [authLoading, me, ref]);

  if (authLoading) return <Loading />;
  if (!me) {
    return (
      <div className="auth-wrap"><div className="auth-card card">
        <h1>AutoPay authorization</h1>
        <p className="muted">Sign in as the restaurant owner to review and authorize this AutoPay mandate.</p>
        <Link className="btn btn-primary btn-block" to={`/login?next=${encodeURIComponent(`/autopay/sandbox/authorize?ref=${ref}`)}`}>Sign in</Link>
        <p className="tiny muted" style={{ marginTop: 10 }}>This is a sandbox provider. No real money is debited.</p>
      </div></div>
    );
  }
  if (me.user?.role !== 'owner') {
    return <div className="auth-wrap"><div className="auth-card card"><h1>AutoPay authorization</h1><Notice kind="warn">Only the restaurant owner can authorize AutoPay.</Notice></div></div>;
  }
  const decide = async (decision) => {
    setBusy(true); setError(null);
    try {
      const res = await api.post('/api/staff/subscription/autopay/authorize', { ref, decision });
      if (res.status === 'active') { await refresh(); navigate('/app/subscription'); }
      else { setError(new Error('Mandate declined. Your payment preference stays manual.')); api.get(`/api/staff/subscription/autopay/authorize?ref=${encodeURIComponent(ref)}`).then(setData).catch(() => {}); }
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap"><div className="auth-card card" style={{ maxWidth: 460 }}>
      <h1>AutoPay mandate</h1>
      <p className="muted small">Sandbox provider ({data?.provider || 'cashfree-sandbox'}). Authorize a recurring mandate for your Menvilo subscription. No real money moves.</p>
      <ErrorBanner error={error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          <dl className="kv">
            <dt>Plan</dt><dd>{data.plan_name} ({data.plan_code})</dd>
            <dt>Maximum amount per debit</dt><dd>{money(data.mandate.max_amount_paise)}</dd>
            <dt>Billing interval</dt><dd>Every {data.mandate.interval_months} month(s)</dd>
            <dt>Currency</dt><dd>{data.mandate.currency}</dd>
            <dt>Status</dt><dd><Pill tone={data.mandate.status === 'pending' ? 'warn' : 'ok'}>{data.mandate.status}</Pill></dd>
            <dt>Reference</dt><dd><span className="code">{data.mandate.provider_ref_masked}</span></dd>
          </dl>
          {data.mandate.status === 'pending' ? (
            <div className="row" style={{ marginTop: 14 }}>
              <button className="btn btn-primary grow" disabled={busy} onClick={() => decide('approve')}>Authorize AutoPay</button>
              <button className="btn grow" disabled={busy} onClick={() => decide('decline')}>Decline</button>
            </div>
          ) : <p className="small muted" style={{ marginTop: 12 }}>This mandate is already {data.mandate.status}.</p>}
        </>
      )}
    </div></div>
  );
}
