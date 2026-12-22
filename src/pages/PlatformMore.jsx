import { useEffect, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, dt, errText, money, qs } from '../api.js';
import { ActionButton, ErrorBanner, Field, Loading, Modal, Notice, Pill, Tabs, useLoad } from '../components.jsx';
import { FieldError, Feedback, PageHead, Stat, StatusPill, useAction } from './platform-ui.jsx';

export function PlatformMoreRoutes() {
  return (
    <Routes>
      <Route path="billing" element={<BillingPage />} />
      <Route path="reports" element={<ReportsPage />} />
      <Route path="usage" element={<UsagePage />} />
      <Route path="announcements" element={<AnnouncementsPage />} />
      <Route path="support" element={<SupportPage />} />
      <Route path="support/:id" element={<SupportDetailPage />} />
      <Route path="system" element={<SystemPage />} />
      <Route path="data" element={<DataPage />} />
      <Route path="security" element={<SecurityPage />} />
    </Routes>
  );
}

function BillingPage() {
  const [params] = useSearchParams();
  const requestedTab = params.get('tab');
  const [tab, setTab] = useState(['summary', 'invoices', 'expenses'].includes(requestedTab) ? requestedTab : 'summary');
  useEffect(() => {
    if (['summary', 'invoices', 'expenses'].includes(requestedTab)) setTab(requestedTab);
  }, [requestedTab]);
  return (
    <>
      <PageHead title="Billing & invoices" sub="Manual payments, invoice adjustments, failed collections and platform expenses." />
      <Tabs tabs={[['summary', 'Summary'], ['invoices', 'Invoices'], ['expenses', 'Expenses']]} active={tab} onChange={setTab} />
      {tab === 'summary' && <BillingSummary />}
      {tab === 'invoices' && <InvoicesPanel />}
      {tab === 'expenses' && <ExpensesPanel />}
    </>
  );
}

