import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, fileToBase64 } from '../api';
import { statusTone, errText } from '../utils';

export const cx = (...a) => a.filter(Boolean).join(' ');

export function Spinner({ label = 'Loading' }) { return <div className="spinner" role="status" aria-label={label}><span /></div>; }

export function Button({ variant = 'primary', size, className, loading, children, ...p }) {
  return <button type="button" {...p} disabled={p.disabled || loading} className={cx('btn', `btn-${variant}`, size === 'sm' && 'btn-sm', className)}>{loading ? 'Working…' : children}</button>;
}
export function ConfirmButton({ onConfirm, message = 'Are you sure?', children, variant = 'danger', ...p }) {
  return <Button variant={variant} {...p} onClick={() => { if (window.confirm(message)) onConfirm(); }}>{children}</Button>;
}
export function Card({ title, actions, children, className, flush }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && <header className="card-head"><h2>{title}</h2><div className="row gap">{actions}</div></header>}
      <div className={flush ? '' : 'card-body'}>{children}</div>
    </section>
  );
}
export function PageHeader({ title, subtitle, actions, back }) {
  return (
    <div className="page-head">
      <div>{back}<h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
      {actions && <div className="row gap wrap">{actions}</div>}
    </div>
  );
}
export function StatusBadge({ status, tone }) { return status ? <span className={cx('chip', `chip-${tone || statusTone(status)}`)}>{status}</span> : null; }
export function Stat({ label, value, tone, hint, to }) {
  const inner = <><div className="stat-v">{value ?? '-'}</div><div className="stat-l">{label}</div>{hint && <div className="muted small">{hint}</div>}</>;
  return to ? <Link to={to} className={cx('stat', tone && `stat-${tone}`)}>{inner}</Link> : <div className={cx('stat', tone && `stat-${tone}`)}>{inner}</div>;
}
export function ProgressBar({ value = 0, tone }) { return <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin="0" aria-valuemax="100"><span className={tone && `tone-${tone}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>; }
export function EmptyState({ title = 'Nothing here yet', children, action }) { return <div className="empty"><strong>{title}</strong>{children && <p className="muted">{children}</p>}{action}</div>; }
export function Alert({ tone = 'info', children, title }) { return <div className={cx('alert', `alert-${tone}`)} role={tone === 'error' ? 'alert' : 'status'}>{title && <strong>{title}</strong>}<div>{children}</div></div>; }

export function Tabs({ tabs, value, onChange }) {
  return <div className="tabs" role="tablist">{tabs.map((t) => { const k = t.key ?? t; const l = t.label ?? t; return <button key={k} role="tab" aria-selected={value === k} className={cx('tab', value === k && 'active')} onClick={() => onChange(k)}>{l}{t.count != null && <span className="tab-count">{t.count}</span>}</button>; })}</div>;
}

/** columns: [{key,label,render?(row),width?}] */
export function DataTable({ columns, rows, onRowClick, empty, rowKey = 'id' }) {
  if (!rows?.length) return <EmptyState title={empty || 'No records found'} />;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{columns.map((c) => <th key={c.key} style={c.width ? { width: c.width } : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r[rowKey] ?? i} className={onRowClick ? 'clickable' : ''} onClick={onRowClick ? () => onRowClick(r) : undefined} tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined}>
              {columns.map((c) => <td key={c.key}>{c.render ? c.render(r) : r[c.key] ?? '-'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Pagination({ meta, onPage }) {
  if (!meta || meta.pages <= 1) return meta ? <div className="muted small pager">{meta.total} record{meta.total === 1 ? '' : 's'}</div> : null;
  return (
    <div className="pager row gap">
      <Button variant="ghost" size="sm" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Button>
      <span className="muted small">Page {meta.page} of {meta.pages} · {meta.total} records</span>
      <Button variant="ghost" size="sm" disabled={meta.page >= meta.pages} onClick={() => onPage(meta.page + 1)}>Next</Button>
    </div>
  );
}

export function Modal({ title, open = true, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const h = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', h); ref.current?.focus();
    return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={cx('modal', wide && 'modal-wide')} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header className="modal-head"><h2>{title}</h2><button className="icon-btn" aria-label="Close" onClick={onClose}>×</button></header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

// ---- form fields
export function Field({ label, hint, error, required, children, className }) {
  return <label className={cx('field', className)}><span className="field-l">{label}{required && <i aria-hidden="true"> *</i>}</span>{children}{hint && <span className="muted small">{hint}</span>}{error && <span className="field-err">{error}</span>}</label>;
}
export const Input = ({ label, hint, error, required, className, ...p }) => <Field label={label} hint={hint} error={error} required={required} className={className}><input {...p} required={required} /></Field>;
export const Textarea = ({ label, hint, error, required, className, rows = 4, ...p }) => <Field label={label} hint={hint} error={error} required={required} className={className}><textarea rows={rows} {...p} required={required} /></Field>;
export function Select({ label, hint, error, required, className, options = [], placeholder, children, ...p }) {
  return (
    <Field label={label} hint={hint} error={error} required={required} className={className}>
      <select {...p} required={required}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => { const v = typeof o === 'object' ? o.value : o; const l = typeof o === 'object' ? o.label : o; return <option key={v} value={v}>{l}</option>; })}
        {children}
      </select>
    </Field>
  );
}
export const Checkbox = ({ label, className, ...p }) => <label className={cx('check', className)}><input type="checkbox" {...p} /> <span>{label}</span></label>;

/** Reads a file into {name, content_base64, mime}. Server enforces the 3 MB / extension / magic-byte checks. */
export function FileField({ label = 'Attach a file', onChange, hint = 'PDF, Word, Excel, PowerPoint, image or text. Up to 3 MB.', accept }) {
  const [err, setErr] = useState('');
  const [name, setName] = useState('');
  return (
    <Field label={label} hint={hint} error={err}>
      <input type="file" accept={accept} onChange={async (e) => {
        const f = e.target.files?.[0]; setErr('');
        if (!f) { setName(''); onChange(null); return; }
        if (f.size > 3 * 1024 * 1024) { setErr('This file is larger than 3 MB.'); e.target.value = ''; onChange(null); return; }
        setName(f.name); onChange({ file_name: f.name, mime_type: f.type || 'application/octet-stream', content_base64: await fileToBase64(f), size: f.size });
      }} />
      {name && <span className="muted small">{name}</span>}
    </Field>
  );
}

// ---- pickers backed by /directory and /meta
export const useMeta = () => useQuery({ queryKey: ['meta'], queryFn: () => api.get('/meta'), staleTime: 5 * 60 * 1000 });
export const useDirectory = (params) => useQuery({ queryKey: ['directory', params || {}], queryFn: () => api.get('/directory', params), staleTime: 60 * 1000 });
export function UserSelect({ label = 'Person', value, onChange, params, placeholder = 'Select a person', ...p }) {
  const { data } = useDirectory(params);
  const list = data?.data || data || [];
  return <Select label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : '')} placeholder={placeholder} options={list.map((u) => ({ value: u.id, label: `${u.full_name}${u.department_code ? ` (${u.department_code})` : ''}` }))} {...p} />;
}
export function UnitSelect({ label = 'Unit', value, onChange, placeholder = 'Select a unit', type, ...p }) {
  const { data } = useMeta();
  const list = (data?.departments || []).filter((d) => !type || d.unit_type === type);
  return <Select label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : '')} placeholder={placeholder} options={list.map((d) => ({ value: d.id, label: d.name }))} {...p} />;
}

export function Timeline({ items }) {
  if (!items?.length) return <EmptyState title="No activity yet" />;
  return <ol className="timeline">{items.map((it, i) => <li key={it.id ?? i}><span className="dot" /><div><div className="row gap wrap"><strong>{it.title}</strong>{it.status && <StatusBadge status={it.status} />}</div>{it.meta && <div className="muted small">{it.meta}</div>}{it.body && <p>{it.body}</p>}</div></li>)}</ol>;
}

/** Query boundary: shows spinner / error and hands data to children */
export function Query({ q, children, empty }) {
  if (q.isLoading) return <Spinner />;
  if (q.isError) return <Alert tone="error" title="Could not load this data">{errText(q.error)} <Button variant="ghost" size="sm" onClick={() => q.refetch()}>Try again</Button></Alert>;
  return children(q.data);
}

// ---- toasts
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, tone = 'success') => {
    const id = Math.random().toString(36).slice(2);
    setItems((x) => [...x, { id, message, tone }]); setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), tone === 'error' ? 7000 : 3500);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" aria-live="polite">{items.map((t) => <div key={t.id} className={cx('toast', `toast-${t.tone}`)}>{t.message}</div>)}</div></ToastCtx.Provider>;
}
export const useApiError = () => { const toast = useToast(); return (e) => toast(errText(e), 'error'); };
