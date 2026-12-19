import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import QRCode from 'qrcode';
import './styles/global.css';

async function api(path, { method = 'GET', data, token } = {}) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Error(result.error || `Request failed (${response.status})`);
  return result;
}

function xmlEscape(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function joinBytes(parts) {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) { joined.set(part, offset); offset += part.length; }
  return joined;
}

function u16(value) { const bytes = new Uint8Array(2); new DataView(bytes.buffer).setUint16(0, value, true); return bytes; }
function u32(value) { const bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value >>> 0, true); return bytes; }

function makeXlsx(rows) {
  const encoder = new TextEncoder();
  const columnName = number => { let name = ''; for (let value = number + 1; value; value = Math.floor((value - 1) / 26)) name = String.fromCharCode(65 + ((value - 1) % 26)) + name; return name; };
  const sheetRows = rows.map((row, rowIndex) => `<row r="${rowIndex + 1}">${row.map((value, columnIndex) => `<c r="${columnName(columnIndex)}${rowIndex + 1}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`).join('')}</row>`).join('');
  const lastColumn = columnName(rows[0].length - 1);
  const xmlFiles = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Gift Assignments" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><dimension ref="A1:${lastColumn}${rows.length}"/><sheetFormatPr defaultRowHeight="19"/><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${lastColumn}${rows.length}"/></worksheet>`],
  ];

  let localOffset = 0;
  const localParts = [];
  const centralParts = [];
  for (const [path, contents] of xmlFiles) {
    const name = encoder.encode(path);
    const data = encoder.encode(contents);
    const checksum = crc32(data);
    const localHeader = joinBytes([u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0x21), u32(checksum), u32(data.length), u32(data.length), u16(name.length), u16(0), name]);
    localParts.push(localHeader, data);
    const centralHeader = joinBytes([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0x21), u32(checksum), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(localOffset), name]);
    centralParts.push(centralHeader);
    localOffset += localHeader.length + data.length;
  }
  const centralDirectory = joinBytes(centralParts);
  const endRecord = joinBytes([u32(0x06054b50), u16(0), u16(0), u16(xmlFiles.length), u16(xmlFiles.length), u32(centralDirectory.length), u32(localOffset), u16(0)]);
  return new Blob([...localParts, centralDirectory, endRecord], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function downloadMatchesExcel(companyName, matches) {
  const rows = [
    ['Company', 'Employee ID', 'Employee name', 'Employee email', 'Gift recipient', 'Scan status', 'Scanned at'],
    ...matches.map(match => [companyName, match.memberId, match.memberName, match.memberEmail, match.recipientName, 'Scanned', new Date(match.scannedAt).toLocaleString()]),
  ];
  const blob = makeXlsx(rows);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${companyName.replace(/[^a-z0-9-_]+/gi, '_')}_gift_assignments.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function Layout({ children }) {
  const location = useLocation();
  const homeActive = location.pathname === '/';
  const organizerActive = location.pathname.startsWith('/admin');
  return <div className="app-shell">
    <header className="topbar"><div className="topbar-inner">
      <Link className="brand app-brand" to="/"><span className="brand-mark">✦</span><span>Evergreen<small>SECRET SANTA</small></span></Link>
      <nav className="app-nav" aria-label="Main navigation"><Link className={homeActive ? 'active' : ''} to="/">Home</Link><Link className={organizerActive ? 'active' : ''} to="/admin">Companies</Link></nav>
      <span className="header-note"><i /> PRIVATE TEAM CELEBRATION</span>
    </div></header>
    <div className="app-content">{children}</div>
    <footer className="app-footer"><Link className="brand app-brand" to="/"><span className="brand-mark">✦</span><span>Evergreen<small>SECRET SANTA</small></span></Link><span className="footer-credit">© {new Date().getFullYear()} · Developed by <strong>Vikas Patel</strong></span><span className="footer-note">A LITTLE JOY GOES A LONG WAY</span></footer>
  </div>;
}

function useConfirmPopup() {
  const [dialog, setDialog] = useState(null);
  const resolver = useRef(null);
  const ask = useCallback(options => new Promise(resolve => { resolver.current = resolve; setDialog(options); }), []);
  const close = useCallback(answer => { resolver.current?.(answer); resolver.current = null; setDialog(null); }, []);
  const popup = dialog ? <div className="admin-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) close(false); }}>
    <section className="admin-edit-modal confirmation-popup" role="dialog" aria-modal="true" aria-labelledby="confirm-title">
      <span className="copied-link-icon confirmation-icon">?</span><span className="admin-kicker">PLEASE CONFIRM</span>
      <h2 id="confirm-title">{dialog.title}</h2><p>{dialog.message}</p>
      <div className="admin-modal-actions"><button className="admin-cancel-button" onClick={() => close(false)}>Cancel</button><button className="button button-primary" onClick={() => close(true)}>{dialog.confirmLabel || 'Confirm'}</button></div>
    </section>
  </div> : null;
  return { ask, popup };
}

function LoginForm({ onLogin, error, busy }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return <Layout><main className="admin-login-page"><form className="admin-login-card" onSubmit={event => onLogin(event, email, password)}>
    <span className="admin-kicker">✳ &nbsp; ORGANIZER ACCESS</span><h1>Welcome back,<br /><em>Santa.</em></h1>
    <p>Sign in to manage your companies and Secret Santa draws.</p>
    <label>Email address</label><input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} />
    <label>Password</label><input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} />
    {error && <div className="admin-alert">{error}</div>}<button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in to dashboard'}</button>
    <small>Your organizer dashboard is private.</small>
  </form></main></Layout>;
}

function AdminCompanies() {
  const confirmation = useConfirmPopup();
  const [token, setToken] = useState(sessionStorage.getItem('adminToken') || '');
  const [companies, setCompanies] = useState([]);
  const [companyName, setCompanyName] = useState('');
  const [companySize, setCompanySize] = useState(10);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const loadCompanies = useCallback(async () => {
    if (!token) return;
    try { const data = await api('admin/companies', { token }); setCompanies(data.companies); }
    catch (exception) { setError(exception.message); setToken(''); sessionStorage.removeItem('adminToken'); }
  }, [token]);
  useEffect(() => { loadCompanies(); }, [loadCompanies]);

  async function login(event, email, password) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const data = await api('login', { method: 'POST', data: { email, password } });
      sessionStorage.setItem('adminToken', data.token); setToken(data.token);
    } catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function createCompany(event) {
    event.preventDefault();
    if (!await confirmation.ask({ title: 'Create company?', message: `Create “${companyName.trim()}” with ${companySize} employees?`, confirmLabel: 'Create company' })) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api('admin/companies', { method: 'POST', token, data: { name: companyName, companySize: Number(companySize) } });
      setCompanyName(''); setNotice('Company created. Open its dashboard to add employees.'); await loadCompanies();
    } catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function deleteCompany(company) {
    if (!await confirmation.ask({ title: `Delete ${company.name}?`, message: 'This permanently removes its employees, links, scan status, and draw. This cannot be undone.', confirmLabel: 'Delete company' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`admin/companies?id=${encodeURIComponent(company.id)}`, { method: 'DELETE', token }); setNotice(`${company.name} deleted.`); await loadCompanies(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (!await confirmation.ask({ title: 'Change organizer password?', message: 'You will use the new password the next time you sign in.', confirmLabel: 'Change password' })) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api('admin/password', { method: 'POST', token, data: { currentPassword, newPassword } });
      setCurrentPassword(''); setNewPassword(''); setShowPasswordForm(false); setNotice('Organizer password changed.');
    } catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  if (!token) return <LoginForm onLogin={login} error={error} busy={busy} />;

  return <Layout><main className="admin-dashboard company-home">
    <div className="admin-welcome"><div><span className="admin-kicker">✳ &nbsp; ORGANIZER WORKSPACE</span><h1>Your <em>companies.</em></h1><p>Create a separate employee list and Secret Santa draw for every company.</p></div>
      <div className="company-home-actions"><button className="admin-signout" onClick={() => setShowPasswordForm(true)}>Change password</button><button className="admin-signout" onClick={async () => { if (await confirmation.ask({ title: 'Sign out?', message: 'You can sign back in with your organizer account.', confirmLabel: 'Sign out' })) { sessionStorage.removeItem('adminToken'); setToken(''); } }}>Sign out&nbsp; ↗</button></div>
    </div>
    {error && <div className="admin-alert admin-alert-inline">{error}<button aria-label="Dismiss" onClick={() => setError('')}>×</button></div>}
    {notice && <div className="admin-success" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}

    <section className="admin-card company-create-card">
      <div className="company-create-heading"><span className="company-create-icon">♧</span><div><span className="admin-kicker">NEW COMPANY WORKSPACE</span><h2>Create a company dashboard</h2><p>Give each company its own employee list, invitations, and Secret Santa draw.</p></div><span className="company-create-badge">PRIVATE WORKSPACE</span></div>
      <form className="company-create-form" onSubmit={createCompany}>
        <label>Company name<input required maxLength="80" placeholder="Company name" value={companyName} onChange={event => setCompanyName(event.target.value)} /></label>
        <label>Team size<div className="company-size-input"><input required type="number" min="2" max="500" value={companySize} onChange={event => setCompanySize(event.target.value)} /><span>employees</span></div></label>
        <button className="button button-primary" disabled={busy}>Create dashboard <span>→</span></button>
      </form>
      <div className="company-create-foot"><span>✦</span> You can update the employee list and headcount from that company’s dashboard.</div>
    </section>

    <div className="company-list-heading"><div><span className="admin-kicker">YOUR ORGANIZATIONS</span><h2>Company dashboards <small>{companies.length}</small></h2></div></div>
    {companies.length ? <section className="company-grid">{companies.map(company => <article className="admin-card company-tile" key={company.id}>
      <div className="company-tile-top"><span className="company-tile-mark">{company.name.trim().charAt(0).toUpperCase()}</span><span className={company.qrReady ? 'qr-state qr-state-ready' : 'qr-state'}>{company.qrReady ? 'DRAW ACTIVE' : 'SETUP'}</span></div>
      <h3>{company.name}</h3><p>{company.membersCount} of {company.companySize} employees added</p>
      <div className="company-tile-progress"><i style={{ width: `${Math.min(100, company.membersCount / company.companySize * 100)}%` }} /></div>
      <div className="company-tile-stats"><span>✳ &nbsp;{company.revealedCount} scanned</span><span>{company.companySize} people</span></div>
      <div className="company-tile-actions"><Link className="button button-primary" to={`/admin/company/${company.id}`}>Open dashboard&nbsp; →</Link><button className="company-delete" disabled={busy} onClick={() => deleteCompany(company)}>Delete company</button></div>
    </article>)}</section> : <section className="admin-card company-empty"><span>✳</span><h2>No companies yet</h2><p>Create your first company above. Add its employees and manage its draw from a dedicated dashboard.</p></section>}

    {showPasswordForm && <div className="admin-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowPasswordForm(false); }}><form className="admin-edit-modal" onSubmit={changePassword}>
      <button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setShowPasswordForm(false)}>×</button><span className="admin-kicker">ACCOUNT SECURITY</span><h2>Change password</h2><p>Choose a new password with at least 8 characters.</p>
      <label>Current password</label><input type="password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} />
      <label>New password</label><input type="password" minLength="8" required value={newPassword} onChange={event => setNewPassword(event.target.value)} />
      {error && <div className="admin-alert">{error}</div>}<div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setShowPasswordForm(false)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button></div>
    </form></div>}
    {confirmation.popup}
  </main></Layout>;
}

function CompanyDashboard() {
  const confirmation = useConfirmPopup();
  const { companyId } = useParams();
  const navigate = useNavigate();
  const [token] = useState(sessionStorage.getItem('adminToken') || '');
  const [company, setCompany] = useState(null);
  const [members, setMembers] = useState([]);
  const [qrToken, setQrToken] = useState('');
  const [companySize, setCompanySize] = useState(10);
  const [companyName, setCompanyName] = useState('');
  const [qrReady, setQrReady] = useState(false);
  const [name, setName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [showMatches, setShowMatches] = useState(false);
  const [revealedMatches, setRevealedMatches] = useState([]);
  const [showMatchesPassword, setShowMatchesPassword] = useState(false);
  const [matchesPassword, setMatchesPassword] = useState('');
  const [matchesError, setMatchesError] = useState('');
  const [matchesAction, setMatchesAction] = useState('view');
  const [showRename, setShowRename] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [copiedLink, setCopiedLink] = useState(null);
  const [copiedMemberId, setCopiedMemberId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api(`admin/members?companyId=${encodeURIComponent(companyId)}`, { token });
      setCompany(data.company); setCompanyName(data.company.name); setCompanySize(data.company.companySize);
      setQrReady(data.company.qrReady);
      setMembers(data.members); setQrToken(data.qrToken);
    } catch (exception) {
      setError(exception.message);
      if (exception.message === 'Admin login required.') { sessionStorage.removeItem('adminToken'); navigate('/admin'); }
    }
  }, [companyId, navigate, token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!token) return undefined; const timer = window.setInterval(load, 10000); return () => window.clearInterval(timer); }, [load, token]);

  async function addMember(event) {
    event.preventDefault();
    const qrWarning = qrReady && revealed === 0 ? ' This will deactivate the current QR; create a new one afterward.' : '';
    if (!await confirmation.ask({ title: 'Add employee?', message: `Add ${name.trim()} to ${companyName}?${qrWarning}`, confirmLabel: 'Add employee' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/members', { method: 'POST', token, data: { companyId, name, email: memberEmail } }); setName(''); setMemberEmail(''); setNotice('Employee added. Their personal link is ready.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveCompanySize(event) {
    event.preventDefault();
    if (!await confirmation.ask({ title: 'Save company headcount?', message: `Set ${companyName} headcount to ${companySize}? If nobody has scanned yet, the current QR will be deactivated.`, confirmLabel: 'Save count' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/settings', { method: 'POST', token, data: { companyId, companySize: Number(companySize) } }); setNotice('Company headcount saved.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function createQr() {
    if (!await confirmation.ask({ title: 'Create organizer QR?', message: `Create a shared QR for ${companyName}? This does not assign any gifts. Each match is made when that employee scans from their personal link.`, confirmLabel: 'Create QR' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/qr', { method: 'POST', token, data: { companyId } }); setShowMatches(false); setNotice('Organizer QR is ready. No gift matches have been revealed yet.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function deleteMember(member) {
    const qrWarning = qrReady && revealed === 0 ? ' The current organizer QR will also be deactivated.' : '';
    if (!await confirmation.ask({ title: `Delete ${member.name}?`, message: `This invalidates their personal link.${qrWarning}`, confirmLabel: 'Delete employee' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`admin/members?id=${encodeURIComponent(member.id)}&companyId=${encodeURIComponent(companyId)}`, { method: 'DELETE', token }); setNotice(`${member.name} deleted.`); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveEdit(event) {
    event.preventDefault(); if (!await confirmation.ask({ title: 'Save employee details?', message: `Save the updated details for ${editing.name}?`, confirmLabel: 'Save changes' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/members', { method: 'PATCH', token, data: { companyId, id: editing.id, name: editName, email: editEmail } }); setEditing(null); setNotice('Employee details updated.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveCompanyName(event) {
    event.preventDefault(); if (!await confirmation.ask({ title: 'Rename company?', message: `Change the company name to “${renameValue.trim()}”?`, confirmLabel: 'Save name' })) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/companies', { method: 'PATCH', token, data: { companyId, name: renameValue } }); setShowRename(false); setNotice('Company name updated.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function copyEmployeeLink(member) {
    const url = `${location.origin}/join/${companyId}/${member.id}/${member.link_token}`;
    try { await navigator.clipboard.writeText(url); }
    catch { window.prompt(`Copy ${member.name}'s personal link`, url); }
    setCopiedLink({ name: member.name, url });
    setCopiedMemberId(member.id);
    window.setTimeout(() => setCopiedMemberId(current => current === member.id ? '' : current), 2500);
  }

  async function downloadOrganizerQr() {
    try {
      const image = await QRCode.toDataURL(drawQr, { width: 1200, margin: 3, errorCorrectionLevel: 'H' });
      const anchor = document.createElement('a');
      anchor.href = image;
      anchor.download = `${companyName.replace(/[^a-z0-9-_]+/gi, '_')}_organizer_qr.png`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setNotice('Organizer QR downloaded as a PNG image.');
    } catch (exception) { setError(`Could not download the QR: ${exception.message}`); }
  }

  async function viewMatches(event) {
    event.preventDefault(); setBusy(true); setMatchesError('');
    try {
      const data = await api('admin/matches', { method: 'POST', token, data: { companyId, password: matchesPassword } });
      setRevealedMatches(data.matches); setShowMatches(true); setShowMatchesPassword(false); setMatchesPassword('');
      if (matchesAction === 'download') {
        downloadMatchesExcel(company.name, data.matches);
        setNotice(`${data.matches.length} revealed assignment${data.matches.length === 1 ? '' : 's'} downloaded as Excel.`);
      }
    } catch (exception) { setMatchesError(exception.message); }
    finally { setBusy(false); }
  }

  function hideMatches() { setShowMatches(false); setRevealedMatches([]); }

  if (!token) return <Navigate to="/admin" replace />;
  if (!company) return <Layout><main className="admin-dashboard"><p>{error || 'Loading company dashboard…'}</p><Link className="button button-primary" to="/admin">Back to companies</Link></main></Layout>;

  const revealed = members.filter(member => member.used).length;
  const drawLocked = revealed > 0;
  const drawQr = qrReady && qrToken ? `${location.origin}/draw?company=${encodeURIComponent(companyId)}&key=${encodeURIComponent(qrToken)}` : '';

  return <Layout><main className="admin-dashboard">
    <div className="admin-welcome"><div><Link className="back-admin" to="/admin">← &nbsp; All companies</Link><span className="admin-kicker">✳ &nbsp; COMPANY DASHBOARD</span><h1>{company.name}<em>.</em></h1><p>Manage this company’s employees, links, scans, and Secret Santa draw.</p></div>
      <div className="company-home-actions"><button className="admin-signout" onClick={() => { setRenameValue(company.name); setShowRename(true); }}>Edit company name</button></div>
    </div>
    {error && <div className="admin-alert admin-alert-inline" role="alert">{error}<button aria-label="Dismiss" onClick={() => setError('')}>×</button></div>}
    {notice && <div className="admin-success" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}

    <section className="admin-stat-grid">
      <article className="admin-stat"><span>EMPLOYEES ON LIST</span><strong>{members.length}<small> / {company.companySize}</small></strong><p>{Math.max(0, company.companySize - members.length)} spots to fill</p><i>♧</i></article>
      <article className="admin-stat"><span>PERSONAL LINKS</span><strong>{members.length}<small> / {company.companySize}</small></strong><p>One unique link per employee</p><i>↗</i></article>
      <article className="admin-stat admin-stat-green"><span>EMPLOYEES SCANNED</span><strong>{revealed}<small> / {members.length || company.companySize}</small></strong><p>Status refreshes automatically</p><i>✳</i></article>
    </section>

    <div className="admin-content-grid">
      <section className="admin-card guest-card">
        <div className="admin-card-heading"><div><span className="admin-kicker">{company.name.toUpperCase()}</span><h2>Employee list <small>{members.length}</small></h2></div><span className="guest-count">{members.length} OF {company.companySize}</span></div>
        <form className="headcount-form" onSubmit={saveCompanySize}><label htmlFor="company-size">Company headcount</label><div><input id="company-size" type="number" min="2" max="500" required value={companySize} disabled={revealed > 0} onChange={event => setCompanySize(event.target.value)} /><button className="headcount-save" disabled={busy || revealed > 0}>Save count</button></div><small>Total employees expected in this company’s draw.</small></form>
        <form className="guest-add-form" onSubmit={addMember}><input aria-label="Employee name" placeholder="Full name" required value={name} onChange={event => setName(event.target.value)} /><input aria-label="Employee email" placeholder="Email address" type="email" required value={memberEmail} onChange={event => setMemberEmail(event.target.value)} /><button className="button button-primary" disabled={busy || drawLocked || members.length >= company.companySize}>{drawLocked ? 'Draw has started' : '＋ Add employee'}</button></form>

        {members.length ? <div className="guest-table-wrap"><table className="guest-table"><thead><tr><th>EMPLOYEE</th><th>PERSONAL LINK</th><th>SCAN STATUS</th>{showMatches && <th>GIFT RECIPIENT</th>}<th>ACTIONS</th></tr></thead><tbody>
          {members.map(member => <tr key={member.id}><td><span className="guest-avatar">{member.name.trim().charAt(0).toUpperCase()}</span><span className="guest-identity"><b>{member.name}</b><small>{member.email} · {member.id}</small></span></td>
            <td><button className="guest-link-button" disabled={member.used} onClick={() => copyEmployeeLink(member)}>{member.used ? 'Expired' : copiedMemberId === member.id ? 'Copied ✓' : 'Copy link'} <span>{member.used ? '' : copiedMemberId === member.id ? '' : '↗'}</span></button></td>
            <td><span className={member.used ? 'guest-status guest-status-done' : 'guest-status'}><i />{member.used ? 'Scanned' : 'Waiting'}</span></td>
            {showMatches && <td>{revealedMatches.find(match => match.memberId === member.id) ? <span className="recipient-name">🎁 &nbsp;{revealedMatches.find(match => match.memberId === member.id).recipientName || '—'}</span> : <span className="match-waiting">Waiting for scan</span>}</td>}
            <td><div className="guest-actions"><button title="Edit employee" onClick={() => { setEditing(member); setEditName(member.name); setEditEmail(member.email); }}>Edit</button><button title="Delete employee" disabled={busy || revealed > 0} onClick={() => deleteMember(member)}>Delete</button></div></td>
          </tr>)}
        </tbody></table></div> : <div className="guest-empty"><span>✳</span><h3>Add your employees</h3><p>Each employee will get a unique link to open before scanning this company’s QR.</p></div>}
        {revealed > 0 && <div className="matches-control"><p>Verify with the organizer password to view or export assignments.</p><div><button className="button button-primary" onClick={() => { setMatchesAction('view'); setMatchesError(''); setShowMatchesPassword(true); }}>{showMatches ? 'Refresh revealed matches' : 'View revealed matches'}</button><button className="matches-export-button" onClick={() => { setMatchesAction('download'); setMatchesError(''); setShowMatchesPassword(true); }}>Download Excel&nbsp; ↓</button>{showMatches && <button className="matches-hide-button" onClick={hideMatches}>Hide</button>}</div></div>}
        {revealed > 0 && <div className="scan-lock-note">The draw has started, so employees can’t be removed without changing matches. Delete this company to remove the whole draw.</div>}
        <div className="guest-card-foot"><span>✦ &nbsp; {members.length} of {company.companySize} employees added</span><div className="guest-progress"><i style={{ width: `${Math.min(100, members.length / company.companySize * 100)}%` }} /></div></div>
      </section>

      <aside className="admin-side-column">
        <section className="draw-feature-card"><span className="admin-kicker">✳ &nbsp; SECRET SANTA DRAW</span><h2>Make the<br /><em>matches.</em></h2><p>The QR creates no assignments by itself. A private random match is made when each employee scans.</p>
          <div className="draw-feature-meta"><span>{qrReady ? (revealed ? `${revealed} EMPLOYEE SCANS` : 'QR READY · WAITING FOR SCANS') : `${members.length} OF ${company.companySize} EMPLOYEES`}</span><span>{qrReady ? '✦' : '◌'}</span></div>
          {!qrReady ? <button className="button button-primary" disabled={busy || members.length !== company.companySize} onClick={createQr}>{busy ? 'Creating QR…' : members.length === company.companySize ? 'Create organizer QR' : `Add ${company.companySize - members.length} more employees`}</button>
            : <p className="draw-complete-note">Show this shared QR to employees. Their names and scan status will appear in the list as they reveal their match.</p>}
        </section>
        <section className="admin-card organizer-qr-card"><div className="admin-card-heading"><div><span className="admin-kicker">ORGANIZER ONLY</span><h2>Shared QR</h2></div><span className={qrReady ? 'qr-state qr-state-ready' : 'qr-state'}>{qrReady ? 'ACTIVE' : 'WAITING'}</span></div>
          {drawQr ? <div className="qr-hidden-state"><span className="qr-hidden-icon">▦</span><p>QR stays hidden while you manage the employee list. Open it when you are ready for employees to scan.</p><div className="qr-hidden-actions"><button className="button button-primary" onClick={() => setShowQrModal(true)}>Show organizer QR&nbsp; ↗</button><button className="button qr-download-button" onClick={downloadOrganizerQr}>Download QR (PNG)&nbsp; ↓</button></div></div>
            : <div className="qr-waiting"><span>▦</span><p>Fill this company’s employee list and create the QR when ready.</p></div>}
        </section>
        <div className="admin-reassurance"><span>🔒</span><p>Each employee can reveal once. Their private link expires after their scan.</p></div>
      </aside>
    </div>

    {editing && <div className="admin-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setEditing(null); }}><form className="admin-edit-modal" onSubmit={saveEdit}>
      <button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setEditing(null)}>×</button><span className="admin-kicker">EMPLOYEE DETAILS</span><h2>Edit employee</h2><p>Update the details for {editing.id}.</p>
      <label>Full name</label><input required value={editName} onChange={event => setEditName(event.target.value)} /><label>Email address</label><input required type="email" value={editEmail} onChange={event => setEditEmail(event.target.value)} />
      {error && <div className="admin-alert">{error}</div>}<div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setEditing(null)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
    </form></div>}

    {showRename && <div className="admin-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowRename(false); }}><form className="admin-edit-modal" onSubmit={saveCompanyName}>
      <button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setShowRename(false)}>×</button><span className="admin-kicker">COMPANY DETAILS</span><h2>Rename company</h2><label>Company name</label><input required maxLength="80" value={renameValue} onChange={event => setRenameValue(event.target.value)} />
      {error && <div className="admin-alert">{error}</div>}<div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setShowRename(false)}>Cancel</button><button className="button button-primary" disabled={busy}>Save name</button></div>
    </form></div>}
    {showQrModal && drawQr && <div className="qr-presentation-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setShowQrModal(false); }}><section className="qr-presentation" role="dialog" aria-modal="true" aria-labelledby="qr-presentation-title">
      <button className="qr-presentation-close" aria-label="Close organizer QR" onClick={() => setShowQrModal(false)}>×</button><span className="admin-kicker">{company.name.toUpperCase()} · SECRET SANTA</span><h2 id="qr-presentation-title">Scan to reveal your<br /><em>gift recipient.</em></h2>
      <div className="qr-presentation-code"><QRCodeImage value={drawQr} /><span>ORGANIZER QR</span></div><p>Employees open their own personal link, then scan this QR with their phone’s back camera.</p><button className="button qr-download-button" onClick={downloadOrganizerQr}>Download QR (PNG)&nbsp; ↓</button>
      <small>Only matches revealed by a scan appear in the organizer dashboard.</small>
    </section></div>}
    {showMatchesPassword && <div className="admin-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setShowMatchesPassword(false); }}><form className="admin-edit-modal" onSubmit={viewMatches}>
      <button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setShowMatchesPassword(false)}>×</button><span className="admin-kicker">PRIVATE GIFT MATCHES</span><h2>Organizer verification</h2><p>{matchesAction === 'download' ? 'Enter the organizer password to download the revealed assignments as an Excel file.' : 'Enter the organizer password to view who each scanned employee was assigned to.'}</p>
      <label>Organizer password</label><input type="password" autoComplete="current-password" required value={matchesPassword} onChange={event => setMatchesPassword(event.target.value)} />
      {matchesError && <div className="admin-alert">{matchesError}</div>}<div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setShowMatchesPassword(false)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? 'Checking…' : matchesAction === 'download' ? 'Verify and download' : 'Verify and view'}</button></div>
    </form></div>}
    {confirmation.popup}

    {copiedLink && <div className="admin-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setCopiedLink(null); }}><section className="admin-edit-modal copied-link-popup" role="dialog" aria-modal="true" aria-labelledby="copied-link-title">
      <button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setCopiedLink(null)}>×</button><span className="copied-link-icon">✓</span><span className="admin-kicker">PERSONAL INVITATION</span><h2 id="copied-link-title">Link copied!</h2><p>{copiedLink.name}'s unique Secret Santa link is ready to share.</p>
      <div className="copied-url-box">{copiedLink.url}</div><div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setCopiedLink(null)}>Done</button><button type="button" className="button button-primary" onClick={async () => { try { await navigator.clipboard.writeText(copiedLink.url); } catch { window.prompt(`Copy ${copiedLink.name}'s personal link`, copiedLink.url); } }}>Copy again</button></div>
    </section></div>}
  </main></Layout>;
}

