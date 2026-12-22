import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, dt, errText, hasFeature, money, qs } from '../api.js';
import { useAuth } from '../App.jsx';
import { ActionButton, ErrorBanner, Field, Gate, Loading, Modal, Notice, Pill, useLoad, useMutation, usePoll } from '../components.jsx';
import { SmallForm, useStaff } from './Staff.jsx';

export function KdsPage() {
  const { me, refresh } = useAuth();
  const [tickets, setTickets] = useState(null);
  const [boot, setBoot] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('active');
  const [now, setNow] = useState(Date.now());
  const loadBoot = async () => { try { setBoot(await api.get('/api/staff/bootstrap')); } catch (e) { setError(e); } };
  const load = async () => {
    try { const d = await api.get(`/api/staff/kitchen/kots${qs({ status: filter })}`); setTickets(d); setError(null); } catch (e) { setError(e); }
  };
  useEffect(() => { loadBoot(); if (!me) refresh().catch(() => {}); }, []);
  useEffect(() => { load(); }, [filter]);
  useEffect(() => { const id = setInterval(() => { load(); setNow(Date.now()); }, 5000); return () => clearInterval(id); }, [filter]);
  const [busy, setBusy] = useState(false);
  const act = async (fn) => { setBusy(true); try { await fn(); await load(); } catch (e) { setError(e); } finally { setBusy(false); } };
  const signOut = async () => { await api.post('/api/auth/logout', {}); await refresh(); window.location.href = '/login'; };
  const access = boot?.entitlements;
  const items = tickets?.items || [];
  const cols = [
    { id: 'queued', label: 'New & accepted', test: (t) => ['queued', 'accepted'].includes(t.status) },
    { id: 'preparing', label: 'Preparing', test: (t) => t.status === 'preparing' },
    { id: 'ready', label: 'Ready to serve', test: (t) => t.status === 'ready' }
  ];
  return (
    <div className="main" style={{ maxWidth: 1280, margin: '0 auto' }}>
      <div className="topbar" style={{ display: 'flex' }}>
        <span className="brand">Menvilo KDS</span>
        <div className="row"><Link to="/app" style={{ color: '#fff' }} className="small">Back to app</Link><button className="btn btn-sm btn-ghost" style={{ color: '#fff' }} onClick={signOut}>Sign out</button></div>
      </div>
      <div style={{ paddingTop: 8 }}>
        <div className="page-head">
          <h1>Kitchen display</h1>
          <div className="row">
            {['active', 'all'].map((f) => <button key={f} className={`btn btn-sm ${filter === f ? 'btn-dark' : ''}`} onClick={() => setFilter(f)}>{f === 'active' ? 'Active tickets' : 'All recent'}</button>)}
            <button className="btn btn-sm" onClick={load}>Refresh</button>
          </div>
        </div>
        <ErrorBanner error={error} onRetry={load} />
        {boot && access && !access.access_allowed && <Notice kind="warn">Subscription locked ({access.access_reason}); orders can't be accepted until billing is resolved.</Notice>}
        {boot && access && access.access_allowed && !hasFeature(access, 'kot_kds') && <Notice kind="info">Kitchen Display is not included in the current plan. Tickets are not generated until the KOT/KDS feature is enabled.</Notice>}
        <div className="kds-board" style={{ marginTop: 10 }}>
          {cols.map((c) => {
            const list = items.filter(c.test);
            return (
              <div className="kds-col" key={c.id}>
                <h3><span>{c.label}</span><span>{list.length}</span></h3>
                {tickets && list.length === 0 && <p className="small muted">Nothing here.</p>}
                {list.map((t) => {
                  const late = t.eta_at && new Date(t.eta_at).getTime() < now;
                  return (
                    <div key={t.id} className={`kds-ticket ${t.status === 'ready' ? 'ready' : ''}`}>
                      <div className="row-between"><strong>{t.token || t.order_number || t.order_id}</strong><Pill tone={late ? 'danger' : t.status === 'ready' ? 'ok' : 'warn'}>{t.status}</Pill></div>
                      <div className="small muted">{t.table_label ? `Table ${t.table_label}` : String(t.order_type || t.visit_type || '').replace('_', '-')} · {dt(t.created_at)}</div>
                      {t.eta_at && <div className={`small ${late ? 'bold' : 'muted'}`}>{late ? 'Overdue — promised ' : 'Promise '}{new Date(t.eta_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>}
                      <ul className="feature-list" style={{ margin: '8px 0' }}>
                        {(t.items || []).map((i, idx) => <li key={idx}><span><strong>{i.qty}×</strong> {i.name}{i.notes ? <span className="small muted"> — {i.notes}</span> : null}</span></li>)}
                      </ul>
                      <div className="row">
                        {['queued', 'accepted'].includes(t.status) && <ActionButton className="btn btn-sm btn-primary" disabled={busy} onAction={() => act(() => api.post(`/api/staff/orders/${t.order_id}/kitchen-status`, { status: 'preparing' }))}>Start</ActionButton>}
                        {t.status === 'preparing' && <ActionButton className="btn btn-sm btn-primary" disabled={busy} onAction={() => act(() => api.post(`/api/staff/orders/${t.order_id}/kitchen-status`, { status: 'ready' }))}>Ready</ActionButton>}
                        {['queued', 'accepted', 'preparing'].includes(t.status) && [5, 10, 15].map((m) => <ActionButton key={m} className="btn btn-sm" disabled={busy} onAction={() => act(() => api.post(`/api/staff/orders/${t.order_id}/eta`, { add_minutes: m }))}>+{m}m</ActionButton>)}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function SubscriptionPage() {
  const { role, reloadBoot } = useStaff();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [trialModal, setTrialModal] = useState(null);
  const [auto, setAuto] = useState({ plan_code: '', billing_cycle_months: 12, accepted: false });
  const isOwner = role === 'owner';
  const load = async () => { try { const d = await api.get('/api/staff/subscription'); setData(d); setError(null); setAuto((a) => ({ ...a, plan_code: a.plan_code || d.subscription?.plan_code || '' })); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);
  useEffect(() => { const id = setInterval(load, 15000); return () => clearInterval(id); }, []);
  if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
  if (!data) return <Loading />;
  const sub = data.subscription;
  const ent = data.entitlements;
  const busyAct = async (fn, okText) => { setError(null); setMsg(null); try { await fn(); if (okText) setMsg(okText); await load(); await reloadBoot(); } catch (e) { setError(e); } };
  const currentPlan = data.plans.find((p) => p.plan_code === sub?.plan_code);
  const cycles = currentPlan?.prices ? Object.keys(currentPlan.prices).map(Number).filter((c) => currentPlan.prices[c] > 0) : [1, 3, 6, 12];
  const startAutopay = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/staff/subscription/autopay/start', auto);
      if (res.authorization_url) { navigate(res.authorization_url); return; }
      setMsg('An active AutoPay mandate already matches these terms.');
      await load();
    } catch (err) { setError(err); }
  };
  return (
    <div>
      <div className="page-head"><h1>Subscription & add-ons</h1><button className="btn btn-sm" onClick={load}>Refresh</button></div>
      <ErrorBanner error={error} />
      {msg && <Notice kind="ok">{msg}</Notice>}
      {!ent.access_allowed && <Notice kind="warn">Access is locked: <strong>{ent.access_reason}</strong>. Paying the outstanding invoice restores access.</Notice>}
      <div className="grid grid-2">
        <div className="card">
          <h3>Current plan</h3>
          <dl className="kv">
            <dt>Plan</dt><dd style={{ textTransform: 'capitalize' }}>{sub?.plan_code || '—'} {data.plan_version ? `(v${data.plan_version.version})` : ''}</dd>
            <dt>Subscription status</dt><dd><Pill tone={sub?.status === 'active' ? 'ok' : 'warn'}>{sub?.status || '—'}</Pill></dd>
            <dt>Price status</dt><dd><Pill tone={sub?.price_status === 'paid' ? 'ok' : sub?.price_status === 'trial' ? 'info' : 'warn'}>{sub?.price_status || '—'}</Pill></dd>
            <dt>Billing cycle</dt><dd>{sub?.billing_cycle_months} month(s)</dd>
            <dt>Agreed price</dt><dd>{money(sub?.agreed_price_paise)}</dd>
            <dt>Current period</dt><dd>{sub ? `${dt(sub.current_period_start)} → ${dt(sub.current_period_end)}` : '—'}</dd>
            <dt>Paid through</dt><dd>{sub?.paid_through ? dt(sub.paid_through) : '—'}</dd>
            <dt>Grace period</dt><dd>{ent.grace_days} day(s) after the period starts</dd>
            {sub?.cancel_at_period_end && <><dt>Cancellation</dt><dd>Cancels at period end{sub.cancel_reason ? `: ${sub.cancel_reason}` : ''}</dd></>}
            {sub?.scheduled_plan_code && <><dt>Scheduled change</dt><dd>to {sub.scheduled_plan_code} on {dt(sub.scheduled_effective_date)}</dd></>}
          </dl>
        </div>
        <div className="card">
          <h3>Payment preference</h3>
          <p className="small muted">Manual: the platform owner records each payment. AutoPay: an authorized mandate collects invoices automatically when due.</p>
          <div className="row">
            <Pill tone={data.preference === 'autopay' ? 'ok' : ''}>{data.preference === 'autopay' ? 'AutoPay' : 'Manual payment'}</Pill>
            {isOwner && data.preference !== 'manual' && <ActionButton className="btn btn-sm" onAction={() => busyAct(() => api.post('/api/staff/subscription/preference', { mode: 'manual' }), 'Switched to manual payment.')}>Switch to manual</ActionButton>}
            {isOwner && data.preference !== 'autopay' && <ActionButton className="btn btn-sm" onAction={() => busyAct(() => api.post('/api/staff/subscription/preference', { mode: 'autopay' }), 'Switched to AutoPay.')}>Switch to AutoPay</ActionButton>}
            {!isOwner && <span className="small muted">Only the owner can change this.</span>}
          </div>
          <div className="divider" />
          <h3>Monthly usage</h3>
          {Object.entries(data.usage).map(([k, u]) => (
            <div key={k} className="row-between small"><span style={{ textTransform: 'capitalize' }}>{k.replace('_', ' ')}</span><span className={u.limit > 0 && u.used >= u.limit ? 'bold' : ''}>{u.used} / {u.limit > 0 ? u.limit : 'not included'}</span></div>
          ))}
        </div>
      </div>

      <div className="section-title">Features</div>
      <div className="grid grid-3">
        {(ent.features || []).map((f) => (
          <div className="card-flat" key={f.key}>
            <div className="row-between"><strong>{f.label}</strong><Pill tone={f.enabled ? 'ok' : 'danger'}>{f.enabled ? f.source : f.reason}</Pill></div>
            <div className="tiny muted" style={{ marginTop: 4 }}>{f.dependencies?.length ? `Requires: ${f.dependencies.join(', ')}` : f.category}</div>
          </div>
        ))}
      </div>

      <div className="section-title">Invoices</div>
      <div className="card table-wrap">
        {data.invoices.length === 0 ? <p className="muted small">No invoices yet.</p> : (
          <table className="table">
            <thead><tr><th>Invoice</th><th>Purpose</th><th>Period</th><th>Total</th><th>Paid</th><th>Balance</th><th>Due</th><th>Status</th></tr></thead>
            <tbody>
              {data.invoices.map((inv) => (
                <tr key={inv.id}>
                  <td><strong>{inv.number}</strong><div className="tiny muted">{inv.description}</div></td>
                  <td>{inv.purpose}</td>
                  <td>{inv.period_start ? `${String(inv.period_start).slice(0, 10)} → ${String(inv.period_end || '').slice(0, 10)}` : '—'}</td>
                  <td>{money(inv.totals.total)}</td>
                  <td>{money(inv.totals.paid)}</td>
                  <td>{money(inv.totals.balance)}</td>
                  <td>{inv.due_date ? String(inv.due_date).slice(0, 10) : '—'}</td>
                  <td><Pill tone={inv.status === 'paid' ? 'ok' : inv.status === 'void' ? '' : inv.status === 'overdue' ? 'danger' : 'warn'}>{inv.status}</Pill></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="tiny muted" style={{ marginTop: 8 }}>Payments are recorded by the Menvilo platform owner after bank/UPI transfer, or collected automatically when an AutoPay mandate is active.</p>
      </div>

      <div className="section-title">Add-ons & free trials</div>
      <div className="grid grid-2">
        <div className="card">
          <h3>Available add-ons</h3>
          {data.addons_catalog.map((a) => {
            const feat = (ent.features || []).find((f) => f.key === a.feature_key);
            const used = data.trials.some((t) => t.addon_code === a.code);
            const active = data.tenant_addons.find((t) => t.addon_code === a.code && ['active', 'trial'].includes(t.status));
            return (
              <div key={a.code} className="card-flat" style={{ marginBottom: 8 }}>
                <div className="row-between"><strong>{a.name}</strong><span>{money(a.price_paise)} / {a.duration_months} mo</span></div>
                <p className="small muted" style={{ margin: '4px 0' }}>{a.description}</p>
                <div className="row">
                  {feat?.enabled && feat.source === 'plan' && <Pill tone="ok">Included in plan</Pill>}
                  {active && <Pill tone="accent">{active.status === 'trial' ? `Trial until ${dt(active.trial_ends_at)}` : 'Active add-on'}</Pill>}
                  {feat?.enabled && feat.source === 'trial' && <Pill tone="info">Trial active</Pill>}
                  {isOwner && !feat?.enabled && a.trial_days > 0 && !used && <button className="btn btn-sm btn-primary" onClick={() => setTrialModal(a)}>Start {a.trial_days}-day free trial</button>}
                  {used && !active && !feat?.enabled && <span className="tiny muted">Trial already used</span>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="card">
          <h3>Your trials & add-ons</h3>
          {data.tenant_addons.length === 0 && <p className="muted small">No add-ons or trials yet.</p>}
          {data.tenant_addons.map((t) => (
            <div key={t.id} className="card-flat" style={{ marginBottom: 8 }}>
              <div className="row-between"><strong>{data.addons_catalog.find((a) => a.code === t.addon_code)?.name || t.addon_code}</strong><Pill tone={t.status === 'trial' ? 'info' : t.status === 'active' ? 'ok' : ''}>{t.status}</Pill></div>
              {t.trial_started_at && <div className="tiny muted">Trial: {dt(t.trial_started_at)} → {dt(t.trial_ends_at)}</div>}
              <div className="row" style={{ marginTop: 6 }}>
                {t.trial_started_at && <a className="btn btn-sm" href={`/api/staff/subscription/trials/${t.id}/report?format=html`} target="_blank" rel="noreferrer">Trial report (print)</a>}
                {t.trial_started_at && <button className="btn btn-sm" onClick={() => api.download(`/api/staff/subscription/trials/${t.id}/report?format=csv`, `trial-${t.id}.csv`).catch(setError)}>CSV</button>}
                {isOwner && t.decision === 'pending' && <button className="btn btn-sm btn-primary" onClick={() => setTrialModal({ ...data.addons_catalog.find((a) => a.code === t.addon_code), existingTrial: t })}>Decide: accept or decline</button>}
                {t.decision && t.decision !== 'pending' && <span className="tiny muted">Decision: {t.decision}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="section-title">AutoPay</div>
      <div className="grid grid-2">
        <div className="card">
          <h3>Authorize AutoPay</h3>
          {isOwner ? (
            <form onSubmit={startAutopay}>
              <p className="small muted">A recurring mandate lets Menvilo collect your subscription invoice at each renewal. The mandate fixes the plan, billing cycle and maximum amount; if the price changes you'll be asked to re-authorize.</p>
              <div className="form-grid">
                <Field label="Plan">
                  <select className="input" value={auto.plan_code} onChange={(e) => setAuto({ ...auto, plan_code: e.target.value })}>
                    {data.plans.map((p) => <option key={p.plan_code} value={p.plan_code}>{p.name}</option>)}
                  </select>
                </Field>
                <Field label="Billing cycle">
                  <select className="input" value={auto.billing_cycle_months} onChange={(e) => setAuto({ ...auto, billing_cycle_months: Number(e.target.value) })}>
                    {cycles.map((c) => <option key={c} value={c}>{c} month(s) — {money(currentPlan?.prices?.[c] ?? currentPlan?.prices?.[String(c)] ?? 0)}</option>)}
                  </select>
                </Field>
              </div>
              <label className="check" style={{ marginBottom: 10 }}><input type="checkbox" checked={auto.accepted} onChange={(e) => setAuto({ ...auto, accepted: e.target.checked })} /> I accept the mandate amount and billing frequency</label>
              <button className="btn btn-primary" disabled={!auto.accepted}>Continue to authorize</button>
            </form>
          ) : <p className="small muted">Only the owner can authorize AutoPay.</p>}
        </div>
        <div className="card">
          <div className="row-between"><h3 style={{ margin: 0 }}>Mandates</h3>{isOwner && <ActionButton className="btn btn-sm" onAction={() => busyAct(async () => { const r = await api.post('/api/staff/subscription/autopay/query', {}); setMsg(`Provider status: ${r.mandate?.status || 'synced'}`); }, null)}>Query provider</ActionButton>}</div>
          <div className="small muted">Provider: sandbox adapter. No real debits occur.</div>
          {data.mandates.length === 0 && <p className="muted small" style={{ marginTop: 8 }}>No mandates yet.</p>}
          {data.mandates.map((m) => (
            <div key={m.id} className="card-flat" style={{ marginTop: 8 }}>
              <div className="row-between"><strong>{m.plan_code} · every {m.interval_months} mo</strong><Pill tone={m.status === 'active' ? 'ok' : m.status === 'pending' ? 'warn' : 'danger'}>{m.status}</Pill></div>
              <div className="tiny muted">Max {money(m.max_amount_paise)} · Ref <span className="code">{m.provider_ref_masked || m.provider_ref}</span> · {dt(m.created_at)}</div>
              <div className="row" style={{ marginTop: 6 }}>
                {m.status === 'pending' && isOwner && <Link className="btn btn-sm btn-primary" to={`/autopay/sandbox/authorize?ref=${encodeURIComponent(m.provider_ref)}`}>Open authorization</Link>}
                {['pending', 'active', 'paused'].includes(m.status) && isOwner && <ActionButton className="btn btn-sm btn-danger" confirm="Cancel this AutoPay mandate? Payments revert to manual." onAction={() => busyAct(() => api.post('/api/staff/subscription/autopay/cancel', { confirm: true, reason: 'Cancelled by owner' }), 'AutoPay cancelled. Future invoices are manual.')}>Cancel mandate</ActionButton>}
              </div>
            </div>
          ))}
        </div>
      </div>
      {trialModal && <TrialModal addon={trialModal} existingTrial={trialModal.existingTrial} onClose={() => setTrialModal(null)} onDone={async () => { setTrialModal(null); await load(); await reloadBoot(); }} />}
    </div>
  );
}

function TrialModal({ addon, existingTrial, onClose, onDone }) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const start = async () => {
    setBusy(true); setError(null);
    try { await api.post('/api/staff/subscription/trials', { addon_code: addon.code }); await onDone(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const decide = async (decision) => {
    setBusy(true); setError(null);
    try { await api.post(`/api/staff/subscription/trials/${existingTrial.id}/decide`, { decision, accepted_terms: accepted }); await onDone(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Modal title={existingTrial ? `Decide on ${addon.name}` : `Start free trial — ${addon.name}`} onClose={onClose}>
      <ErrorBanner error={error} />
      <p className="small">{addon.description}</p>
      <dl className="kv">
        <dt>Price after trial</dt><dd>{money(addon.price_paise)} for {addon.duration_months} month(s)</dd>
        <dt>Free trial</dt><dd>{addon.trial_days} days</dd>
      </dl>
      <p className="tiny muted">The trial can be used once per add-on. During the trial you get the full feature. At the end you decide: accepting creates a pending invoice; declining keeps the add-on off.</p>
      {(existingTrial || addon.trial_days > 0) && (
        <>
          <label className="check" style={{ margin: '8px 0' }}><input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> I accept the add-on price and duration</label>
          <div className="row">
            {existingTrial ? (
              <>
                <button className="btn btn-primary" disabled={busy || !accepted} onClick={() => decide('accept')}>Accept & request invoice</button>
                <button className="btn" disabled={busy} onClick={() => decide('decline')}>Decline add-on</button>
              </>
            ) : <button className="btn btn-primary" disabled={busy} onClick={start}>{busy ? 'Starting…' : 'Start trial'}</button>}
            <button className="btn" onClick={onClose}>Cancel</button>
          </div>
        </>
      )}
    </Modal>
  );
}

export function SettingsPage() {
  const { role, boot, reloadBoot } = useStaff();
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const isOwner = role === 'owner';
  useEffect(() => { setForm({ ...boot.settings, manager_pin: '', clear_manager_pin: false }); }, [boot]);
  if (!form) return <Loading />;
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (e) => {
    e.preventDefault(); setError(null); setMsg(null);
    try {
      const body = {
        expected_version: form.version,
        tax_enabled: Boolean(form.tax_enabled), tax_mode: form.tax_mode,
        cgst_bps: Number(form.cgst_bps), sgst_bps: Number(form.sgst_bps), igst_bps: Number(form.igst_bps),
        service_charge_bps: Number(form.service_charge_bps),
        receipt_header: form.receipt_header || '', receipt_footer: form.receipt_footer || '',
        timezone: form.timezone, hours: form.hours || '',
        auto_accept_qr_orders: Boolean(form.auto_accept_qr_orders),
        pickup_payment_before_confirm: Boolean(form.pickup_payment_before_confirm)
      };
      if (form.manager_pin) body.manager_pin = form.manager_pin;
      if (form.clear_manager_pin) body.clear_manager_pin = true;
      if (hasFeature(boot.entitlements, 'crm_loyalty')) {
        body.loyalty_points_per_100_paise = Number(form.loyalty_points_per_100_paise);
        body.loyalty_point_value_paise = Number(form.loyalty_point_value_paise);
      }
      if (hasFeature(boot.entitlements, 'gps_guard')) {
        body.gps_guard_enabled = Boolean(form.gps_guard_enabled);
        body.gps_lat = form.gps_lat === null || form.gps_lat === '' ? null : Number(form.gps_lat);
        body.gps_lng = form.gps_lng === null || form.gps_lng === '' ? null : Number(form.gps_lng);
        body.gps_radius_m = Number(form.gps_radius_m);
      }
      const res = await api.put('/api/staff/settings', body);
      setForm({ ...res.settings, manager_pin: '', clear_manager_pin: false });
      setMsg('Settings saved.');
      await reloadBoot();
    } catch (err) { setError(err); }
  };
  const disabled = !isOwner;
  return (
    <div>
      <div className="page-head"><h1>Restaurant settings</h1></div>
      <ErrorBanner error={error} />
      {msg && <Notice kind="ok">{msg}</Notice>}
      {!isOwner && <Notice kind="info">You can view settings. Only the owner can change them.</Notice>}
      <form onSubmit={save}>
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Taxes</h3>
          <p className="small muted">Rates are in basis points (100 bps = 1%). Bills use these configured rates; item-level overrides apply per menu item.</p>
          <label className="check" style={{ marginBottom: 10 }}><input type="checkbox" disabled={disabled} checked={Boolean(form.tax_enabled)} onChange={(e) => set('tax_enabled', e.target.checked)} /> Charge tax on bills</label>
          <div className="form-grid">
            <Field label="Tax mode">
              <select className="input" disabled={disabled} value={form.tax_mode} onChange={(e) => set('tax_mode', e.target.value)}>
                <option value="added">Added to item prices</option>
                <option value="included">Included in item prices</option>
              </select>
            </Field>
            <Field label="CGST (bps)"><input className="input" type="number" min="0" max="5000" disabled={disabled} value={form.cgst_bps} onChange={(e) => set('cgst_bps', e.target.value)} /></Field>
            <Field label="SGST (bps)"><input className="input" type="number" min="0" max="5000" disabled={disabled} value={form.sgst_bps} onChange={(e) => set('sgst_bps', e.target.value)} /></Field>
            <Field label="IGST (bps)"><input className="input" type="number" min="0" max="5000" disabled={disabled} value={form.igst_bps} onChange={(e) => set('igst_bps', e.target.value)} /></Field>
            <Field label="Service charge (bps)" hint="Charged on the subtotal before tax."><input className="input" type="number" min="0" max="2000" disabled={disabled} value={form.service_charge_bps} onChange={(e) => set('service_charge_bps', e.target.value)} /></Field>
          </div>
        </div>
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Operations</h3>
          <div className="form-grid">
            <Field label="Timezone"><input className="input" disabled={disabled} value={form.timezone} onChange={(e) => set('timezone', e.target.value)} /></Field>
            <Field label="Opening hours"><input className="input" disabled={disabled} value={form.hours || ''} onChange={(e) => set('hours', e.target.value)} /></Field>
            <Field label="Receipt header"><input className="input" disabled={disabled} value={form.receipt_header || ''} onChange={(e) => set('receipt_header', e.target.value)} /></Field>
            <Field label="Receipt footer"><input className="input" disabled={disabled} value={form.receipt_footer || ''} onChange={(e) => set('receipt_footer', e.target.value)} /></Field>
          </div>
          <label className="check" style={{ marginBottom: 8 }}><input type="checkbox" disabled={disabled} checked={Boolean(form.auto_accept_qr_orders)} onChange={(e) => set('auto_accept_qr_orders', e.target.checked)} /> Auto-accept guest QR orders straight into the kitchen</label>
          <label className="check"><input type="checkbox" disabled={disabled} checked={Boolean(form.pickup_payment_before_confirm)} onChange={(e) => set('pickup_payment_before_confirm', e.target.checked)} /> Takeaway orders must be paid before they are confirmed</label>
        </div>
        <div className="card" style={{ marginBottom: 12 }}>
          <h3>Manager approval PIN</h3>
          <p className="small muted">Waiters and cashiers need this PIN for discounts and voids. {form.has_manager_pin ? 'A PIN is currently set.' : 'No PIN is set yet.'}</p>
          <div className="form-grid">
            <Field label="New PIN (4–6 digits)"><input className="input" type="password" inputMode="numeric" disabled={disabled} value={form.manager_pin} onChange={(e) => set('manager_pin', e.target.value)} /></Field>
            {form.has_manager_pin && <label className="check"><input type="checkbox" disabled={disabled} checked={form.clear_manager_pin} onChange={(e) => set('clear_manager_pin', e.target.checked)} /> Remove the current PIN</label>}
          </div>
        </div>
        {hasFeature(boot.entitlements, 'crm_loyalty') && (
          <div className="card" style={{ marginBottom: 12 }}>
            <h3>Loyalty</h3>
            <div className="form-grid">
              <Field label="Points per ₹100 spent"><input className="input" type="number" min="0" disabled={disabled} value={form.loyalty_points_per_100_paise} onChange={(e) => set('loyalty_points_per_100_paise', e.target.value)} /></Field>
              <Field label="Value of 1 point (paise)"><input className="input" type="number" min="0" disabled={disabled} value={form.loyalty_point_value_paise} onChange={(e) => set('loyalty_point_value_paise', e.target.value)} /></Field>
            </div>
          </div>
        )}
        {hasFeature(boot.entitlements, 'gps_guard') && (
          <div className="card" style={{ marginBottom: 12 }}>
            <h3>GPS Guard</h3>
            <label className="check" style={{ marginBottom: 10 }}><input type="checkbox" disabled={disabled} checked={Boolean(form.gps_guard_enabled)} onChange={(e) => set('gps_guard_enabled', e.target.checked)} /> Enable staff check-in within the restaurant radius</label>
            <div className="form-grid">
              <Field label="Latitude"><input className="input" type="number" step="any" disabled={disabled} value={form.gps_lat ?? ''} onChange={(e) => set('gps_lat', e.target.value)} /></Field>
              <Field label="Longitude"><input className="input" type="number" step="any" disabled={disabled} value={form.gps_lng ?? ''} onChange={(e) => set('gps_lng', e.target.value)} /></Field>
              <Field label="Radius (metres)"><input className="input" type="number" min="10" max="10000" disabled={disabled} value={form.gps_radius_m} onChange={(e) => set('gps_radius_m', e.target.value)} /></Field>
            </div>
          </div>
        )}
        {isOwner && <button className="btn btn-primary">Save settings</button>}
      </form>
    </div>
  );
}

export function StaffPage() {
  const { ent } = useStaff();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const [result, setResult] = useState(null);
  const load = async () => { try { setData(await api.get('/api/staff/staff')); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { load(); }, []);
  if (error && !data) {
    if (error.code === 'feature_not_entitled') return <Gate ent={ent} feature="staff_management" label="Team management" />;
    return <ErrorBanner error={error} onRetry={load} />;
  }
  if (!data) return <Loading />;
  const roleLabels = { owner: 'Owner', manager: 'Manager', waiter: 'Waiter', cashier: 'Cashier', kitchen: 'Kitchen' };
  return (
    <div>
      <div className="page-head"><h1>Team</h1><button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'add' })}>Add staff</button></div>
      <ErrorBanner error={error} />
      {result && (
        <Notice kind="ok">
          {result.temporary_password ? <>Temporary password for {result.email}: <span className="code">{result.temporary_password}</span> — share it privately; they must change it on first sign-in.</> : <>Reset link created: <span className="code">{result.reset_path}</span></>}
        </Notice>
      )}
      <div className="card table-wrap">
        <table className="table table-hover">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data.items.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.name}</strong>{u.must_change_password && <div className="tiny muted">temporary password</div>}</td>
                <td>{u.email}<div className="tiny muted">{u.phone || ''}</div></td>
                <td>{roleLabels[u.role] || u.role}</td>
                <td><Pill tone={u.active ? 'ok' : 'danger'}>{u.active ? 'Active' : 'Deactivated'}</Pill></td>
                <td className="nowrap">
                  {u.role !== 'owner' && <button className="btn btn-sm" onClick={() => setModal({ kind: 'edit', user: u })}>Edit</button>}{' '}
                  {u.role !== 'owner' && u.active && <ActionButton className="btn btn-sm" onAction={async () => { const r = await api.post(`/api/staff/staff/${u.id}/reset-password`, { mode: 'password' }); setResult({ temporary_password: r.temporary_password, email: u.email }); load(); }}>Reset password</ActionButton>}{' '}
                  {u.role !== 'owner' && u.active && <ActionButton className="btn btn-sm btn-ghost" onAction={async () => { const r = await api.post(`/api/staff/staff/${u.id}/reset-password`, { mode: 'link' }); setResult({ reset_path: r.reset_path, email: u.email }); }}>Reset link</ActionButton>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {modal?.kind === 'add' && <SmallForm title="Add staff member" fields={[
        { name: 'name', label: 'Full name' }, { name: 'email', label: 'Work email', type: 'email' }, { name: 'phone', label: 'Phone', required: false },
        { name: 'role', label: 'Role', type: 'select', initial: 'waiter', options: ['manager', 'waiter', 'cashier', 'kitchen'].map((r) => ({ value: r, label: roleLabels[r] })) },
        { name: 'password', label: 'Temporary password (blank = generate)', type: 'password', required: false, hint: 'At least 10 characters with letters and numbers.' }
      ]} submitLabel="Create staff account" onSubmit={async (v) => { const r = await api.post('/api/staff/staff', v); setModal(null); setResult({ temporary_password: r.temporary_password, email: r.user.email }); load(); }} onClose={() => setModal(null)} />}
      {modal?.kind === 'edit' && <SmallForm title={`Edit ${modal.user.name}`} fields={[
        { name: 'name', label: 'Name', initial: modal.user.name }, { name: 'phone', label: 'Phone', required: false, initial: modal.user.phone || '' },
        { name: 'role', label: 'Role', type: 'select', initial: modal.user.role, options: ['manager', 'waiter', 'cashier', 'kitchen'].map((r) => ({ value: r, label: roleLabels[r] })) },
        { name: 'active', label: 'Account active', type: 'check', initial: modal.user.active }
      ]} onSubmit={async (v) => { await api.patch(`/api/staff/staff/${modal.user.id}`, { ...v, active: Boolean(v.active) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
    </div>
  );
}

export function AccountPage() {
  const { me, refresh } = useAuth();
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setError(null); setMsg(null);
    if (pw.new_password !== pw.confirm) { setError(new Error('New passwords do not match')); return; }
    setBusy(true);
    try { await api.post('/api/auth/change-password', { current_password: pw.current_password, new_password: pw.new_password }); setPw({ current_password: '', new_password: '', confirm: '' }); setMsg('Password changed.'); await refresh(); } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <div className="narrow">
      <div className="page-head"><h1>My account</h1></div>
      <div className="card" style={{ marginBottom: 12 }}>
        <dl className="kv">
          <dt>Name</dt><dd>{me.user.name}</dd><dt>Email</dt><dd>{me.user.email}</dd><dt>Role</dt><dd style={{ textTransform: 'capitalize' }}>{me.user.role}</dd><dt>Restaurant</dt><dd>{me.restaurant?.name}</dd>
        </dl>
      </div>
      <form className="card" onSubmit={submit}>
        <h3>Change password</h3>
        <ErrorBanner error={error} />
        {msg && <Notice kind="ok">{msg}</Notice>}
        <Field label="Current password"><input className="input" type="password" autoComplete="current-password" required value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
        <Field label="New password" hint="At least 10 characters with letters and numbers."><input className="input" type="password" autoComplete="new-password" required value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
        <Field label="Confirm new password"><input className="input" type="password" autoComplete="new-password" required value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </div>
  );
}
