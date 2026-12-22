import { createContext, useContext, useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, dt, errText, featureReason, hasFeature, money, qs } from '../api.js';
import { useAuth } from '../App.jsx';
import { ActionButton, ErrorBanner, Field, Gate, Loading, Modal, Notice, Pill, Tabs, useLoad, useMutation, usePoll } from '../components.jsx';
import { KdsPage, SubscriptionPage, SettingsPage, StaffPage, AccountPage } from './StaffMore.jsx';
import { ReportsPage, InventoryPage, ExpensesPage, CustomersPage, ReservationsPage, AuditPage } from './StaffOps.jsx';
const StaffCtx = createContext(null);
export function useStaff() { return useContext(StaffCtx); }
const NAV = [
{ to: '/app', label: 'Dashboard', end: true, roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/app/pos', label: 'New order', roles: ['owner', 'manager', 'waiter', 'cashier'] },
{ to: '/app/tables', label: 'Tables & QR', roles: ['owner', 'manager', 'waiter', 'cashier'] },
{ to: '/app/visits', label: 'Visits & bills', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/app/menu', label: 'Menu', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/kds', label: 'Kitchen (KDS)', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/app/reports', label: 'Reports', roles: ['owner', 'manager', 'cashier'] },
{ to: '/app/inventory', label: 'Inventory', roles: ['owner', 'manager', 'kitchen'] },
{ to: '/app/expenses', label: 'Expenses', roles: ['owner', 'manager'] },
{ to: '/app/customers', label: 'Customers', roles: ['owner', 'manager'] },
{ to: '/app/reservations', label: 'Reservations', roles: ['owner', 'manager', 'waiter', 'cashier'] },
{ to: '/app/staff', label: 'Team', roles: ['owner'] },
{ to: '/app/subscription', label: 'Subscription', roles: ['owner', 'manager'] },
{ to: '/app/settings', label: 'Settings', roles: ['owner', 'manager'] },
{ to: '/app/audit', label: 'Audit log', roles: ['owner'] },
{ to: '/app/notifications', label: 'Notifications', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/app/support', label: 'Support', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] },
{ to: '/app/account', label: 'My account', roles: ['owner', 'manager', 'waiter', 'cashier', 'kitchen'] }
];
export function StaffLayout() {
const { me, logout, refresh } = useAuth();
const navigate = useNavigate();
const role = me.user.role;
const [boot, setBoot] = useState(null);
const [error, setError] = useState(null);
const loadBoot = async () => {
try { setBoot(await api.get('/api/staff/bootstrap')); setError(null); } catch (e) { setError(e); }
};
useEffect(() => { loadBoot(); }, []);
useEffect(() => {
const id = setInterval(loadBoot, 30000);
return () => clearInterval(id);
}, []);
if (error && !boot) return <div className="main"><ErrorBanner error={error} onRetry={loadBoot} /></div>;
if (!boot) return <Loading />;
const items = NAV.filter((n) => n.roles.includes(role));
const ent = boot.entitlements;
const doLogout = async () => { await logout(); navigate('/login'); };
return (
<StaffCtx.Provider value={{ boot, reloadBoot: loadBoot, ent, role }}>
<div className="shell">
<aside className="sidebar">
<div className="brand">Menvilo <small>{boot.restaurant.is_demo ? 'Demo' : role}</small></div>
<div className="small" style={{ padding: '0 10px 8px', color: '#c9bcae' }}>{boot.restaurant.name}</div>
{items.map((n) => n.to.startsWith('/kds') ? (
<a key={n.to} className="nav" href={n.to}>Kitchen (KDS)</a>
) : (
<NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav ${isActive ? 'active' : ''}`}>{n.label}</NavLink>
))}
<div className="side-foot">
<div><strong>{boot.user.name}</strong></div>
<div style={{ textTransform: 'capitalize' }}>{role}</div>
<button className="btn btn-sm btn-ghost" style={{ color: '#f3ece4', paddingLeft: 0 }} onClick={doLogout}>Sign out</button>
</div>
</aside>
<div className="grow">
<div className="topbar">
<span className="brand">Menvilo</span>
<button className="btn btn-sm btn-ghost" style={{ color: '#fff' }} onClick={doLogout}>Sign out</button>
</div>
<main className="main">
<div className="mobile-nav">
{items.map((n) => n.to.startsWith('/kds') ? <a key={n.to} href={n.to}>Kitchen</a> : <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>{n.label}</NavLink>)}
</div>
{boot.restaurant.is_demo && <Notice kind="info">You are exploring the synthetic demo restaurant. Changes are reset on demand.</Notice>}
{boot.notices?.map((n) => <Notice key={n.id} kind="warn"><strong>{n.title}</strong> — {n.message}</Notice>)}
{!ent.access_allowed && <Notice kind="warn">Your restaurant's subscription needs attention ({ent.access_reason || 'inactive'}). Ordering and staff features are locked until billing is resolved. <Link to="/app/subscription">View subscription</Link></Notice>}
{me.user.must_change_password && <Notice kind="warn">You are using a temporary password. <Link to="/app/account">Change it now</Link>.</Notice>}
<Routes>
<Route index element={<Dashboard />} />
<Route path="pos" element={<PosPage />} />
<Route path="tables" element={<TablesPage />} />
<Route path="visits" element={<VisitsPage />} />
<Route path="menu" element={<MenuPage />} />
<Route path="reports" element={<ReportsPage />} />
<Route path="inventory" element={<InventoryPage />} />
<Route path="expenses" element={<ExpensesPage />} />
<Route path="customers" element={<CustomersPage />} />
<Route path="reservations" element={<ReservationsPage />} />
<Route path="staff" element={<StaffPage />} />
<Route path="subscription" element={<SubscriptionPage />} />
<Route path="settings" element={<SettingsPage />} />
<Route path="audit" element={<AuditPage />} />
<Route path="notifications" element={<NotificationsPage />} />
<Route path="support" element={<SupportPage />} />
<Route path="account" element={<AccountPage />} />
<Route path="*" element={<div className="card">Page not found.</div>} />
</Routes>
</main>
</div>
</div>
</StaffCtx.Provider>
);
}
function Locked() {
const { ent, boot } = useStaff();
return (
<div className="card">
<h2>Restaurant access is locked</h2>
<p className="muted">Access is paused because: <span className="code">{ent.access_reason || 'inactive'}</span>.</p>
<p className="small muted">Plan: {boot.subscription?.plan_code || '—'} · Status: {boot.subscription?.status || '—'} · Price status: {boot.subscription?.price_status || '—'}</p>
<Link className="btn btn-primary" to="/app/subscription">Open subscription & billing</Link>
</div>
);
}
function useGuarded() {
const { ent } = useStaff();
return ent.access_allowed;
}
function Dashboard() {
const { boot } = useStaff();
const [data, setData] = useState(null);
const [error, setError] = useState(null);
const load = async () => { try { setData(await api.get('/api/staff/dashboard')); setError(null); } catch (e) { setError(e); } };
usePoll(load, 8000);
if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
if (!data) return <Loading />;
const c = data.counts;
const sub = data.subscription;
return (
<div>
<div className="page-head"><h1>Good shift, {boot.user.name.split(' ')[0]}</h1><span className="small muted">{dt(data.now)}</span></div>
<ErrorBanner error={error} />
<div className="grid grid-4">
<div className="stat"><div className="label">Open visits</div><div className="value">{c.open_visits}</div></div>
<div className="stat"><div className="label">Pending takeaway</div><div className="value">{c.pending_takeaway}</div></div>
<div className="stat"><div className="label">Open assistance</div><div className="value">{c.open_assistance}</div></div>
<div className="stat"><div className="label">Active kitchen tickets</div><div className="value">{c.open_kots}</div></div>
<div className="stat"><div className="label">Today's paid bills</div><div className="value">{c.today_bills}</div></div>
<div className="stat"><div className="label">Today's sales</div><div className="value">{money(c.today_sales_paise)}</div></div>
<div className="stat"><div className="label">Today's orders</div><div className="value">{c.today_orders}</div></div>
<div className="stat"><div className="label">Plan</div><div className="value" style={{ fontSize: '1.1rem', textTransform: 'capitalize' }}>{data.access.plan_code || '—'}</div><Pill tone={data.access.allowed ? 'ok' : 'warn'}>{data.access.allowed ? 'Active' : (data.access.reason || 'locked')}</Pill></div>
</div>
<div className="grid grid-2" style={{ marginTop: 16 }}>
<div className="card">
<h3>Quick actions</h3>
<div className="row">
<Link className="btn btn-primary btn-sm" to="/app/pos">New order</Link>
<Link className="btn btn-sm" to="/app/visits">Visits & bills</Link>
<Link className="btn btn-sm" to="/kds">Kitchen display</Link>
<Link className="btn btn-sm" to="/app/tables">Tables & QR</Link>
</div>
</div>
<div className="card">
<h3>Subscription</h3>
{sub ? (
<dl className="kv">
<dt>Plan</dt><dd style={{ textTransform: 'capitalize' }}>{sub.plan_code} · {sub.billing_cycle_months} month cycle</dd>
<dt>Status</dt><dd>{sub.status} ({sub.price_status})</dd>
<dt>Paid through</dt><dd>{sub.paid_through ? dt(sub.paid_through) : '—'}</dd>
</dl>
) : <p className="muted small">No subscription found.</p>}
<Link to="/app/subscription" className="small">Manage subscription</Link>
</div>
</div>
</div>
);
}
// ---------- POS / New order ----------
export function PosPage() {
const { boot, ent, reloadBoot } = useStaff();
const allowed = useGuarded();
const [menu, setMenu] = useState(null);
const [tables, setTables] = useState([]);
const [cat, setCat] = useState(null);
const [cart, setCart] = useState({});
const [form, setForm] = useState({ type: 'dine_in', table_id: '', customer_name: '', customer_phone: '', note: '' });
const [error, setError] = useState(null);
const [ok, setOk] = useState(null);
const [busy, setBusy] = useState(false);
const [settle, setSettle] = useState(null);
const canTables = hasFeature(ent, 'table_management');
useEffect(() => {
api.get('/api/staff/menu').then((d) => { setMenu(d); setCat((c) => c || d.categories[0]?.id || null); }).catch(setError);
if (canTables) api.get('/api/staff/tables').then((d) => setTables(d.tables.filter((t) => t.active))).catch(() => {});
}, [canTables]);
useEffect(() => { if (!boot.settings?.tax_enabled) return; }, [boot]);
if (!allowed) return <Locked />;
if (!menu && !error) return <Loading />;
const items = Object.values(cart);
const subtotal = items.reduce((s, i) => s + i.price_paise * i.qty, 0);
const add = (item, delta) => setCart((c) => {
const qty = Math.max(0, Math.min(99, (c[item.id]?.qty || 0) + delta));
const next = { ...c };
if (qty === 0) delete next[item.id]; else next[item.id] = { ...item, qty };
return next;
});
const submit = async (e) => {
e.preventDefault();
if (items.length === 0) return;
setBusy(true); setError(null); setOk(null);
try {
const body = {
type: form.type, note: form.note || undefined,
customer_name: form.customer_name || undefined, customer_phone: form.customer_phone || undefined,
table_id: form.type === 'dine_in' && form.table_id ? form.table_id : undefined,
items: items.map((i) => ({ menu_item_id: i.id, qty: i.qty })),
idempotency_key: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
};
const res = await api.post('/api/staff/orders', body);
setOk(res.order);
setCart({}); setForm({ ...form, note: '', customer_name: '', customer_phone: '' });
} catch (err) { setError(err); } finally { setBusy(false); }
};
return (
<div>
<div className="page-head"><h1>New order</h1></div>
<ErrorBanner error={error} />
{ok && (
<Notice kind="ok">
Order {ok.number} created ({ok.status}). <Link to="/app/visits">Open visit & bill</Link>
</Notice>
)}
<div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.3fr) minmax(280px, 0.8fr)', alignItems: 'start' }}>
<div className="card">
<div className="step-tabs">
{menu.categories.map((c) => <button key={c.id} className={`btn btn-sm ${cat === c.id ? 'btn-dark' : ''}`} onClick={() => setCat(c.id)}>{c.name}</button>)}
</div>
{menu.items.filter((i) => i.category_id === cat).map((it) => {
const q = cart[it.id]?.qty || 0;
return (
<div className="menu-item" key={it.id}>
<div className="grow"><strong>{it.name}</strong><div className="small">{money(it.price_paise)}{!it.available && <span className="pill pill-danger" style={{ marginLeft: 8 }}>Unavailable</span>}</div></div>
{it.available && (
<div className="qty-ctrl">
{q > 0 && <button aria-label={`Remove ${it.name}`} onClick={() => add(it, -1)}>−</button>}
{q > 0 && <span className="bold">{q}</span>}
<button aria-label={`Add ${it.name}`} onClick={() => add(it, 1)}>+</button>
</div>
)}
</div>
);
})}
{menu.items.filter((i) => i.category_id === cat).length === 0 && <p className="muted small">No items in this category.</p>}
</div>
<form className="card stack" onSubmit={submit}>
<h3 style={{ margin: 0 }}>Order details</h3>
<div className="row">
<label className="check"><input type="radio" checked={form.type === 'dine_in'} onChange={() => setForm({ ...form, type: 'dine_in' })} /> Dine-in</label>
<label className="check"><input type="radio" checked={form.type === 'takeaway'} onChange={() => setForm({ ...form, type: 'takeaway', table_id: '' })} /> Takeaway</label>
</div>
{form.type === 'dine_in' && canTables && (
<Field label="Table">
<select className="input" value={form.table_id} onChange={(e) => setForm({ ...form, table_id: e.target.value })}>
<option value="">Walk-in / no table</option>
{tables.map((t) => <option key={t.id} value={t.id}>{t.label}{t.open_visit_id ? ' (open visit)' : ''}</option>)}
</select>
</Field>
)}
{form.type === 'takeaway' && (
<div className="form-grid">
<Field label="Customer name"><input className="input" value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} /></Field>
<Field label="Phone"><input className="input" inputMode="tel" value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} /></Field>
</div>
)}
<Field label="Kitchen note"><input className="input" value={form.note} maxLength={300} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
<div className="divider" />
{items.length === 0 && <p className="muted small">Add items from the menu.</p>}
{items.map((i) => (
<div key={i.id} className="row-between small"><span>{i.qty}× {i.name}</span><span>{money(i.price_paise * i.qty)}</span></div>
))}
<div className="row-between bold"><span>Subtotal</span><span>{money(subtotal)}</span></div>
<button className="btn btn-primary btn-block" disabled={busy || items.length === 0}>{busy ? 'Sending…' : form.type === 'takeaway' ? 'Create takeaway order' : 'Send to kitchen'}</button>
</form>
</div>
</div>
);
}
// ---------- Tables & QR ----------
function TablesPage() {
const { ent, role, reloadBoot } = useStaff();
const [data, setData] = useState(null);
const [error, setError] = useState(null);
const [modal, setModal] = useState(null);
const load = async () => { try { setData(await api.get('/api/staff/tables')); setError(null); } catch (e) { setError(e); } };
useEffect(() => { load(); }, []);
if (error && !data) {
if (error.code === 'feature_not_entitled') return <Gate ent={ent} feature="table_management" label="Table management" />;
return <ErrorBanner error={error} onRetry={load} />;
}
if (!data) return <Loading />;
const canManage = ['owner', 'manager'].includes(role);
const fullUrl = (p) => `${window.location.origin}${p}`;
return (
<div>
<div className="page-head">
<h1>Tables & QR</h1>
{canManage && <div className="row"><button className="btn btn-sm" onClick={() => setModal({ kind: 'floor' })}>Add floor</button><button className="btn btn-sm" onClick={() => setModal({ kind: 'area' })}>Add area</button><button className="btn btn-sm btn-primary" onClick={() => setModal({ kind: 'table' })}>Add table</button></div>}
</div>
<ErrorBanner error={error} />
{!data.feature_enabled && <Notice kind="warn">QR menu is not enabled on your plan; table QR codes will show a "menu not enabled" page for guests.</Notice>}
<div className="row small muted" style={{ marginBottom: 10 }}>
Floors {data.floors.length}/{data.limits.floors} · Areas {data.areas.length}/{data.limits.areas} · Tables {data.tables.length}/{data.limits.tables}
</div>
<div className="card">
<div className="table-wrap desktop-table">
<table className="table table-hover">
<thead><tr><th>Table</th><th>Floor / Area</th><th>Seats</th><th>Status</th><th>Guest QR link</th><th></th></tr></thead>
<tbody>
{data.tables.map((t) => {
const area = data.areas.find((a) => a.id === t.area_id);
const floor = area && data.floors.find((f) => f.id === area.floor_id);
return (
<tr key={t.id}>
<td><strong>{t.label}</strong></td>
<td>{floor?.name || '—'} / {area?.name || '—'}</td>
<td>{t.capacity}</td>
<td>{t.open_visit_id ? <Pill tone="warn">Open visit</Pill> : t.active ? <Pill tone="ok">Active</Pill> : <Pill>Inactive</Pill>}</td>
<td><span className="code small">{t.qr_path}</span></td>
<td className="nowrap">
<button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(fullUrl(t.qr_path))}>Copy link</button>{' '}
<a className="btn btn-sm" href={t.qr_path} target="_blank" rel="noreferrer">Open</a>{' '}
{canManage && <button className="btn btn-sm" onClick={() => setModal({ kind: 'edit-table', table: t })}>Edit</button>}{' '}
{canManage && <ActionButton className="btn btn-sm btn-ghost" confirm={`Rotate QR for ${t.label}? Printed codes for this table will stop working.`} onAction={async () => { await api.post(`/api/staff/tables/${t.id}/rotate-qr`, { confirm: true }); load(); }}>Rotate QR</ActionButton>}{' '}
{canManage && <ActionButton className="btn btn-sm btn-ghost" confirm={`Delete table ${t.label}?`} onAction={async () => { await api.del(`/api/staff/tables/${t.id}`); load(); }}>Delete</ActionButton>}
</td>
</tr>
);
})}
</tbody>
</table>
</div>
<div className="mobile-cards">
{data.tables.map((t) => (
<div className="card-flat" key={t.id}>
<div className="row-between"><strong>{t.label}</strong>{t.open_visit_id ? <Pill tone="warn">Open visit</Pill> : t.active ? <Pill tone="ok">Active</Pill> : <Pill>Inactive</Pill>}</div>
<div className="small muted">{t.capacity} seats · <span className="code">{t.qr_path}</span></div>
<div className="row" style={{ marginTop: 8 }}>
<button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(fullUrl(t.qr_path))}>Copy link</button>
<a className="btn btn-sm" href={t.qr_path} target="_blank" rel="noreferrer">Open</a>
{canManage && <button className="btn btn-sm" onClick={() => setModal({ kind: 'edit-table', table: t })}>Edit</button>}
{canManage && <ActionButton className="btn btn-sm btn-ghost" confirm="Rotate QR?" onAction={async () => { await api.post(`/api/staff/tables/${t.id}/rotate-qr`, { confirm: true }); load(); }}>Rotate QR</ActionButton>}
</div>
</div>
))}
</div>
{data.tables.length === 0 && <p className="muted small">No tables yet. Add a floor, an area and a table to generate a guest QR link.</p>}
</div>
<div className="row" style={{ marginTop: 12 }}>
{data.floors.map((f) => <span key={f.id} className="pill">Floor: {f.name}</span>)}
{data.areas.map((a) => <span key={a.id} className="pill">Area: {a.name}</span>)}
</div>
{modal?.kind === 'floor' && <SmallForm title="Add floor" fields={[{ name: 'name', label: 'Floor name' }]} onSubmit={async (v) => { await api.post('/api/staff/floors', v); setModal(null); load(); }} onClose={() => setModal(null)} />}
{modal?.kind === 'area' && <SmallForm title="Add area" fields={[{ name: 'name', label: 'Area name' }, { name: 'floor_id', label: 'Floor', type: 'select', options: data.floors.map((f) => ({ value: f.id, label: f.name })) }]} onSubmit={async (v) => { await api.post('/api/staff/areas', v); setModal(null); load(); }} onClose={() => setModal(null)} />}
{modal?.kind === 'table' && <SmallForm title="Add table" fields={[{ name: 'label', label: 'Table label' }, { name: 'area_id', label: 'Area', type: 'select', options: data.areas.map((a) => ({ value: a.id, label: a.name })) }, { name: 'capacity', label: 'Seats', type: 'number', initial: 4 }]} onSubmit={async (v) => { await api.post('/api/staff/tables', { ...v, capacity: Number(v.capacity) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
{modal?.kind === 'edit-table' && <SmallForm title={`Edit table ${modal.table.label}`} fields={[{ name: 'label', label: 'Label', initial: modal.table.label }, { name: 'area_id', label: 'Area', type: 'select', initial: modal.table.area_id, options: data.areas.map((a) => ({ value: a.id, label: a.name })) }, { name: 'capacity', label: 'Seats', type: 'number', initial: modal.table.capacity }, { name: 'active', label: 'Active (accepts guest orders)', type: 'check', initial: Boolean(modal.table.active) }]} onSubmit={async (v) => { await api.put(`/api/staff/tables/${modal.table.id}`, { ...v, capacity: Number(v.capacity), active: Boolean(v.active) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
</div>
);
}
export function SmallForm({ title, fields, onSubmit, onClose, submitLabel = 'Save', extra }) {
const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? (f.type === 'check' ? false : '')])));
const [busy, setBusy] = useState(false);
const [error, setError] = useState(null);
const submit = async (e) => {
e.preventDefault(); setBusy(true); setError(null);
try { await onSubmit(vals); } catch (err) { setError(err); } finally { setBusy(false); }
};
return (
<Modal title={title} onClose={onClose}>
<form onSubmit={submit}>
<ErrorBanner error={error} />
{fields.map((f) => f.type === 'select' ? (
<Field key={f.name} label={f.label}>
<select className="input" value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}>
{!f.required && <option value="">—</option>}
{(f.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
</select>
</Field>
) : f.type === 'check' ? (
<label className="check" key={f.name} style={{ marginBottom: 10 }}><input type="checkbox" checked={Boolean(vals[f.name])} onChange={(e) => setVals({ ...vals, [f.name]: e.target.checked })} /> {f.label}</label>
) : f.type === 'textarea' ? (
<Field key={f.name} label={f.label}><textarea className="input" value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} /></Field>
) : (
<Field key={f.name} label={f.label} hint={f.hint}>
<input className="input" type={f.type || 'text'} required={f.required !== false} value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} />
</Field>
))}
{extra}
<div className="row" style={{ marginTop: 8 }}>
<button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
<button type="button" className="btn" onClick={onClose}>Cancel</button>
</div>
</form>
</Modal>
);
}
// ---------- Visits & bills (settle, takeaway confirm, assistance, bills) ----------
function VisitsPage() {
const { ent, role, boot } = useStaff();
const allowed = useGuarded();
const [tab, setTab] = useState('visits');
const [status, setStatus] = useState('open');
const [visits, setVisits] = useState(null);
const [bills, setBills] = useState(null);
const [takeaway, setTakeaway] = useState([]);
const [assist, setAssist] = useState([]);
const [error, setError] = useState(null);
const [detail, setDetail] = useState(null);
const [settleFor, setSettleFor] = useState(null);
const [msg, setMsg] = useState(null);
const load = async () => {
try {
setError(null);
const [v, t, a] = await Promise.all([
api.get(`/api/staff/visits${qs({ status })}`),
api.get('/api/staff/orders?channel=takeaway&status='),
api.get('/api/staff/assistance').catch(() => ({ items: [] }))
]);
setVisits(v); setTakeaway((t.items || []).filter((o) => o.status === 'pending')); setAssist(a.items || []);
if (tab === 'bills') setBills(await api.get('/api/staff/bills'));
} catch (e) { setError(e); }
};
usePoll(load, 6000, [status, tab], allowed);
const openVisit = async (id) => { try { setDetail(await api.get(`/api/staff/visits/${id}`)); } catch (e) { setError(e); } };
if (!allowed) return <Locked />;
return (
<div>
<div className="page-head"><h1>Visits & bills</h1></div>
<ErrorBanner error={error} onRetry={load} />
{msg && <Notice kind="ok">{msg}</Notice>}
<Tabs tabs={[{ id: 'visits', label: 'Visits' }, { id: 'takeaway', label: `Takeaway (${takeaway.length})` }, { id: 'assist', label: `Assistance (${assist.length})` }, { id: 'bills', label: 'Paid bills' }]} active={tab} onChange={(t) => { setTab(t); if (t === 'bills') api.get('/api/staff/bills').then(setBills).catch(setError); }} />
{tab === 'visits' && (
<>
<div className="row" style={{ marginBottom: 10 }}>
{['open', 'closed', ''].map((s) => <button key={s} className={`btn btn-sm ${status === s ? 'btn-dark' : ''}`} onClick={() => setStatus(s)}>{s || 'All'}</button>)}
</div>
{!visits ? <Loading /> : (
<div className="card table-wrap">
<table className="table table-hover">
<thead><tr><th>Visit</th><th>Type</th><th>Table</th><th>Status</th><th>Opened</th><th></th></tr></thead>
<tbody>
{(visits.items || []).map((v) => (
<tr key={v.id}>
<td><strong>{v.customer_name || 'Guest'}</strong><div className="tiny muted">{v.id}</div></td>
<td>{String(v.type).replace('_', '-')}</td>
<td>{v.table_label || '—'}</td>
<td><Pill tone={v.status === 'open' ? 'warn' : 'ok'}>{v.status}</Pill></td>
<td>{dt(v.created_at)}</td>
<td className="nowrap">
<button className="btn btn-sm" onClick={() => openVisit(v.id)}>View</button>{' '}
{v.status === 'open' && <button className="btn btn-sm btn-primary" onClick={() => setSettleFor(v)}>Settle bill</button>}{' '}
{v.status === 'open' && ['owner', 'manager'].includes(role) && <ActionButton className="btn btn-sm btn-ghost" confirm="Close this empty visit without a bill?" onAction={async () => { await api.post(`/api/staff/visits/${v.id}/close-empty`, {}); load(); }}>Close empty</ActionButton>}
</td>
</tr>
))}
</tbody>
</table>
{(visits.items || []).length === 0 && <p className="muted small">No visits in this view.</p>}
</div>
)}
</>
)}
{tab === 'takeaway' && (
<div className="stack">
{takeaway.length === 0 && <div className="card muted small">No takeaway orders waiting for payment confirmation.</div>}
{takeaway.map((o) => (
<div className="card" key={o.id}>
<div className="row-between">
<div><strong>Order {o.number}</strong> · {o.customer_name || 'Guest'} {o.customer_phone ? `· ${o.customer_phone}` : ''}<div className="small muted">{dt(o.created_at)}</div></div>
<Pill tone="warn">{o.status}</Pill>
</div>
<ul className="feature-list">{(o.items || []).map((i) => <li key={i.id}>{i.qty}× {i.name} — {money(i.line_total_paise)}</li>)}</ul>
<div className="row-between bold"><span>Subtotal</span><span>{money(o.subtotal_paise)}</span></div>
<div className="row" style={{ marginTop: 10 }}>
<ActionButton className="btn btn-sm btn-primary" onAction={async () => { await api.post(`/api/staff/orders/${o.id}/accept`, {}); load(); }}>Accept</ActionButton>
<button className="btn btn-sm" onClick={() => setSettleFor({ id: o.visit_id, order_id: o.id, type: 'takeaway', table_label: null, takeaway: true })}>Collect payment</button>
<ActionButton className="btn btn-sm btn-ghost" confirm="Reject this order?" onAction={async () => { const reason = window.prompt('Reason for rejecting') || ''; await api.post(`/api/staff/orders/${o.id}/reject`, { reason }); load(); }}>Reject</ActionButton>
</div>
</div>
))}
</div>
)}
{tab === 'assist' && (
<div className="stack">
{assist.length === 0 && <div className="card muted small">No open table assistance requests.</div>}
{assist.map((a) => (
<div className="card-flat row-between" key={a.id}>
<div><strong style={{ textTransform: 'capitalize' }}>{a.type}</strong> · Table {a.table_label || '—'} {a.note ? `· “${a.note}”` : ''}<div className="tiny muted">{dt(a.created_at)}</div></div>
<ActionButton className="btn btn-sm btn-primary" onAction={async () => { await api.post(`/api/staff/assistance/${a.id}/ack`, {}); load(); }}>Acknowledge</ActionButton>
</div>
))}
</div>
)}
{tab === 'bills' && (
<div className="card table-wrap">
{!bills ? <Loading /> : (
<table className="table table-hover">
<thead><tr><th>Bill</th><th>Paid</th><th>Method</th><th>Total</th><th>Discount</th><th></th></tr></thead>
<tbody>
{(bills.items || []).map((b) => (
<tr key={b.id}>
<td><strong>{b.bill_number}</strong></td>
<td>{dt(b.paid_at)}</td>
<td style={{ textTransform: 'uppercase' }}>{b.payment_method}</td>
<td>{money(b.total_paise)}</td>
<td>{money(b.discount_paise)}</td>
<td className="nowrap">
<a className="btn btn-sm" href={`/api/staff/bills/${b.id}/receipt?format=html`} target="_blank" rel="noreferrer">Receipt</a>{' '}
<ActionButton className="btn btn-sm btn-ghost" onAction={async () => { await api.post(`/api/staff/bills/${b.id}/reprint`, {}); setMsg(`Reprint logged for ${b.bill_number}`); }}>Reprint</ActionButton>
{hasFeature(ent, 'customer_email_bills') && <ActionButton className="btn btn-sm" onAction={async () => { const recipient = window.prompt('Email address'); if (!recipient) throw new Error('Cancelled'); const r = await api.post(`/api/staff/bills/${b.id}/deliver`, { channel: 'email', recipient }); setMsg(`Email: ${r.delivery?.status || r.status || 'queued'}`); }}>Email</ActionButton>}
{hasFeature(ent, 'customer_whatsapp_bills') && <ActionButton className="btn btn-sm" onAction={async () => { const recipient = window.prompt('WhatsApp number'); if (!recipient) throw new Error('Cancelled'); const r = await api.post(`/api/staff/bills/${b.id}/deliver`, { channel: 'whatsapp', recipient }); setMsg(`WhatsApp: ${r.delivery?.status || r.status || 'queued'}`); }}>WhatsApp</ActionButton>}
</td>
</tr>
))}
</tbody>
</table>
)}
</div>
)}
{detail && (
<Modal title="Visit details" onClose={() => setDetail(null)} wide>
<VisitDetail data={detail} onChanged={() => { openVisit(detail.visit.id); load(); }} />
</Modal>
)}
{settleFor && <SettleModal visit={settleFor} onClose={() => setSettleFor(null)} onDone={(bill) => { setSettleFor(null); setMsg(`Bill ${bill.bill_number} settled`); setDetail(null); load(); }} />}
</div>
);
}
function VisitDetail({ data, onChanged }) {
const { ent, role } = useStaff();
const v = data.visit;
const [busy, setBusy] = useState(false);
const [error, setError] = useState(null);
const act = async (fn) => { setBusy(true); setError(null); try { await fn(); onChanged(); } catch (e) { setError(e); } finally { setBusy(false); } };
const canVoid = ['owner', 'manager', 'waiter', 'cashier'].includes(role);
return (
<div>
<ErrorBanner error={error} />
<dl className="kv">
<dt>Visit</dt><dd>{v.id}</dd>
<dt>Type</dt><dd>{String(v.type).replace('_', '-')} {v.table_label ? `· Table ${v.table_label}` : ''}</dd>
<dt>Status</dt><dd><Pill tone={v.status === 'open' ? 'warn' : 'ok'}>{v.status}</Pill></dd>
<dt>Guest</dt><dd>{v.customer_name || '—'} {v.customer_phone || ''}</dd>
</dl>
<div className="divider" />
<h3>Orders</h3>
{(data.orders || []).length === 0 && <p className="muted small">No orders on this visit.</p>}
{(data.orders || []).map((o) => (
<div className="card-flat" key={o.id} style={{ marginBottom: 8 }}>
<div className="row-between"><strong>Order {o.number}</strong><Pill tone={o.status === 'void' ? 'danger' : o.status === 'settled' ? 'ok' : 'info'}>{o.status}</Pill></div>
<ul className="feature-list">{(o.items || []).map((i) => <li key={i.id}>{i.qty}× {i.name} — {money(i.line_total_paise)}</li>)}</ul>
<div className="row-between small"><span className="muted">{dt(o.created_at)}</span><strong>{money(o.subtotal_paise)}</strong></div>
{o.status === 'void' && <div className="tiny muted">Voided: {o.void_reason}</div>}
<div className="row" style={{ marginTop: 8 }}>
{o.status === 'pending' && <ActionButton className="btn btn-sm btn-primary" onAction={() => act(() => api.post(`/api/staff/orders/${o.id}/accept`, {}))}>Accept</ActionButton>}
{o.status === 'accepted' && hasFeature(ent, 'kot_kds') && (
<>
<ActionButton className="btn btn-sm" onAction={() => act(() => api.post(`/api/staff/orders/${o.id}/kitchen-status`, { status: 'preparing' }))}>Start preparing</ActionButton>
<ActionButton className="btn btn-sm" onAction={() => act(() => api.post(`/api/staff/orders/${o.id}/kitchen-status`, { status: 'ready' }))}>Mark ready</ActionButton>
</>
)}
{o.status !== 'void' && o.status !== 'settled' && o.status !== 'rejected' && canVoid && (
<ActionButton className="btn btn-sm btn-ghost" onAction={async () => {
const reason = window.prompt('Void reason (required)');
if (!reason) return;
const pin = ['owner', 'manager'].includes(role) ? undefined : window.prompt('Manager approval PIN (if required)') || undefined;
await api.post(`/api/staff/orders/${o.id}/void`, { reason, manager_pin: pin });
onChanged();
}}>Void</ActionButton>
)}
</div>
</div>
))}
{v.status === 'open' && <p className="small muted">Use "Settle bill" from the visit row to collect payment.</p>}
</div>
);
}
function SettleModal({ visit, onClose, onDone }) {
const { ent, role, boot } = useStaff();
const [form, setForm] = useState({ method: 'cash', discount_paise: '', discount_reason: '', manager_pin: '', redeem_points: '', customer_name: '', customer_phone: '', customer_email: '', send_via: '' });
const [busy, setBusy] = useState(false);
const [error, setError] = useState(null);
const [confirmOrder, setConfirmOrder] = useState(false);
const loyalty = hasFeature(ent, 'crm_loyalty');
const cannotDiscountWithoutReason = form.discount_paise && Number(form.discount_paise) > 0 && !form.discount_reason;
const go = async (alsoConfirm) => {
setBusy(true); setError(null);
try {
const payload = {
method: form.method,
discount_paise: form.discount_paise ? Math.round(Number(form.discount_paise)) : 0,
discount_reason: form.discount_reason || undefined,
manager_pin: form.manager_pin || undefined,
redeem_points: loyalty && form.redeem_points ? Math.round(Number(form.redeem_points)) : 0,
customer_name: form.customer_name || undefined, customer_phone: form.customer_phone || undefined, customer_email: form.customer_email || undefined,
send_via: form.send_via || undefined
};
if (alsoConfirm && visit.order_id) {
const res = await api.post(`/api/staff/orders/${visit.order_id}/confirm`, payload);
onDone(res.bill || res);
} else {
const res = await api.post(`/api/staff/visits/${visit.id}/settle`, payload);
onDone(res.bill || res);
}
} catch (e) { setError(e); } finally { setBusy(false); }
};
return (
<Modal title={visit.takeaway ? 'Collect takeaway payment' : 'Settle & generate bill'} onClose={onClose}>
<ErrorBanner error={error} />
<div className="row" style={{ marginBottom: 12 }}>
{['cash', 'upi'].map((mth) => <label className="check" key={mth}><input type="radio" checked={form.method === mth} onChange={() => setForm({ ...form, method: mth })} /> {mth.toUpperCase()}</label>)}
</div>
<div className="form-grid">
<Field label="Discount (paise)" hint="Leave 0 for none; reason is mandatory."><input className="input" inputMode="numeric" value={form.discount_paise} onChange={(e) => setForm({ ...form, discount_paise: e.target.value })} /></Field>
<Field label="Discount reason"><input className="input" value={form.discount_reason} onChange={(e) => setForm({ ...form, discount_reason: e.target.value })} /></Field>
</div>
{!['owner', 'manager'].includes(role) && (
<Field label="Manager approval PIN" hint="Needed for discounts, voids and special actions; ask a manager."><input className="input" type="password" inputMode="numeric" value={form.manager_pin} onChange={(e) => setForm({ ...form, manager_pin: e.target.value })} /></Field>
)}
{loyalty && <Field label="Redeem loyalty points"><input className="input" inputMode="numeric" value={form.redeem_points} onChange={(e) => setForm({ ...form, redeem_points: e.target.value })} /></Field>}
<div className="form-grid">
<Field label="Customer name"><input className="input" value={form.customer_name} onChange={(e) => setForm({ ...form, customer_name: e.target.value })} /></Field>
<Field label="Customer phone"><input className="input" inputMode="tel" value={form.customer_phone} onChange={(e) => setForm({ ...form, customer_phone: e.target.value })} /></Field>
</div>
{(hasFeature(ent, 'customer_email_bills') || hasFeature(ent, 'customer_whatsapp_bills')) && (
<div className="form-grid">
<Field label="Send bill via">
<select className="input" value={form.send_via} onChange={(e) => setForm({ ...form, send_via: e.target.value })}>
<option value="">Don't send</option>
{hasFeature(ent, 'customer_email_bills') && <option value="email">Email</option>}
{hasFeature(ent, 'customer_whatsapp_bills') && <option value="whatsapp">WhatsApp</option>}
</select>
</Field>
{form.send_via === 'email' && <Field label="Email"><input className="input" type="email" value={form.customer_email} onChange={(e) => setForm({ ...form, customer_email: e.target.value })} /></Field>}
</div>
)}
<p className="tiny muted">Taxes are calculated from the restaurant tax settings ({boot.settings.tax_enabled ? (boot.settings.tax_mode === 'included' ? 'included in prices' : 'added to prices') : 'tax disabled'}).</p>
{visit.takeaway ? (
<div className="row" style={{ marginTop: 10 }}>
<button className="btn btn-primary" disabled={busy || cannotDiscountWithoutReason} onClick={() => go(true)}>{busy ? 'Saving…' : 'Confirm & collect payment'}</button>
<button className="btn" onClick={onClose}>Cancel</button>
</div>
) : (
<div className="row" style={{ marginTop: 10 }}>
<button className="btn btn-primary" disabled={busy || cannotDiscountWithoutReason} onClick={() => go(false)}>{busy ? 'Saving…' : 'Settle & generate bill'}</button>
<button className="btn" onClick={onClose}>Cancel</button>
</div>
)}
</Modal>
);
}
// ---------- Menu management ----------
function MenuPage() {
const { role } = useStaff();
const [data, setData] = useState(null);
const [error, setError] = useState(null);
const [modal, setModal] = useState(null);
const [msg, setMsg] = useState(null);
const load = async () => { try { setData(await api.get('/api/staff/menu')); setError(null); } catch (e) { setError(e); } };
useEffect(() => { load(); }, []);
if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
if (!data) return <Loading />;
const canManage = ['owner', 'manager'].includes(role);
const canToggle = ['owner', 'manager', 'waiter', 'cashier'].includes(role);
return (
<div>
<div className="page-head">
<h1>Menu</h1>
{canManage && <div className="row"><button className="btn btn-sm" onClick={() => setModal({ kind: 'category' })}>Add category</button><button className="btn btn-sm btn-primary" onClick={() => setModal({ kind: 'item' })}>Add item</button></div>}
</div>
<ErrorBanner error={error} />
{msg && <Notice kind="ok">{msg}</Notice>}
<p className="small muted">Items: {data.items.length} / {data.limits.menu_items || '∞'}. Unavailable or sold-out items stay on the menu but guests cannot order them.</p>
{data.categories.map((c) => {
const items = data.items.filter((i) => i.category_id === c.id);
return (
<div className="card" key={c.id} style={{ marginBottom: 12 }}>
<div className="row-between">
<h3 style={{ margin: 0 }}>{c.name} {!c.active && <Pill>hidden</Pill>}</h3>
{canManage && (
<div className="row">
<button className="btn btn-sm" onClick={() => setModal({ kind: 'category', category: c })}>Edit</button>
<ActionButton className="btn btn-sm btn-ghost" confirm={`Delete category ${c.name}?`} onAction={async () => { await api.del(`/api/staff/menu/categories/${c.id}`); load(); }}>Delete</ActionButton>
</div>
)}
</div>
{c.description && <p className="small muted">{c.description}</p>}
{items.length === 0 && <p className="small muted">No items.</p>}
{items.map((it) => (
<div className="menu-item" key={it.id}>
<div className="grow">
<strong>{it.name}</strong>
<div className="small">{money(it.price_paise)} · {it.diet === 'veg' ? 'Veg' : it.diet === 'non_veg' ? 'Non-veg' : it.diet === 'egg' ? 'Egg' : '—'}</div>
<div className="row" style={{ marginTop: 4 }}>
<Pill tone={it.available && !it.sold_out ? 'ok' : 'danger'}>{it.sold_out ? 'Sold out' : it.available ? 'Available' : 'Unavailable'}</Pill>
</div>
</div>
<div className="row">
{canToggle && <ActionButton className="btn btn-sm" onAction={async () => { await api.patch(`/api/staff/menu/items/${it.id}/availability`, { sold_out: !it.sold_out }); load(); }}>{it.sold_out ? 'Mark in stock' : 'Sold out'}</ActionButton>}
{canToggle && <ActionButton className="btn btn-sm" onAction={async () => { await api.patch(`/api/staff/menu/items/${it.id}/availability`, { available: !it.available }); load(); }}>{it.available ? 'Hide' : 'Show'}</ActionButton>}
{canManage && <button className="btn btn-sm" onClick={() => setModal({ kind: 'item', item: it })}>Edit</button>}
{canManage && <ActionButton className="btn btn-sm btn-ghost" confirm={`Delete ${it.name}?`} onAction={async () => { await api.del(`/api/staff/menu/items/${it.id}`); load(); }}>Delete</ActionButton>}
</div>
</div>
))}
</div>
);
})}
{modal?.kind === 'category' && <SmallForm title={modal.category ? 'Edit category' : 'Add category'} fields={[
{ name: 'name', label: 'Name', initial: modal.category?.name || '' },
{ name: 'description', label: 'Description', required: false, initial: modal.category?.description || '' },
{ name: 'sort_order', label: 'Sort order', type: 'number', required: false, initial: modal.category?.sort_order ?? 0 },
...(modal.category ? [{ name: 'active', label: 'Visible to guests', type: 'check', initial: Boolean(modal.category.active) }] : [])
]} onSubmit={async (v) => {
const body = { name: v.name, description: v.description || '', sort_order: Number(v.sort_order || 0) };
if (modal.category) { body.active = Boolean(v.active); await api.put(`/api/staff/menu/categories/${modal.category.id}`, body); }
else await api.post('/api/staff/menu/categories', body);
setModal(null); load();
}} onClose={() => setModal(null)} />}
{modal?.kind === 'item' && <SmallForm title={modal.item ? 'Edit item' : 'Add item'} fields={[
{ name: 'name', label: 'Name', initial: modal.item?.name || '' },
{ name: 'category_id', label: 'Category', type: 'select', required: true, initial: modal.item?.category_id || data.categories[0]?.id || '', options: data.categories.map((c) => ({ value: c.id, label: c.name })) },
{ name: 'price_paise', label: 'Price (paise)', type: 'number', initial: modal.item?.price_paise ?? '' },
{ name: 'diet', label: 'Diet', type: 'select', initial: modal.item?.diet || 'veg', options: ['veg', 'non_veg', 'egg', 'none'].map((d) => ({ value: d, label: d.replace('_', '-') })) },
{ name: 'gst_rate_bps', label: 'Item GST override (bps, blank = default)', type: 'number', required: false, initial: modal.item?.gst_rate_bps ?? '' },
{ name: 'description', label: 'Description', required: false, initial: modal.item?.description || '' },
{ name: 'sort_order', label: 'Sort order', type: 'number', required: false, initial: modal.item?.sort_order ?? 0 }
]} onSubmit={async (v) => {
const body = { name: v.name, category_id: v.category_id, price_paise: Number(v.price_paise), diet: v.diet, description: v.description || '', sort_order: Number(v.sort_order || 0), gst_rate_bps: v.gst_rate_bps === '' ? null : Number(v.gst_rate_bps) };
if (modal.item) await api.put(`/api/staff/menu/items/${modal.item.id}`, body);
else await api.post('/api/staff/menu/items', body);
setModal(null); load();
}} onClose={() => setModal(null)} />}
</div>
);
}
// ---------- Notifications & support ----------
function NotificationsPage() {
const [data, setData] = useState(null);
const [error, setError] = useState(null);
const load = async () => { try { setData(await api.get('/api/staff/notifications')); setError(null); } catch (e) { setError(e); } };
useEffect(() => { load(); }, []);
if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
if (!data) return <Loading />;
return (
<div>
<div className="page-head"><h1>Notifications</h1></div>
{data.items.length === 0 && <div className="card muted small">No announcements right now.</div>}
<div className="stack">
{data.items.map((n) => (
<div className={`card ${n.read ? '' : 'card-flat'}`} key={n.id} style={{ borderLeft: n.read ? undefined : '4px solid var(--brand)' }}>
<div className="row-between"><h3 style={{ margin: 0 }}>{n.title}</h3>{!n.read && <Pill tone="info">New</Pill>}</div>
<p style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{n.body}</p>
<div className="row-between small muted">
<span>{dt(n.publish_at || n.created_at)}</span>
{!n.read && <button className="btn btn-sm" onClick={async () => { await api.post(`/api/staff/notifications/${n.id}/read`, {}); load(); }}>Mark as read</button>}
</div>
</div>
))}
</div>
</div>
);
}
function SupportPage() {
const [data, setData] = useState(null);
const [open, setOpen] = useState(null);
const [error, setError] = useState(null);
const [creating, setCreating] = useState(false);
const load = async () => { try { setData(await api.get('/api/staff/support')); setError(null); } catch (e) { setError(e); } };
useEffect(() => { load(); }, []);
return (
<div>
<div className="page-head"><h1>Support</h1><button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>New ticket</button></div>
<ErrorBanner error={error} />
{!data ? <Loading /> : data.items.length === 0 ? <div className="card muted small">No support tickets yet. Create one if something isn't working.</div> : (
<div className="card table-wrap">
<table className="table table-hover">
<thead><tr><th>Subject</th><th>Priority</th><th>Status</th><th>Updated</th><th></th></tr></thead>
<tbody>
{data.items.map((t) => (
<tr key={t.id}><td><strong>{t.subject}</strong></td><td>{t.priority}</td><td><Pill tone={t.status === 'open' ? 'warn' : t.status === 'resolved' ? 'ok' : ''}>{t.status}</Pill></td><td>{dt(t.updated_at)}</td><td><button className="btn btn-sm" onClick={async () => { const d = await api.get(`/api/staff/support/${t.id}`); setOpen(d); }}>Open</button></td></tr>
))}
</tbody>
</table>
</div>
)}
{creating && <SmallForm title="New support ticket" fields={[
{ name: 'subject', label: 'Subject' },
{ name: 'priority', label: 'Priority', type: 'select', initial: 'normal', options: ['low', 'normal', 'high'].map((p) => ({ value: p, label: p })) },
{ name: 'description', label: 'Describe the issue', type: 'textarea' }
]} submitLabel="Create ticket" onSubmit={async (v) => { await api.post('/api/staff/support', v); setCreating(false); load(); }} onClose={() => setCreating(false)} />}
{open && <TicketModal data={open} onClose={() => setOpen(null)} onSent={async () => { const d = await api.get(`/api/staff/support/${open.ticket.id}`); setOpen(d); load(); }} />}
</div>
);
}
export function TicketModal({ data, onClose, onSent }) {
const [msg, setMsg] = useState('');
const [busy, setBusy] = useState(false);
const [error, setError] = useState(null);
const send = async (e) => {
e.preventDefault(); setBusy(true); setError(null);
try { await api.post(`/api/staff/support/${data.ticket.id}/messages`, { body: msg }); setMsg(''); await onSent(); } catch (err) { setError(err); } finally { setBusy(false); }
};
return (
<Modal title={data.ticket.subject} onClose={onClose} wide>
<div className="row small" style={{ marginBottom: 10 }}><Pill>{data.ticket.status}</Pill><Pill tone="warn">{data.ticket.priority}</Pill><span className="muted">Opened {dt(data.ticket.created_at)}</span></div>
<div className="stack" style={{ marginBottom: 12 }}>
{(data.messages || []).map((m) => (
<div key={m.id} className={`card-flat ${m.author_side === 'platform' ? '' : ''}`} style={{ background: m.author_side === 'platform' ? 'var(--brand-soft)' : 'var(--surface-2)' }}>
<div className="tiny muted">{m.author_side === 'platform' ? 'Menvilo support' : 'You'} · {dt(m.created_at)}</div>
<div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
</div>
))}
</div>
{data.ticket.status !== 'closed' ? (
<form onSubmit={send}>
<ErrorBanner error={error} />
<Field label="Reply"><textarea className="input" required value={msg} onChange={(e) => setMsg(e.target.value)} /></Field>
<button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send reply'}</button>
</form>
) : <Notice kind="info">This ticket is closed.</Notice>}
</Modal>
);
}