function QRCodeImage({ value }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(value, { width: 420, margin: 2 }).then(setSrc); }, [value]);
  return src ? <img width="190" height="190" src={src} alt="Secret Santa organizer QR" /> : null;
}

function ScanLink() {
  const { companyId: routeCompanyId, id, token } = useParams();
  const [member, setMember] = useState(null);
  const [resolvedCompanyId, setResolvedCompanyId] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [scanner, setScanner] = useState(false);
  const [cameraError, setCameraError] = useState('');
  useEffect(() => {
    const linkPath = routeCompanyId ? `link/${encodeURIComponent(routeCompanyId)}/${encodeURIComponent(token)}` : `link/${encodeURIComponent(token)}`;
    api(linkPath).then(data => { if (data.id !== id) throw Error('This link does not match this employee.'); setResolvedCompanyId(data.companyId); setMember(data); setScanner(true); }).catch(exception => setError(exception.message));
  }, [routeCompanyId, id, token]);
  const onDecoded = useCallback(async text => {
    setScanner(false);
    setCameraError('');
    try {
      const url = new URL(text);
      const qrCompanyId = url.searchParams.get('company');
      const legacySharedQr = !qrCompanyId && resolvedCompanyId === 'CO001';
      if (url.pathname !== '/draw' || (qrCompanyId !== resolvedCompanyId && !legacySharedQr) || !url.searchParams.get('key')) throw Error('Scan the current organizer QR for your company.');
      const data = await api('reveal', { method: 'POST', data: { companyId: resolvedCompanyId, linkToken: token, qrToken: url.searchParams.get('key') } });
      setResult(data);
    } catch (exception) { setError(exception.message); }
  }, [resolvedCompanyId, token]);
  useEffect(() => {
    if (!scanner) return undefined;
    const scannerId = `qr-${id}`;
    let cancelled = false;
    let handled = false;
    const instance = new Html5Qrcode(scannerId, { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE] });
    setCameraError('');
    const startPromise = instance.start(
      { facingMode: { exact: 'environment' } },
      { fps: 10, qrbox: { width: 230, height: 230 }, aspectRatio: 1 },
      decodedText => {
        if (handled) return;
        handled = true;
        instance.stop().catch(() => {}).finally(() => { instance.clear(); onDecoded(decodedText); });
      },
      () => {},
    ).catch(() => {
      if (!cancelled) setCameraError('Could not open the phone’s back camera. Allow camera access and use a phone with a rear camera.');
    });
    return () => {
      cancelled = true;
      if (handled) return;
      startPromise.then(async () => {
        if (instance.isScanning) await instance.stop();
        try { instance.clear(); } catch { /* the scanner may not have initialized */ }
      }).catch(() => {});
    };
  }, [scanner, onDecoded, id]);

  function retryCamera() {
    setCameraError('');
    setScanner(false);
    window.setTimeout(() => setScanner(true), 120);
  }
  return <Layout><main className="member-page"><div className="member-card"><div className="member-topline"><span>EVERGREEN SECRET SANTA</span><span>DECEMBER 25</span></div>
    {error && !member ? <div className="invalid-state"><h1>Link unavailable</h1><p>{error}</p></div> : !member ? <div className="loading-state"><h2>Checking personal link…</h2></div>
      : result ? <><div className="member-greeting"><span className="eyebrow">YOUR SECRET SANTA MATCH</span><h1>{result.memberName}</h1></div><div className="reveal-card is-revealed"><div className="reveal-gift">🎁</div><p>You are giving a gift to…</p><h2>{result.recipientName}</h2><p>Your personal link is now expired.</p></div></>
        : error ? <div className="invalid-state"><h1>Could not reveal your match</h1><p>{error}</p><button className="button button-primary wide" onClick={() => { setError(''); retryCamera(); }}>Scan again</button></div>
          : <><div className="member-greeting"><span className="eyebrow">WELCOME, {member.name.toUpperCase()}</span><h1>Scan the<br /><em>organizer QR</em></h1><p>Open the back camera and scan your company’s shared QR.</p></div>
            {scanner ? <section className="rear-camera-panel"><div className="rear-camera-heading"><span>BACK CAMERA</span><span className="rear-camera-live"><i /> READY TO SCAN</span></div>
              {cameraError ? <div className="camera-error-panel"><span>▣</span><h2>Back camera unavailable</h2><p>{cameraError}</p><button className="button button-primary" onClick={retryCamera}>Try camera again</button></div>
                : <><div className="rear-camera-view"><div id={`qr-${id}`} /><div className="camera-frame"><i /><i /><i /><i /></div><span className="camera-view-label">FIT QR INSIDE THE FRAME</span></div><p className="camera-instruction">Keep the organizer QR centered and steady. Your match appears as soon as it scans.</p><div className="rear-camera-tag">◉ &nbsp; REAR CAMERA ONLY</div></>}
            </section> : <button className="button button-primary wide" onClick={() => { setError(''); setScanner(true); }}>Open back camera</button>}</>}
  </div></main></Layout>;
}

