import { useCallback, useEffect, useState } from 'react';
import { Link, Route, Routes, useParams } from 'react-router-dom';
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

function Home() {
  return <Layout><main className="scan-page"><section className="panel setup-panel"><h1>Secret Santa</h1><p>Open your personal link from the organizer. Scan their QR to reveal your recipient.</p><Link className="button button-primary" to="/admin">Organizer login</Link></section></main></Layout>;
}

function Admin() {
  const [token, setToken] = useState(sessionStorage.getItem('adminToken') || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [members, setMembers] = useState([]);
  const [qrToken, setQrToken] = useState('');
  const [companySize, setCompanySize] = useState(10);
  const [qrReady, setQrReady] = useState(false);
  const [assignmentsGenerated, setAssignmentsGenerated] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [editing, setEditing] = useState(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [showMatches, setShowMatches] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const data = await api('admin/members', { token });
      setMembers(data.members);
      setQrToken(data.qrToken);
      setCompanySize(data.companySize || 10);
      setQrReady(data.qrReady);
      setAssignmentsGenerated(data.assignmentsGenerated);
    } catch (e) {
      setError(e.message);
      setToken('');
      sessionStorage.removeItem('adminToken');
    }
  }, [token]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!token) return undefined;
    const timer = window.setInterval(load, 10000);
    return () => window.clearInterval(timer);
  }, [load, token]);

  async function login(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api('login', { method: 'POST', data: { email, password } });
      sessionStorage.setItem('adminToken', result.token);
      setToken(result.token);
      setError('');
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function addMember(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('admin/members', { method: 'POST', token, data: { name, email: memberEmail } });
      setName('');
      setMemberEmail('');
      setError('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function saveCompanySize(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('admin/settings', { method: 'POST', token, data: { companySize: Number(companySize) } });
      setError('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function createQr() {
    setBusy(true);
    try {
      await api('admin/qr', { method: 'POST', token });
      setShowMatches(false);
      setError('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function saveEdit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await api('admin/members', { method: 'PATCH', token, data: { id: editing.id, name: editName, email: editEmail } });
      setEditing(null);
      setError('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function deleteMember(member) {
    if (!window.confirm(`Remove ${member.name} from the guest list?`)) return;
    setBusy(true);
    try {
      await api(`admin/members?id=${encodeURIComponent(member.id)}`, { method: 'DELETE', token });
      setError('');
      await load();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function copyEmployeeLink(member) {
    const url = `${location.origin}/join/${member.id}/${member.link_token}`;
    try {
      await navigator.clipboard.writeText(url);
      setError(`${member.name}'s personal link copied.`);
    } catch {
      window.prompt(`Copy ${member.name}'s personal link`, url);
    }
  }

  if (!token) return <Layout><main className="admin-login-page"><form className="admin-login-card" onSubmit={login}>
    <span className="admin-kicker">✳ &nbsp; ORGANIZER ACCESS</span><h1>Welcome back,<br /><em>Santa.</em></h1>
    <p>Sign in to manage your guest list and the Secret Santa draw.</p>
    <label>Email address</label><input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
    <label>Password</label><input type="password" autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)} />
    {error && <div className="admin-alert">{error}</div>}<button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in to dashboard'}</button>
    <small>Your organizer dashboard is private.</small>
  </form></main></Layout>;

  const revealed = members.filter(member => member.used).length;
  const drawLocked = qrReady || assignmentsGenerated;
  const drawQr = qrReady && qrToken ? `${location.origin}/draw?key=${qrToken}` : '';

  return <Layout><main className="admin-dashboard">
    <div className="admin-welcome">
      <div><span className="admin-kicker">✳ &nbsp; YOUR SECRET SANTA EVENT</span><h1>Make some <em>magic.</em></h1><p>Everything you need to get your gift exchange ready.</p></div>
      <button className="admin-signout" onClick={() => { sessionStorage.removeItem('adminToken'); setToken(''); }}>Sign out&nbsp; ↗</button>
    </div>

    {error && <div className="admin-alert admin-alert-inline" role="status">{error}<button aria-label="Dismiss message" onClick={() => setError('')}>×</button></div>}

    <section className="admin-stat-grid" aria-label="Event progress">
      <article className="admin-stat"><span>ON THE LIST</span><strong>{members.length}<small> / {companySize}</small></strong><p>{Math.max(0, companySize - members.length)} {companySize - members.length === 1 ? 'spot' : 'spots'} left to fill</p><i>♧</i></article>
      <article className="admin-stat"><span>INVITATIONS READY</span><strong>{members.length}<small> / {companySize}</small></strong><p>One personal link for each guest</p><i>↗</i></article>
      <article className="admin-stat admin-stat-green"><span>GIFTS REVEALED</span><strong>{revealed}<small> / {members.length || companySize}</small></strong><p>{revealed ? 'Employees who scanned their personal link' : 'Reveals begin when the first guest scans'}</p><i>✳</i></article>
    </section>

    <div className="admin-content-grid">
      <section className="admin-card guest-card">
        <div className="admin-card-heading"><div><span className="admin-kicker">YOUR GATHERING</span><h2>The guest list <small>{members.length}</small></h2></div><span className="guest-count">{members.length} OF {companySize}</span></div>
        <form className="headcount-form" onSubmit={saveCompanySize}><label htmlFor="company-size">Company headcount</label><div><input id="company-size" type="number" min="2" max="500" required value={companySize} disabled={revealed > 0} onChange={e => setCompanySize(e.target.value)} /><button className="headcount-save" disabled={busy || revealed > 0}>Save count</button></div><small>Set the total number of employees joining this draw.</small></form>
        <form className="guest-add-form" onSubmit={addMember}>
          <input aria-label="Guest full name" placeholder="Full name" required value={name} onChange={e => setName(e.target.value)} />
          <input aria-label="Guest email address" placeholder="Email address" type="email" required value={memberEmail} onChange={e => setMemberEmail(e.target.value)} />
          <button className="button button-primary" disabled={busy || drawLocked || members.length >= companySize}>{drawLocked ? 'QR is active' : '＋ Add guest'}</button>
        </form>
        {members.length ? <div className="guest-table-wrap"><table className="guest-table"><thead><tr><th>GUEST</th><th>PERSONAL LINK</th><th>SCAN STATUS</th>{showMatches && <th>GIFT RECIPIENT</th>}<th>ACTIONS</th></tr></thead><tbody>
          {members.map(member => <tr key={member.id}>
            <td><span className="guest-avatar">{member.name.trim().charAt(0).toUpperCase()}</span><span className="guest-identity"><b>{member.name}</b><small>{member.email} · {member.id}</small></span></td>
            <td><button className="guest-link-button" disabled={member.used} onClick={() => copyEmployeeLink(member)}>{member.used ? 'Expired' : 'Copy link'} <span>↗</span></button></td>
            <td><span className={member.used ? 'guest-status guest-status-done' : 'guest-status'}><i />{member.used ? 'Scanned' : 'Waiting'}</span></td>
            {showMatches && <td>{member.used ? <span className="recipient-name">🎁 &nbsp;{member.recipient_name || '—'}</span> : <span className="match-waiting">Waiting for scan</span>}</td>}
            <td><div className="guest-actions"><button aria-label={`Edit ${member.name}`} title="Edit guest" onClick={() => { setEditing(member); setEditName(member.name); setEditEmail(member.email); }}>Edit</button><button aria-label={`Delete ${member.name}`} title="Remove guest" disabled={busy || drawLocked} onClick={() => deleteMember(member)}>Delete</button></div></td>
          </tr>)}
        </tbody></table></div> : <div className="guest-empty"><span>✳</span><h3>Your list starts here</h3><p>Add your first guest above. Their private Secret Santa link will be created automatically.</p></div>}
        <div className="guest-card-foot"><span>✦ &nbsp; {members.length} of {companySize} employees added</span><div className="guest-progress"><i style={{ width: `${Math.min(100, members.length / companySize * 100)}%` }} /></div></div>
      </section>

      <aside className="admin-side-column">
        <section className="draw-feature-card"><span className="admin-kicker">✳ &nbsp; THE MOST WONDERFUL PART</span><h2>Make the<br /><em>matches.</em></h2><p>Every guest gets one name to make their Christmas a little brighter.</p>
          <div className="draw-feature-meta"><span>{qrReady ? (revealed ? `${revealed} EMPLOYEE SCANS` : 'QR READY · WAITING FOR SCANS') : `${members.length} OF ${companySize} EMPLOYEES`}</span><span>{qrReady ? '✦' : '◌'}</span></div>
          {!qrReady ? <button className="button button-primary" disabled={busy || members.length !== companySize} onClick={createQr}>{busy ? 'Creating QR…' : members.length === companySize ? 'Create organizer QR' : `Add ${companySize - members.length} more employees`}</button>
            : <><p className="draw-complete-note">Creating this QR does not assign anyone. Each employee gets a random match only when they scan it from their personal link.</p>{revealed > 0 && <button className="button button-primary" onClick={() => setShowMatches(value => !value)}>{showMatches ? 'Hide revealed matches' : 'View revealed matches'}</button>}</>}
        </section>

        <section className="admin-card organizer-qr-card"><div className="admin-card-heading"><div><span className="admin-kicker">FOR THE GATHERING</span><h2>Organizer QR</h2></div><span className={qrReady ? 'qr-state qr-state-ready' : 'qr-state'}>{qrReady ? 'ACTIVE' : 'WAITING'}</span></div>
          {drawQr ? <><div className="admin-qr-frame"><QRCodeImage value={drawQr} /><span>SCAN TO DRAW</span></div><p>Guests open their own personal link first. Their gift match is created when they scan this QR.</p></>
            : <div className="qr-waiting"><span>▦</span><p>Set the company headcount, add everyone, then create the QR. Matches are not assigned yet.</p></div>}
        </section>
        <div className="admin-reassurance"><span>🔒</span><p>Each guest can reveal their match once. Their personal link expires after the scan.</p></div>
      </aside>
    </div>

    {editing && <div className="admin-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setEditing(null); }}>
      <form className="admin-edit-modal" onSubmit={saveEdit}><button type="button" className="admin-modal-close" aria-label="Close" onClick={() => setEditing(null)}>×</button>
        <span className="admin-kicker">GUEST DETAILS</span><h2>Edit guest</h2><p>Update the name or email for {editing.id}.</p>
        <label>Full name</label><input required value={editName} onChange={e => setEditName(e.target.value)} />
        <label>Email address</label><input required type="email" value={editEmail} onChange={e => setEditEmail(e.target.value)} />
        {error && <div className="admin-alert">{error}</div>}<div className="admin-modal-actions"><button type="button" className="admin-cancel-button" onClick={() => setEditing(null)}>Cancel</button><button className="button button-primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
      </form>
    </div>}
  </main></Layout>;
}

function QRCodeImage({ value }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(value, { width: 420, margin: 2 }).then(setSrc); }, [value]);
  return src ? <img width="190" height="190" src={src} alt="Secret Santa organizer QR" /> : null;
}

function ScanLink() {
  const { id, token } = useParams();
  const [member, setMember] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [scanner, setScanner] = useState(false);
  useEffect(() => {
    api(`link/${token}`).then(data => { if (data.id !== id) throw Error('This link does not match this member.'); setMember(data); setScanner(true); }).catch(e => setError(e.message));
  }, [id, token]);
  const onDecoded = useCallback(async text => {
    setScanner(false);
    try {
      const url = new URL(text);
      if (url.pathname !== '/draw' || !url.searchParams.get('key')) throw Error('Scan the organizer QR displayed on the admin page.');
      const data = await api('reveal', { method: 'POST', data: { linkToken: token, qrToken: url.searchParams.get('key') } });
      setResult(data);
    } catch (e) { setError(e.message); }
  }, [token]);
  useEffect(() => {
    if (!scanner) return undefined;
    const scannerId = `qr-${id}`;
    const instance = new Html5QrcodeScanner(scannerId, { fps: 10, qrbox: { width: 230, height: 230 } }, false);
    instance.render(onDecoded, () => {});
    return () => { instance.clear().catch(() => {}); };
  }, [scanner, onDecoded, id]);
  return <Layout><main className="member-page"><div className="member-card"><div className="member-topline"><span>EVERGREEN SECRET SANTA</span><span>DECEMBER 25</span></div>
    {error && !member ? <div className="invalid-state"><h1>Link unavailable</h1><p>{error}</p></div> : !member ? <div className="loading-state"><h2>Checking personal link…</h2></div>
      : result ? <><div className="member-greeting"><span className="eyebrow">WELCOME</span><h1>{result.memberName}</h1></div><div className="reveal-card is-revealed"><div className="reveal-gift">🎁</div><p>Your gift recipient is…</p><h2>{result.recipientName}</h2><p>Your personal link is now expired.</p></div></>
        : error ? <div className="invalid-state"><h1>Could not reveal your recipient</h1><p>{error}</p><button className="button button-primary wide" onClick={() => { setError(''); setScanner(true); }}>Scan again</button></div>
          : <><div className="member-greeting"><span className="eyebrow">WELCOME, {member.name.toUpperCase()}</span><h1>Scan the<br /><em>organizer QR</em></h1><p>Your camera opens automatically. Scan once to reveal your recipient.</p></div>{scanner ? <div className="scanner-modal"><div id={`qr-${id}`} /></div> : <button className="button button-primary wide" onClick={() => { setError(''); setScanner(true); }}>Open camera</button>}</>}
  </div></main></Layout>;
}

function DrawRoute() {
  return <Layout><main className="member-page"><div className="member-card"><h1>Open your personal employee link</h1><p>For privacy, the organizer QR only works after opening your personal link.</p></div></main></Layout>;
}

export default function JsonApp() {
  return <Routes><Route path="/" element={<Home />} /><Route path="/admin" element={<Admin />} /><Route path="/join/:id/:token" element={<ScanLink />} /><Route path="/draw" element={<DrawRoute />} /><Route path="*" element={<Home />} /></Routes>;
}
