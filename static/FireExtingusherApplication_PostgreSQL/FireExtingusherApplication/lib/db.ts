import { Pool, types } from 'pg';
types.setTypeParser(1082, value => value);
types.setTypeParser(1184, value => new Date(value).toISOString());
types.setTypeParser(1700, value => Number(value));
const globalDb = globalThis as typeof globalThis & { pool?: Pool };
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set');
export const pool = globalDb.pool || new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: true } : undefined });
if (process.env.NODE_ENV !== 'production') globalDb.pool = pool;
