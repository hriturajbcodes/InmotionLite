import { createHmac, timingSafeEqual, scryptSync } from 'node:crypto';
import { cookies } from 'next/headers';
import { pool } from './db';

function secret() { const s = process.env.SESSION_SECRET || ''; if (s.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters'); return s; }
function sign(value: string) { return createHmac('sha256', secret()).update(value).digest('base64url'); }
export function verifyPassword(password: string, stored: string) {
  try { const [alg,salt,hash] = stored.split('$'); if (alg !== 'scrypt' || !/^[0-9a-f]{32}$/i.test(salt) || !/^[0-9a-f]{128}$/i.test(hash)) return false; const expected = Buffer.from(hash,'hex'); return timingSafeEqual(scryptSync(password, salt, expected.length),expected); } catch { return false; }
}
export async function setSession(id: string) { const payload = Buffer.from(JSON.stringify({ id, exp: Date.now() + 8*3600_000 })).toString('base64url'); (await cookies()).set('equipcare_session', `${payload}.${sign(payload)}`, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 8*3600 }); }
export async function clearSession() { (await cookies()).delete('equipcare_session'); }
export async function currentUser() {
  const token = (await cookies()).get('equipcare_session')?.value; if (!token) return null;
  try { const [payload, sig, extra] = token.split('.'); if (!payload || !sig || extra) return null; const a = Buffer.from(sig), b = Buffer.from(sign(payload)); if (a.length !== b.length || !timingSafeEqual(a,b)) return null; const data = JSON.parse(Buffer.from(payload,'base64url').toString()); if (!data.id || data.exp < Date.now()) return null; const result = await pool.query('SELECT id,email,full_name,department,role,active FROM users WHERE id=$1 AND active=true',[data.id]); return result.rows[0] || null; } catch { return null; }
}
