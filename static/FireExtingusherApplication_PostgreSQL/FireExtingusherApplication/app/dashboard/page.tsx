import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { pool } from '@/lib/db';
import Dashboard from '@/components/Dashboard';
export const dynamic = 'force-dynamic';
export default async function DashboardPage() {
 const user=await currentUser(); if (!user) redirect('/login');
 const [e,r,n]=await Promise.all([pool.query('SELECT * FROM equipment ORDER BY next_maintenance_date'),pool.query('SELECT * FROM maintenance_records ORDER BY completed_at DESC LIMIT 250'),pool.query('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 100')]);
 return <Dashboard initialEquipment={e.rows} initialRecords={r.rows} notifications={n.rows} profile={user}/>;
}
