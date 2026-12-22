import { useState } from 'react';
import { errText } from '../api.js';
import { ErrorBanner, Notice, Pill } from '../components.jsx';

export function PageHead({ title, sub, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {sub && <p className="small muted" style={{ margin: '4px 0 0' }}>{sub}</p>}
      </div>
      {children && <div className="row">{children}</div>}
    </div>
  );
}

export function Stat({ label, value, hint }) {
  return (
    <div className="stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint && <div className="tiny muted" style={{ marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

const TONES = {
  active: 'ok', paid: 'ok', healthy: 'ok', completed: 'ok', confirmed: 'ok', published: 'ok', accepted: 'ok', valid: 'ok',
  listed: 'info', trial: 'info', draft: '', scheduled: 'info', pending: 'warn', partial: 'warn', degraded: 'warn',
  unpaid: 'warn', overdue: 'danger', failed: 'danger', suspended: 'danger', expired: 'warn', cancelled: 'danger',
  deleted: 'danger', blocked: 'danger', not_configured: 'warn', archived: '', ended: ''
};

export function StatusPill({ status, children }) {
  if (!status) return null;
  return <Pill tone={TONES[status] || ''}>{children || String(status).replace(/_/g, ' ')}</Pill>;
}

export function useAction(after) {
  const [state, setState] = useState({ busy: false, error: null, message: null });
  const run = async (fn, okMsg) => {
    setState({ busy: true, error: null, message: null });
    try {
      const res = await fn();
      setState({ busy: false, error: null, message: okMsg || null });
      if (after) await after(res);
      return res;
    } catch (e) {
      setState({ busy: false, error: e, message: null });
      return null;
    }
  };
  const clear = () => setState({ busy: false, error: null, message: null });
  return { ...state, run, clear };
}

export function Feedback({ action, onRetry }) {
  return (
    <>
      <ErrorBanner error={action.error} onRetry={onRetry} />
      {action.message && <Notice kind="ok">{action.message}</Notice>}
    </>
  );
}

export function FieldError({ error }) {
  if (!error) return null;
  return <Notice kind="error">{errText(error)}</Notice>;
}
