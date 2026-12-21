import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';
import { setSession, verifyPassword } from '@/lib/auth';
export async function POST(request: Request) {
 try { const {loginId,password}=await request.json(); if(typeof loginId!=='string'||typeof password!=='string'||loginId.length>320||password.length>1024) return NextResponse.json({error:'Invalid credentials'},{status:400});
 const result=await pool.query('SELECT id,password_hash,active FROM users WHERE lower(email)=lower($1) OR lower(employee_number)=lower($1) LIMIT 1',[loginId.trim()]); const user=result.rows[0];
 if(!user?.active || !verifyPassword(password,user.password_hash)) return NextResponse.json({error:'Invalid application ID or password'},{status:401});
 await setSession(user.id); return NextResponse.json({ok:true}); } catch(e) { console.error('Login failure',e); return NextResponse.json({error:'Unable to sign in. Check server settings.'},{status:500}); }
}