function BillingSummary() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/billing/summary${qs({ from, to })}`), [from, to]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <div className="card row wrap">
        <Field label="From"><input type="date" value={from} onChange={(e) => setParams({ ...(to && { to }), ...(e.target.value && { from: e.target.value }) })} /></Field>
        <Field label="To"><input type="date" value={to} onChange={(e) => setParams({ ...(from && { from }), ...(e.target.value && { to: e.target.value }) })} /></Field>
      </div>
      <div className="stats">
        <Stat label="Collected" value={money(data.collected_paise)} />
        {Object.entries(data.by_method || {}).map(([m, v]) => <Stat key={m} label={`By ${m}`} value={money(v)} />)}
        <Stat label="Refunds & credits" value={money(data.refunds_credits_paise)} />
        <Stat label="Expenses" value={money(data.expenses_paise)} />
        <Stat label="Net" value={money(data.net_paise)} />
        <Stat label="Outstanding" value={money(data.outstanding_paise)} hint={`${data.outstanding_invoices} invoices`} />
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Invoices by status</h2>
          <table className="table"><thead><tr><th>Status</th><th>Count</th><th>Total</th></tr></thead>
            <tbody>{(data.invoices_by_status || []).map((s) => <tr key={s.status}><td><StatusPill status={s.status} /></td><td>{s.c}</td><td>{money(s.total)}</td></tr>)}</tbody></table>
        </section>
        <section className="card">
          <h2>Expenses by category</h2>
          <table className="table"><thead><tr><th>Category</th><th>Total</th></tr></thead>
            <tbody>{(data.expenses_by_category || []).map((e) => <tr key={e.category}><td>{e.category}</td><td>{money(e.total)}</td></tr>)}</tbody></table>
        </section>
      </div>
    </>
  );
}

function InvoicesPanel() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/invoices${qs({ status })}`), [status]);
  const [openId, setOpenId] = useState(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <div className="card row wrap">
        <select value={status} onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {})}>
          <option value="">All statuses</option>{['pending', 'partial', 'paid', 'failed', 'void', 'overdue'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No invoices match.</p> : (
          <table className="table">
            <thead><tr><th>Number</th><th>Restaurant</th><th>Description</th><th>Status</th><th>Total</th><th>Balance</th><th>Due</th><th></th></tr></thead>
            <tbody>{data.items.map((i) => (
              <tr key={i.id}>
                <td>{i.number || i.id}</td><td>{i.restaurant_name}</td><td>{i.description}</td>
                <td><StatusPill status={i.status} /></td><td>{money(i.totals?.total_paise)}</td><td>{money(i.totals?.balance_paise)}</td>
                <td>{dt(i.due_date)}</td><td><button className="btn btn-sm" onClick={() => setOpenId(i.id)}>Open</button></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
      {openId && <InvoiceModal id={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </>
  );
}

function InvoiceModal({ id, onClose, onChanged }) {
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/invoices/${id}`), [id]);
  const act = useAction(async () => { await reload(); await onChanged(); });
  const [pay, setPay] = useState({ reauth_password: '', method: 'cash', amount: '', reference: '', force_manual: false, reason: '' });
  const [action, setAction] = useState({ reauth_password: '', reason: '', type: 'credit', amount: '' });
  if (loading && !data) return <Modal title="Invoice" wide onClose={onClose}><Loading /></Modal>;
  if (error && !data) return <Modal title="Invoice" wide onClose={onClose}><ErrorBanner error={error} onRetry={reload} /></Modal>;
  const inv = data.invoice;
  const totals = inv.totals || {};
  return (
    <Modal title={`Invoice ${inv.number || inv.id}`} wide onClose={onClose}>
      <Feedback action={act} />
      <p><StatusPill status={inv.status} /> {data.restaurant?.name} · {inv.description}</p>
      <p>Total {money(totals.total_paise)} · Paid {money(totals.paid_paise)} · Balance <strong>{money(totals.balance_paise)}</strong> · Due {dt(inv.due_date)}</p>
      {data.payments.length > 0 && (
        <table className="table"><thead><tr><th>Payment</th><th>Method</th><th>Amount</th><th>Paid at</th></tr></thead>
          <tbody>{data.payments.map((p) => <tr key={p.id}><td>{p.id}</td><td>{p.method}</td><td>{money(p.amount_paise)}</td><td>{dt(p.paid_at)}</td></tr>)}</tbody></table>
      )}
      {data.adjustments.length > 0 && (
        <table className="table"><thead><tr><th>Adjustment</th><th>Type</th><th>Amount</th><th>Reason</th></tr></thead>
          <tbody>{data.adjustments.map((a) => <tr key={a.id}><td>{a.id}</td><td>{a.type}</td><td>{money(a.amount_paise)}</td><td>{a.reason}</td></tr>)}</tbody></table>
      )}
      {!['paid', 'void'].includes(inv.status) && (
        <>
          <h3>Record manual payment</h3>
          <div className="row wrap">
            <Field label="Your password (re-auth)"><input type="password" value={pay.reauth_password} onChange={(e) => setPay({ ...pay, reauth_password: e.target.value })} /></Field>
            <Field label="Method"><select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['cash', 'upi', 'bank_transfer', 'other'].map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
            <Field label="Amount (₹)"><input inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
            <Field label="Reference"><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} /></Field>
          </div>
          <label className="row"><input type="checkbox" checked={pay.force_manual} onChange={(e) => setPay({ ...pay, force_manual: e.target.checked })} /> Force manual over pending AutoPay</label>
          {pay.force_manual && <Field label="Override reason"><input value={pay.reason} onChange={(e) => setPay({ ...pay, reason: e.target.value })} /></Field>}
          <ActionButton className="btn btn-primary" onAction={() => act.run(() => api.post(`/api/platform/invoices/${id}/payments`, {
            reauth_password: pay.reauth_password, method: pay.method, amount_paise: Math.round(Number(pay.amount) * 100),
            reference: pay.reference || undefined, force_manual: pay.force_manual, reason: pay.force_manual ? pay.reason : undefined,
            idempotency_key: `${id}:${Date.now()}`
          }), 'Payment recorded.')}>Record payment</ActionButton>
          <h3>Adjustment / failure / void</h3>
          <div className="row wrap">
            <Field label="Your password (re-auth)"><input type="password" value={action.reauth_password} onChange={(e) => setAction({ ...action, reauth_password: e.target.value })} /></Field>
            <Field label="Reason"><input value={action.reason} onChange={(e) => setAction({ ...action, reason: e.target.value })} /></Field>
            <Field label="Type"><select value={action.type} onChange={(e) => setAction({ ...action, type: e.target.value })}>{['refund', 'credit', 'adjustment'].map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
            <Field label="Amount (₹)"><input inputMode="decimal" value={action.amount} onChange={(e) => setAction({ ...action, amount: e.target.value })} /></Field>
          </div>
          <div className="row wrap">
            <ActionButton onAction={() => act.run(() => api.post(`/api/platform/invoices/${id}/adjustments`, {
              reauth_password: action.reauth_password, type: action.type, amount_paise: Math.round(Number(action.amount) * 100), reason: action.reason
            }), 'Adjustment recorded.')}>Add adjustment</ActionButton>
            <ActionButton onAction={() => act.run(() => api.post(`/api/platform/invoices/${id}/failed`, { reauth_password: action.reauth_password, reason: action.reason }), 'Marked failed.')}>Mark failed</ActionButton>
            <ActionButton confirm="Void this invoice?" onAction={() => act.run(() => api.post(`/api/platform/invoices/${id}/void`, { reauth_password: action.reauth_password, reason: action.reason }), 'Invoice voided.')}>Void invoice</ActionButton>
          </div>
        </>
      )}
      {data.collection_attempts.length > 0 && (
        <>
          <h3>Collection attempts</h3>
          <table className="table"><thead><tr><th>Status</th><th>Amount</th><th>Failure</th><th>Created</th></tr></thead>
            <tbody>{data.collection_attempts.map((c) => <tr key={c.id}><td><StatusPill status={c.status} /></td><td>{money(c.amount_paise)}</td><td>{c.failure_reason || '—'}</td><td>{dt(c.created_at)}</td></tr>)}</tbody></table>
        </>
      )}
    </Modal>
  );
}

function ExpensesPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/expenses'), []);
  const [form, setForm] = useState({ category: '', amount: '', expense_date: '', notes: '' });
  const act = useAction(reload);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <Feedback action={act} />
      <form className="card" onSubmit={(e) => {
        e.preventDefault();
        const body = { category: form.category, amount_paise: Math.round(Number(form.amount) * 100), notes: form.notes || undefined };
        if (form.expense_date) body.expense_date = form.expense_date;
        act.run(() => api.post('/api/platform/expenses', body), 'Expense recorded.').then((ok) => { if (ok) setForm({ category: '', amount: '', expense_date: '', notes: '' }); });
      }}>
        <h2>Record expense</h2>
        <div className="row wrap">
          <Field label="Category"><input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} required /></Field>
          <Field label="Amount (₹)"><input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required /></Field>
          <Field label="Date"><input type="date" value={form.expense_date} onChange={(e) => setForm({ ...form, expense_date: e.target.value })} /></Field>
          <Field label="Notes"><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
        </div>
        <button className="btn btn-sm btn-primary" type="submit">Add expense</button>
      </form>
      <section className="card">
        <h2>Expenses — active total {money(data.total_active_paise)}</h2>
        {data.items.length === 0 ? <p className="muted">No expenses recorded.</p> : (
          <table className="table">
            <thead><tr><th>Date</th><th>Category</th><th>Amount</th><th>Status</th><th>Notes</th><th></th></tr></thead>
            <tbody>{data.items.map((x) => (
              <tr key={x.id}>
                <td>{x.expense_date}</td><td>{x.category}</td><td>{money(x.amount_paise)}</td>
                <td><StatusPill status={x.status} /></td><td>{x.notes || '—'}</td>
                <td>{x.status === 'active' && <ActionButton onAction={() => {
                  const why = window.prompt('Reason for voiding this expense') || '';
                  if (!why) return;
                  return act.run(() => api.post(`/api/platform/expenses/${x.id}/void`, { reason: why }), 'Expense voided.');
                }}>Void</ActionButton>}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function ReportsPage() {
  const [tab, setTab] = useState('summary');
  return (
    <>
      <PageHead title="Reports & audit" sub="Platform finance summary, exportable reports and the audit trail." />
      <Tabs tabs={[['summary', 'Report summary'], ['audit', 'Audit log']]} active={tab} onChange={setTab} />
      {tab === 'summary' && <ReportSummary />}
      {tab === 'audit' && <AuditPanel />}
    </>
  );
}

function ReportSummary() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') || '';
  const to = params.get('to') || '';
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/reports/summary${qs({ from, to })}`), [from, to]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <div className="card row wrap">
        <Field label="From"><input type="date" value={from} onChange={(e) => setParams({ ...(to && { to }), ...(e.target.value && { from: e.target.value }) })} /></Field>
        <Field label="To"><input type="date" value={to} onChange={(e) => setParams({ ...(from && { from }), ...(e.target.value && { to: e.target.value }) })} /></Field>
        <a className="btn btn-sm" href={`/api/platform/reports/export.csv${qs({ from, to })}`}>Download CSV</a>
      </div>
      <pre className="card small" style={{ overflowX: 'auto' }}>{JSON.stringify(data, null, 2)}</pre>
    </>
  );
}

function AuditPanel() {
  const [params, setParams] = useSearchParams();
  const filter = { action: params.get('action') || '', actor: params.get('actor') || '', page: params.get('page') || '' };
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/audit${qs(filter)}`), [filter.action, filter.actor, filter.page]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const pages = Math.max(1, Math.ceil(data.total / data.page_size));
  const set = (patch) => setParams(qs({ ...filter, ...patch }).slice(1) ? Object.fromEntries(new URLSearchParams(qs({ ...filter, ...patch }))) : {});
  return (
    <>
      <div className="card row wrap">
        <input placeholder="Action contains" value={filter.action} onChange={(e) => set({ action: e.target.value, page: '' })} />
        <input placeholder="Actor id" value={filter.actor} onChange={(e) => set({ actor: e.target.value, page: '' })} />
        <span className="tiny muted">Page {data.page} of {pages} · {data.total} events</span>
        {data.page > 1 && <button className="btn btn-sm" onClick={() => set({ page: String(data.page - 1) })}>Previous</button>}
        {data.page < pages && <button className="btn btn-sm" onClick={() => set({ page: String(data.page + 1) })}>Next</button>}
      </div>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No audit events for these filters.</p> : (
          <table className="table">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Resource</th><th>Reason</th></tr></thead>
            <tbody>{data.items.map((e) => (
              <tr key={e.id}>
                <td>{dt(e.created_at)}</td><td>{e.actor_email || e.actor_role || e.actor_id || 'system'}</td>
                <td>{e.action}</td><td>{e.resource_type || ''}{e.resource_id ? ` · ${e.resource_id}` : ''}</td><td>{e.reason || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function UsagePage() {
  const [params, setParams] = useSearchParams();
  const restaurantId = params.get('restaurant_id') || '';
  const metric = params.get('metric') || '';
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/usage${qs({ restaurant_id: restaurantId, metric })}`), [restaurantId, metric]);
  const restaurants = useLoad(() => api.get('/api/platform/restaurants'), []);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <PageHead title="Usage & quotas" sub={`This month, resets UTC. ${data.forecast_method === 'monthly_reset_utc' ? 'Forecast assumes even use across the month.' : ''}`} />
      <div className="card row wrap">
        <select value={restaurantId} onChange={(e) => setParams({ ...(metric && { metric }), ...(e.target.value && { restaurant_id: e.target.value }) })}>
          <option value="">All restaurants</option>
          {(restaurants.data?.items || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No usage records this month.</p> : (
          <table className="table">
            <thead><tr><th>Restaurant</th><th>Metric</th><th>Used</th><th>Limit</th><th>Utilisation</th><th>Status</th><th>Channel</th></tr></thead>
            <tbody>{data.items.map((u) => (
              <tr key={`${u.restaurant_id}:${u.metric}`}>
                <td><Link to={`/platform/restaurants/${u.restaurant_id}`}>{u.restaurant_name || u.restaurant_id}</Link></td>
                <td>{u.label || u.metric}</td><td>{u.used}</td><td>{u.limit ?? '—'}</td><td>{u.utilization_pct}%</td>
                <td><Pill tone={u.over_quota ? 'danger' : u.alert ? 'warn' : 'ok'}>{u.over_quota ? 'over quota' : u.alert ? 'near limit' : 'ok'}</Pill></td>
                <td className="tiny">{u.channel_available ? u.channel_status : 'not configured'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function AnnouncementsPage() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/announcements'), []);
  const [form, setForm] = useState({ title: '', body: '', audience: 'all', publish_at: '', expires_at: '' });
  const [editingId, setEditingId] = useState(null);
  const act = useAction(reload);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const cleanBody = () => {
    const out = { title: form.title, body: form.body, audience: form.audience };
    if (form.publish_at) out.publish_at = new Date(form.publish_at).toISOString();
    if (form.expires_at) out.expires_at = new Date(form.expires_at).toISOString();
    return out;
  };
  const reset = () => { setForm({ title: '', body: '', audience: 'all', publish_at: '', expires_at: '' }); setEditingId(null); };
  return (
    <>
      <PageHead title="Announcements" sub="In-app notices shown to restaurant owners." />
      <Feedback action={act} />
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        const ok = editingId
          ? await act.run(() => api.put(`/api/platform/announcements/${editingId}`, cleanBody()), 'Announcement updated.')
          : await act.run(() => api.post('/api/platform/announcements', cleanBody()), 'Announcement saved as draft.');
        if (ok) reset();
      }}>
        <h2>{editingId ? 'Edit announcement' : 'New announcement'}</h2>
        <Field label="Title"><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></Field>
        <Field label="Message"><textarea rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required /></Field>
        <div className="row wrap">
          <Field label="Audience"><select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}><option value="all">All restaurants</option></select></Field>
          <Field label="Publish at (optional)"><input type="datetime-local" value={form.publish_at} onChange={(e) => setForm({ ...form, publish_at: e.target.value })} /></Field>
          <Field label="Expires at (optional)"><input type="datetime-local" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></Field>
        </div>
        <div className="row">
          <button className="btn btn-sm btn-primary" type="submit">{editingId ? 'Save changes' : 'Create draft'}</button>
          {editingId && <button type="button" className="btn btn-sm" onClick={reset}>Cancel</button>}
        </div>
      </form>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No announcements yet.</p> : (
          <table className="table">
            <thead><tr><th>Title</th><th>Audience</th><th>Status</th><th>Reads</th><th>Publish / expiry</th><th>Actions</th></tr></thead>
            <tbody>{data.items.map((a) => (
              <tr key={a.id}>
                <td>{a.title}</td><td>{a.audience}{a.audience === 'selected' ? ` (${a.targets.length})` : ''}</td>
                <td><StatusPill status={a.effective_status || a.status} /></td><td>{a.read_count} / {a.recipient_count}</td>
                <td className="tiny">{dt(a.publish_at)} → {dt(a.expires_at)}</td>
                <td className="row wrap">
                  {a.status === 'draft' && <>
                    <button className="btn btn-sm" onClick={() => { setEditingId(a.id); setForm({ title: a.title, body: a.body, audience: a.audience, publish_at: a.publish_at ? a.publish_at.slice(0, 16) : '', expires_at: a.expires_at ? a.expires_at.slice(0, 16) : '' }); }}>Edit</button>
                    <ActionButton confirm="Publish now?" onAction={() => act.run(() => api.post(`/api/platform/announcements/${a.id}/publish`, {}), 'Announcement published.')}>Publish</ActionButton>
                  </>}
                  {['draft', 'published', 'scheduled'].includes(a.status) && <ActionButton onAction={() => act.run(() => api.post(`/api/platform/announcements/${a.id}/archive`, {}), 'Archived.')}>Archive</ActionButton>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function SupportPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') || '';
  const priority = params.get('priority') || '';
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/support${qs({ status, priority })}`), [status, priority]);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <PageHead title="Support" sub="Tickets raised by restaurant staff." />
      <div className="card row wrap">
        <select value={status} onChange={(e) => setParams(qs({ status: e.target.value, priority }))}>
          <option value="">All statuses</option>{['open', 'in_progress', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={priority} onChange={(e) => setParams(qs({ status, priority: e.target.value }))}>
          <option value="">All priorities</option>{['high', 'normal', 'low'].map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No tickets match.</p> : (
          <table className="table">
            <thead><tr><th>Subject</th><th>Restaurant</th><th>Priority</th><th>Status</th><th>Messages</th><th>Last activity</th></tr></thead>
            <tbody>{data.items.map((t) => (
              <tr key={t.id}>
                <td><Link to={`/platform/support/${t.id}`}>{t.subject}</Link></td>
                <td>{t.restaurant_name}</td><td><Pill tone={t.priority === 'high' ? 'danger' : ''}>{t.priority}</Pill></td>
                <td><StatusPill status={t.status} /></td><td>{t.message_count}</td><td>{dt(t.last_message_at || t.updated_at)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function SupportDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useLoad(() => api.get(`/api/platform/support/${id}`), [id]);
  const act = useAction(reload);
  const [reply, setReply] = useState({ body: '', internal: false });
  const [meta, setMeta] = useState(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const t = data.ticket;
  const status = meta?.status ?? t.status;
  const priority = meta?.priority ?? t.priority;
  return (
    <>
      <PageHead title={t.subject} sub={`${data.restaurant?.name || ''} · created ${dt(t.created_at)}`}>
        <StatusPill status={t.status} /><Pill tone={t.priority === 'high' ? 'danger' : ''}>{t.priority}</Pill>
      </PageHead>
      <Feedback action={act} />
      <section className="card">
        <div className="row wrap">
          <Field label="Status"><select value={status} onChange={(e) => setMeta({ ...(meta || {}), status: e.target.value })}>{['open', 'in_progress', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{s}</option>)}</select></Field>
          <Field label="Priority"><select value={priority} onChange={(e) => setMeta({ ...(meta || {}), priority: e.target.value })}>{['low', 'normal', 'high'].map((p) => <option key={p} value={p}>{p}</option>)}</select></Field>
          <ActionButton onAction={() => act.run(() => api.patch(`/api/platform/support/${id}`, { status, priority }), 'Ticket updated.')}>Update ticket</ActionButton>
        </div>
        <h2>Conversation</h2>
        {data.messages.length === 0 ? <p className="muted">No messages yet.</p> : (
          <ul className="list">{data.messages.map((m) => (
            <li key={m.id}>
              <span className="tiny muted">{dt(m.created_at)} · {m.author_side}{m.internal ? ' · internal' : ''}</span>
              <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
            </li>
          ))}</ul>
        )}
        <Field label="Reply"><textarea rows={3} value={reply.body} onChange={(e) => setReply({ ...reply, body: e.target.value })} /></Field>
        <label className="row"><input type="checkbox" checked={reply.internal} onChange={(e) => setReply({ ...reply, internal: e.target.checked })} /> Internal note (hidden from restaurant)</label>
        <ActionButton className="btn btn-primary" onAction={async () => {
          if (!reply.body.trim()) return;
          const ok = await act.run(() => api.post(`/api/platform/support/${id}/messages`, reply), 'Reply sent.');
          if (ok) setReply({ body: '', internal: false });
        }}>Send reply</ActionButton>
        <div><button className="btn btn-sm" onClick={() => navigate('/platform/support')}>Back to tickets</button></div>
      </section>
    </>
  );
}

function SystemPage() {
  const [tab, setTab] = useState('health');
  return (
    <>
      <PageHead title="System health" sub="Integrations, database health, maintenance windows, settings and background jobs." />
      <Tabs tabs={[['health', 'Health & integrations'], ['maintenance', 'Maintenance'], ['settings', 'Settings & jobs']]} active={tab} onChange={setTab} />
      {tab === 'health' && <HealthPanel />}
      {tab === 'maintenance' && <MaintenancePanel />}
      {tab === 'settings' && <SettingsPanel />}
    </>
  );
}

function HealthPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/system/health'), []);
  const { data: ints, error: ierr, reload: ireload } = useLoad(() => api.get('/api/platform/integrations'), []);
  const act = useAction(async () => { await reload(); await ireload(); });
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const integrations = ints?.items || [];
  return (
    <>
      <Feedback action={act} />
      {ierr && <ErrorBanner error={ierr} onRetry={ireload} />}
      <section className="card">
        <h2>Overall: <StatusPill status={data.overall} /></h2>
        {data.maintenance_active && <Notice kind="warn">A maintenance notice is currently active.</Notice>}
        {data.secrets_exposed && <Notice kind="error">Check the health payload: secrets_exposed is set.</Notice>}
        <table className="table">
          <thead><tr><th>Check</th><th>Status</th><th>Details</th></tr></thead>
          <tbody>{Object.entries(data.checks || {}).map(([name, c]) => (
            <tr key={name}>
              <td>{name}</td><td><StatusPill status={c.status} /></td>
              <td className="tiny">{Object.entries(c).filter(([k]) => k !== 'status').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ')}</td>
            </tr>
          ))}</tbody>
        </table>
      </section>
      <section className="card">
        <h2>Integrations</h2>
        {integrations.length === 0 ? <p className="muted">No integrations configured.</p> : (
          <table className="table">
            <thead><tr><th>Integration</th><th>Status</th><th>Mode</th><th>Identifier</th><th>Last checked</th><th></th></tr></thead>
            <tbody>{integrations.map((i) => (
              <tr key={i.key}>
                <td>{i.label || i.key}</td><td><StatusPill status={i.status} /></td><td>{i.mode || '—'}</td>
                <td>{i.identifier_masked || '—'}</td><td>{dt(i.last_checked_at)}</td>
                <td><ActionButton onAction={() => act.run(() => api.post(`/api/platform/integrations/${i.key}/test`, {}), `${i.key} test complete.`)}>Test</ActionButton></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function MaintenancePanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/maintenance'), []);
  const [form, setForm] = useState({ title: '', message: '', target: 'all', starts_at: '', ends_at: '' });
  const act = useAction(reload);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <Feedback action={act} />
      <form className="card" onSubmit={async (e) => {
        e.preventDefault();
        const body = { title: form.title, message: form.message, target: form.target, action: 'draft' };
        if (form.starts_at) body.starts_at = new Date(form.starts_at).toISOString();
        if (form.ends_at) body.ends_at = new Date(form.ends_at).toISOString();
        const ok = await act.run(() => api.post('/api/platform/maintenance', body), 'Maintenance notice drafted.');
        if (ok) setForm({ title: '', message: '', target: 'all', starts_at: '', ends_at: '' });
      }}>
        <h2>New maintenance notice</h2>
        <Field label="Title"><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></Field>
        <Field label="Message"><textarea rows={2} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} required /></Field>
        <div className="row wrap">
          <Field label="Starts at"><input type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} /></Field>
          <Field label="Ends at"><input type="datetime-local" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} /></Field>
        </div>
        <button className="btn btn-sm btn-primary" type="submit">Save draft</button>
      </form>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No maintenance notices.</p> : (
          <table className="table">
            <thead><tr><th>Title</th><th>Target</th><th>Window</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{data.items.map((m) => (
              <tr key={m.id}>
                <td>{m.title}<div className="tiny muted">{m.message}</div></td><td>{m.target}</td>
                <td className="tiny">{dt(m.starts_at)} → {dt(m.ends_at)}</td><td><StatusPill status={m.effective_status || m.status} /></td>
                <td className="row">
                  {m.status === 'draft' && <ActionButton onAction={() => act.run(() => api.put(`/api/platform/maintenance/${m.id}`, { action: 'publish' }), 'Published.')}>Publish</ActionButton>}
                  {m.status !== 'archived' && <ActionButton onAction={() => act.run(() => api.post(`/api/platform/maintenance/${m.id}/status`, { status: 'archived' }), 'Archived.')}>Archive</ActionButton>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function SettingsPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/settings'), []);
  const [form, setForm] = useState(null);
  const act = useAction(reload);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const f = form || { billing_grace_days: data.billing_grace_days, renewal_notice_days: data.renewal_notice_days, invite_expiry_days: data.invite_expiry_days, reason: '' };
  return (
    <>
      <Feedback action={act} />
      <section className="card">
        <h2>Platform settings</h2>
        <p className="small muted">Payment provider: {data.sandbox_provider}</p>
        <div className="row wrap">
          <Field label="Billing grace days"><input type="number" min="0" max="365" value={f.billing_grace_days} onChange={(e) => setForm({ ...f, billing_grace_days: Number(e.target.value) })} /></Field>
          <Field label="Renewal notice days"><input type="number" min="0" max="365" value={f.renewal_notice_days} onChange={(e) => setForm({ ...f, renewal_notice_days: Number(e.target.value) })} /></Field>
          <Field label="Invite expiry days"><input type="number" min="0" max="365" value={f.invite_expiry_days} onChange={(e) => setForm({ ...f, invite_expiry_days: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Reason"><input value={f.reason} onChange={(e) => setForm({ ...f, reason: e.target.value })} /></Field>
        <ActionButton className="btn btn-primary" onAction={async () => {
          const ok = await act.run(() => api.put('/api/platform/settings', {
            billing_grace_days: Number(f.billing_grace_days), renewal_notice_days: Number(f.renewal_notice_days),
            invite_expiry_days: Number(f.invite_expiry_days), reason: f.reason || undefined
          }), 'Settings saved.');
          if (ok) setForm(null);
        }}>Save settings</ActionButton>
      </section>
      <section className="card">
        <h2>Background jobs</h2>
        <p className="small muted">Run scheduled billing, trial expiry and AutoPay sync jobs once, on demand.</p>
        <ActionButton onAction={() => act.run(() => api.post('/api/platform/jobs/run', {}), 'Jobs executed.')}>Run jobs now</ActionButton>
      </section>
    </>
  );
}

function DataPage() {
  const [tab, setTab] = useState('exports');
  return (
    <>
      <PageHead title="Data & backups" sub="Tenant exports, database backups, retention policy and deletion jobs." />
      <Tabs tabs={[['exports', 'Exports'], ['backups', 'Backups'], ['retention', 'Retention & deletion']]} active={tab} onChange={setTab} />
      {tab === 'exports' && <ExportsPanel />}
      {tab === 'backups' && <BackupsPanel />}
      {tab === 'retention' && <RetentionPanel />}
    </>
  );
}

function ExportsPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/exports'), []);
  const restaurants = useLoad(() => api.get('/api/platform/restaurants'), []);
  const [rid, setRid] = useState('');
  const act = useAction(reload);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <Feedback action={act} />
      <section className="card row wrap">
        <select value={rid} onChange={(e) => setRid(e.target.value)}>
          <option value="">Select restaurant</option>
          {(restaurants.data?.items || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <ActionButton className="btn btn-primary" onAction={async () => {
          if (!rid) return;
          const ok = await act.run(() => api.post(`/api/platform/restaurants/${rid}/export`, {}), 'Export generated.');
          if (ok) setRid('');
        }}>Generate export</ActionButton>
      </section>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No exports yet.</p> : (
          <table className="table">
            <thead><tr><th>Restaurant</th><th>Status</th><th>Size</th><th>Created</th><th>Checksum</th><th></th></tr></thead>
            <tbody>{data.items.map((x) => (
              <tr key={x.id}>
                <td>{x.restaurant_name || x.restaurant_id}</td><td><StatusPill status={x.status} /></td>
                <td>{x.size_bytes ?? '—'}</td><td>{dt(x.created_at)}</td><td className="tiny">{x.checksum ? `${x.checksum.slice(0, 12)}…` : '—'}</td>
                <td><a className="btn btn-sm" href={`/api/platform/exports/${x.id}/download`}>Download</a></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function BackupsPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/backups'), []);
  const act = useAction(reload);
  const [pw, setPw] = useState('');
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <Feedback action={act} />
      <Notice kind="info">{data.restore_rehearsal}</Notice>
      <section className="card row wrap">
        <Field label="Your password (re-auth)"><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        <ActionButton className="btn btn-primary" onAction={async () => {
          if (!pw) return;
          const ok = await act.run(() => api.post('/api/platform/backups', { reauth_password: pw }), 'Backup created.');
          if (ok) setPw('');
        }}>Create backup</ActionButton>
      </section>
      <section className="card">
        {data.items.length === 0 ? <p className="muted">No backups yet.</p> : (
          <table className="table">
            <thead><tr><th>Backup</th><th>Status</th><th>Size</th><th>Created</th><th>Checksum</th><th></th></tr></thead>
            <tbody>{data.items.map((b) => (
              <tr key={b.id}>
                <td>{b.id}</td><td><StatusPill status={b.status} /></td><td>{b.size_bytes ?? '—'}</td><td>{dt(b.created_at)}</td>
                <td className="tiny">{b.checksum ? `${b.checksum.slice(0, 12)}…` : '—'}</td>
                <td><ActionButton onAction={() => act.run(() => api.get(`/api/platform/backups/${b.id}/verify`), 'Backup verified.')}>Verify</ActionButton></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function RetentionPanel() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/data/retention'), []);
  const jobs = useLoad(() => api.get('/api/platform/deletion-jobs'), []);
  const restaurants = useLoad(() => api.get('/api/platform/restaurants'), []);
  const act = useAction(async () => { await reload(); await jobs.reload(); });
  const [rid, setRid] = useState('');
  const [preview, setPreview] = useState(null);
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  return (
    <>
      <Feedback action={act} />
      <section className="card">
        <h2>Retention policy</h2>
        <pre className="small" style={{ overflowX: 'auto' }}>{JSON.stringify(data, null, 2)}</pre>
      </section>
      <section className="card row wrap">
        <select value={rid} onChange={(e) => { setRid(e.target.value); setPreview(null); }}>
          <option value="">Select restaurant</option>
          {(restaurants.data?.items || []).filter((r) => r.status !== 'deleted').map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <ActionButton onAction={async () => {
          if (!rid) return;
          const res = await act.run(() => api.post(`/api/platform/restaurants/${rid}/deletion-preview`, {}));
          if (res) setPreview(res);
        }}>Preview deletion impact</ActionButton>
        <ActionButton onAction={async () => {
          if (!rid) return;
          const why = window.prompt('Reason for scheduling deletion (recorded in audit log)') || '';
          if (!why) return;
          await act.run(() => api.post(`/api/platform/restaurants/${rid}/deletion-jobs`, { reason: why }), 'Deletion job scheduled.');
        }}>Request deletion</ActionButton>
      </section>
      {preview && <section className="card"><h2>Deletion preview</h2><pre className="small" style={{ overflowX: 'auto' }}>{JSON.stringify(preview, null, 2)}</pre></section>}
      <section className="card">
        <h2>Deletion jobs</h2>
        {!jobs.data ? <Loading /> : jobs.error ? <ErrorBanner error={jobs.error} onRetry={jobs.reload} /> : jobs.data.items.length === 0 ? <p className="muted">No deletion jobs.</p> : (
          <table className="table">
            <thead><tr><th>Job</th><th>Restaurant</th><th>Status</th><th>Scheduled</th><th>Reason</th></tr></thead>
            <tbody>{jobs.data.items.map((j) => (
              <tr key={j.id}>
                <td>{j.id}</td><td>{j.restaurant_name || j.restaurant_id}</td><td><StatusPill status={j.status} /></td>
                <td>{dt(j.scheduled_for || j.created_at)}</td><td>{j.reason || '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function SecurityPage() {
  const { data, loading, error, reload } = useLoad(() => api.get('/api/platform/security'), []);
  const act = useAction(reload);
  const [pw, setPw] = useState({ current_password: '', new_password: '' });
  const [settings, setSettings] = useState(null);
  const [reauth, setReauth] = useState('');
  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorBanner error={error} onRetry={reload} />;
  const s = settings || {
    billing_grace_days: data.platform_settings.billing_grace_days,
    renewal_notice_days: data.platform_settings.renewal_notice_days,
    invite_expiry_days: data.platform_settings.invite_expiry_days
  };
  return (
    <>
      <PageHead title="Security" sub={`${data.user?.email || ''} · ${(data.sessions || []).filter((x) => !x.revoked_at).length} active sessions`} />
      <Feedback action={act} />
      <div className="grid two">
        <section className="card">
          <h2>Change password</h2>
          <Field label="Current password"><input type="password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
          <Field label="New password (10+ chars, letters and numbers)"><input type="password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
          <ActionButton className="btn btn-primary" onAction={async () => {
            const ok = await act.run(() => api.post('/api/platform/security/change-password', pw), 'Password changed. Other sessions were signed out.');
            if (ok) setPw({ current_password: '', new_password: '' });
          }}>Change password</ActionButton>
        </section>
        <section className="card">
          <h2>Security settings</h2>
          <Field label="Your password (re-auth)"><input type="password" value={reauth} onChange={(e) => setReauth(e.target.value)} /></Field>
          <div className="row wrap">
            <Field label="Billing grace days"><input type="number" min="0" max="365" value={s.billing_grace_days} onChange={(e) => setSettings({ ...s, billing_grace_days: Number(e.target.value) })} /></Field>
            <Field label="Renewal notice days"><input type="number" min="0" max="365" value={s.renewal_notice_days} onChange={(e) => setSettings({ ...s, renewal_notice_days: Number(e.target.value) })} /></Field>
            <Field label="Invite expiry days"><input type="number" min="0" max="365" value={s.invite_expiry_days} onChange={(e) => setSettings({ ...s, invite_expiry_days: Number(e.target.value) })} /></Field>
          </div>
          <ActionButton onAction={async () => {
            const ok = await act.run(() => api.put('/api/platform/security/settings', { reauth_password: reauth, ...s }), 'Security settings saved.');
            if (ok) { setSettings(null); setReauth(''); }
          }}>Save with re-auth</ActionButton>
        </section>
        <section className="card">
          <h2>Sessions</h2>
          <ActionButton onAction={() => act.run(() => api.post('/api/platform/security/sessions/revoke-others', {}), 'Other sessions revoked.')}>Sign out all other sessions</ActionButton>
          <table className="table">
            <thead><tr><th>Session</th><th>Created</th><th>Expires</th><th>Status</th><th></th></tr></thead>
            <tbody>{(data.sessions || []).map((x) => (
              <tr key={x.id}>
                <td>{x.id}{x.is_current ? ' (this session)' : ''}<div className="tiny muted">{x.ip_masked || ''} {x.user_agent ? x.user_agent.slice(0, 40) : ''}</div></td>
                <td>{dt(x.created_at)}</td><td>{dt(x.expires_at)}</td>
                <td>{x.active ? <StatusPill status="active" /> : <StatusPill status="cancelled">inactive</StatusPill>}</td>
                <td>{x.active && !x.is_current && <ActionButton confirm="Revoke this session?" onAction={() => act.run(() => api.post(`/api/platform/security/sessions/${encodeURIComponent(x.id)}/revoke`, {}), 'Session revoked.')}>Revoke</ActionButton>}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <section className="card">
          <h2>Recent auth activity</h2>
          {(data.recent_auth_audit || []).length === 0 ? <p className="muted">No recent auth activity.</p> : (
            <ul className="list">{(data.recent_auth_audit || []).map((e) => <li key={e.id}><span className="tiny muted">{dt(e.created_at)}</span> {e.action} {e.reason ? `— ${e.reason}` : ''}</li>)}</ul>
          )}
        </section>
      </div>
    </>
  );
}
