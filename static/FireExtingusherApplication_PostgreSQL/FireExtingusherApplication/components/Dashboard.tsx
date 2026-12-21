"use client";

import { FormEvent, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle, Bell, CalendarDays, CheckCircle2, ClipboardCheck, Clock3,
  Download, Gauge, History, LayoutDashboard, LogOut, Menu, Plus, QrCode,
  Search, Settings2, ShieldCheck, Wrench, X
} from "lucide-react";
import { daysUntil, formatDate, statusFor } from "@/lib/date";
import type { Equipment, MaintenanceRecord, Role } from "@/lib/types";

type Profile = { full_name: string | null; role: Role; department: string | null; active: boolean };
type Notification = { id: string; equipment_id: string; message: string; days_remaining: number; created_at: string };
type Tab = "overview" | "equipment" | "schedule" | "history";

export default function Dashboard({
  initialEquipment, initialRecords, notifications, profile,
}: {
  initialEquipment: Equipment[];
  initialRecords: MaintenanceRecord[];
  notifications: Notification[];
  profile: Profile;
}) {
  const router = useRouter();
  const [equipment, setEquipment] = useState(initialEquipment);
  const [records, setRecords] = useState(initialRecords);
  const [tab, setTab] = useState<Tab>("overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [menuOpen, setMenuOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [maintenanceOpen, setMaintenanceOpen] = useState(false);
  const [selected, setSelected] = useState<Equipment | null>(null);
  const [qrEquipment, setQrEquipment] = useState<Equipment | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const canManage = profile.role === "admin" || profile.role === "supervisor";
  const canMaintain = canManage || profile.role === "technician";

  const filtered = useMemo(() => equipment.filter((item) => {
    const matches = [item.name, item.asset_code, item.category, item.location, item.serial_number]
      .join(" ").toLowerCase().includes(query.toLowerCase());
    return matches && (filter === "all" || statusFor(item.next_maintenance_date) === filter);
  }), [equipment, filter, query]);

  const overdue = equipment.filter((x) => daysUntil(x.next_maintenance_date) < 0);
  const due = equipment.filter((x) => daysUntil(x.next_maintenance_date) >= 0 && daysUntil(x.next_maintenance_date) <= 5);
  const onTrack = equipment.filter((x) => daysUntil(x.next_maintenance_date) > 5);

  function flash(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 3000);
  }

  async function refresh() {
    router.refresh();
    window.setTimeout(() => window.location.reload(), 250);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  async function createEquipment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch("/api/equipment", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
    });
    const result = await response.json();
    setSaving(false);
    if (!response.ok) return flash(result.error || "Unable to create equipment");
    setEquipment((current) => [result.equipment, ...current]);
    setAddOpen(false);
    setQrEquipment(result.equipment);
    flash("Equipment created and QR mapped successfully");
  }

  async function completeMaintenance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const response = await fetch("/api/maintenance", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values),
    });
    const result = await response.json();
    setSaving(false);
    if (!response.ok) return flash(result.error || "Unable to save maintenance");

    setEquipment((items) => items.map((x) => x.id === result.equipment.id ? result.equipment : x));
    setRecords((items) => [result.record, ...items]);
    setMaintenanceOpen(false);
    setSelected(result.equipment);
    flash("Maintenance saved. Public QR profile now shows this latest record.");
  }

  function startMaintenance(item?: Equipment) {
    setSelected(item || equipment[0] || null);
    setMaintenanceOpen(true);
  }

  function publicUrl(item: Equipment) {
    const origin = process.env.NEXT_PUBLIC_APP_URL || (typeof window !== "undefined" ? window.location.origin : "");
    return `${origin}/q/${item.public_token}`;
  }

  const equipmentTable = (items: Equipment[]) => (
    <div className="table-wrap"><table><thead><tr><th>Equipment</th><th>Location</th><th>Next maintenance</th><th>Status</th><th>Countdown</th><th>Actions</th></tr></thead>
      <tbody>{items.map((item) => {
        const days = daysUntil(item.next_maintenance_date), state = statusFor(item.next_maintenance_date);
        return <tr key={item.id}><td><div className="asset-cell"><span className="asset-icon"><Gauge size={18} /></span><div><b>{item.name}</b><small>{item.asset_code} · {item.category}</small></div></div></td><td>{item.location || "—"}</td><td>{formatDate(item.next_maintenance_date)}</td><td><span className={`status ${state}`}>{state === "overdue" ? "Overdue" : state === "due" ? "Due soon" : "On track"}</span></td><td className={state === "overdue" ? "text-red" : state === "due" ? "text-amber" : ""}><b>{days < 0 ? `${Math.abs(days)} days late` : days === 0 ? "Today" : `${days} days`}</b></td><td><div className="actions"><button className="button small" onClick={() => setSelected(item)}>View</button><button className="icon-button" title="QR" onClick={() => setQrEquipment(item)}><QrCode size={17} /></button>{canMaintain && <button className="icon-button" title="Log maintenance" onClick={() => startMaintenance(item)}><ClipboardCheck size={17} /></button>}</div></td></tr>;
      })}</tbody></table>{!items.length && <div className="empty">No equipment matches your search.</div>}</div>
  );

  const latestFor = (id: string) => records.filter((x) => x.equipment_id === id).sort((a,b) => b.completed_at.localeCompare(a.completed_at))[0];

  return <div className="dashboard-shell">
    <aside className={`sidebar ${menuOpen ? "open" : ""}`}>
      <div className="side-brand"><span><Wrench size={20} /></span> EquipCare</div>
      <nav>
        <SideButton icon={<LayoutDashboard />} label="Overview" active={tab === "overview"} onClick={() => { setTab("overview"); setMenuOpen(false); }} />
        <SideButton icon={<Settings2 />} label="Equipment" active={tab === "equipment"} onClick={() => { setTab("equipment"); setMenuOpen(false); }} />
        <SideButton icon={<CalendarDays />} label="Schedule" active={tab === "schedule"} badge={overdue.length + due.length} onClick={() => { setTab("schedule"); setMenuOpen(false); }} />
        <SideButton icon={<History />} label="Maintenance log" active={tab === "history"} onClick={() => { setTab("history"); setMenuOpen(false); }} />
      </nav>
      <div className="side-user"><div className="avatar">{(profile.full_name || "U").slice(0,2).toUpperCase()}</div><div><b>{profile.full_name || "User"}</b><small className="capitalize">{profile.role}</small></div><button onClick={logout} title="Sign out"><LogOut size={17} /></button></div>
    </aside>

    <main className="dashboard-main">
      <header className="topbar"><button className="menu-button" onClick={() => setMenuOpen(!menuOpen)}><Menu /></button><div><b>Plant maintenance</b><small>{profile.department || "Maintenance operations"}</small></div><div className="top-actions"><span className="role-chip"><ShieldCheck size={14} /> {profile.role}</span><Bell size={19} /></div></header>
      <div className="dashboard-content">
        {tab === "overview" && <>
          <PageHeading title={`Good morning, ${(profile.full_name || "team").split(" ")[0]}`} subtitle="Here is what needs attention across your equipment today." actions={<><button className="button" onClick={() => setTab("equipment")}><QrCode size={17} /> QR registry</button>{canManage && <button className="button primary" onClick={() => setAddOpen(true)}><Plus size={17} /> Add equipment</button>}</>} />
          <div className="metric-grid"><Metric label="Assets monitored" value={equipment.length} note="Registered equipment" icon={<Gauge />} /><Metric label="Due within 5 days" value={due.length} note="Plan maintenance" icon={<Clock3 />} warn /><Metric label="Overdue" value={overdue.length} note={overdue.length ? "Immediate action" : "No backlog"} icon={<AlertTriangle />} danger /><Metric label="On track" value={onTrack.length} note={`${equipment.length ? Math.round(onTrack.length / equipment.length * 100) : 0}% of assets`} icon={<CheckCircle2 />} /></div>
          <div className="dashboard-grid"><section className="panel"><PanelHead title="Equipment overview" subtitle="Current maintenance position by asset" /><Filters query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />{equipmentTable(filtered.slice(0, 7))}</section><aside className="stack"><section className="panel"><PanelHead title="Priority alerts" subtitle="Automatic five-day countdown" /><div className="alert-list">{[...overdue,...due].slice(0,6).map((x) => <div className="alert-row" key={x.id}><span className={daysUntil(x.next_maintenance_date) < 0 ? "alert-dot red" : "alert-dot"}></span><div><b>{x.name}</b><small>{daysUntil(x.next_maintenance_date) < 0 ? "Maintenance overdue" : "Maintenance approaching"}</small></div><strong>{Math.abs(daysUntil(x.next_maintenance_date))}d</strong></div>)}{!overdue.length && !due.length && <div className="empty">No priority alerts.</div>}</div></section><section className="panel quick-panel"><PanelHead title="Quick actions" subtitle="Common maintenance tasks" /><div className="quick-grid">{canMaintain && <button onClick={() => startMaintenance()}><ClipboardCheck />Log service</button>}{canManage && <button onClick={() => setAddOpen(true)}><Plus />Add asset</button>}<button onClick={() => setTab("schedule")}><CalendarDays />Schedule</button><button onClick={() => downloadJson(equipment, records)}><Download />Export</button></div></section></aside></div>
        </>}

        {tab === "equipment" && <><PageHeading title="Equipment registry" subtitle="Configure assets, schedules and permanent public QR profiles." actions={canManage ? <button className="button primary" onClick={() => setAddOpen(true)}><Plus size={17} /> Add equipment</button> : undefined} /><section className="panel"><Filters query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />{equipmentTable(filtered)}</section></>}

        {tab === "schedule" && <><PageHeading title="Maintenance schedule" subtitle="Alerts are created 5, 4, 3, 2 and 1 day before service." actions={canMaintain ? <button className="button primary" onClick={() => startMaintenance()}><ClipboardCheck size={17} /> Log maintenance</button> : undefined} /><div className="metric-grid"><Metric label="Overdue" value={overdue.length} note="Escalate today" icon={<AlertTriangle />} danger /><Metric label="Next 24 hours" value={equipment.filter(x => {const d=daysUntil(x.next_maintenance_date);return d>=0&&d<=1}).length} note="Plan resources" icon={<Clock3 />} warn /><Metric label="Next 5 days" value={due.length} note="Alerts active" icon={<Bell />} /><Metric label="Next 30 days" value={equipment.filter(x => {const d=daysUntil(x.next_maintenance_date);return d>5&&d<=30}).length} note="Forward plan" icon={<CalendarDays />} /></div><section className="panel">{equipmentTable([...equipment].sort((a,b)=>a.next_maintenance_date.localeCompare(b.next_maintenance_date)))}</section></>}

        {tab === "history" && <><PageHeading title="Maintenance history" subtitle="Internal audit record. Public QR profiles show only the newest record." actions={canMaintain ? <button className="button primary" onClick={() => startMaintenance()}><Plus size={17} /> Log completed work</button> : undefined} /><section className="panel"><div className="table-wrap"><table><thead><tr><th>Date / equipment</th><th>Scheduled tasks</th><th>Additional work</th><th>Done by</th><th>Condition</th><th>Work order</th></tr></thead><tbody>{records.map((record) => {const item=equipment.find(x=>x.id===record.equipment_id);return <tr key={record.id}><td><b>{formatDate(record.completed_at)}</b><small>{item?.name || "Equipment"} · {item?.asset_code}</small></td><td>{record.scheduled_tasks}</td><td>{record.additional_tasks || "—"}</td><td>{record.technician_name}</td><td><span className={`status ${record.condition_after_service === "good" ? "ok" : "due"}`}>{record.condition_after_service.replaceAll("_"," ")}</span></td><td>{record.work_order_number || "—"}</td></tr>})}</tbody></table>{!records.length && <div className="empty">No maintenance records yet.</div>}</div></section></>}
      </div>
    </main>

    {addOpen && <Modal title="Configure new equipment" close={() => setAddOpen(false)}><form onSubmit={createEquipment}><div className="form-grid"><Field label="Equipment name *"><input name="name" required placeholder="Cooling Water Pump 01" /></Field><Field label="Asset code *"><input name="asset_code" required placeholder="PUMP-101" /></Field><Field label="Category *"><input name="category" required placeholder="Fire extinguisher" /></Field><Field label="Plant *"><input name="plant" required /></Field><Field label="Area *"><input name="area" required /></Field><Field label="Criticality"><select name="criticality" defaultValue="medium"><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field><Field label="Manufacturer"><input name="manufacturer" /></Field><Field label="Model"><input name="model" /></Field><Field label="Serial number"><input name="serial_number" /></Field><Field label="Location"><input name="location" /></Field><Field label="Responsible team"><input name="responsible_team" defaultValue="Mechanical Maintenance" /></Field><Field label="Installation date"><input name="installation_date" type="date" /></Field><Field label="Interval in days *"><input name="maintenance_interval_days" type="number" min="1" defaultValue="30" required /></Field><Field label="Next maintenance *"><input name="next_maintenance_date" type="date" required /></Field><Field label="Standard tasks" full><textarea name="standard_tasks" placeholder="Inspection; lubrication; cleaning; readings" /></Field></div><ModalActions cancel={() => setAddOpen(false)} saving={saving} label="Create equipment & QR" /></form></Modal>}

    {maintenanceOpen && selected && <Modal title="Log completed maintenance" close={() => setMaintenanceOpen(false)}><form onSubmit={completeMaintenance}><div className="form-grid"><Field label="Equipment *" full><select name="equipment_id" value={selected.id} onChange={(e)=>setSelected(equipment.find(x=>x.id===e.target.value)||null)}>{equipment.map(x=><option value={x.id} key={x.id}>{x.asset_code} — {x.name}</option>)}</select></Field><Field label="Completed at *"><input name="completed_at" type="datetime-local" required defaultValue={new Date().toISOString().slice(0,16)} /></Field><Field label="Done by *"><input name="technician_name" required defaultValue={profile.full_name || ""} /></Field><Field label="Scheduled tasks completed *" full><textarea name="scheduled_tasks" required defaultValue={selected.standard_tasks || ""} /></Field><Field label="Additional tasks" full><textarea name="additional_tasks" placeholder="Unexpected work completed" /></Field><Field label="Findings / internal remarks" full><textarea name="findings" placeholder="Not shown publicly" /></Field><Field label="Condition"><select name="condition_after_service"><option value="good">Good</option><option value="monitor">Monitor</option><option value="requires_repair">Requires repair</option></select></Field><Field label="Downtime hours"><input name="downtime_hours" type="number" min="0" step="0.25" defaultValue="0" /></Field><Field label="Work order"><input name="work_order_number" placeholder="WO-2026-001" /></Field><Field label="Next maintenance *"><input name="next_maintenance_date" type="date" required /></Field></div><ModalActions cancel={() => setMaintenanceOpen(false)} saving={saving} label="Save maintenance & update QR" /></form></Modal>}

    {selected && !maintenanceOpen && <Modal title="Internal equipment profile" close={() => setSelected(null)} wide><div className="profile-banner"><div><p>{selected.asset_code} · {selected.category}</p><h2>{selected.name}</h2><span>{selected.location || "Location not recorded"}</span></div><span className={`status ${statusFor(selected.next_maintenance_date)}`}>{daysUntil(selected.next_maintenance_date) < 0 ? "Overdue" : `${daysUntil(selected.next_maintenance_date)} days`}</span></div><div className="profile-grid"><Info title="Equipment details" rows={[["Manufacturer",selected.manufacturer],["Model",selected.model],["Serial number",selected.serial_number],["Criticality",selected.criticality],["Responsible team",selected.responsible_team],["Installed",formatDate(selected.installation_date)]]} /><Info title="Current plan" rows={[["Last maintenance",formatDate(selected.last_maintenance_date)],["Next maintenance",formatDate(selected.next_maintenance_date)],["Interval",`${selected.maintenance_interval_days} days`],["Status",selected.status]]} /><div className="info-card full-span"><h3>Latest completed record</h3>{latestFor(selected.id) ? <div className="record-summary"><b>{formatDate(latestFor(selected.id).completed_at)} · {latestFor(selected.id).technician_name}</b><p>{latestFor(selected.id).scheduled_tasks}</p><small>Additional: {latestFor(selected.id).additional_tasks || "None"}</small></div> : <p className="muted">No detailed maintenance record yet.</p>}</div></div><div className="modal-actions"><button className="button" onClick={()=>setQrEquipment(selected)}><QrCode size={17}/> View QR</button>{canMaintain&&<button className="button primary" onClick={()=>startMaintenance(selected)}><ClipboardCheck size={17}/> Log maintenance</button>}</div></Modal>}

    {qrEquipment && <Modal title="Permanent public QR label" close={() => setQrEquipment(null)}><div className="qr-panel"><div className="print-label"><div className="label-brand"><Wrench size={18}/> EquipCare</div><QRCodeSVG value={publicUrl(qrEquipment)} size={230} level="H" includeMargin /><h2>{qrEquipment.name}</h2><b>{qrEquipment.asset_code}</b><p>Scan for latest maintenance status</p></div><code>{publicUrl(qrEquipment)}</code><p className="muted">This QR remains valid after every maintenance update. The public page always loads the latest saved record.</p><div className="modal-actions"><a className="button" href={publicUrl(qrEquipment)} target="_blank">Test public page</a><button className="button primary" onClick={()=>window.print()}><Download size={17}/> Print label</button></div></div></Modal>}

    {toast && <div className="toast">{toast}</div>}
  </div>;
}

