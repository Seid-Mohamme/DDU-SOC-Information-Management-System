const { ethiopianYear } = require('./ethiopianDate');
const { getSettings } = require('./settings');

const TYPE_CODES = { Letter: 'LET', Memo: 'MEMO', Circular: 'CIR', Request: 'REQ', Assignment: 'ASG', Response: 'RES', Notice: 'NOT' };

/** Atomic per-scope counter; safe under concurrency thanks to INSERT .. ON CONFLICT .. RETURNING. */
async function nextSeq(dbx, scope, year) {
  const r = await dbx.one(
    `INSERT INTO reference_counters(scope, year, seq) VALUES ($1,$2,1)
     ON CONFLICT (scope, year) DO UPDATE SET seq = reference_counters.seq + 1 RETURNING seq`, [scope, year]);
  return r.seq;
}
async function currentYear(dbx) {
  const s = await getSettings(dbx);
  const now = new Date();
  return s.reference_calendar === 'ethiopian' ? ethiopianYear(now) : Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa', year: 'numeric' }).format(now));
}
/** OBT-01/13: configurable per office, year and document type. e.g. SOC/LET/2026/0007 */
async function letterReference(dbx, { officeCode, letterType, direction }) {
  const s = await getSettings(dbx);
  const year = await currentYear(dbx);
  const office = (officeCode || s.office_code || 'SOC').toUpperCase();
  const type = TYPE_CODES[letterType] || 'LET';
  const seq = await nextSeq(dbx, `${office}/${type}`, year);
  return `${office}/${type}/${year}/${String(seq).padStart(4, '0')}`;
}
async function simpleRef(dbx, prefix) {
  const year = await currentYear(dbx);
  const seq = await nextSeq(dbx, prefix, year);
  return `${prefix}-${year}-${String(seq).padStart(4, '0')}`;
}
module.exports = { letterReference, simpleRef, nextSeq, currentYear, TYPE_CODES };
