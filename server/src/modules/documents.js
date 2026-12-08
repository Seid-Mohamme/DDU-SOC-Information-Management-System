const router = require('express').Router();
const crypto = require('crypto');
const { z, ah, body, pageParams, meta, id, optId } = require('../lib/util');
const { rows, one, tx } = require('../db');
const { authenticate } = require('../middleware/authenticate');
const { audit } = require('../lib/audit');
const { can, grantFor } = require('../lib/permissions');
const { canSee } = require('../lib/access');
const { getSettings } = require('../lib/settings');
const { badRequest, notFound, forbidden } = require('../lib/errors');

// DOC-06: allow-listed types, size limit, magic-byte check (never trust client MIME/filename). Malware scanning: hook point below.
const TYPES = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b] },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [0x50, 0x4b] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: [0x50, 0x4b] },
  doc: { mime: 'application/msword', magic: [0xd0, 0xcf] }, xls: { mime: 'application/vnd.ms-excel', magic: [0xd0, 0xcf] },
  png: { mime: 'image/png', magic: [0x89, 0x50] }, jpg: { mime: 'image/jpeg', magic: [0xff, 0xd8] }, jpeg: { mime: 'image/jpeg', magic: [0xff, 0xd8] },
  txt: { mime: 'text/plain', magic: null }, csv: { mime: 'text/csv', magic: null },
};
const EXEC_RE = /\.(exe|bat|cmd|sh|js|msi|vbs|ps1|com|scr|jar|php|html?|svg)(\.|$)/i;

