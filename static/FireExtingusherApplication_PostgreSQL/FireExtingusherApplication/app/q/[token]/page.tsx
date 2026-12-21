import Link from "next/link";
import { notFound } from "next/navigation";
import { pool } from "@/lib/db";
import { daysUntil, formatDate, statusFor } from "@/lib/date";
import { CalendarClock, CheckCircle2, Clock3, Factory, ShieldCheck, Wrench } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function PublicEquipmentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) notFound();
  const equipment = (await pool.query("SELECT id,asset_code,name,category,manufacturer,model,criticality,responsible_team,last_maintenance_date,next_maintenance_date,status,standard_tasks FROM equipment WHERE public_token=$1 AND status <> 'retired'", [token])).rows[0];

  if (!equipment) notFound();

  const latest = (await pool.query("SELECT completed_at,technician_name,scheduled_tasks,additional_tasks,condition_after_service,next_maintenance_date FROM maintenance_records WHERE equipment_id=$1 ORDER BY completed_at DESC,created_at DESC LIMIT 1", [equipment.id])).rows[0];

  const remaining = daysUntil(equipment.next_maintenance_date);
  const state = statusFor(equipment.next_maintenance_date);
  const statusText = remaining < 0 ? `${Math.abs(remaining)} days overdue` : remaining === 0 ? "Due today" : remaining <= 5 ? `Due in ${remaining} days` : `On track · ${remaining} days`;

  return (
    <main className="public-page">
      <header className="public-header"><div className="brand"><span><Wrench size={20} /></span> EquipCare</div><span className="verified"><ShieldCheck size={15} /> Verified equipment profile</span></header>
      <section className="public-hero">
        <div><p className="eyebrow light">{equipment.category} · {equipment.asset_code}</p><h1>{equipment.name}</h1><p>{equipment.manufacturer || "—"} {equipment.model || ""}</p></div>
        <span className={`status ${state}`}>{statusText}</span>
      </section>
      <section className="public-content">
        <div className="public-grid">
          <article className="public-card highlight"><div className="card-icon"><CalendarClock /></div><div><span>Next maintenance</span><strong>{formatDate(equipment.next_maintenance_date)}</strong><small>Schedule automatically updated after every completed service</small></div></article>
          <article className="public-card"><div className="card-icon"><Clock3 /></div><div><span>Latest maintenance</span><strong>{formatDate(latest?.completed_at || equipment.last_maintenance_date)}</strong><small>{latest ? "Latest completed record" : "No detailed service record yet"}</small></div></article>
          <article className="public-card"><div className="card-icon"><Factory /></div><div><span>Responsible team</span><strong>{equipment.responsible_team || "Maintenance team"}</strong><small>Contact authorized staff for changes</small></div></article>
        </div>

        <article className="latest-card">
          <div className="section-title"><div><p className="eyebrow">Current maintenance status</p><h2>Latest completed service</h2></div><CheckCircle2 className="green" /></div>
          {latest ? <div className="latest-grid">
            <div><span>Scheduled tasks completed</span><p>{latest.scheduled_tasks}</p></div>
            <div><span>Additional work completed</span><p>{latest.additional_tasks || "No additional tasks recorded"}</p></div>
            <div><span>Condition after service</span><p className="capitalize">{latest.condition_after_service.replaceAll("_", " ")}</p></div>
            <div><span>Completed by</span><p>{latest.technician_name}</p></div>
          </div> : <p className="muted">A detailed maintenance record has not yet been added. The schedule above is the current approved plan.</p>}
          <div className="privacy-note">Only the most recent completed maintenance is shown publicly. Previous records and internal findings remain available to authorized staff.</div>
        </article>

        <div className="public-login"><div><b>Authorized maintenance staff</b><p>Sign in to update this equipment or review its full service history.</p></div><Link className="button dark" href={`/login?next=/dashboard?equipment=${equipment.id}`}>Staff sign in</Link></div>
      </section>
      <footer className="public-footer">Equipment information is provided for maintenance visibility only.</footer>
    </main>
  );
}
