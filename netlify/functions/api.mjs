import { getStore } from '@netlify/blobs';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// All event data lives in a single JSON blob so every change is one atomic, conditional write.
const store = () => getStore('secret-santa');
const KEY = 'event';
const MAX_COMPANY_SIZE = 500;

class HttpError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (message, status = 400) => json({ error: message }, status);
const secret = () => { if (!process.env.AUTH_SECRET) throw new Error('Set AUTH_SECRET in Netlify environment variables.'); return process.env.AUTH_SECRET; };
function sign(value) { const body = Buffer.from(JSON.stringify(value)).toString('base64url'); return `${body}.${createHmac('sha256', secret()).update(body).digest('base64url')}`; }
function verify(token) { try { const [body, sig] = token.split('.'); const expected = createHmac('sha256', secret()).update(body).digest(); const actual = Buffer.from(sig, 'base64url'); if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false; const payload = JSON.parse(Buffer.from(body, 'base64url')); return payload.exp > Date.now(); } catch { return false; } }
function admin(request) { const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, ''); return token && verify(token); }
async function body(request) { try { return await request.json(); } catch { return {}; } }

const freshState = () => ({ members: [], nextId: 1, companySize: 10, qrToken: randomBytes(24).toString('hex'), qrReady: false, assignmentsGenerated: false });

async function readState() {
  const entry = await store().getWithMetadata(KEY, { type: 'json' });
  return entry ? { state: entry.data, etag: entry.etag } : { state: freshState(), etag: null };
}

// Read-modify-write with optimistic concurrency: retry if another request changed the blob in between.
async function update(mutate) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state, etag } = await readState();
    const result = mutate(state);
    const { modified } = await store().setJSON(KEY, state, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
    if (modified) return result;
  }
  throw new HttpError('The event is busy, please try again.', 409);
}

const publicMember = m => ({ id: m.id, name: m.name, email: m.email, link_token: m.link_token, used_at: m.used_at, created_at: m.created_at, used: !!m.used_at });
const adminMember = (m, members) => ({
  ...publicMember(m),
  recipient_name: m.used_at ? members.find(person => person.id === m.recipient_id)?.name ?? null : null,
});