function DrawRoute() {
  return <Layout><main className="member-page"><div className="member-card"><h1>Open your personal employee link</h1><p>The organizer QR works after opening your own personal link.</p></div></main></Layout>;
}

function Home() {
  const snowflakes = Array.from({ length: 18 }, (_, index) => index);
  return <Layout>
    <main className="home-main">
      <section className="home-page">
        <div className="snow-layer" aria-hidden="true">{snowflakes.map(index => <i key={index} style={{ left: `${index * 100 / snowflakes.length}%`, animationDuration: `${7 + index * 0.3}s`, animationDelay: `${index * -0.6}s` }} />)}</div>
        <div className="hero-copy">
          <span className="eyebrow"><i className="eyebrow-line" /> THE SEASON OF GIVING</span>
          <h1>Make a little<br /><em>Christmas magic.</em></h1>
          <p className="hero-sub">Bring your team together with a thoughtful Secret Santa. Every employee gets a private link, one surprise match, and a little joy to share.</p>
          <div className="hero-actions"><Link className="button button-primary" to="/admin">Open organizer dashboard <span>↗</span></Link><a className="button button-quiet" href="#how-it-works">How it works <span>↓</span></a></div>
          <div className="hero-foot"><span className="hero-foot-star">✳</span><span>Private employee links</span><i /> <span>One reveal per person</span></div>
        </div>
        <div className="hero-art" aria-label="Illustration of a decorated Christmas tree and gifts">
          <div className="art-glow" />
          <div className="arch">
            <div className="tree-main" aria-hidden="true"><span className="star">✦</span><i className="tree-layer layer-one" /><i className="tree-layer layer-two" /><i className="tree-layer layer-three" /><i className="trunk" /><i className="tree-back">✳</i></div>
            <div className="present present-one"><span /><i /></div><div className="present present-two"><span /><i /></div><div className="present present-three"><span /><i /></div>
            <div className="ornament ornament-one">✦</div><div className="ornament ornament-two">✧</div><div className="ornament ornament-three">✦</div>
            <div className="floating-note"><b>✳</b><span>A little joy,<br />just for you.</span></div>
          </div>
          <p className="art-caption">a little joy goes a long way</p>
        </div>
        <a className="scroll-hint" href="#how-it-works"><span /> THREE SIMPLE STEPS <span /></a>
      </section>

      <section className="steps-section" id="how-it-works">
        <div className="section-heading"><span className="eyebrow">A THOUGHTFUL WAY TO CELEBRATE</span><h2>Secret Santa, made <em>simple.</em></h2><p>From the first invite to the happy reveal, everything stays easy and private.</p></div>
        <div className="steps-grid">
          <article><span className="step-no">01</span><div className="step-icon">✉</div><h3>Set up your company</h3><p>Create a company dashboard, add your team, and share each employee’s personal link.</p></article>
          <article><span className="step-no">02</span><div className="step-icon">▦</div><h3>Show the shared QR</h3><p>Your team opens their own link and scans the organizer’s QR with a phone camera.</p></article>
          <article><span className="step-no">03</span><div className="step-icon">🎁</div><h3>Reveal one surprise</h3><p>Each person discovers their gift recipient once. Their match stays private until they scan.</p></article>
        </div>
        <div className="event-strip"><div className="event-icon">✦</div><div><strong>Make room for <span>small moments of joy.</span></strong><small>One team. One thoughtful surprise. A brighter holiday.</small></div><Link className="text-link" to="/admin">Get started <span>↗</span></Link></div>
      </section>

      <section className="home-last-call"><span>✳</span><h2>Ready to make someone’s day?</h2><p>Set up your company and let the surprises begin.</p><Link className="button button-primary" to="/admin">Create your Secret Santa event <span>↗</span></Link></section>
    </main>
  </Layout>;
}

export default function JsonApp() {
  return <Routes><Route path="/" element={<Home />} /><Route path="/admin" element={<AdminCompanies />} />
    <Route path="/admin/company/:companyId" element={<CompanyDashboard />} />
    <Route path="/join/:companyId/:id/:token" element={<ScanLink />} /><Route path="/join/:id/:token" element={<ScanLink />} />
    <Route path="/draw" element={<DrawRoute />} /><Route path="*" element={<Home />} /></Routes>;
}