function inspectFile(name, base64, maxMb) {
  const clean = String(name || '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 150);
  const ext = (clean.split('.').pop() || '').toLowerCase();
  if (EXEC_RE.test(clean)) throw badRequest('This file type is not allowed');
  const t = TYPES[ext]; if (!t) throw badRequest(`File type .${ext} is not allowed. Allowed: ${Object.keys(TYPES).join(', ')}`);
  const buf = Buffer.from(String(base64 || '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (!buf.length) throw badRequest('Empty file');
  if (buf.length > maxMb * 1024 * 1024) throw badRequest(`File exceeds the ${maxMb} MB limit`);
  if (t.magic && !t.magic.every((b, i) => buf[i] === b)) throw badRequest('File content does not match its extension');
  return { name: clean, mime: t.mime, buf, checksum: crypto.createHash('sha256').update(buf).digest('hex') };
}

/** BR-17: attachments inherit the access rules of the parent record */
async function canAccessDocument(req, doc) {
  if (doc.owner_id === req.user.id) return true;
  if (doc.linked_type && ['letter', 'task', 'meeting', 'decision'].includes(doc.linked_type) && doc.linked_id) return canSee(req, doc.linked_type, doc.linked_id);
  if (doc.access_scope === 'general') return true;
  if (doc.access_scope === 'restricted') return can(req.auth, 'document.view_all') || (doc.department_id && req.auth.unitIds.has(doc.department_id));
  return can(req.auth, 'letter.confidential');
}
function listSql(req) {
  const U = req.user.id; const units = [...req.auth.unitIds].map(Number);
  const arr = `ARRAY[${units.join(',')}]::int[]`;
  const parts = [`d.owner_id=${U}`, `(d.linked_type IS NULL AND d.access_scope='general')`,
    `(d.linked_type IS NULL AND d.access_scope='restricted' AND d.department_id = ANY(${arr}))`];
  if (can(req.auth, 'document.view_all')) parts.push(`(d.linked_type IS NULL AND d.access_scope<>'confidential')`);
  if (can(req.auth, 'letter.confidential')) parts.push(`(d.linked_type IS NULL)`);
  return `(${parts.join(' OR ')})`;
}
const DOC = `SELECT d.*, COALESCE(e.full_name,u.username) AS owner_name, dep.name AS department_name,
   v.original_name, v.mime_type, v.size_bytes, v.uploaded_at, v.scan_status
   FROM documents d LEFT JOIN users u ON u.id=d.owner_id LEFT JOIN employees e ON e.user_id=d.owner_id LEFT JOIN departments dep ON dep.id=d.department_id
   JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version`;

router.use(authenticate);

router.get('/', ah(async (req, res) => {
  const p = pageParams(req.query, 30); const w = [listSql(req), 'NOT d.is_archived']; const prm = [];
  if (req.query.q) { prm.push(`%${req.query.q}%`); w.push(`(d.title ILIKE $${prm.length} OR v.original_name ILIKE $${prm.length})`); }
  if (req.query.category) { prm.push(req.query.category); w.push(`d.category=$${prm.length}`); }
  const total = (await one(`SELECT count(*)::int n FROM documents d JOIN document_versions v ON v.document_id=d.id AND v.version=d.current_version WHERE ${w.join(' AND ')}`, prm)).n;
  res.json({ data: await rows(`${DOC} WHERE ${w.join(' AND ')} ORDER BY d.created_at DESC LIMIT ${p.limit} OFFSET ${p.offset}`, prm), meta: meta(p, total) });
}));
router.get('/by-link/:type/:lid', ah(async (req, res) => {
  if (!(await canSee(req, req.params.type, req.params.lid))) throw notFound();
  res.json(await rows(`${DOC} WHERE d.linked_type=$1 AND d.linked_id=$2 ORDER BY d.created_at`, [req.params.type, req.params.lid]));
}));

const uploadSchema = z.object({ title: z.string().min(2).max(200), category: z.string().default('General'), access_scope: z.enum(['general', 'restricted', 'confidential']).default('restricted'),
  department_id: optId, linked_type: z.enum(['letter', 'task', 'meeting', 'decision']).optional(), linked_id: optId, file_name: z.string().min(3), file_base64: z.string().min(10) });
/** Create a document (v1). Also used internally by other modules (letters, tasks...). */
async function createDocument(req, db, d, maxMb) {
  const f = inspectFile(d.file_name, d.file_base64, maxMb);
  const doc = await db.one(`INSERT INTO documents(title,category,access_scope,department_id,owner_id,linked_type,linked_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [d.title, d.category || 'General', d.access_scope || 'restricted', d.department_id || null, req.user.id, d.linked_type || null, d.linked_id || null]);
  await db.query('INSERT INTO document_versions(document_id,version,original_name,mime_type,size_bytes,checksum,content,uploaded_by) VALUES ($1,1,$2,$3,$4,$5,$6,$7)', [doc.id, f.name, f.mime, f.buf.length, f.checksum, f.buf, req.user.id]);
  await audit(req, 'document.upload', 'document', doc.id, null, { title: d.title, file: f.name, size: f.buf.length, linked: d.linked_type ? `${d.linked_type}:${d.linked_id}` : null }, db);
  return doc;
}
router.post('/', ah(async (req, res) => {
  const d = body(req, uploadSchema);
  if (d.linked_type) { if (!d.linked_id || !(await canSee(req, d.linked_type, d.linked_id))) throw forbidden('You cannot attach files to that record'); }
  else if (!can(req.auth, 'document.manage')) throw forbidden();
  const s = await getSettings();
  const doc = await tx((db) => createDocument(req, db, d, s.max_upload_mb));
  res.status(201).json(doc);
}));
// DOC-05: new version never overwrites history
router.post('/:id/versions', ah(async (req, res) => {
  const d = body(req, z.object({ file_name: z.string().min(3), file_base64: z.string().min(10), note: z.string().optional() }));
  const doc = await one('SELECT * FROM documents WHERE id=$1', [req.params.id]); if (!doc) throw notFound();
  if (!(await canAccessDocument(req, doc)) || !(doc.owner_id === req.user.id || can(req.auth, 'document.manage'))) throw forbidden();
  const s = await getSettings(); const f = inspectFile(d.file_name, d.file_base64, s.max_upload_mb);
  const v = await tx(async (db) => {
    const n = doc.current_version + 1;
    await db.query('INSERT INTO document_versions(document_id,version,original_name,mime_type,size_bytes,checksum,content,note,uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [doc.id, n, f.name, f.mime, f.buf.length, f.checksum, f.buf, d.note || null, req.user.id]);
    await db.query('UPDATE documents SET current_version=$2 WHERE id=$1', [doc.id, n]);
    await audit(req, 'document.new_version', 'document', doc.id, { version: doc.current_version }, { version: n, file: f.name }, db);
    return n;
  });
  res.status(201).json({ version: v });
}));
router.get('/:id', ah(async (req, res) => {
  const doc = await one(`${DOC} WHERE d.id=$1`, [req.params.id]); if (!doc) throw notFound();
  if (!(await canAccessDocument(req, doc))) throw notFound();
  const versions = await rows('SELECT version, original_name, mime_type, size_bytes, checksum, scan_status, note, uploaded_at, uploaded_by FROM document_versions WHERE document_id=$1 ORDER BY version DESC', [doc.id]);
  res.json({ ...doc, versions });
}));
// protected download (never a public static path)
router.get('/:id/download', ah(async (req, res) => {
  const doc = await one('SELECT * FROM documents WHERE id=$1', [req.params.id]); if (!doc) throw notFound();
  if (!(await canAccessDocument(req, doc))) throw notFound();
  const ver = req.query.version || doc.current_version;
  const v = await one('SELECT * FROM document_versions WHERE document_id=$1 AND version=$2', [doc.id, ver]); if (!v) throw notFound();
  await audit(req, 'document.download', 'document', doc.id, null, { version: v.version });
  res.set({ 'Content-Type': v.mime_type, 'Content-Length': v.size_bytes, 'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(v.original_name)}"`, 'Cache-Control': 'private, no-store' });
  res.send(v.content);
}));
router.post('/:id/archive', ah(async (req, res) => {
  const doc = await one('SELECT * FROM documents WHERE id=$1', [req.params.id]); if (!doc) throw notFound();
  if (!(doc.owner_id === req.user.id || can(req.auth, 'document.manage'))) throw forbidden();
  await one('UPDATE documents SET is_archived=true WHERE id=$1 RETURNING id', [doc.id]);
  await audit(req, 'document.archive', 'document', doc.id);
  res.json({ ok: true });
}));
module.exports = router;
module.exports.createDocument = createDocument;
module.exports.inspectFile = inspectFile;
