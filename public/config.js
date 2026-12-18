export const CONFIG = Object.freeze({
  MEMBERS: ["Sinan", "Riad", "Alif", "Hemal", "Sakib"],
  UNASSIGNED: "Unassigned",
  TEAMS: ["Electrical Team", "Autonomous Team", "Communication Team", "Science Team", "Media Team"],
  CATEGORIES: ["Design and Print Needed", "CAD / 3D Design", "3D Printing", "Fabrication", "Assembly / Maintenance", "Testing / Prototyping"],
  STATUSES: ["Pending", "In Progress", "Design Done, Print Remaining", "Review / Testing", "Completed", "On Hold"],
  PRIORITIES: ["Low", "Normal", "High", "Urgent"],
  TIME_ZONE: "Asia/Dhaka",
  REFRESH_MS: 60_000
});

export const FIELD_LIMITS = Object.freeze({
  requestingTeam: 200, requesterName: 120, category: 200, priority: 100,
  description: 6000, dueDate: 10, referenceLink: 2000, materialNotes: 3000,
  assignedTo: 200, status: 200, notes: 6000
});

const DHAKA_DATE = new Intl.DateTimeFormat("sv-SE", {
  timeZone: CONFIG.TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit"
});

export function dateKey(date = new Date()) {
  return DHAKA_DATE.format(date);
}

export function validDate(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
  const date = new Date(key + "T00:00:00Z");
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === key;
}

export function formatId(number) {
  return String(number).padStart(3, "0");
}

export function referenceUrl(value) {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return "";
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}
