import { NextResponse } from 'next/server'; import { pool } from '@/lib/db';
export async function GET(request:Request) {
 if(!process.env.CRON_SECRET || request.headers.get('authorization')!==`Bearer ${process.env.CRON_SECRET}`)return NextResponse.json({error:'Unauthorized'},{status:401});
 try {const r=await pool.query(`INSERT INTO notifications (equipment_id,alert_date,days_remaining,message) SELECT id,CURRENT_DATE,(next_maintenance_date-CURRENT_DATE),asset_code || ' ' || name || ' maintenance is due in ' || (next_maintenance_date-CURRENT_DATE) || ' day(s).' FROM equipment WHERE status='active' AND next_maintenance_date <= CURRENT_DATE+5 ON CONFLICT(equipment_id,alert_date,days_remaining) DO NOTHING RETURNING id`); return NextResponse.json({created:r.rowCount});}catch(e){console.error(e);return NextResponse.json({error:'Unable to create alerts'},{status:500});}
}