function SideButton({icon,label,active,badge,onClick}:{icon:React.ReactNode;label:string;active:boolean;badge?:number;onClick:()=>void}) { return <button className={active?"active":""} onClick={onClick}>{icon}<span>{label}</span>{!!badge&&<em>{badge}</em>}</button> }
function PageHeading({title,subtitle,actions}:{title:string;subtitle:string;actions?:React.ReactNode}) { return <div className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>{actions&&<div className="heading-actions">{actions}</div>}</div> }
function Metric({label,value,note,icon,warn,danger}:{label:string;value:number;note:string;icon:React.ReactNode;warn?:boolean;danger?:boolean}) { return <article className={`metric ${warn?"warn":""} ${danger?"danger":""}`}><div><span>{label}</span><i>{icon}</i></div><strong>{value}</strong><small>{note}</small></article> }
function PanelHead({title,subtitle}:{title:string;subtitle:string}) { return <div className="panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div></div> }
function Filters({query,setQuery,filter,setFilter}:{query:string;setQuery:(v:string)=>void;filter:string;setFilter:(v:string)=>void}) { return <div className="filters"><label><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search name, code, location or serial" /></label><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All status</option><option value="overdue">Overdue</option><option value="due">Due soon</option><option value="ok">On track</option></select></div> }
function Modal({title,close,children,wide}:{title:string;close:()=>void;children:React.ReactNode;wide?:boolean}) { return <div className="modal-back" onMouseDown={e=>{if(e.target===e.currentTarget)close()}}><section className={`modal ${wide?"wide":""}`}><header><h2>{title}</h2><button onClick={close}><X/></button></header><div className="modal-body">{children}</div></section></div> }
function Field({label,children,full}:{label:string;children:React.ReactNode;full?:boolean}) { return <label className={`field ${full?"full":""}`}><span>{label}</span>{children}</label> }
function ModalActions({cancel,saving,label}:{cancel:()=>void;saving:boolean;label:string}) { return <div className="modal-actions"><button type="button" className="button" onClick={cancel}>Cancel</button><button className="button primary" disabled={saving}>{saving?"Saving…":label}</button></div> }
function Info({title,rows}:{title:string;rows:[string,string|null][]}) { return <div className="info-card"><h3>{title}</h3><div className="info-grid">{rows.map(([k,v])=><div key={k}><span>{k}</span><b className="capitalize">{v||"—"}</b></div>)}</div></div> }
function downloadJson(equipment:Equipment[], records:MaintenanceRecord[]) { const url=URL.createObjectURL(new Blob([JSON.stringify({equipment,maintenance_records:records},null,2)],{type:"application/json"})); const a=document.createElement("a");a.href=url;a.download="equipcare-export.json";a.click();URL.revokeObjectURL(url); }
