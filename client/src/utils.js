// ---- date helpers: store UTC, show Africa/Addis_Ababa, Gregorian + Ethiopian (SRS: localization)
const TZ = 'Africa/Addis_Ababa';
const EC_MONTHS = ['Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit', 'Miazia', 'Genbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'];
const jdn = (y, m, d) => { const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3; return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045; };
export function toEthiopian(input) {
  let y, m, d;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) [y, m, d] = input.split('-').map(Number);
  else [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(input)).split('-').map(Number);
  const j = jdn(y, m, d), r = (j - 1723856) % 1461, n = (r % 365) + 365 * Math.floor(r / 1460);
  const year = 4 * Math.floor((j - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460), month = Math.floor(n / 30) + 1, day = (n % 30) + 1;
  return { year, month, day, monthName: EC_MONTHS[month - 1] };
}
const valid = (d) => d && !Number.isNaN(new Date(d).getTime());
export const fmtDate = (d) => (valid(d) ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' }).format(typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00Z') : new Date(d)) : '-');
export const fmtEC = (d) => { if (!valid(d)) return ''; const e = toEthiopian(d); return `${e.day} ${e.monthName} ${e.year} E.C.`; };
export const fmtDual = (d) => (valid(d) ? `${fmtDate(d)} (${fmtEC(d)})` : '-');
export const fmtDateTime = (d) => (valid(d) ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)) : '-');
export const fmtTime = (d) => (valid(d) ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)) : '-');
// <input type="datetime-local"> <-> ISO (interpreted in Addis Ababa time, UTC+3, no DST)
export const toInputDT = (iso) => { if (!valid(iso)) return ''; const d = new Date(new Date(iso).getTime() + 3 * 3600000); return d.toISOString().slice(0, 16); };
export const fromInputDT = (v) => (v ? new Date(v + ':00+03:00').toISOString() : undefined);
export const toInputDate = (iso) => (valid(iso) ? new Date(new Date(iso).getTime() + 3 * 3600000).toISOString().slice(0, 10) : '');
export const inDays = (n, h = 17) => { const d = new Date(Date.now() + n * 86400000); d.setUTCHours(h - 3, 0, 0, 0); return d.toISOString(); };
export const relDays = (iso) => { if (!valid(iso)) return ''; const n = Math.round((new Date(iso) - Date.now()) / 86400000); return n === 0 ? 'today' : n > 0 ? `in ${n} day${n > 1 ? 's' : ''}` : `${-n} day${n < -1 ? 's' : ''} ago`; };
export const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// ---- status -> tone (green = done/approved, blue = active, amber = waiting/needs attention, red = overdue/blocked)
const TONES = {
  green: ['Approved', 'Completed', 'Closed', 'Published', 'Accepted', 'Present', 'Attended', 'Confirmed', 'Active', 'ok', 'Held', 'Verified'],
  blue: ['In Progress', 'Sent', 'Delivered', 'Received', 'Acknowledged', 'Assigned', 'Submitted', 'Scheduled', 'Under Review', 'Recommended', 'Implemented', 'Registered', 'Response Submitted', 'Pending'],
  amber: ['Returned', 'Draft', 'Invited', 'underload', 'Apology', 'Informational'],
  red: ['Overdue', 'overload', 'Rejected', 'Absent', 'Cancelled', 'Declined', 'Revoked', 'Expired', 'Urgent', 'error'],
  grey: ['Archived', 'Superseded', 'Replaced', 'Retired', 'Low'],
};
export const statusTone = (s) => Object.entries(TONES).find(([, list]) => list.includes(s))?.[0] || 'grey';
export const priorityTone = (p) => ({ Urgent: 'red', High: 'amber', Normal: 'grey', Low: 'grey' }[p] || 'grey');

export const downloadCSV = (filename, columns, rows) => {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = '﻿' + [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
};
export const parseCSV = (text) => {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); if (row.some((x) => x.trim() !== '')) rows.push(row); }
  const [head, ...body] = rows; if (!head) return [];
  const keys = head.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
};
export const errText = (e) => (e?.details && Array.isArray(e.details) && e.details.length && e.details[0]?.message ? `${e.message}: ${e.details.map((d) => (d.path ? `${d.path} - ` : '') + d.message).join('; ')}` : e?.message || 'Something went wrong');
export const pct = (v) => (v == null ? '-' : `${v}%`);
