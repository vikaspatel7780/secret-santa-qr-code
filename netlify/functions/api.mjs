import { getStore } from '@netlify/blobs';
import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const store = () => getStore('secret-santa');
const KEY = 'event';
const MAX_COMPANY_SIZE = 500;

class HttpError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (message, status = 400) => json({ error: message }, status);
const secret = () => { if (!process.env.AUTH_SECRET) throw new Error('Set AUTH_SECRET in Netlify environment variables.'); return process.env.AUTH_SECRET; };

function sign(value) {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${createHmac('sha256', secret()).update(body).digest('base64url')}`;
}
function verify(token) {
  try {
    const [body, signature] = token.split('.');
    const expected = createHmac('sha256', secret()).update(body).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return false;
    return JSON.parse(Buffer.from(body, 'base64url')).exp > Date.now();
  } catch { return false; }
}
function isAdmin(request) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  return !!token && verify(token);
}
async function body(request) { try { return await request.json(); } catch { return {}; } }

const freshState = () => ({ companies: [], nextCompanyNumber: 1, adminPassword: null });

function normalizeState(state) {
  if (!Array.isArray(state.companies)) {
    const legacyMembers = Array.isArray(state.members) ? state.members : [];
    state.companies = legacyMembers.length ? [{
      id: 'CO001', name: 'Company 1', companySize: state.companySize || 10,
      nextMemberNumber: state.nextId || legacyMembers.length + 1,
      members: legacyMembers,
      qrToken: state.qrToken || randomBytes(24).toString('hex'),
      qrReady: !!state.qrReady,
      assignmentsGenerated: !!state.assignmentsGenerated,
      createdAt: new Date().toISOString(),
    }] : [];
    state.nextCompanyNumber = legacyMembers.length ? 2 : 1;
    delete state.members;
    delete state.nextId;
    delete state.companySize;
    delete state.qrToken;
    delete state.qrReady;
    delete state.assignmentsGenerated;
  }
  state.nextCompanyNumber ||= 1;
  state.adminPassword ||= null;
  for (const company of state.companies) {
    company.members ||= [];
    company.companySize ||= Math.max(10, company.members.length);
    company.nextMemberNumber ||= company.members.length + 1;
    company.qrToken ||= randomBytes(24).toString('hex');
    company.qrReady = !!company.qrReady;
    company.assignmentsGenerated = !!company.assignmentsGenerated;
  }
  return state;
}

async function readState() {
  const entry = await store().getWithMetadata(KEY, { type: 'json' });
  return entry ? { state: normalizeState(entry.data), etag: entry.etag } : { state: freshState(), etag: null };
}

async function update(mutate) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state, etag } = await readState();
    const result = mutate(state);
    const { modified } = await store().setJSON(KEY, state, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
    if (modified) return result;
  }
  throw new HttpError('The event is busy, please try again.', 409);
}

function passwordRecord(password) {
  const salt = randomBytes(16).toString('hex');
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}
function passwordMatches(state, candidate) {
  if (typeof candidate !== 'string') return false;
  if (state.adminPassword?.salt && state.adminPassword?.hash) {
    const actual = scryptSync(candidate, state.adminPassword.salt, 64);
    const expected = Buffer.from(state.adminPassword.hash, 'hex');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
  const configured = process.env.ADMIN_PASSWORD || '';
  const actual = Buffer.from(candidate || '');
  const expected = Buffer.from(configured);
  return !!configured && actual.length === expected.length && timingSafeEqual(actual, expected);
}

const publicMember = member => ({ id: member.id, name: member.name, email: member.email, link_token: member.link_token, used_at: member.used_at, created_at: member.created_at, used: !!member.used_at });
const adminMember = member => publicMember(member);
const companyById = (state, id) => state.companies.find(company => company.id === id);

function summary(company) {
  return {
    id: company.id, name: company.name, companySize: company.companySize,
    membersCount: company.members.length,
    revealedCount: company.members.filter(member => member.used_at).length,
    qrReady: !!company.qrReady,
  };
}

export default async request => {
  try {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\/?/, '');
    const method = request.method;

    if (path === 'login' && method === 'POST') {
      const data = await body(request);
      const { state } = await readState();
      if (!process.env.ADMIN_EMAIL || data.email !== process.env.ADMIN_EMAIL || !passwordMatches(state, data.password)) return fail('Email or password is incorrect.', 401);
      return json({ token: sign({ admin: true, exp: Date.now() + 8 * 60 * 60 * 1000 }) });
    }

    if (path.startsWith('admin/')) {
      if (!isAdmin(request)) return fail('Admin login required.', 401);

      if (path === 'admin/companies' && method === 'GET') {
        const { state } = await readState();
        return json({ companies: state.companies.map(summary) });
      }

      if (path === 'admin/companies' && method === 'POST') {
        const data = await body(request);
        const name = data.name?.trim();
        const companySize = Number(data.companySize);
        if (!name) return fail('Company name is required.');
        if (!Number.isInteger(companySize) || companySize < 2 || companySize > MAX_COMPANY_SIZE) return fail(`Employee count must be between 2 and ${MAX_COMPANY_SIZE}.`);
        const company = await update(state => {
          if (state.companies.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new HttpError('A company with this name already exists.');
          const id = `CO${String(state.nextCompanyNumber).padStart(3, '0')}`;
          const created = { id, name, companySize, nextMemberNumber: 1, members: [], qrToken: randomBytes(24).toString('hex'), qrReady: false, assignmentsGenerated: false, createdAt: new Date().toISOString() };
          state.nextCompanyNumber += 1;
          state.companies.push(created);
          return summary(created);
        });
        return json(company, 201);
      }

      if (path === 'admin/companies' && method === 'PATCH') {
        const data = await body(request);
        const company = await update(state => {
          const item = companyById(state, data.companyId);
          if (!item) throw new HttpError('Company not found.', 404);
          const name = data.name?.trim();
          if (!name) throw new HttpError('Company name is required.');
          if (state.companies.some(other => other.id !== item.id && other.name.toLowerCase() === name.toLowerCase())) throw new HttpError('A company with this name already exists.');
          item.name = name;
          return summary(item);
        });
        return json(company);
      }

      if (path === 'admin/companies' && method === 'DELETE') {
        const id = url.searchParams.get('id');
        await update(state => {
          const index = state.companies.findIndex(company => company.id === id);
          if (index < 0) throw new HttpError('Company not found.', 404);
          state.companies.splice(index, 1);
        });
        return json({ ok: true });
      }

      if (path === 'admin/password' && method === 'POST') {
        const data = await body(request);
        const { state } = await readState();
        if (!passwordMatches(state, data.currentPassword)) throw new HttpError('Current password is incorrect.', 401);
        if (typeof data.newPassword !== 'string' || data.newPassword.length < 8) throw new HttpError('New password must be at least 8 characters.');
        await update(current => { current.adminPassword = passwordRecord(data.newPassword); });
        return json({ ok: true });
      }

      if (path === 'admin/matches' && method === 'POST') {
        const data = await body(request);
        const { state } = await readState();
        if (!passwordMatches(state, data.password)) throw new HttpError('Organizer password is incorrect.', 401);
        const company = companyById(state, data.companyId);
        if (!company) throw new HttpError('Company not found.', 404);
        const matches = company.members.filter(member => member.used_at).map(member => ({
          memberId: member.id,
          memberName: member.name,
          memberEmail: member.email,
          recipientName: company.members.find(person => person.id === member.recipient_id)?.name ?? null,
          scannedAt: member.used_at,
        }));
        return json({ matches });
      }

      const companyId = url.searchParams.get('companyId');
      if (path === 'admin/members' && method === 'GET') {
        const { state } = await readState();
        const company = companyById(state, companyId);
        if (!company) return fail('Company not found.', 404);
        return json({ company: summary(company), members: company.members.map(adminMember), qrToken: company.qrToken, assignmentsGenerated: company.assignmentsGenerated });
      }

      if (path === 'admin/members' && method === 'POST') {
        const data = await body(request);
        const name = data.name?.trim();
        const email = data.email?.trim().toLowerCase();
        if (!name || !email || !data.companyId) return fail('Company, employee name, and email are required.');
        const member = await update(state => {
          const company = companyById(state, data.companyId);
          if (!company) throw new HttpError('Company not found.', 404);
          if (company.members.some(item => item.used_at)) throw new HttpError('This draw has started. The employee list is locked.');
          if (company.members.length >= company.companySize) throw new HttpError(`This company is full at ${company.companySize} employees.`);
          if (company.members.some(item => item.email === email)) throw new HttpError('An employee with this email already exists in this company.');
          company.qrReady = false;
          company.assignmentsGenerated = false;
          company.qrToken = randomBytes(24).toString('hex');
          const created = { id: `SS${String(company.nextMemberNumber).padStart(3, '0')}`, name, email, link_token: randomBytes(24).toString('hex'), recipient_id: null, used_at: null, created_at: new Date().toISOString() };
          company.nextMemberNumber += 1;
          company.members.push(created);
          return publicMember(created);
        });
        return json(member, 201);
      }

      if (path === 'admin/members' && method === 'PATCH') {
        const data = await body(request);
        const member = await update(state => {
          const company = companyById(state, data.companyId);
          if (!company) throw new HttpError('Company not found.', 404);
          const item = company.members.find(person => person.id === data.id);
          if (!item) throw new HttpError('Employee not found.', 404);
          if (data.name?.trim()) item.name = data.name.trim();
          if (data.email?.trim()) {
            const email = data.email.trim().toLowerCase();
            if (company.members.some(other => other.id !== item.id && other.email === email)) throw new HttpError('An employee with this email already exists in this company.');
            item.email = email;
          }
          return { id: item.id, name: item.name, email: item.email };
        });
        return json(member);
      }

      if (path === 'admin/members' && method === 'DELETE') {
        const id = url.searchParams.get('id');
        await update(state => {
          const company = companyById(state, companyId);
          if (!company) throw new HttpError('Company not found.', 404);
          if (company.members.some(member => member.used_at)) throw new HttpError('This draw has started. Delete the whole company to remove it safely.');
          const index = company.members.findIndex(member => member.id === id);
          if (index < 0) throw new HttpError('Employee not found.', 404);
          company.members.splice(index, 1);
          company.qrReady = false;
          company.assignmentsGenerated = false;
          company.qrToken = randomBytes(24).toString('hex');
        });
        return json({ ok: true });
      }

      if (path === 'admin/settings' && method === 'POST') {
        const data = await body(request);
        const companySize = Number(data.companySize);
        if (!Number.isInteger(companySize) || companySize < 2 || companySize > MAX_COMPANY_SIZE) return fail(`Employee count must be between 2 and ${MAX_COMPANY_SIZE}.`);
        await update(state => {
          const company = companyById(state, data.companyId);
          if (!company) throw new HttpError('Company not found.', 404);
          if (company.members.some(member => member.used_at)) throw new HttpError('Employee count is locked after the first person scans.');
          if (companySize < company.members.length) throw new HttpError(`There are already ${company.members.length} employees in this company.`);
          if (companySize === company.companySize) return;
          company.companySize = companySize;
          company.qrReady = false;
          company.assignmentsGenerated = false;
          company.qrToken = randomBytes(24).toString('hex');
          company.members.forEach(member => { member.recipient_id = null; });
        });
        return json({ ok: true, companySize });
      }

      if (path === 'admin/qr' && method === 'POST') {
        const data = await body(request);
        const qrToken = await update(state => {
          const company = companyById(state, data.companyId);
          if (!company) throw new HttpError('Company not found.', 404);
          if (company.members.some(member => member.used_at)) throw new HttpError('At least one employee has already revealed a match. This draw cannot be restarted.');
          if (company.members.length !== company.companySize) throw new HttpError(`Add all ${company.companySize} employees before creating the QR.`);
          company.members.forEach(member => { member.recipient_id = null; });
          company.assignmentsGenerated = false;
          company.qrReady = true;
          company.qrToken = randomBytes(24).toString('hex');
          return company.qrToken;
        });
        return json({ ok: true, qrToken });
      }

      return fail('Admin endpoint not found.', 404);
    }

    if (path.startsWith('link/') && method === 'GET') {
      const segments = path.split('/');
      const companyId = segments.length > 2 ? segments[1] : null;
      const token = segments.length > 2 ? segments[2] : segments[1];
      const { state } = await readState();
      const company = companyId ? companyById(state, companyId) : state.companies.find(item => item.members.some(person => person.link_token === token));
      const member = company?.members.find(item => item.link_token === token);
      if (!member) return fail('This employee link is invalid.', 404);
      if (member.used_at) return fail('This personal link has expired.', 410);
      return json({ id: member.id, name: member.name, companyId: company.id, qrReady: !!company.qrReady });
    }

    if (path === 'reveal' && method === 'POST') {
      const data = await body(request);
      const result = await update(state => {
        const company = companyById(state, data.companyId);
        if (!company || !company.qrReady || !data.qrToken || data.qrToken !== company.qrToken) throw new HttpError('The organizer QR is not active for this company.', 409);
        const member = company.members.find(item => item.link_token === data.linkToken);
        if (!member || member.used_at) throw new HttpError('This personal link has expired or was already used.', 409);
        if (!company.assignmentsGenerated) {
          const rows = [...company.members];
          if (rows.length < 2 || rows.length !== company.companySize) throw new HttpError('Employee list does not match company headcount.', 409);
          for (let index = rows.length - 1; index > 0; index--) { const other = randomInt(index + 1); [rows[index], rows[other]] = [rows[other], rows[index]]; }
          const offset = randomInt(1, rows.length);
          rows.forEach((person, index) => { person.recipient_id = rows[(index + offset) % rows.length].id; });
          company.assignmentsGenerated = true;
        }
        if (!member.recipient_id) throw new HttpError('No gift match was created for this employee.', 409);
        const recipient = company.members.find(item => item.id === member.recipient_id);
        if (!recipient) throw new HttpError('The gift match is unavailable.', 409);
        member.used_at = new Date().toISOString();
        return { memberName: member.name, recipientName: recipient.name };
      });
      return json(result);
    }

    return fail('Endpoint not found.', 404);
  } catch (error) {
    if (error instanceof HttpError) return fail(error.message, error.status);
    console.error(error);
    return fail('Server error. Check Netlify Function logs and environment setup.', 500);
  }
};

export const config = { path: '/api/*' };
