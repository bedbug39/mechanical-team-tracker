import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { CONFIG, FIELD_LIMITS, dateKey, formatId, referenceUrl, validDate } from "../public/config.js";
import { archiveMonths, currentReport, importMonthlyData } from "./monthly.mjs";

const [PENDING] = CONFIG.STATUSES;
const FIELDS = Object.keys(FIELD_LIMITS);
const DEFAULTS = { assignedTo: CONFIG.UNASSIGNED, priority: "Normal", status: PENDING };
const REQUIRED = ["requestingTeam", "requesterName", "description", "priority", "category", "status"];
const ID_LIMIT = 999_999_999;

export class WorkspaceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const validKey = (key) => typeof key === "string" && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(key);
const own = (object, key) => Object.hasOwn(object, key);

function fieldsFrom(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WorkspaceError("Enter valid request details.");
  const fields = {};
  for (const field of FIELDS) {
    if (!own(input, field)) continue;
    if (typeof input[field] !== "string") throw new WorkspaceError("Request fields must be text.");
    const value = input[field].trim();
    if (value.length > FIELD_LIMITS[field]) throw new WorkspaceError("One of the request fields is too long.");
    if (field === "referenceLink" && value && !referenceUrl(value)) throw new WorkspaceError("Enter a valid reference URL.");
    if (field === "dueDate" && value && !validDate(value)) throw new WorkspaceError("Enter a valid due date.");
    if (field === "status" && value && !CONFIG.STATUSES.includes(value)) throw new WorkspaceError("Choose a valid workflow status.");
    if (field === "assignedTo" && value && value !== CONFIG.UNASSIGNED && !CONFIG.MEMBERS.includes(value)) {
      throw new WorkspaceError("Choose a valid assignee.");
    }
    fields[field] = value;
  }
  return fields;
}

function nextId(workspace) {
  if (workspace.nextId > ID_LIMIT) throw new WorkspaceError("The request ID limit was reached.", 409);
  return formatId(workspace.nextId++);
}

function applyCreate(workspace, input, now) {
  if (!validKey(input.key)) throw new WorkspaceError("Invalid request identifier.");
  const existing = workspace.records.find(({ key }) => key === input.key);
  if (existing) return { changed: false, record: existing };

  const fields = fieldsFrom(input.values);
  const details = { ...DEFAULTS, ...fields, status: PENDING, notes: "" };
  if (REQUIRED.some((field) => !details[field])) throw new WorkspaceError("Fill in the required request fields.");
  if (!CONFIG.TEAMS.includes(details.requestingTeam) || !CONFIG.CATEGORIES.includes(details.category) ||
      !CONFIG.PRIORITIES.includes(details.priority)) throw new WorkspaceError("Choose a valid team, category and priority.");
  const task = Object.fromEntries(FIELDS.map((field) => [field, details[field] || ""]));
  Object.assign(task, { id: nextId(workspace), createdAt: now, updatedAt: now });
  const record = { key: input.key, version: 1, task };
  workspace.records.push(record);
  return { changed: true, record };
}

function applyUpdate(workspace, input, now) {
  const record = workspace.records.find(({ key }) => key === input.key);
  if (!record) throw new WorkspaceError("This request was removed.", 409);
  const fields = fieldsFrom(input.patch);
  const changed = Object.keys(fields).filter((field) => fields[field] !== record.task[field]);
  for (const field of changed) {
    if (input.base?.[field] !== record.task[field]) throw new WorkspaceError("This request changed in another tab. Refresh its details before editing.", 409);
    if (!fields[field] && REQUIRED.includes(field)) throw new WorkspaceError("Fill in the required request fields.");
  }
  if (changed.length) {
    Object.assign(record.task, fields, { updatedAt: now });
    record.version++;
  }
  return { changed: !!changed.length, record };
}

function applyDelete(workspace, input, today) {
  const index = workspace.records.findIndex(({ key }) => key === input.key);
  if (index < 0) return { changed: false };
  const { version, task } = workspace.records[index];
  if (version !== input.version) throw new WorkspaceError("This request changed. Reopen it before deleting.", 409);
  const month = dateKey(new Date(task.createdAt)).slice(0, 7);
  if (month === today.slice(0, 7)) workspace.removedThisMonth[month] = (workspace.removedThisMonth[month] || 0) + 1;
  workspace.records.splice(index, 1);
  workspace.records.forEach((record, position) => {
    record.task.id = formatId(position + 1);
  });
  workspace.nextId = workspace.records.length + 1;
  return { changed: true };
}

function iso(value, fallback = "") {
  const parsed = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback;
}

