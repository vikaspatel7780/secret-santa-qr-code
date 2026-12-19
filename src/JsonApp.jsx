import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { Html5QrcodeScanner } from 'html5-qrcode';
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

function Layout({ children }) {
  return <><header className="topbar"><Link className="brand" to="/">🎄 Evergreen Secret Santa</Link><nav><Link to="/admin">Organizer</Link></nav></header>{children}</>;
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
    if (!window.confirm(`Create company “${companyName.trim()}” with ${companySize} employees?`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api('admin/companies', { method: 'POST', token, data: { name: companyName, companySize: Number(companySize) } });
      setCompanyName(''); setNotice('Company created. Open its dashboard to add employees.'); await loadCompanies();
    } catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function deleteCompany(company) {
    if (!window.confirm(`Permanently delete ${company.name}, its employees, links, scan status, and draw? This cannot be undone.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`admin/companies?id=${encodeURIComponent(company.id)}`, { method: 'DELETE', token }); setNotice(`${company.name} deleted.`); await loadCompanies(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function changePassword(event) {
    event.preventDefault();
    if (!window.confirm('Change the organizer password now? You will use the new password the next time you sign in.')) return;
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
      <div className="company-home-actions"><button className="admin-signout" onClick={() => setShowPasswordForm(true)}>Change password</button><button className="admin-signout" onClick={() => { if (window.confirm('Sign out of the organizer dashboard?')) { sessionStorage.removeItem('adminToken'); setToken(''); } }}>Sign out&nbsp; ↗</button></div>
    </div>
    {error && <div className="admin-alert admin-alert-inline">{error}<button aria-label="Dismiss" onClick={() => setError('')}>×</button></div>}
    {notice && <div className="admin-success" role="status">{notice}<button aria-label="Dismiss" onClick={() => setNotice('')}>×</button></div>}

    <section className="admin-card company-create-card"><div><span className="admin-kicker">NEW GATHERING</span><h2>Add a company</h2><p>Company data stays in its own dashboard.</p></div>
      <form className="company-create-form" onSubmit={createCompany}><label>Company name<input required maxLength="80" placeholder="For example, Evergreen Ltd." value={companyName} onChange={event => setCompanyName(event.target.value)} /></label><label>Employee count<input required type="number" min="2" max="500" value={companySize} onChange={event => setCompanySize(event.target.value)} /></label><button className="button button-primary" disabled={busy}>＋ Create company</button></form>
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
  </main></Layout>;
}

function CompanyDashboard() {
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
  const [showRename, setShowRename] = useState(false);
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
    if (!window.confirm(`Add ${name.trim()} to ${companyName}?${qrWarning}`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/members', { method: 'POST', token, data: { companyId, name, email: memberEmail } }); setName(''); setMemberEmail(''); setNotice('Employee added. Their personal link is ready.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveCompanySize(event) {
    event.preventDefault();
    if (!window.confirm(`Set ${companyName} headcount to ${companySize}? If the QR has not been scanned yet, it will need to be created again.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/settings', { method: 'POST', token, data: { companyId, companySize: Number(companySize) } }); setNotice('Company headcount saved.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function createQr() {
    if (!window.confirm(`Create a shared Secret Santa QR for ${companyName}? Gift matches will be assigned only when employees scan it from their personal links.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/qr', { method: 'POST', token, data: { companyId } }); setShowMatches(false); setNotice('Organizer QR is ready. No gift matches have been revealed yet.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function deleteMember(member) {
    const qrWarning = qrReady && revealed === 0 ? ' The current organizer QR will also be deactivated.' : '';
    if (!window.confirm(`Delete ${member.name} and invalidate their personal link?${qrWarning}`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api(`admin/members?id=${encodeURIComponent(member.id)}&companyId=${encodeURIComponent(companyId)}`, { method: 'DELETE', token }); setNotice(`${member.name} deleted.`); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveEdit(event) {
    event.preventDefault(); if (!window.confirm(`Save the updated details for ${editing.name}?`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await api('admin/members', { method: 'PATCH', token, data: { companyId, id: editing.id, name: editName, email: editEmail } }); setEditing(null); setNotice('Employee details updated.'); await load(); }
    catch (exception) { setError(exception.message); }
    finally { setBusy(false); }
  }

  async function saveCompanyName(event) {
    event.preventDefault(); if (!window.confirm(`Rename this company to “${renameValue.trim()}”?`)) return;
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
            {showMatches && <td>{member.used ? <span className="recipient-name">🎁 &nbsp;{member.recipient_name || '—'}</span> : <span className="match-waiting">Waiting for scan</span>}</td>}
            <td><div className="guest-actions"><button title="Edit employee" onClick={() => { setEditing(member); setEditName(member.name); setEditEmail(member.email); }}>Edit</button><button title="Delete employee" disabled={busy || revealed > 0} onClick={() => deleteMember(member)}>Delete</button></div></td>
          </tr>)}
        </tbody></table></div> : <div className="guest-empty"><span>✳</span><h3>Add your employees</h3><p>Each employee will get a unique link to open before scanning this company’s QR.</p></div>}
        {revealed > 0 && <div className="matches-control"><p>Pairings are shown only after that employee scans.</p><button className="button button-primary" onClick={() => setShowMatches(value => !value)}>{showMatches ? 'Hide revealed matches' : 'View revealed matches'}</button></div>}
        {revealed > 0 && <div className="scan-lock-note">The draw has started, so employees can’t be removed without changing matches. Delete this company to remove the whole draw.</div>}
        <div className="guest-card-foot"><span>✦ &nbsp; {members.length} of {company.companySize} employees added</span><div className="guest-progress"><i style={{ width: `${Math.min(100, members.length / company.companySize * 100)}%` }} /></div></div>
      </section>

      <aside className="admin-side-column">
        <section className="draw-feature-card"><span className="admin-kicker">✳ &nbsp; SECRET SANTA DRAW</span><h2>Make the<br /><em>matches.</em></h2><p>The QR creates no assignments by itself. A private random match is made when each employee scans.</p>
          <div className="draw-feature-meta"><span>{qrReady ? (revealed ? `${revealed} EMPLOYEE SCANS` : 'QR READY · WAITING FOR SCANS') : `${members.length} OF ${company.companySize} EMPLOYEES`}</span><span>{qrReady ? '✦' : '◌'}</span></div>
          {!qrReady ? <button className="button button-primary" disabled={busy || members.length !== company.companySize} onClick={createQr}>{busy ? 'Creating QR…' : members.length === company.companySize ? 'Create organizer QR' : `Add ${company.companySize - members.length} more employees`}</button>
            : <p className="draw-complete-note">Show this shared QR to employees. Their names and scan status will appear in the list as they reveal their match.</p>}
        </section>
        <section className="admin-card organizer-qr-card"><div className="admin-card-heading"><div><span className="admin-kicker">SHARED BY ORGANIZER</span><h2>Organizer QR</h2></div><span className={qrReady ? 'qr-state qr-state-ready' : 'qr-state'}>{qrReady ? 'ACTIVE' : 'WAITING'}</span></div>
          {drawQr ? <><div className="admin-qr-frame"><QRCodeImage value={drawQr} /><span>SCAN TO DRAW</span></div><p>Employees open their own company link first, then scan this QR.</p></> : <div className="qr-waiting"><span>▦</span><p>Fill this company’s employee list and create the QR when ready.</p></div>}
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
  useEffect(() => {
    const linkPath = routeCompanyId ? `link/${encodeURIComponent(routeCompanyId)}/${encodeURIComponent(token)}` : `link/${encodeURIComponent(token)}`;
    api(linkPath).then(data => { if (data.id !== id) throw Error('This link does not match this employee.'); setResolvedCompanyId(data.companyId); setMember(data); setScanner(true); }).catch(exception => setError(exception.message));
  }, [routeCompanyId, id, token]);
  const onDecoded = useCallback(async text => {
    setScanner(false);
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
    const instance = new Html5QrcodeScanner(scannerId, { fps: 10, qrbox: { width: 230, height: 230 } }, false);
    instance.render(onDecoded, () => {});
    return () => { instance.clear().catch(() => {}); };
  }, [scanner, onDecoded, id]);
  return <Layout><main className="member-page"><div className="member-card"><div className="member-topline"><span>EVERGREEN SECRET SANTA</span><span>DECEMBER 25</span></div>
    {error && !member ? <div className="invalid-state"><h1>Link unavailable</h1><p>{error}</p></div> : !member ? <div className="loading-state"><h2>Checking personal link…</h2></div>
      : result ? <><div className="member-greeting"><span className="eyebrow">YOUR SECRET SANTA MATCH</span><h1>{result.memberName}</h1></div><div className="reveal-card is-revealed"><div className="reveal-gift">🎁</div><p>You are giving a gift to…</p><h2>{result.recipientName}</h2><p>Your personal link is now expired.</p></div></>
        : error ? <div className="invalid-state"><h1>Could not reveal your match</h1><p>{error}</p><button className="button button-primary wide" onClick={() => { setError(''); setScanner(true); }}>Scan again</button></div>
          : <><div className="member-greeting"><span className="eyebrow">WELCOME, {member.name.toUpperCase()}</span><h1>Scan the<br /><em>organizer QR</em></h1><p>Your camera opens automatically. Scan once to reveal your gift recipient.</p></div>{scanner ? <div className="scanner-modal"><div id={`qr-${id}`} /></div> : <button className="button button-primary wide" onClick={() => { setError(''); setScanner(true); }}>Open camera</button>}</>}
  </div></main></Layout>;
}

function DrawRoute() {
  return <Layout><main className="member-page"><div className="member-card"><h1>Open your personal employee link</h1><p>The organizer QR works after opening your own personal link.</p></div></main></Layout>;
}

function Home() {
  return <Layout><main className="scan-page"><section className="panel setup-panel"><h1>Secret Santa</h1><p>Open your employee link to scan the organizer QR and reveal your match.</p><Link className="button button-primary" to="/admin">Organizer login</Link></section></main></Layout>;
}

export default function JsonApp() {
  return <Routes><Route path="/" element={<Home />} /><Route path="/admin" element={<AdminCompanies />} />
    <Route path="/admin/company/:companyId" element={<CompanyDashboard />} />
    <Route path="/join/:companyId/:id/:token" element={<ScanLink />} /><Route path="/join/:id/:token" element={<ScanLink />} />
    <Route path="/draw" element={<DrawRoute />} /><Route path="*" element={<Home />} /></Routes>;
}
