import { getConnectionString } from '@netlify/database';
import pg from 'pg';
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const pool = new pg.Pool({ connectionString: getConnectionString(), ssl: { rejectUnauthorized: false } });
const json = (data, status=200) => new Response(JSON.stringify(data), { status, headers: { 'content-type':'application/json', 'cache-control':'no-store' } });
const fail = (message,status=400) => json({error:message},status);
const secret = () => { if (!process.env.AUTH_SECRET) throw new Error('Set AUTH_SECRET in Netlify environment variables.'); return process.env.AUTH_SECRET; };
function sign(value){const body=Buffer.from(JSON.stringify(value)).toString('base64url');return `${body}.${createHmac('sha256',secret()).update(body).digest('base64url')}`}
function verify(token){try{const [body,sig]=token.split('.');const expected=createHmac('sha256',secret()).update(body).digest();const actual=Buffer.from(sig,'base64url');if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;const payload=JSON.parse(Buffer.from(body,'base64url'));return payload.exp>Date.now()}catch{return false}}
async function admin(request){const token=request.headers.get('authorization')?.replace(/^Bearer\s+/i,'');return token&&verify(token)}
async function body(request){try{return await request.json()}catch{return {}}}
export default async request => {
  try {
    const path=new URL(request.url).pathname.replace(/^\/api\/?/, ''), method=request.method;
    if(path==='login'&&method==='POST'){const b=await body(request);if(b.email!==process.env.ADMIN_EMAIL||b.password!==process.env.ADMIN_PASSWORD)return fail('Email or password is incorrect.',401);return json({token:sign({admin:true,exp:Date.now()+8*60*60*1000})})}
    if(path.startsWith('admin/')){
      if(!await admin(request))return fail('Admin login required.',401);
      if(path==='admin/members'&&method==='GET'){const r=await pool.query('SELECT id,name,email,link_token,used_at,created_at FROM members ORDER BY id');const s=await pool.query('SELECT assignments_generated,qr_token FROM event_state WHERE id=true');return json({members:r.rows.map(x=>({...x,used:!!x.used_at})),assignmentsGenerated:s.rows[0]?.assignments_generated,qrToken:s.rows[0]?.qr_token})}
      if(path==='admin/members'&&method==='POST'){const b=await body(request);if(!b.name?.trim()||!b.email?.trim())return fail('Name and email are required.');const count=await pool.query('SELECT count(*)::int AS n FROM members');if(count.rows[0].n>=10)return fail('This event supports 10 members.');const id=`SS${String(count.rows[0].n+1).padStart(3,'0')}`;const r=await pool.query('INSERT INTO members(id,name,email,link_token) VALUES($1,$2,$3,$4) RETURNING id,name,email,link_token,used_at',[id,b.name.trim(),b.email.trim().toLowerCase(),randomBytes(24).toString('hex')]);return json(r.rows[0],201)}
      if(path==='admin/assignments'&&method==='POST'){const c=await pool.connect();try{await c.query('BEGIN');const st=await c.query('SELECT assignments_generated FROM event_state WHERE id=true FOR UPDATE');if(st.rows[0].assignments_generated)throw Error('Assignments already generated.');const {rows}=await c.query('SELECT id FROM members ORDER BY id FOR UPDATE');if(rows.length!==10)throw Error('Add all 10 members first.');for(let i=rows.length-1;i>0;i--){const j=randomInt(i+1);[rows[i],rows[j]]=[rows[j],rows[i]]}const offset=randomInt(1,rows.length);for(let i=0;i<rows.length;i++)await c.query('UPDATE members SET recipient_id=$1 WHERE id=$2',[rows[(i+offset)%rows.length].id,rows[i].id]);await c.query('UPDATE event_state SET assignments_generated=true WHERE id=true');await c.query('COMMIT');return json({ok:true})}catch(e){await c.query('ROLLBACK');return fail(e.message)}finally{c.release()}}
      if(path==='admin/members'&&method==='PATCH'){const b=await body(request);const r=await pool.query('UPDATE members SET name=$1,email=$2 WHERE id=$3 RETURNING id,name,email',[b.name,b.email,b.id]);return r.rowCount?json(r.rows[0]):fail('Member not found.',404)}
      if(path==='admin/members'&&method==='DELETE'){const id=new URL(request.url).searchParams.get('id');await pool.query('DELETE FROM members WHERE id=$1',[id]);return json({ok:true})}
      return fail('Admin endpoint not found.',404)
    }
    if(path.startsWith('link/')&&method==='GET'){const token=path.slice(5);const r=await pool.query('SELECT id,name,used_at,recipient_id FROM members WHERE link_token=$1',[token]);if(!r.rowCount)return fail('This link is invalid.',404);if(r.rows[0].used_at)return fail('This personal link has expired.',410);return json({id:r.rows[0].id,name:r.rows[0].name})}
    if(path==='reveal'&&method==='POST'){const b=await body(request),c=await pool.connect();try{await c.query('BEGIN');const qr=await c.query('SELECT qr_token,assignments_generated FROM event_state WHERE id=true');if(!qr.rows[0]?.assignments_generated||b.qrToken!==qr.rows[0].qr_token)throw Error('Invalid organizer QR or assignments are not ready.');const r=await c.query('UPDATE members SET used_at=now() WHERE link_token=$1 AND used_at IS NULL AND recipient_id IS NOT NULL RETURNING id,name,recipient_id',[b.linkToken]);if(!r.rowCount)throw Error('This link has expired or has no assignment.');const recipient=await c.query('SELECT name FROM members WHERE id=$1',[r.rows[0].recipient_id]);await c.query('COMMIT');return json({memberName:r.rows[0].name,recipientName:recipient.rows[0].name})}catch(e){await c.query('ROLLBACK');return fail(e.message,409)}finally{c.release()}}
    return fail('Endpoint not found.',404)
  } catch(e) { console.error(e); return fail('Server error. Check Netlify Function logs and environment setup.',500) }
};
export const config = { path: '/api/*' };
