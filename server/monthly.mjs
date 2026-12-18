import { CONFIG, dateKey } from "../public/config.js";

const COMPLETED = CONFIG.STATUSES[4];
const GROUPS = [
  ["statuses", "status"], ["categories", "category"], ["assignees", "assignedTo"]
];
const COUNTS = ["received", "completed", "open", "overdue", "removed"];

function nextMonth(month) {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? String(year + 1) + "-01" : year + "-" + String(number + 1).padStart(2, "0");
}

function tally(tasks, field) {
  const counts = new Map();
  for (const task of tasks) {
    const label = task[field] || "Unspecified";
    counts.set(label, (counts.get(label) || 0) + 1);
  }
  return [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
}

function summarize(workspace, month, cutoff, archivedAt = "") {
  const tasks = workspace.records.map(({ task }) => task)
    .filter((task) => dateKey(new Date(task.createdAt)).slice(0, 7) === month);
  const open = tasks.filter((task) => task.status !== COMPLETED);
  const removed = workspace.removedThisMonth[month] || 0;
  return {
    month, archivedAt, received: tasks.length + removed,
    completed: tasks.length - open.length, open: open.length,
    overdue: open.filter((task) => task.dueDate && task.dueDate < cutoff).length,
    removed,
    ...Object.fromEntries(GROUPS.map(([name, field]) => [name, tally(tasks, field)]))
  };
}

export function archiveMonths(workspace, today, now) {
  const current = today.slice(0, 7);
  let changed = false;
  for (let month = workspace.startedMonth; month < current; month = nextMonth(month)) {
    if (workspace.reports[month]) continue;
    const next = nextMonth(month);
    workspace.reports[month] = summarize(workspace, month, next + "-01", now);
    delete workspace.removedThisMonth[month];
    changed = true;
  }
  return changed;
}

export function currentReport(workspace, today) {
  return summarize(workspace, today.slice(0, 7), today);
}

function validMonth(value) {
  return /^(?:20\d{2}|21\d{2})-(?:0[1-9]|1[0-2])$/.test(value);
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function safeArchivedReport(source, month) {
  if (!source || source.month !== month || typeof source.archivedAt !== "string" ||
      !Number.isFinite(Date.parse(source.archivedAt)) ||
      COUNTS.some((field) => !validCount(source[field]))) return null;
  if (source.received !== source.completed + source.open + source.removed || source.overdue > source.open) return null;
  const report = { month, archivedAt: new Date(source.archivedAt).toISOString() };
  for (const field of COUNTS) report[field] = source[field];
  for (const [name] of GROUPS) {
    const rows = source[name];
    if (!Array.isArray(rows) || !rows.every((row) => Array.isArray(row) && typeof row[0] === "string" &&
        row[0].length <= 200 && validCount(row[1]))) return null;
    report[name] = rows.map(([label, count]) => [label, count]);
  }
  return report;
}

export function importMonthlyData(workspace, backup, today) {
  if (backup?.version !== 2) return false;
  const current = today.slice(0, 7);
  let changed = false;
  for (const [month, source] of Object.entries(backup.reports || {})) {
    if (!validMonth(month) || month >= current || workspace.reports[month]) continue;
    const report = safeArchivedReport(source, month);
    if (report) {
      workspace.reports[month] = report;
      if (month < workspace.startedMonth) workspace.startedMonth = month;
      changed = true;
    }
  }
  const removed = backup.removedThisMonth?.[current];
  if (validCount(removed) && removed > (workspace.removedThisMonth[current] || 0)) {
    workspace.removedThisMonth[current] = removed;
    changed = true;
  }
  return changed;
}
