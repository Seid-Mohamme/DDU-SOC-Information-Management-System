import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { useAuth } from '../../auth';
import { Alert, Button, Card, DataTable, FileField, Input, Modal, PageHeader, Pagination, Query, Select, StatusBadge, Tabs, Textarea, useApiError, useToast } from '../../components/ui';
import { fmtDate } from '../../utils';

const CATS = ['General', 'Policy', 'Form', 'Report', 'Minutes', 'Curriculum', 'Guideline'];

export default function Documents() {
  const { can } = useAuth(); const [tab, setTab] = useState('repo');
  return (
    <>
      <PageHeader title="Documents" subtitle="Shared files and official letter templates." />
      <Tabs tabs={[{ key: 'repo', label: 'Repository' }, { key: 'tpl', label: 'Letter templates' }]} value={tab} onChange={setTab} />
      {tab === 'repo' ? <Repository canManage={can('document.manage')} /> : <Templates />}
    </>
  );
}

function Repository({ canManage }) {
  const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const [q, setQ] = useState(''); const [category, setCategory] = useState(''); const [page, setPage] = useState(1);
  const [up, setUp] = useState(null); const [file, setFile] = useState(null);
  const query = useQuery({ queryKey: ['documents', q, category, page], queryFn: () => api.get('/documents', { q, category, page }) });
  const upload = useMutation({
    mutationFn: () => api.post('/documents', { title: up.title, category: up.category, access_scope: up.access_scope, file_name: file.file_name, file_base64: file.content_base64 }),
    onSuccess: () => { toast('Document uploaded'); setUp(null); setFile(null); qc.invalidateQueries({ queryKey: ['documents'] }); }, onError: fail });
  const archive = useMutation({ mutationFn: (id) => api.post(`/documents/${id}/archive`), onSuccess: () => { toast('Document archived'); qc.invalidateQueries({ queryKey: ['documents'] }); }, onError: fail });
  return (
    <>
      <div className="filters">
        <input aria-label="Search documents" placeholder="Search title or file name" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select aria-label="Category" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}><option value="">All categories</option>{CATS.map((c) => <option key={c}>{c}</option>)}</select>
        {canManage && <Button onClick={() => setUp({ title: '', category: 'General', access_scope: 'restricted' })}>Upload document</Button>}
      </div>
      <div className="card"><Query q={query}>{(r) => (<>
        <DataTable rows={r.data} empty="No documents yet" columns={[
          { key: 'title', label: 'Title', render: (d) => <><strong>{d.title}</strong><div className="muted small">{d.original_name} · v{d.current_version} · {Math.ceil(d.size_bytes / 1024)} KB</div></> },
          { key: 'category', label: 'Category' },
          { key: 'access_scope', label: 'Access', render: (d) => <StatusBadge status={d.access_scope} tone={d.access_scope === 'general' ? 'green' : d.access_scope === 'restricted' ? 'amber' : 'red'} /> },
          { key: 'owner_name', label: 'Owner' },
          { key: 'uploaded_at', label: 'Uploaded', render: (d) => fmtDate(d.uploaded_at) },
          { key: 'a', label: '', render: (d) => <div className="row gap"><Button size="sm" variant="secondary" onClick={() => api.download(`/documents/${d.id}/download`, d.original_name).catch(fail)}>Download</Button>
            {canManage && <Button size="sm" variant="danger" onClick={() => window.confirm('Archive this document? It will no longer appear in the repository.') && archive.mutate(d.id)}>Archive</Button>}</div> },
        ]} />
        <Pagination meta={r.meta} onPage={setPage} /></>)}</Query></div>
      {up && <Modal title="Upload document" onClose={() => { setUp(null); setFile(null); }} footer={<><Button variant="ghost" onClick={() => setUp(null)}>Cancel</Button><Button loading={upload.isPending} disabled={!file || up.title.length < 2} onClick={() => upload.mutate()}>Upload</Button></>}>
        <div className="stack"><Input label="Title" required value={up.title} onChange={(e) => setUp({ ...up, title: e.target.value })} />
          <Select label="Category" value={up.category} onChange={(e) => setUp({ ...up, category: e.target.value })} options={CATS} />
          <Select label="Who can open it" value={up.access_scope} onChange={(e) => setUp({ ...up, access_scope: e.target.value })} options={[{ value: 'general', label: 'Everyone in the school' }, { value: 'restricted', label: 'My department and administrators' }, { value: 'confidential', label: 'Confidential - owner and authorized officers' }]} />
          <FileField onChange={setFile} /></div></Modal>}
    </>
  );
}

