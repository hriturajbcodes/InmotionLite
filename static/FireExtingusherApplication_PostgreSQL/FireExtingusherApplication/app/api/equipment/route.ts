import { NextResponse } from 'next/server';
import { currentUser } from '@/lib/auth';
import { pool } from '@/lib/db';
export async function POST(req:Request) {
 const user=await currentUser(); if(!user) return NextResponse.json({error:'Authentication required'},{status:401}); if(!['admin','supervisor'].includes(user.role)) return NextResponse.json({error:'Not authorized'},{status:403});
 try { const b=await req.json(); if(!b.asset_code||!b.name||!b.category||!b.plant||!b.area||!b.next_maintenance_date||!Number.isInteger(Number(b.maintenance_interval_days))||Number(b.maintenance_interval_days)<1) return NextResponse.json({error:'Asset code, name, category, plant, area, interval and next date are required'},{status:400});
 const values=[String(b.asset_code).trim().toUpperCase(),b.name,b.category,b.plant,b.area,b.manufacturer||null,b.model||null,b.serial_number||null,b.location||null,b.criticality||'medium',b.responsible_team||null,b.installation_date||null,Number(b.maintenance_interval_days),b.standard_tasks||null,b.next_maintenance_date,user.id];
 const result=await pool.query('INSERT INTO equipment (asset_code,name,category,plant,area,manufacturer,model,serial_number,location,criticality,responsible_team,installation_date,maintenance_interval_days,standard_tasks,next_maintenance_date,created_by) VALUES ('+values.map((_,i)=>'$'+(i+1)).join(',')+') RETURNING *',values);
 return NextResponse.json({equipment:result.rows[0]},{status:201}); } catch(e) {console.error(e);return NextResponse.json({error:'Unable to create equipment; check the values and asset code.'},{status:400});}
}
