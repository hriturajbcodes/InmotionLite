const dayMs = 86_400_000;

export function daysUntil(date: string) {
  const target = new Date(`${date}T00:00:00Z`).getTime();
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((target - today) / dayMs);
}

export function statusFor(date: string) {
  const remaining = daysUntil(date);
  if (remaining < 0) return "overdue";
  if (remaining <= 5) return "due";
  return "ok";
}

export function formatDate(value?: string | null) {
  if (!value) return "Not recorded";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value));
}