function Templates() {
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast(); const fail = useApiError();
  const query = useQuery({ queryKey: ['templates'], queryFn: () => api.get('/templates') });
  const [form, setForm] = useState(null); const [preview, setPreview] = useState(null);
  const done = (msg) => { toast(msg); qc.invalidateQueries({ queryKey: ['templates'] }); };
  const create = useMutation({ mutationFn: () => api.post('/templates', { template_code: form.template_code, level: form.level, name: form.name, letterhead_json: { lines: form.lines.split('\n').map((s) => s.trim()).filter(Boolean), footer: form.footer || undefined }, body_template: form.body_template }), onSuccess: () => { done('Template saved as a draft'); setForm(null); }, onError: fail });
  const approve = useMutation({ mutationFn: (id) => api.post(`/templates/${id}/approve`), onSuccess: () => done('Template approved'), onError: fail });
  const retire = useMutation({ mutationFn: (id) => api.post(`/templates/${id}/retire`), onSuccess: () => done('Template retired'), onError: fail });
  const render = async (t) => { try { setPreview(await api.post(`/templates/${t.id}/render`, { fields: { recipient: 'Recipient office', subject: 'Sample subject', body: 'Sample body text.' } })); } catch (e) { fail(e); } };
  return (
    <>
      <Alert tone="info">Templates carry a provisional letterhead without a logo. Add the approved official letterhead through the template once the university provides it.</Alert>
      {can('template.manage') && <div className="filters"><Button onClick={() => setForm({ template_code: '', level: 'School', name: '', lines: 'Dire Dawa University Institute of Technology\nSchool of Computing', footer: '', body_template: '<p>Ref: {{reference_no}}</p>\n<p>Date: {{date}} ({{date_ec}} E.C.)</p>\n<p>To: {{recipient}}</p>\n<p><strong>Subject: {{subject}}</strong></p>\n<p>{{body}}</p>\n<p>{{sender_name}}<br/>{{sender_unit}}</p>' })}>New template</Button></div>}
      <div className="card"><Query q={query}>{(rows) => (
        <DataTable rows={rows} empty="No templates yet" columns={[
          { key: 'name', label: 'Template', render: (t) => <><strong>{t.name}</strong><div className="muted small">{t.template_code} · {t.level}</div></> },
          { key: 'version', label: 'Version', render: (t) => `v${t.version}` },
          { key: 'approval_status', label: 'Status', render: (t) => <StatusBadge status={t.approval_status} tone={t.approval_status === 'Approved' ? 'green' : t.approval_status === 'Draft' ? 'amber' : 'grey'} /> },
          { key: 'created_by_name', label: 'Created by' },
          { key: 'a', label: '', render: (t) => <div className="row gap wrap"><Button size="sm" variant="secondary" onClick={() => render(t)}>Preview</Button>
            {can('template.approve') && t.approval_status === 'Draft' && <Button size="sm" variant="success" onClick={() => approve.mutate(t.id)}>Approve</Button>}
            {can('template.approve') && t.approval_status === 'Approved' && <Button size="sm" variant="danger" onClick={() => window.confirm('Retire this template?') && retire.mutate(t.id)}>Retire</Button>}</div> },
        ]} />)}</Query></div>
      {form && <Modal wide title="New letter template" onClose={() => setForm(null)} footer={<><Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button><Button loading={create.isPending} onClick={() => create.mutate()}>Save draft</Button></>}>
        <div className="form-grid">
          <Input label="Template code" required value={form.template_code} onChange={(e) => setForm({ ...form, template_code: e.target.value })} hint="Saving the same code again creates a new version." />
          <Select label="Level" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} options={['University', 'Institute', 'School']} />
          <Input className="full" label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Textarea className="full" label="Letterhead lines (one per line)" rows={3} value={form.lines} onChange={(e) => setForm({ ...form, lines: e.target.value })} />
          <Input className="full" label="Footer" value={form.footer} onChange={(e) => setForm({ ...form, footer: e.target.value })} />
          <Textarea className="full" label="Body (HTML with placeholders)" rows={9} hint="Placeholders: reference_no, date, date_ec, recipient, subject, body, sender_name, sender_unit" value={form.body_template} onChange={(e) => setForm({ ...form, body_template: e.target.value })} />
        </div></Modal>}
      {preview && <Modal wide title="Template preview" onClose={() => setPreview(null)} footer={<Button onClick={() => window.print()}>Print</Button>}>
        {!preview.approved && <Alert tone="warning">This template is not approved yet, so it cannot be used for official letters.</Alert>}
        {/* html is produced by the server with all field values HTML-escaped */}
        <div dangerouslySetInnerHTML={{ __html: preview.html }} /></Modal>}
    </>
  );
}