export default async request => {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/?/, ''), method = request.method;

    if (path === 'login' && method === 'POST') {
      const b = await body(request);
      if (!process.env.ADMIN_EMAIL || b.email !== process.env.ADMIN_EMAIL || b.password !== process.env.ADMIN_PASSWORD) return fail('Email or password is incorrect.', 401);
      return json({ token: sign({ admin: true, exp: Date.now() + 8 * 60 * 60 * 1000 }) });
    }

    if (path.startsWith('admin/')) {
      if (!admin(request)) return fail('Admin login required.', 401);

      if (path === 'admin/members' && method === 'GET') {
        const { state, etag } = await readState();
        if (!etag) await store().setJSON(KEY, state, { onlyIfNew: true });
        const { state: saved } = etag ? { state } : await readState();
        return json({ members: saved.members.map(member => adminMember(member, saved.members)), companySize: saved.companySize || 10, qrReady: !!saved.qrReady, assignmentsGenerated: !!saved.assignmentsGenerated, qrToken: saved.qrToken });
      }

      if (path === 'admin/settings' && method === 'POST') {
        const b = await body(request);
        const companySize = Number(b.companySize);
        if (!Number.isInteger(companySize) || companySize < 2 || companySize > MAX_COMPANY_SIZE) return fail(`Company headcount must be between 2 and ${MAX_COMPANY_SIZE}.`);
        await update(state => {
          if (state.members.some(member => member.used_at)) throw new HttpError('Headcount is locked after the first employee scans.');
          if (companySize < state.members.length) throw new HttpError(`There are already ${state.members.length} employees on the list. Headcount cannot be smaller.`);
          if (companySize === (state.companySize || 10)) return;
          state.companySize = companySize;
          state.qrReady = false;
          state.assignmentsGenerated = false;
          state.qrToken = randomBytes(24).toString('hex');
          state.members.forEach(member => { member.recipient_id = null; });
        });
        return json({ ok: true, companySize });
      }

      if (path === 'admin/members' && method === 'POST') {
        const b = await body(request);
        const name = b.name?.trim(), email = b.email?.trim().toLowerCase();
        if (!name || !email) return fail('Name and email are required.');
        const member = await update(state => {
          if (state.qrReady || state.assignmentsGenerated) throw new HttpError('The QR is active. Employee list is locked for this draw.');
          if (state.members.length >= (state.companySize || 10)) throw new HttpError(`The list is full at ${state.companySize || 10} employees.`);
          if (state.members.some(m => m.email === email)) throw new HttpError('A member with this email already exists.');
          const m = { id: `SS${String(state.nextId).padStart(3, '0')}`, name, email, link_token: randomBytes(24).toString('hex'), recipient_id: null, used_at: null, created_at: new Date().toISOString() };
          state.nextId += 1;
          state.members.push(m);
          return m;
        });
        return json(publicMember(member), 201);
      }

      if (path === 'admin/members' && method === 'PATCH') {
        const b = await body(request);
        const member = await update(state => {
          const m = state.members.find(x => x.id === b.id);
          if (!m) throw new HttpError('Member not found.', 404);
          if (b.name?.trim()) m.name = b.name.trim();
          if (b.email?.trim()) {
            const email = b.email.trim().toLowerCase();
            if (state.members.some(x => x.id !== m.id && x.email === email)) throw new HttpError('A member with this email already exists.');
            m.email = email;
          }
          return m;
        });
        return json({ id: member.id, name: member.name, email: member.email });
      }

      if (path === 'admin/members' && method === 'DELETE') {
        const id = url.searchParams.get('id');
        await update(state => {
          if (state.qrReady || state.assignmentsGenerated) throw new HttpError('The QR is active. Employee list is locked for this draw.');
          state.members = state.members.filter(m => m.id !== id);
        });
        return json({ ok: true });
      }

      if (path === 'admin/qr' && method === 'POST') {
        const qrToken = await update(state => {
          if (state.members.some(member => member.used_at)) throw new HttpError('At least one employee has already revealed a match. This draw cannot be restarted.');
          if (state.members.length !== (state.companySize || 10)) throw new HttpError(`Add all ${state.companySize || 10} employees before creating the QR.`);
          state.members.forEach(member => { member.recipient_id = null; });
          state.assignmentsGenerated = false;
          state.qrReady = true;
          state.qrToken = randomBytes(24).toString('hex');
          return state.qrToken;
        });
        return json({ ok: true, qrToken });
      }

      return fail('Admin endpoint not found.', 404);
    }

    if (path.startsWith('link/') && method === 'GET') {
      const token = path.slice(5);
      const { state } = await readState();
      const m = state.members.find(x => x.link_token === token);
      if (!m) return fail('This link is invalid.', 404);
      if (m.used_at) return fail('This personal link has expired.', 410);
      return json({ id: m.id, name: m.name, qrReady: !!state.qrReady });
    }

    if (path === 'reveal' && method === 'POST') {
      const b = await body(request);
      const result = await update(state => {
        if (!state.qrReady || !b.qrToken || b.qrToken !== state.qrToken) throw new HttpError('The organizer QR is not active. Ask the organizer to create the QR first.', 409);
        const m = state.members.find(x => x.link_token === b.linkToken);
        if (!m || m.used_at) throw new HttpError('This personal link has expired or was already used.', 409);
        if (!state.assignmentsGenerated) {
          const rows = [...state.members];
          if (rows.length < 2 || rows.length !== (state.companySize || 10)) throw new HttpError('The employee list does not match the company headcount.', 409);
          for (let i = rows.length - 1; i > 0; i--) { const j = randomInt(i + 1); [rows[i], rows[j]] = [rows[j], rows[i]]; }
          const offset = randomInt(1, rows.length);
          rows.forEach((person, i) => { person.recipient_id = rows[(i + offset) % rows.length].id; });
          state.assignmentsGenerated = true;
        }
        if (!m.recipient_id) throw new HttpError('No gift match was created for this employee.', 409);
        const recipient = state.members.find(x => x.id === m.recipient_id);
        if (!recipient) throw new HttpError('This link has expired or has no assignment.', 409);
        m.used_at = new Date().toISOString();
        return { memberName: m.name, recipientName: recipient.name };
      });
      return json(result);
    }

    return fail('Endpoint not found.', 404);
  } catch (e) {
    if (e instanceof HttpError) return fail(e.message, e.status);
    console.error(e);
    return fail('Server error. Check Netlify Function logs and environment setup.', 500);
  }
};

export const config = { path: '/api/*' };
