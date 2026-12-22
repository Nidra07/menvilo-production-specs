import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errText, hasFeature, featureReason } from './api.js';

export function useLoad(loader, deps = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const seq = useRef(0);
  const load = useCallback(async () => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const data = await loader();
      if (id === seq.current) setState({ loading: false, data, error: null });
    } catch (err) {
      if (id === seq.current) setState({ loading: false, data: null, error: err });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load, setData: (data) => setState((s) => ({ ...s, data })) };
}

export function ErrorBanner({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert alert-error" role="alert">
      <div className="row-between">
        <span>{errText(error)}</span>
        {onRetry && <button className="btn btn-sm" onClick={onRetry}>Retry</button>}
      </div>
    </div>
  );
}

export function Notice({ kind = 'info', children }) {
  if (!children) return null;
  return <div className={`alert alert-${kind}`}>{children}</div>;
}

export function Loading() {
  return <div className="loading">Loading…</div>;
}

export function Pill({ tone, children }) {
  return <span className={`pill ${tone ? `pill-${tone}` : ''}`}>{children}</span>;
}

export function Field({ label, children, hint }) {
  return (
    <div className="field">
      {label && <label>{label}</label>}
      {children}
      {hint && <span className="tiny muted">{hint}</span>}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row-between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Tabs({ tabs, active, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={active === t.id} className={active === t.id ? 'active' : ''} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Gate({ ent, feature, children, label }) {
  if (hasFeature(ent, feature)) return children;
  const reason = featureReason(ent, feature) || 'not_entitled';
  return (
    <div className="card">
      <h2>{label || 'Feature not available'}</h2>
      <p className="muted">
        This feature is not included in the current plan or add-ons for this restaurant.
      </p>
      <p className="small">Reason: <span className="code">{reason}</span></p>
      <p className="small muted">Ask the platform owner to enable it, or start a free trial from Subscription.</p>
    </div>
  );
}

export function ActionButton({ onAction, children, className = 'btn btn-sm', confirm, disabled }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async () => {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true); setError(null);
    try { await onAction(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className={className} disabled={disabled || busy} onClick={run}>{busy ? '…' : children}</button>
      {error && <div className="alert alert-error small" style={{ marginTop: 6, marginBottom: 0 }}>{errText(error)}</div>}
    </>
  );
}

export function usePoll(fn, ms, deps = [], enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    const tick = () => { if (alive) fn(); };
    tick();
    const id = setInterval(tick, ms);
    return () => { alive = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, enabled, ...deps]);
}

export function useMutation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const run = async (fn, okMsg) => {
    setBusy(true); setError(null); setMessage(null);
    try {
      const res = await fn();
      if (okMsg) setMessage(okMsg);
      return res;
    } catch (e) {
      setError(e);
      throw e;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, message, setMessage, run, clear: () => { setError(null); setMessage(null); }, api };
}

