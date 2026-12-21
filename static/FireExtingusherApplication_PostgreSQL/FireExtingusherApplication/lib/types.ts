export type Role = "admin" | "supervisor" | "technician" | "viewer";

export type Equipment = {
  id: string;
  public_token: string;
  asset_code: string;
  name: string;
  category: string;
  plant: string;
  area: string;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  location: string | null;
  criticality: "low" | "medium" | "high";
  responsible_team: string | null;
  installation_date: string | null;
  maintenance_interval_days: number;
  standard_tasks: string | null;
  last_maintenance_date: string | null;
  next_maintenance_date: string;
  status: "active" | "out_of_service" | "retired";
};

export type MaintenanceRecord = {
  id: string;
  equipment_id: string;
  completed_at: string;
  technician_name: string;
  scheduled_tasks: string;
  additional_tasks: string | null;
  findings: string | null;
  condition_after_service: "good" | "monitor" | "requires_repair";
  downtime_hours: number;
  work_order_number: string | null;
  next_maintenance_date: string;
  created_at: string;
};
