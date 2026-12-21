import { scryptSync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import pg from 'pg';
import nextEnv from '@next/env';
nextEnv.loadEnvConfig(process.cwd());
const rl = createInterface({input:process.stdin,output:process.stdout});
try {
 const email=(await rl.question('Admin email: ')).trim().toLowerCase();
 const employee=(await rl.question('Application ID (employee number): ')).trim();
 const name=(await rl.question('Full name: ')).trim();
 console.log('Password will be visible in the terminal. Run this in a private location.');
 const password=await rl.question('New password (12 or more characters): ');
 if(!email.includes('@') || !employee || password.length<12) throw new Error('Valid email, application ID and password of 12 or more characters required');
 const salt=randomBytes(16).toString('hex'); const hash=`scrypt$${salt}$${scryptSync(password,salt,64).toString('hex')}`;
 const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:process.env.PG_SSL==='true'?{rejectUnauthorized:true}:undefined});
 try { await pool.query('INSERT INTO users (email,employee_number,password_hash,full_name,role) VALUES ($1,$2,$3,$4,$5)',[email,employee,hash,name,'admin']); console.log('Admin created.'); } finally { await pool.end(); }
} catch(e) { console.error('Unable to create admin:', e.message); process.exitCode=1; } finally { rl.close(); }
