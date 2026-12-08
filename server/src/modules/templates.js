const router = require('express').Router();
const { z, ah, body, id } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { requirePerm } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can } = require('../lib/permissions');
const { letterVisibleSql } = require('../lib/access');
const { formatEthiopian } = require('../lib/ethiopianDate');
const { notFound, badRequest, conflict } = require('../lib/errors');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Addis_Ababa', day: '2-digit', month: 'long', year: 'numeric' }).format(new Date(d));

router.get('/', ah(async (req, res) => {
  const mgr = can(req.auth, 'template.manage') || can(req.auth, 'template.approve');
  res.json(await rows(`SELECT t.*, COALESCE(e.full_name,u.username) AS created_by_name FROM document_templates t LEFT JOIN users u ON u.id=t.created_by LEFT JOIN employees e ON e.user_id=t.created_by
    ${mgr ? '' : "WHERE t.approval_status='Approved'"} ORDER BY t.template_code, t.version DESC`));
}));
const schema = z.object({ template_code: z.string().min(2).max(40), level: z.enum(['University', 'Institute', 'School']), name: z.string().min(3),
  letterhead_json: z.object({ lines: z.array(z.string()).max(8).default([]), logo_url: z.string().url().optional().or(z.literal('')), footer: z.string().optional() }).default({ lines: [] }),
  body_template: z.string().min(10) });
router.post('/', requirePerm('template.manage'), ah(async (req, res) => {
  const d = body(req, schema);
  const r = await tx(async (db) => {
    const v = ((await db.one('SELECT max(version) AS v FROM document_templates WHERE template_code=$1', [d.template_code])).v || 0) + 1;
    const t = await db.one('INSERT INTO document_templates(template_code,level,name,version,letterhead_json,body_template,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [d.template_code, d.level, d.name, v, JSON.stringify(d.letterhead_json), d.body_template, req.user.id]);
    await audit(req, 'template.create', 'template', t.id, null, { code: d.template_code, version: v }, db);
    return t;
  });
  res.status(201).json(r);
}));
// DOC-01/03: only an authorized office approves; previous versions are retired but kept
router.post('/:id/approve', requirePerm('template.approve'), ah(async (req, res) => {
  const t = await one('SELECT * FROM document_templates WHERE id=$1', [req.params.id]); if (!t) throw notFound();
  if (t.approval_status !== 'Draft') throw conflict('Only draft templates can be approved');
  await tx(async (db) => {
    await db.query("UPDATE document_templates SET approval_status='Retired' WHERE template_code=$1 AND approval_status='Approved'", [t.template_code]);
    await db.query("UPDATE document_templates SET approval_status='Approved', approved_by=$2, approved_at=now() WHERE id=$1", [t.id, req.user.id]);
    await audit(req, 'template.approve', 'template', t.id, null, { code: t.template_code, version: t.version }, db);
  });
  res.json({ ok: true });
}));
router.post('/:id/retire', requirePerm('template.approve'), ah(async (req, res) => {
  const r = await one("UPDATE document_templates SET approval_status='Retired' WHERE id=$1 RETURNING id", [req.params.id]); if (!r) throw notFound();
  await audit(req, 'template.retire', 'template', r.id); res.json({ ok: true });
}));

/** DOC-02: letterhead, reference no., date (Gregorian + E.C.), recipient, subject, body, signature block */
router.post('/:id/render', ah(async (req, res) => {
  const d = body(req, z.object({ letter_id: id.optional(), fields: z.record(z.string()).default({}) }));
  const t = await one('SELECT * FROM document_templates WHERE id=$1', [req.params.id]); if (!t) throw notFound();
  const mgr = can(req.auth, 'template.manage');
  if (t.approval_status !== 'Approved' && !mgr) throw badRequest('Only approved templates can be used for official issue');
  let f = { reference_no: '[Reference no. assigned on sending]', date: fmtDate(new Date()), date_ec: formatEthiopian(new Date()), recipient: '', subject: '', body: '', sender_name: req.employee ? req.employee.full_name : '', sender_unit: req.employee ? req.employee.department_name || '' : '' };
  if (d.letter_id) {
    const l = await one(`SELECT l.*, COALESCE(e.full_name,u.username) AS sender_name, sd.name AS sender_unit FROM letters l JOIN users u ON u.id=l.sender_user_id LEFT JOIN employees e ON e.user_id=l.sender_user_id LEFT JOIN departments sd ON sd.id=l.sender_unit_id
      WHERE l.id=$1 AND ${letterVisibleSql(req, 'l')}`, [d.letter_id]); if (!l) throw notFound('Letter not found');
    const rec = await rows(`SELECT COALESCE(rd.name, re.full_name, ru.username) AS n FROM letter_recipients r LEFT JOIN departments rd ON rd.id=r.recipient_unit_id LEFT JOIN users ru ON ru.id=r.recipient_user_id LEFT JOIN employees re ON re.user_id=r.recipient_user_id WHERE r.letter_id=$1 ORDER BY r.id`, [l.id]);
    const when = l.issue_date || l.sent_at || new Date();
    f = { ...f, reference_no: l.reference_no || f.reference_no, date: fmtDate(when), date_ec: formatEthiopian(typeof when === 'string' ? when.slice(0, 10) : when), recipient: rec.map((x) => x.n).join(', '), subject: l.subject, body: l.body || '', sender_name: l.sender_name, sender_unit: l.sender_unit || '' };
  }
  f = { ...f, ...d.fields };
  const html = t.body_template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (k === 'body' ? esc(f[k]).replace(/\n/g, '<br/>') : esc(f[k])));
  const lh = t.letterhead_json || {};
  const head = `<div class="letterhead" style="text-align:center;border-bottom:3px solid #123B5D;padding-bottom:10px;margin-bottom:18px">${lh.logo_url ? `<img src="${esc(lh.logo_url)}" alt="" style="height:64px"/>` : ''}${(lh.lines || []).map((x, i) => `<div style="${i === 0 ? 'font-weight:700;font-size:18px;color:#123B5D' : 'color:#264'}">${esc(x)}</div>`).join('')}</div>`;
  const foot = lh.footer ? `<div style="margin-top:28px;border-top:1px solid #ccc;padding-top:6px;font-size:11px;color:#647482;text-align:center">${esc(lh.footer)}</div>` : '';
  res.json({ html: `<div class="official-letter" style="font-family:Georgia,serif;color:#263746;line-height:1.5">${head}${html}${foot}</div>`, approved: t.approval_status === 'Approved', template: { id: t.id, code: t.template_code, version: t.version } });
}));
module.exports = router;