function importTask(input, now) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new WorkspaceError("The backup contains an invalid request.");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const description = typeof input.description === "string" ? input.description.trim() : input.description;
  const withDescription = description || title || "";
  const fields = fieldsFrom({ ...input, description: withDescription });
  if (!fields.description && !fields.requestingTeam) throw new WorkspaceError("An imported request needs a description or requesting team.");
  const dated = iso(input.createdAt, now);
  const createdAt = dated >= "2000-01-01" && dated <= now ? dated : now;
  const updatedAt = iso(input.updatedAt, createdAt);
  const preferred = typeof input.id === "string" && /^\d{3,9}$/.test(input.id) && Number(input.id) > 0 ? Number(input.id) : 0;
  const task = Object.fromEntries(FIELDS.map((field) => [field, fields[field] || DEFAULTS[field] || ""]));
  return { preferred, task: { ...task, createdAt, updatedAt } };
}

function applyImport(workspace, backup, now, today) {
  const tasks = Array.isArray(backup) ? backup : backup?.tasks;
  if (!Array.isArray(tasks) || (backup.format && backup.format !== "mechanical-team-tracker")) {
    throw new WorkspaceError("Choose an exported tracker JSON backup.");
  }
  const fingerprint = (task) => JSON.stringify(FIELDS.map((field) => task[field]).concat(task.createdAt));
  const known = new Set(workspace.records.map(({ task }) => fingerprint(task)));
  const additions = [];
  for (const source of tasks) {
    const entry = importTask(source, now);
    const signature = fingerprint(entry.task);
    if (!known.has(signature)) {
      known.add(signature);
      additions.push(entry);
    }
  }
  const initialId = workspace.nextId;
  const reserved = new Set();
  for (const entry of additions) {
    if (entry.preferred < initialId || reserved.has(entry.preferred)) entry.preferred = 0;
    if (entry.preferred) reserved.add(entry.preferred);
  }
  for (const { preferred, task } of additions) {
    while (!preferred && reserved.has(workspace.nextId)) workspace.nextId++;
    const id = preferred ? formatId(preferred) : nextId(workspace);
    workspace.records.push({ key: randomUUID(), version: 1, task: { ...task, id } });
    const month = dateKey(new Date(task.createdAt)).slice(0, 7);
    if (month < workspace.startedMonth) workspace.startedMonth = month;
  }
  for (const number of reserved) workspace.nextId = Math.max(workspace.nextId, number + 1);
  const historyChanged = importMonthlyData(workspace, backup, today);
  return { changed: !!additions.length || historyChanged, added: additions.length };
}

function freshWorkspace(month) {
  return { schema: 1, revision: 0, nextId: 1, startedMonth: month, records: [], reports: {}, removedThisMonth: {} };
}

function project(workspace, today) {
  return {
    revision: workspace.revision,
    nextId: workspace.nextId > ID_LIMIT ? "" : formatId(workspace.nextId),
    records: workspace.records,
    reports: [currentReport(workspace, today), ...Object.values(workspace.reports).sort((a, b) => b.month.localeCompare(a.month))]
  };
}

export function createWorkspaceService(store, { clock = () => new Date() } = {}) {
  async function transact(input) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { data, tag } = await store.read();
      const time = clock();
      const now = time.toISOString();
      const today = dateKey(time);
      const workspace = data || freshWorkspace(today.slice(0, 7));
      if (workspace.schema !== 1) throw new WorkspaceError("This workspace uses an unsupported storage version.", 503);
      const closed = archiveMonths(workspace, today, now);
      let result = { changed: false };
      if (input?.action === "create") result = applyCreate(workspace, input, now);
      if (input?.action === "update") result = applyUpdate(workspace, input, now);
      if (input?.action === "delete") result = applyDelete(workspace, input, today);
      if (input?.action === "import") {
        result = applyImport(workspace, input.backup, now, today);
        if (archiveMonths(workspace, today, now)) result.changed = true;
      }
      if (!data || closed || result.changed) {
        workspace.revision++;
        if (!(await store.write(workspace, tag))) {
          await delay(15 * (attempt + 1) + Math.floor(Math.random() * 20));
          continue;
        }
      }
      return { workspace, record: result.record, added: result.added, today };
    }
    throw new WorkspaceError("Several updates arrived together. Try again in a moment.", 409);
  }

  return {
    async query(input) {
      const { workspace, record, added, today } = await transact(input);
      return { ...project(workspace, today), record, added };
    },
    async backup() {
      const { workspace } = await transact();
      return {
        format: "mechanical-team-tracker", version: 2, exportedAt: clock().toISOString(),
        tasks: workspace.records.map(({ task }) => task),
        reports: workspace.reports,
        removedThisMonth: workspace.removedThisMonth
      };
    },
    async closeMonths() {
      await transact();
    }
  };
}
