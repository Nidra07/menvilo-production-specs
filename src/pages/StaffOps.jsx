import { useEffect, useState } from 'react';
import { api, dt, featureReason, hasFeature, money, qs } from '../api.js';
import { ActionButton, ErrorBanner, Field, Gate, Loading, Modal, Notice, Pill, useLoad, usePoll } from '../components.jsx';
import { SmallForm, useStaff } from './Staff.jsx';

function today() { return new Date().toISOString().slice(0, 10); }

export function ReportsPage() {
  const { ent } = useStaff();
  const [range, setRange] = useState({ from: today(), to: today() });
  const [applied, setApplied] = useState(range);
  const [tab, setTab] = useState('summary');
  const [summary, setSummary] = useState(null);
  const [detailed, setDetailed] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const basic = hasFeature(ent, 'reports_basic');
  const detailedAllowed = hasFeature(ent, 'reports_detailed');
  const load = async (r = applied) => {
    setBusy(true); setError(null);
    try {
      setSummary(await api.get(`/api/staff/reports/summary${qs(r)}`));
      if (detailedAllowed) setDetailed(await api.get(`/api/staff/reports/detailed${qs(r)}`));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  useEffect(() => { if (basic) load(); }, [applied, basic, detailedAllowed]);
  if (!basic) return <Gate ent={ent} feature="reports_basic" label="Reports" />;
  const exportCsv = (type, filename) => api.download(`/api/staff/reports/export.csv${qs({ type, ...applied })}`, filename).catch(setError);
  return (
    <div>
      <div className="page-head"><h1>Reports</h1></div>
      <ErrorBanner error={error} onRetry={() => load()} />
      <div className="card" style={{ marginBottom: 12 }}>
        <form className="form-grid" onSubmit={(e) => { e.preventDefault(); setApplied(range); }}>
          <Field label="From"><input className="input" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="To"><input className="input" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <div className="row"><button className="btn btn-primary" disabled={busy}>{busy ? 'Loading…' : 'Apply'}</button></div>
        </form>
        <div className="row" style={{ marginTop: 8 }}>
          <span className="small muted">Export CSV:</span>
          <button className="btn btn-sm" onClick={() => exportCsv('summary', `summary-${applied.from}.csv`)}>Summary</button>
          <button className="btn btn-sm" onClick={() => exportCsv('payments', `payments-${applied.from}.csv`)}>Payments</button>
          {detailedAllowed && <button className="btn btn-sm" onClick={() => exportCsv('items', `items-${applied.from}.csv`)}>Items</button>}
          {hasFeature(ent, 'audit_detailed') && <button className="btn btn-sm" onClick={() => exportCsv('voids', `voids-${applied.from}.csv`)}>Voids</button>}
          {detailedAllowed && <button className="btn btn-sm" onClick={() => exportCsv('discounts', `discounts-${applied.from}.csv`)}>Discounts</button>}
          {hasFeature(ent, 'expenses') && <button className="btn btn-sm" onClick={() => exportCsv('expenses', `expenses-${applied.from}.csv`)}>Expenses</button>}
        </div>
      </div>
      {!summary ? <Loading /> : (
        <>
          <div className="grid grid-4">
            <div className="stat"><div className="label">Paid bills</div><div className="value">{summary.totals.bill_count}</div></div>
            <div className="stat"><div className="label">Sales</div><div className="value">{money(summary.totals.total_paise)}</div></div>
            <div className="stat"><div className="label">Tax collected</div><div className="value">{money(summary.totals.tax_paise)}</div></div>
            <div className="stat"><div className="label">Discounts</div><div className="value">{money(summary.totals.discount_paise)}</div></div>
            <div className="stat"><div className="label">Voided orders</div><div className="value">{summary.void_count}</div></div>
            <div className="stat"><div className="label">Rejected orders</div><div className="value">{summary.rejected_count}</div></div>
            <div className="stat"><div className="label">Expenses</div><div className="value">{money(summary.expenses_paise)}</div></div>
            <div className="stat"><div className="label">Net after expenses</div><div className="value">{money(summary.net_after_expenses_paise)}</div></div>
          </div>
          <div className="grid grid-2" style={{ marginTop: 14 }}>
            <div className="card">
              <h3>Payment breakdown</h3>
              <table className="table"><thead><tr><th>Method</th><th>Bills</th><th className="right">Total</th></tr></thead><tbody>
                {summary.payment_breakdown.map((p) => <tr key={p.method}><td style={{ textTransform: 'uppercase' }}>{p.method}</td><td>{p.count}</td><td className="right">{money(p.total_paise)}</td></tr>)}
                {summary.payment_breakdown.length === 0 && <tr><td colSpan={3} className="muted">No paid bills in this range.</td></tr>}
              </tbody></table>
            </div>
            <div className="card">
              <h3>Orders by status</h3>
              {Object.keys(summary.orders_by_status).length === 0 ? <p className="muted small">No orders in this range.</p> : (
                <dl className="kv">{Object.entries(summary.orders_by_status).map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt style={{ textTransform: 'capitalize' }}>{k}</dt><dd>{v}</dd></div>)}</dl>
              )}
            </div>
          </div>
        </>
      )}
      {!detailedAllowed && <Notice kind="info" style={{ marginTop: 12 }}>Item-wise, hourly and staff breakdowns need the Detailed reports add-on.</Notice>}
      {detailedAllowed && detailed && (
        <>
          <div className="grid grid-2" style={{ marginTop: 14 }}>
            <div className="card table-wrap">
              <h3>Items sold</h3>
              <table className="table"><thead><tr><th>Item</th><th>Qty</th><th className="right">Total</th></tr></thead><tbody>
                {detailed.items.map((i) => <tr key={i.name}><td>{i.name}</td><td>{i.qty}</td><td className="right">{money(i.total_paise)}</td></tr>)}
                {detailed.items.length === 0 && <tr><td colSpan={3} className="muted">No items sold.</td></tr>}
              </tbody></table>
            </div>
            <div className="card table-wrap">
              <h3>Hourly sales (UTC)</h3>
              <table className="table"><thead><tr><th>Hour</th><th>Bills</th><th className="right">Total</th></tr></thead><tbody>
                {detailed.hourly.map((h) => <tr key={h.hour}><td>{h.hour}:00</td><td>{h.bills}</td><td className="right">{money(h.total_paise)}</td></tr>)}
                {detailed.hourly.length === 0 && <tr><td colSpan={3} className="muted">No sales.</td></tr>}
              </tbody></table>
            </div>
            <div className="card table-wrap">
              <h3>Settlements by staff</h3>
              <table className="table"><thead><tr><th>Staff</th><th>Bills</th><th className="right">Total</th></tr></thead><tbody>
                {detailed.staff.map((s) => <tr key={s.user_id || 'none'}><td>{s.staff}</td><td>{s.bills}</td><td className="right">{money(s.total_paise)}</td></tr>)}
              </tbody></table>
            </div>
            <div className="card">
              <h3>Voids & discounts</h3>
              {detailed.voids?.gated ? <Notice kind="warn">Line-level void details need the Detailed audit add-on ({detailed.voids.count} voided in range).</Notice> : (
                <>
                  {detailed.voids.length === 0 ? <p className="small muted">No voids in this range.</p> : detailed.voids.map((v) => <div key={v.id} className="small" style={{ padding: '4px 0' }}>Order {v.number} · {money(v.total_paise)} · {v.void_reason} <span className="muted">by {v.voided_by_name || '—'}</span></div>)}
                  {detailed.discounts.length > 0 && <><div className="divider" />{detailed.discounts.map((d) => <div key={d.id} className="small" style={{ padding: '4px 0' }}>Bill {d.bill_number} · discount {money(d.discount_paise)} · {d.discount_reason} <span className="muted">by {d.created_by_name || '—'}</span></div>)}</>}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function InventoryPage() {
  const { ent, role } = useStaff();
  const allowed = hasFeature(ent, 'inventory');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const [msg, setMsg] = useState(null);
  const canManage = ['owner', 'manager'].includes(role);
  const load = async () => { try { const [inv, menu] = await Promise.all([api.get('/api/staff/inventory'), api.get('/api/staff/menu')]); setData({ ...inv, menu }); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { if (allowed) load(); }, [allowed]);
  if (!allowed) return <Gate ent={ent} feature="inventory" label="Inventory" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
  if (!data) return <Loading />;
  const unitQty = (m) => (Number(m) / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 });
  return (
    <div>
      <div className="page-head"><h1>Inventory</h1>{canManage && <div className="row"><button className="btn btn-sm" onClick={() => setModal({ kind: 'move' })}>Record movement</button><button className="btn btn-sm btn-primary" onClick={() => setModal({ kind: 'item' })}>Add item</button></div>}</div>
      <ErrorBanner error={error} />
      {msg && <Notice kind="ok">{msg}</Notice>}
      <div className="card table-wrap">
        <h3>Stock items</h3>
        <table className="table">
          <thead><tr><th>Item</th><th>Unit</th><th className="right">In stock</th><th>Low stock level</th><th></th></tr></thead>
          <tbody>
            {data.items.map((i) => {
              const low = i.low_stock_milli !== null && i.stock_milli <= i.low_stock_milli;
              return (
                <tr key={i.id}>
                  <td><strong>{i.name}</strong></td><td>{i.unit}</td>
                  <td className="right">{unitQty(i.stock_milli)} {low && <Pill tone="danger">Low</Pill>}</td>
                  <td>{i.low_stock_milli !== null ? unitQty(i.low_stock_milli) : '—'}</td>
                  <td>{canManage && ['inward', 'waste', 'adjustment'].map((t) => <button key={t} className="btn btn-sm" style={{ marginRight: 4 }} onClick={() => setModal({ kind: 'move', item: i, type: t })}>{t === 'inward' ? 'Stock in' : t === 'waste' ? 'Waste' : 'Adjust'}</button>)}</td>
                </tr>
              );
            })}
            {data.items.length === 0 && <tr><td colSpan={5} className="muted">No inventory items yet. Add items, then map them to menu items with recipes so orders deduct stock automatically.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card table-wrap" style={{ marginTop: 12 }}>
        <h3>Recent movements</h3>
        <table className="table">
          <thead><tr><th>When</th><th>Item</th><th className="right">Change</th><th>Reason</th><th>Source</th></tr></thead>
          <tbody>
            {data.movements.map((m) => {
              const it = data.items.find((x) => x.id === m.item_id);
              return <tr key={m.id}><td>{dt(m.created_at)}</td><td>{it?.name || m.item_id}</td><td className="right">{m.delta_milli > 0 ? '+' : ''}{unitQty(m.delta_milli)} {it?.unit || ''}</td><td>{m.reason}</td><td>{m.ref_type}</td></tr>;
            })}
            {data.movements.length === 0 && <tr><td colSpan={5} className="muted">No stock movements yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {canManage && <RecipesCard menu={data.menu} onError={setError} />}
      {modal?.kind === 'item' && <SmallForm title="Add inventory item" fields={[
        { name: 'name', label: 'Name' }, { name: 'unit', label: 'Unit (kg, g, l, pcs)' },
        { name: 'opening_stock_milli', label: 'Opening stock (milli-units; 1000 = 1 unit)', type: 'number', initial: 0 },
        { name: 'low_stock_milli', label: 'Low stock alert level (milli-units, optional)', type: 'number', required: false }
      ]} onSubmit={async (v) => { await api.post('/api/staff/inventory/items', { name: v.name, unit: v.unit, opening_stock_milli: Number(v.opening_stock_milli || 0), low_stock_milli: v.low_stock_milli === '' ? null : Number(v.low_stock_milli) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
      {modal?.kind === 'move' && <SmallForm title={`${modal.type === 'inward' ? 'Stock in' : modal.type === 'waste' ? 'Record waste' : 'Adjust stock'}${modal.item ? ` — ${modal.item.name}` : ''}`} fields={[
        ...(modal.item ? [] : [{ name: 'item_id', label: 'Item', type: 'select', required: true, options: data.items.map((i) => ({ value: i.id, label: `${i.name} (${unitQty(i.stock_milli)} ${i.unit})` })) }]),
        { name: 'quantity_milli', label: 'Quantity (milli-units; 1000 = 1 unit)', type: 'number' },
        { name: 'reason', label: 'Reason / note', required: false }
      ]} onSubmit={async (v) => { await api.post('/api/staff/inventory/movements', { item_id: modal.item?.id || v.item_id, type: modal.type, quantity_milli: Number(v.quantity_milli), reason: v.reason || undefined }); setModal(null); load(); }} onClose={() => setModal(null)} />}
    </div>
  );
}

function RecipesCard({ menu, onError }) {
  const [recipes, setRecipes] = useState(null);
  const [editing, setEditing] = useState(null);
  const load = async () => { try { const r = await api.get('/api/staff/inventory/recipes'); setRecipes(r); } catch (e) { onError(e); } };
  useEffect(() => { load(); }, []);
  if (!recipes) return null;
  return (
    <div className="card" style={{ marginTop: 12 }}>
      <h3>Recipes (auto-deduct stock on order)</h3>
      {editing && <RecipeEditor menuItem={editing} existing={recipes.items.filter((r) => r.menu_item_id === editing.id)} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await load(); }} />}
      {!editing && (
        <div className="row">
          <select className="input" style={{ maxWidth: 320 }} defaultValue="" onChange={(e) => { const it = menu.items.find((i) => i.id === e.target.value); if (it) { setEditing(it); e.target.value = ''; } }}>
            <option value="">Choose a menu item to edit its recipe…</option>
            {menu.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </div>
      )}
      <div className="small muted" style={{ marginTop: 8 }}>
        {recipes.items.length === 0 ? 'No recipes defined yet.' : recipes.items.map((r) => <div key={r.id}>{r.menu_item_name}: {r.qty_milli / 1000} {r.inventory_item_name}</div>)}
      </div>
    </div>
  );
}

function RecipeEditor({ menuItem, existing, onClose, onSaved }) {
  const [inv, setInv] = useState([]);
  const [lines, setLines] = useState(existing.map((r) => ({ inventory_item_id: r.inventory_item_id, qty_milli: r.qty_milli })));
  const [error, setError] = useState(null);
  useEffect(() => { api.get('/api/staff/inventory').then((d) => setInv(d.items)).catch(setError); }, []);
  const save = async () => {
    try { await api.put(`/api/staff/inventory/recipes/${menuItem.id}`, { lines: lines.filter((l) => l.inventory_item_id && l.qty_milli > 0) }); await onSaved(); } catch (e) { setError(e); }
  };
  return (
    <div className="card-flat" style={{ marginBottom: 10 }}>
      <ErrorBanner error={error} />
      <strong>Recipe for {menuItem.name}</strong>
      {lines.map((l, idx) => (
        <div className="row" key={idx} style={{ marginTop: 6 }}>
          <select className="input" style={{ maxWidth: 240 }} value={l.inventory_item_id} onChange={(e) => setLines(lines.map((x, i) => i === idx ? { ...x, inventory_item_id: e.target.value } : x))}>
            <option value="">Inventory item…</option>
            {inv.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
          </select>
          <input className="input" style={{ maxWidth: 140 }} type="number" placeholder="milli-units" value={l.qty_milli} onChange={(e) => setLines(lines.map((x, i) => i === idx ? { ...x, qty_milli: Number(e.target.value) } : x))} />
          <button className="btn btn-sm btn-ghost" onClick={() => setLines(lines.filter((_, i) => i !== idx))}>Remove</button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn btn-sm" onClick={() => setLines([...lines, { inventory_item_id: '', qty_milli: 1000 }])}>Add line</button>
        <button className="btn btn-sm btn-primary" onClick={save}>Save recipe</button>
        <button className="btn btn-sm" onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

export function ExpensesPage() {
  const { ent } = useStaff();
  const allowed = hasFeature(ent, 'expenses');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const load = async () => { try { setData(await api.get('/api/staff/expenses')); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { if (allowed) load(); }, [allowed]);
  if (!allowed) return <Gate ent={ent} feature="expenses" label="Expenses" />;
  if (error && !data) return <ErrorBanner error={error} onRetry={load} />;
  if (!data) return <Loading />;
  return (
    <div>
      <div className="page-head"><h1>Expenses</h1><button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'add' })}>Add expense</button></div>
      <ErrorBanner error={error} />
      <div className="card table-wrap">
        <table className="table table-hover">
          <thead><tr><th>Date</th><th>Category</th><th>Notes</th><th className="right">Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {data.items.map((e) => (
              <tr key={e.id}>
                <td>{e.expense_date}</td><td><strong>{e.category}</strong></td><td>{e.notes || '—'}</td><td className="right">{money(e.amount_paise)}</td>
                <td><Pill tone={e.status === 'active' ? 'ok' : 'danger'}>{e.status}</Pill>{e.void_reason && <div className="tiny muted">{e.void_reason}</div>}</td>
                <td className="nowrap">
                  {e.status === 'active' && <button className="btn btn-sm" onClick={() => setModal({ kind: 'edit', expense: e })}>Edit</button>}{' '}
                  {e.status === 'active' && <ActionButton className="btn btn-sm btn-ghost" onAction={async () => { const reason = window.prompt('Void reason'); if (!reason) return; await api.post(`/api/staff/expenses/${e.id}/void`, { reason }); load(); }}>Void</ActionButton>}
                </td>
              </tr>
            ))}
            {data.items.length === 0 && <tr><td colSpan={6} className="muted">No expenses recorded.</td></tr>}
          </tbody>
        </table>
      </div>
      {modal?.kind === 'add' && <SmallForm title="Add expense" fields={[
        { name: 'category', label: 'Category (e.g. vegetables, rent)' }, { name: 'amount_paise', label: 'Amount (paise)', type: 'number' },
        { name: 'expense_date', label: 'Date', type: 'date', initial: today() }, { name: 'notes', label: 'Notes', required: false }
      ]} onSubmit={async (v) => { await api.post('/api/staff/expenses', { ...v, amount_paise: Number(v.amount_paise) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
      {modal?.kind === 'edit' && <SmallForm title="Edit expense" fields={[
        { name: 'category', label: 'Category', initial: modal.expense.category }, { name: 'amount_paise', label: 'Amount (paise)', type: 'number', initial: modal.expense.amount_paise },
        { name: 'expense_date', label: 'Date', type: 'date', initial: modal.expense.expense_date }, { name: 'notes', label: 'Notes', required: false, initial: modal.expense.notes || '' }
      ]} onSubmit={async (v) => { await api.put(`/api/staff/expenses/${modal.expense.id}`, { ...v, amount_paise: Number(v.amount_paise) }); setModal(null); load(); }} onClose={() => setModal(null)} />}
    </div>
  );
}

export function CustomersPage() {
  const { ent } = useStaff();
  const allowed = hasFeature(ent, 'crm_loyalty');
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [detail, setDetail] = useState(null);
  const load = async () => { try { setData(await api.get(`/api/staff/customers${qs({ q })}`)); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { if (allowed) load(); }, [allowed]);
  if (!allowed) return <Gate ent={ent} feature="crm_loyalty" label="Customers & loyalty" />;
  return (
    <div>
      <div className="page-head"><h1>Customers</h1></div>
      <ErrorBanner error={error} />
      <form className="row" style={{ marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); load(); }}>
        <input className="input" style={{ maxWidth: 280 }} placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn">Search</button>
      </form>
      {!data ? <Loading /> : (
        <div className="card table-wrap">
          <table className="table table-hover">
            <thead><tr><th>Name</th><th>Phone</th><th>Points</th><th>Marketing consent</th><th></th></tr></thead>
            <tbody>
              {(data.items || []).map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.name || '—'}</strong></td><td>{c.phone}</td><td>{c.points_balance ?? 0}</td>
                  <td><Pill tone={c.consent ? 'ok' : ''}>{c.consent ? 'Opted in' : 'No consent'}</Pill></td>
                  <td><button className="btn btn-sm" onClick={async () => { try { setDetail(await api.get(`/api/staff/customers/${c.id}`)); } catch (e) { setError(e); } }}>Open</button></td>
                </tr>
              ))}
              {(data.items || []).length === 0 && <tr><td colSpan={5} className="muted">No customers yet. Customers are created when a guest provides their phone at billing.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {detail && (
        <Modal title={detail.customer.name || detail.customer.phone} onClose={() => setDetail(null)}>
          <dl className="kv">
            <dt>Phone</dt><dd>{detail.customer.phone}</dd><dt>Email</dt><dd>{detail.customer.email || '—'}</dd>
            <dt>Points</dt><dd>{detail.customer.points_balance ?? 0}</dd><dt>Consent</dt><dd>{detail.customer.consent ? 'Opted in to marketing messages' : 'No marketing consent'}</dd>
          </dl>
          <ActionButton className="btn btn-sm" onAction={async () => { await api.patch(`/api/staff/customers/${detail.customer.id}`, { consent: !detail.customer.consent }); setDetail(await api.get(`/api/staff/customers/${detail.customer.id}`)); load(); }}>{detail.customer.consent ? 'Withdraw consent' : 'Record consent'}</ActionButton>
          <div className="divider" />
          <h3>Recent bills</h3>
          {detail.bills.length === 0 ? <p className="small muted">No bills under this name.</p> : detail.bills.map((b) => <div key={b.id} className="row-between small"><span>{b.bill_number} · {dt(b.paid_at)}</span><span>{money(b.total_paise)}</span></div>)}
        </Modal>
      )}
    </div>
  );
}

export function ReservationsPage() {
  const { ent, role } = useStaff();
  const allowed = hasFeature(ent, 'reservations');
  const [date, setDate] = useState(today());
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null);
  const [tables, setTables] = useState([]);
  const canManage = ['owner', 'manager'].includes(role);
  const load = async () => { try { setData(await api.get(`/api/staff/reservations${qs({ date })}`)); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { if (allowed) load(); }, [allowed, date]);
  useEffect(() => { if (allowed && hasFeature(ent, 'table_management')) api.get('/api/staff/tables').then((d) => setTables(d.tables)).catch(() => {}); }, [allowed]);
  if (!allowed) return <Gate ent={ent} feature="reservations" label="Reservations" />;
  const next = async (r, status) => { try { await api.post(`/api/staff/reservations/${r.id}/status`, { status }); load(); } catch (e) { setError(e); } };
  return (
    <div>
      <div className="page-head"><h1>Reservations</h1>{canManage && <button className="btn btn-primary btn-sm" onClick={() => setModal({ kind: 'add' })}>New reservation</button>}</div>
      <ErrorBanner error={error} />
      <div className="row" style={{ marginBottom: 10 }}><Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field></div>
      {!data ? <Loading /> : (
        <div className="card table-wrap">
          <table className="table table-hover">
            <thead><tr><th>Time</th><th>Guest</th><th>Party</th><th>Table</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {(data.items || []).map((r) => (
                <tr key={r.id}>
                  <td><strong>{r.start_time}–{r.end_time}</strong><div className="tiny muted">{r.date}</div></td>
                  <td>{r.guest_name}<div className="tiny muted">{r.phone || ''} {r.note ? `· ${r.note}` : ''}</div></td>
                  <td>{r.party_size}</td>
                  <td>{tables.find((t) => t.id === r.table_id)?.label || 'Any'}</td>
                  <td><Pill tone={r.status === 'confirmed' || r.status === 'seated' ? 'ok' : r.status === 'cancelled' || r.status === 'no_show' ? 'danger' : 'warn'}>{r.status.replace('_', ' ')}</Pill></td>
                  <td className="nowrap">
                    {r.status === 'requested' && <button className="btn btn-sm btn-primary" onClick={() => next(r, 'confirmed')}>Confirm</button>}{' '}
                    {['requested', 'confirmed'].includes(r.status) && <button className="btn btn-sm" onClick={() => next(r, 'seated')}>Seated</button>}{' '}
                    {['requested', 'confirmed'].includes(r.status) && <button className="btn btn-sm" onClick={() => next(r, 'no_show')}>No-show</button>}{' '}
                    {!['cancelled', 'no_show'].includes(r.status) && <button className="btn btn-sm btn-ghost" onClick={() => next(r, 'cancelled')}>Cancel</button>}
                    {canManage && <button className="btn btn-sm" onClick={() => setModal({ kind: 'edit', reservation: r })}>Edit</button>}
                  </td>
                </tr>
              ))}
              {(data.items || []).length === 0 && <tr><td colSpan={6} className="muted">No reservations for this date.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {(modal?.kind === 'add' || modal?.kind === 'edit') && <ReservationForm modal={modal} tables={tables} defaultDate={date} onClose={() => setModal(null)} onSaved={async () => { setModal(null); load(); }} />}
    </div>
  );
}

function ReservationForm({ modal, tables, defaultDate, onClose, onSaved }) {
  const r = modal.reservation;
  const [form, setForm] = useState({
    date: r?.date || defaultDate, start_time: r?.start_time || '19:00', end_time: r?.end_time || '20:30', party_size: r?.party_size || 2,
    guest_name: r?.guest_name || '', phone: r?.phone || '', note: r?.note || '', table_id: r?.table_id || ''
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const body = { ...form, party_size: Number(form.party_size), table_id: form.table_id || undefined };
      if (r) await api.put(`/api/staff/reservations/${r.id}`, body); else await api.post('/api/staff/reservations', body);
      await onSaved();
    } catch (err) { setError(err); } finally { setBusy(false); }
  };
  return (
    <Modal title={r ? 'Edit reservation' : 'New reservation'} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBanner error={error} />
        <div className="form-grid">
          <Field label="Date"><input className="input" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
          <Field label="Start"><input className="input" type="time" required value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} /></Field>
          <Field label="End"><input className="input" type="time" required value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} /></Field>
          <Field label="Party size"><input className="input" type="number" min="1" required value={form.party_size} onChange={(e) => setForm({ ...form, party_size: e.target.value })} /></Field>
        </div>
        <Field label="Guest name"><input className="input" required value={form.guest_name} onChange={(e) => setForm({ ...form, guest_name: e.target.value })} /></Field>
        <div className="form-grid">
          <Field label="Phone"><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
          <Field label="Table">
            <select className="input" value={form.table_id} onChange={(e) => setForm({ ...form, table_id: e.target.value })}>
              <option value="">Any table</option>
              {tables.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Note"><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
        <div className="row"><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save reservation'}</button><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </form>
    </Modal>
  );
}

export function AuditPage() {
  const { ent } = useStaff();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [offset, setOffset] = useState(0);
  const allowed = hasFeature(ent, 'audit_detailed');
  const load = async () => { try { setData(await api.get(`/api/staff/audit${qs({ limit: 50, offset })}`)); setError(null); } catch (e) { setError(e); } };
  useEffect(() => { if (allowed) load(); }, [allowed, offset]);
  if (!allowed) return <Gate ent={ent} feature="audit_detailed" label="Detailed audit log" />;
  return (
    <div>
      <div className="page-head"><h1>Audit log</h1></div>
      <ErrorBanner error={error} onRetry={load} />
      {!data ? <Loading /> : (
        <>
          <div className="card table-wrap">
            <table className="table">
              <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Resource</th><th>New value</th></tr></thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.id}>
                    <td className="nowrap">{dt(a.created_at)}</td><td>{a.actor_role || '—'}</td><td><strong>{a.action}</strong></td><td>{a.resource_type} <span className="tiny muted">{a.resource_id}</span></td>
                    <td><span className="code tiny pre">{a.new_value ? JSON.stringify(a.new_value).slice(0, 140) : '—'}</span></td>
                  </tr>
                ))}
                {data.items.length === 0 && <tr><td colSpan={5} className="muted">No audit events yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</button>
            <span className="small muted">{offset + 1}–{Math.min(offset + 50, data.total)} of {data.total}</span>
            <button className="btn btn-sm" disabled={offset + 50 >= data.total} onClick={() => setOffset(offset + 50)}>Next</button>
          </div>
        </>
      )}
    </div>
  );
}
