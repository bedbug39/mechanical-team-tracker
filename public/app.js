"use strict";

import { CONFIG, FIELD_LIMITS, dateKey, referenceUrl, validDate } from "./config.js";

const [PENDING, IN_PROGRESS, PRINT_QUEUE, REVIEW, COMPLETED, ON_HOLD] = CONFIG.STATUSES;
const STATUS_TONES = {
  [PENDING]: "red", [IN_PROGRESS]: "blue", [PRINT_QUEUE]: "teal",
  [REVIEW]: "violet", [COMPLETED]: "green", [ON_HOLD]: "slate"
};
const PRIORITY_TONES = { Low: "slate", Normal: "blue", High: "amber", Urgent: "red" };
const MEMBER_TONES = ["blue", "violet", "teal", "amber", "green", "slate"];
const LISTS = {
  requestingTeam: CONFIG.TEAMS, category: CONFIG.CATEGORIES,
  priority: CONFIG.PRIORITIES, status: CONFIG.STATUSES,
  assignedTo: [...CONFIG.MEMBERS, CONFIG.UNASSIGNED]
};
const FIELDS = {
  requestingTeam: { label: "Requesting Team", required: true, prompt: "Select a sub-team" },
  requesterName: { label: "Requester Name", required: true, max: FIELD_LIMITS.requesterName },
  category: { label: "Task Category", required: true, initial: CONFIG.CATEGORIES[0] },
  priority: { label: "Priority", required: true, initial: "Normal" },
  description: { label: "Task Description", required: true, type: "textarea", max: FIELD_LIMITS.description, full: true, help: "Include dimensions, tolerances, mounting holes, and any fit requirements." },
  dueDate: { label: "Due / Needed-By Date", type: "date" },
  referenceLink: { label: "Reference Link", type: "url", max: FIELD_LIMITS.referenceLink, help: "Link to CAD, STEP, STL, or a shared folder." },
  materialNotes: { label: "Material / Print Notes", type: "textarea", max: FIELD_LIMITS.materialNotes, help: "Filament, infill, layer height, or quantity" },
  assignedTo: { label: "Initial Assignee", initial: CONFIG.UNASSIGNED },
  status: { label: "Status", required: true, initial: PENDING },
  notes: { label: "Internal Mechanical Team Notes", type: "textarea", max: FIELD_LIMITS.notes, full: true }
};
const FORM_GROUPS = [
  ["Requester", ["requestingTeam", "requesterName"]],
  ["Task specifications", ["description", "category", "priority", "dueDate", "referenceLink"]],
  ["Fabrication", ["assignedTo", "materialNotes"]]
];
const RECORD_COLUMNS = [
  ["id", "ID"], ["createdAt", "Date"], ["requestingTeam", "Requesting Team"],
  ["description", "Task Description"], ["category", "Category"], ["priority", "Priority"],
  ["dueDate", "Due Date"], ["assignedTo", "Assigned To"],
  ["status", "Status"], ["actions", "Actions"]
];
const SORTABLE = new Set(["id", "createdAt", "priority", "dueDate", "status"]);
const FILTERS = [
  ["assignedTo", "Assignee"], ["requestingTeam", "Team"], ["category", "Category"],
  ["priority", "Priority"], ["status", "Status"]
];
const VIEWS = ["intake", "dashboard", "board", "requests", "reports"];
const MEMBER_VIEWS = ["intake", "board", "reports"];
const ROLE_LABELS = { admin: "Admin", member: "Team Member" };
const PREF_KEY = "rover-tracker.preferences.v1";
const REPORT_METRICS = [
  ["received", "Received", "amber"], ["completed", "Completed", "green"],
  ["open", "Open", "blue"], ["overdue", "Overdue", "red"], ["removed", "Removed", "slate"]
];
const REPORT_GROUPS = [["statuses", "Status"], ["categories", "Category"], ["assignees", "Assignee"]];
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const TABLE_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const FULL_DATE = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const DATE_TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: CONFIG.TIME_ZONE });
const MONTH_DATE = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const HOUR = 3_600_000;

const $ = (id) => document.getElementById(id);
const rows = () => state.records;
const recordFor = (key) => state.records.find((record) => record.key === key);
const canManage = () => state.role === "admin";
const canOpenView = (target) => (canManage() ? VIEWS : MEMBER_VIEWS).includes(target);
const newKey = () => typeof crypto.randomUUID === "function"
  ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (number) => number.toString(16).padStart(2, "0")).join("");

function element(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(options)) {
    if (value != null) node.setAttribute(name, value);
  }
  for (const child of children.flat()) {
    if (child != null) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function icon(name, small = false) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const use = document.createElementNS(svg.namespaceURI, "use");
  svg.setAttribute("class", small ? "icon small" : "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}

function button(label, classes, action, ...children) {
  const node = element("button", { type: "button", class: classes, "aria-label": label }, children);
  node.addEventListener("click", action);
  return node;
}

function dateFromKey(key) {
  return new Date(key + "T00:00:00");
}

function dueLabel(task, format = SHORT_DATE) {
  return task.dueDate ? format.format(dateFromKey(task.dueDate)) : "—";
}

function pastDue(task) {
  return task.status !== COMPLETED && !!task.dueDate && task.dueDate < dateKey();
}

function toast(message, type = "green") {
  const box = element("div", { class: "toast tone-" + type, role: type === "red" ? "alert" : "status" },
    icon(type === "green" ? "check-circle" : "alert"), element("p", {}, message));
  const timer = setTimeout(() => box.remove(), type === "green" ? 4600 : 9400);
  box.append(button("Dismiss notification", "icon-button", () => {
    clearTimeout(timer);
    box.remove();
  }, icon("close")));
  $("toast-stack").append(box);
}

function run(action) {
  return Promise.resolve().then(action).catch((error) => {
    toast(error.message, "red");
  });
}

function showMessage(node, message) {
  node.textContent = message;
  node.hidden = !message;
}

function percent(count, total) {
  return total ? 100 * count / total : 0;
}

function meter(rate, options = {}) {
  const label = options.label;
  return element("span", {
    class: ["meter", options.className, options.tone ? "tone-" + options.tone : ""].filter(Boolean).join(" "),
    "aria-hidden": label ? null : "true",
    role: label ? "progressbar" : null,
    "aria-label": label || null,
    "aria-valuenow": label ? rate.toFixed(1) : null
  }, element("span", { style: "width:" + Math.max(0, Math.min(rate, 100)) + "%" }));
}

function tone(name) {
  return "tone-" + (STATUS_TONES[name] || "slate");
}

function chip(label, color, classes = "") {
  return element("span", { class: "chip tone-" + color + " " + classes }, label);
}

function priorityChip(priority) {
  return chip(priority, PRIORITY_TONES[priority] || "slate", priority === "Urgent" ? "urgent-chip" : "");
}

function descriptionFor(task) {
  return task.description;
}

function descriptionPreview(task) {
  const text = descriptionFor(task).replace(/\s+/g, " ");
  return (text.length > 160 ? text.slice(0, 159).trimEnd() + "…" : text) || "No description";
}

function descriptionButton(task, key) {
  const preview = descriptionPreview(task);
  return button("Open request " + task.id + ", " + preview, "request-description", () => openTask(key), preview);
}

function sectionTitle(title, iconName, toneName, extra) {
  return element("div", { class: "panel-heading" },
    element("div", { class: "panel-title" },
      element("span", { class: "section-icon tone-" + toneName }, icon(iconName)), element("h2", {}, title)),
    extra);
}

function showDashboard() {
  const tasks = rows().map((record) => record.task);
  const total = tasks.length;
  const count = (status) => tasks.filter((task) => task.status === status).length;
  const completed = count(COMPLETED);
  const rate = percent(completed, total);
  const cards = [
    ["Total Requests", total, "stack", "blue"],
    ["New / Pending", count(PENDING), "inbox", "red"],
    ["3D Print Queue", count(PRINT_QUEUE), "printer", "teal", PRINT_QUEUE],
    ["In Progress / Review", count(IN_PROGRESS) + count(REVIEW), "progress", "violet"],
    ["Completed", completed, "check-circle", "green"],
    ["Completion Rate", rate.toFixed(1) + "%", "rate", "blue"]
  ];
  $("dashboard-date").dateTime = dateKey();
  $("dashboard-date").replaceChildren(icon("calendar"), FULL_DATE.format(dateFromKey(dateKey())));
  $("kpis").replaceChildren(...cards.map(([label, value, image, color, note], index) => {
    const classes = [index === 1 || index === 2 ? "kpi-accent" : "", index === 1 && value ? "attention" : ""].join(" ");
    return element("article", { class: "panel kpi tone-" + color + " " + classes },
      element("div", { class: "kpi-top" }, element("h2", { class: "kpi-label" }, label), element("span", { class: "section-icon" }, icon(image))),
      element("span", { class: "kpi-value" }, value),
      note ? element("span", { class: "kpi-note" }, note) : null,
      index === 5 ? meter(rate, { className: "kpi-meter", tone: "blue" }) : null);
  }));

  const members = valuesFor("assignedTo", tasks).filter((name) =>
    name !== CONFIG.UNASSIGNED || tasks.some((task) => task.assignedTo === name));
  function workloadCells(name, group, index) {
    const active = group.filter((task) => task.status !== COMPLETED).length;
    const printing = group.filter((task) => task.status === PRINT_QUEUE).length;
    const share = percent(group.length, total);
    const header = index < 0 ? name : button("View requests assigned to " + name, "member-button", () => showMember(name),
      element("span", { class: "avatar tone-" + (name === CONFIG.UNASSIGNED ? "slate" : MEMBER_TONES[index % MEMBER_TONES.length]), "aria-hidden": "true" },
        name === CONFIG.UNASSIGNED ? "—" : name.slice(0, 2).toUpperCase()), name);
    return [
      element("th", { scope: "row" }, header),
      ...[group.length, active, printing, group.length - active].map((number) => element("td", { class: number ? "" : "cell-zero" }, number)),
      element("td", {}, element("div", { class: "work-share" }, element("span", {}, share.toFixed(1) + "%"), meter(share)))
    ];
  }
  $("workload-rows").replaceChildren(...members.map((name, index) => {
    const row = element("tr", {}, workloadCells(name, tasks.filter((task) => task.assignedTo === name), index));
    row.addEventListener("click", (event) => { if (!event.target.closest("button")) showMember(name); });
    return row;
  }));
  $("workload-total").replaceChildren(element("tr", {}, workloadCells("Total", tasks, -1)));
  const overdue = tasks.filter(pastDue).length;
  const deadlineRecords = rows().filter(({ task }) => task.dueDate && task.status !== COMPLETED)
    .sort((a, b) => a.task.dueDate.localeCompare(b.task.dueDate) || Number(a.task.id) - Number(b.task.id)).slice(0, 8);
  const deadlineList = element("ul", { class: "deadline-list" }, deadlineRecords.map(({ key, task }) => {
    const preview = descriptionPreview(task);
    return element("li", {}, button("Open request " + task.id + ", " + preview, "deadline-link", () => openTask(key),
      element("span", { class: "request-id" }, "#" + task.id),
      element("span", { class: "deadline-name" }, preview),
      pastDue(task) ? chip("Overdue", "red") : null,
      element("time", { datetime: task.dueDate, class: pastDue(task) ? "overdue" : "muted" }, dueLabel(task)),
      icon("arrow-right", true)));
  }));
  $("analytics").replaceChildren(
    chart("Requests by Task Category", "category", tasks, "stack", "teal"),
    chart("Requests by Status", "status", tasks, "bars", "violet"),
    chart("Requests by Requesting Team", "requestingTeam", tasks, "users", "blue"),
    element("section", { class: "panel deadline-panel" },
      sectionTitle("Upcoming Deadlines / Overdue Tasks", "clock", "amber", overdue ? chip(overdue + " overdue", "red") : null),
      deadlineRecords.length ? deadlineList : element("p", { class: "empty-message" }, "No open requests with a due date."))
  );
}

function valuesFor(field, tasks = rows().map((record) => record.task)) {
  return [...new Set([...LISTS[field], ...tasks.map((task) => task[field]).filter(Boolean)])];
}

function chart(title, field, tasks, image, color) {
  const counts = new Map();
  for (const task of tasks) counts.set(task[field], (counts.get(task[field]) || 0) + 1);
  const names = valuesFor(field, tasks);
  if (counts.has("")) names.push("");
  return element("section", { class: "panel chart-panel" },
    sectionTitle(title, image, color),
    element("div", { class: "chart-list" }, names.map((name) => {
      const count = counts.get(name) || 0;
      const featured = field === "category" && name === CONFIG.CATEGORIES[0];
      const barColor = field === "status" ? STATUS_TONES[name] : (featured ? "teal" : "blue");
      return element("div", { class: "chart-row" },
        element("span", { class: featured ? "featured" : "" }, name || "Unspecified"),
        element("strong", { "aria-label": count + " requests" }, count),
        meter(percent(count, tasks.length), { tone: barColor }));
    })));
}

function fillOptions(select, names, value, placeholder) {
  const options = placeholder ? [element("option", { value: "" }, placeholder)] : [];
  const choices = value && !names.includes(value) ? [...names, value] : names;
  select.replaceChildren(...options, ...choices.map((name) => element("option", { value: name }, name)));
  select.value = value || "";
}

function buildFilters(view) {
  const wrapper = $(view + "-filters");
  const search = element("input", {
    type: "search", id: view + "-search", "aria-label": "Search requests", placeholder: "Search requests…", autocomplete: "off"
  });
  search.addEventListener("input", () => {
    filters[view].query = search.value;
    renderCurrent();
  });
  wrapper.append(element("div", { class: "search-control" }, icon("search"), search));
  for (const [field, label] of FILTERS) {
    if (view === "board" && field === "status") continue;
    const select = element("select", { id: view + "-" + field, "aria-label": "Filter by " + label.toLowerCase() });
    select.addEventListener("change", () => {
      filters[view][field] = select.value;
      renderCurrent();
    });
    wrapper.append(select);
  }
  const resetLabel = view === "board" ? "Clear Filters" : "Reset Filters";
  wrapper.append(button(resetLabel, "button subtle", () => resetFilters(view), resetLabel));
}

function filterControls(view) {
  $(view + "-search").value = filters[view].query || "";
  for (const [field, label] of FILTERS) {
    const select = $(view + "-" + field);
    if (!select) continue;
    const names = valuesFor(field);
    const signature = JSON.stringify(names);
    if (select.dataset.choices !== signature) {
      fillOptions(select, names, filters[view][field], "All " + ({ Assignee: "assignees", Team: "teams", Category: "categories", Priority: "priorities", Status: "statuses" })[label]);
      select.dataset.choices = signature;
    } else select.value = filters[view][field] || "";
  }
}

function filtered(view) {
  const selected = filters[view];
  const query = (selected.query || "").trim().toLowerCase();
  return rows().filter(({ task }) => {
    if (FILTERS.some(([field]) => selected[field] && selected[field] !== task[field])) return false;
    return !query || ["id", "description", "requesterName", "materialNotes"]
      .some((field) => task[field]?.toLowerCase().includes(query));
  });
}

function resetFilters(view) {
  filters[view] = {};
  renderCurrent();
}

function showMember(name) {
  filters.requests = name ? { assignedTo: name } : {};
  go("requests");
}

function quickSelect(record, field, label) {
  const select = element("select", {
    class: "table-select " + (field === "status" ? tone(record.task.status) : ""),
    "aria-label": label + " for request " + record.task.id,
    "data-quick": record.key + ":" + field
  });
  fillOptions(select, valuesFor(field), record.task[field]);
  select.addEventListener("change", () => run(async () => {
    const next = select.value;
    select.disabled = true;
    try { await editRecord(record.key, { [field]: next }, record.task); }
    finally {
      select.value = recordFor(record.key)?.task[field] || record.task[field];
      select.disabled = false;
      if (!select.isConnected) document.querySelector('[data-quick="' + record.key + ":" + field + '"]')?.focus({ preventScroll: true });
    }
  }));
  return select;
}

function taskCard(record, highlight) {
  const { key, task } = record;
  const editable = canManage();
  const isNew = task.status === PENDING;
  const glowing = isNew && highlight;
  const card = element("article", { class: "task-card" + (isNew ? " is-new" : "") + (glowing ? " attention" : ""),
    draggable: String(editable), id: "card-" + key, "aria-label": "Request " + task.id });
  card.append(
    element("div", { class: "card-top" }, element("span", { class: "request-id" }, "#" + task.id), priorityChip(task.priority),
      isNew ? chip("NEW", "red", "new-chip" + (glowing ? " attention" : "")) : null,
      editable ? element("span", { class: "card-grip", title: "Drag to another lane" }, icon("grip", true)) : null),
    descriptionButton(task, key),
    task.category ? element("div", { class: "card-tags" },
      chip(task.category, task.category === CONFIG.CATEGORIES[0] ? "teal" : "slate")) : null,
    element("div", { class: "card-meta" },
      task.requestingTeam ? chip(task.requestingTeam, "slate") : null,
      task.dueDate ? element("time", { datetime: task.dueDate, class: pastDue(task) ? "overdue" : "", title: pastDue(task) ? "Overdue" : "Due date" }, dueLabel(task)) : null)
  );
  if (!editable) {
    card.append(element("p", { class: "card-assignee" }, "Assignee · " + (task.assignedTo || CONFIG.UNASSIGNED)));
    return card;
  }
  card.append(
    element("label", { class: "card-field" }, "Assignee", quickSelect(record, "assignedTo", "Assignee")),
    element("label", { class: "card-field card-footer" }, "Move to", quickSelect(record, "status", "Quick-move status"))
  );
  card.addEventListener("dragstart", (event) => {
    if (event.target !== card) return;
    draggedKey = key;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", key);
    requestAnimationFrame(() => { if (draggedKey === key) card.classList.add("is-dragging"); });
  });
  card.addEventListener("dragend", stopDrag);
  return card;
}

function stopDrag() {
  draggedKey = "";
  for (const node of document.querySelectorAll(".is-drop, .is-dragging")) {
    node.classList.remove("is-drop", "is-dragging");
  }
}

function showBoard() {
  filterControls("board");
  const visible = filtered("board");
  const stages = valuesFor("status").filter((status) => preferences.hold || status !== ON_HOLD);
  const holdCount = visible.filter((record) => record.task.status === ON_HOLD).length;
  const hiddenHold = !preferences.hold && holdCount ? " · " + holdCount + " On Hold hidden" : "";
  $("board-count").textContent = (visible.length - (preferences.hold ? 0 : holdCount)) + " shown" + hiddenHold;
  const hold = $("hold-toggle");
  hold.setAttribute("aria-expanded", String(!!preferences.hold));
  hold.replaceChildren(icon("pause"), (preferences.hold ? "Hide" : "Show") + " On Hold", chip(holdCount, "slate"));
  const scroller = $("kanban-scroll");
  const left = scroller.scrollLeft;
  const root = $("kanban");
  root.style.setProperty("--lanes", stages.length);
  root.replaceChildren(...stages.map((status) => {
    const matching = visible.filter((record) => record.task.status === status)
      .sort((a, b) => CONFIG.PRIORITIES.indexOf(b.task.priority) - CONFIG.PRIORITIES.indexOf(a.task.priority)
        || b.task.createdAt.localeCompare(a.task.createdAt) || Number(b.task.id) - Number(a.task.id));
    const spotlight = (task) => $("highlight-mode").value === "all"
      || (Date.parse(task.createdAt) > Date.now() - 24 * HOUR && Date.parse(task.createdAt) <= Date.now());
    const lane = element("section", { class: "lane " + tone(status), "aria-label": status, id: status === PENDING ? "pending-lane" : null });
    lane.append(
      element("div", { class: "lane-header" }, element("span", {
        class: "lane-dot" + (status === PENDING && matching.some((record) => spotlight(record.task)) ? " attention" : ""),
        "aria-hidden": "true"
      }), element("h2", { class: "lane-title" }, status,
        status === PRINT_QUEUE ? element("span", { class: "lane-subtitle" }, "3D Print Queue") : null),
      element("span", { class: "lane-count", "aria-label": matching.length + " requests" }, matching.length),
      status === PENDING ? button("Add a request in Pending", "icon-button", () => go("intake"), icon("plus")) : null),
      element("div", { class: "lane-cards" }, matching.length
        ? matching.map((record) => taskCard(record, spotlight(record.task)))
        : element("p", { class: "lane-empty" }, "No matching requests"))
    );
    if (!canManage()) return lane;
    lane.addEventListener("dragover", (event) => {
      if (!draggedKey) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      lane.classList.add("is-drop");
    });
    lane.addEventListener("dragleave", (event) => {
      if (!lane.contains(event.relatedTarget)) lane.classList.remove("is-drop");
    });
    lane.addEventListener("drop", (event) => {
      if (!draggedKey) return;
      event.preventDefault();
      const key = event.dataTransfer.getData("text/plain");
      const allowed = key === draggedKey;
      stopDrag();
      if (allowed) run(() => editRecord(key, { status }));
    });
    return lane;
  }));
  scroller.scrollLeft = left;
}

function showPending(key) {
  filters.board = {};
  go("board");
  requestAnimationFrame(() => {
    $("kanban-scroll").scrollLeft = 0;
    if (!key) $("kanban-scroll").focus({ preventScroll: true });
    const card = key && $("card-" + key);
    if (!card) return;
    card.classList.add("spotlight");
    card.querySelector(".request-description").focus({ preventScroll: true });
    card.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  });
}

function orderRows(records) {
  return records.sort((a, b) => {
    const field = tableSort.field;
    const left = a.task[field];
    const right = b.task[field];
    if (!left || !right) {
      if (left !== right) return left ? -1 : 1;
    }
    let score;
    if (field === "id") score = Number(left) - Number(right);
    else if (field === "priority") score = CONFIG.PRIORITIES.indexOf(left) - CONFIG.PRIORITIES.indexOf(right);
    else if (field === "status") {
      const order = (value) => CONFIG.STATUSES.includes(value) ? CONFIG.STATUSES.indexOf(value) : CONFIG.STATUSES.length;
      score = order(left) - order(right) || left.localeCompare(right);
    } else score = left.localeCompare(right);
    return score * tableSort.direction || Number(a.task.id) - Number(b.task.id);
  });
}

function showTable() {
  filterControls("requests");
  const shown = orderRows(filtered("requests"));
  $("requests-count").textContent = shown.length + " of " + rows().length + " requests";
  $("export-csv").disabled = !shown.length;
  const head = element("tr");
  for (const [field, label] of RECORD_COLUMNS) {
    const selected = tableSort.field === field;
    const ariaSort = !SORTABLE.has(field) ? null : selected ? (tableSort.direction > 0 ? "ascending" : "descending") : "none";
    const sort = button("Sort by " + label, "sort-button", () => {
      tableSort.direction = selected ? -tableSort.direction : (field === "priority" ? -1 : 1);
      tableSort.field = field;
      showTable();
      $("sort-" + field).focus({ preventScroll: true });
    }, label, icon(selected ? (tableSort.direction > 0 ? "arrow-up" : "arrow-down") : "sort"));
    sort.id = "sort-" + field;
    head.append(element("th", { scope: "col", "aria-sort": ariaSort, class: field === "actions" ? "print-hide" : "" },
      SORTABLE.has(field) ? sort : label));
  }
  $("requests-headers").replaceChildren(head);
  $("request-rows").replaceChildren(...(shown.length ? shown.map(tableRow) : [
    element("tr", {}, element("td", { colspan: RECORD_COLUMNS.length, class: "empty-message" },
      rows().length ? "No requests match these filters." : "No requests yet. Use New Request to add one."))
  ]));
}

function tableRow(record) {
  const { task, key } = record;
  const selectableCell = (field, label, className) => element("td", { class: className },
    quickSelect(record, field, label), element("span", { class: "print-only" }, task[field]));
  return element("tr", {},
    element("td", { class: "request-id" }, task.id),
    element("td", { class: "date-cell" }, task.createdAt ? TABLE_DATE.format(new Date(task.createdAt)) : "—"),
    element("td", {}, task.requestingTeam || "—"),
    element("td", { class: "description-cell" }, descriptionButton(task, key)),
    element("td", {}, task.category || "—"),
    element("td", {}, priorityChip(task.priority)),
    element("td", { class: "date-cell" + (pastDue(task) ? " overdue" : "") }, dueLabel(task, TABLE_DATE)),
    selectableCell("assignedTo", "Assignee", "assignee-cell"),
    selectableCell("status", "Status", "status-cell"),
    element("td", { class: "print-hide" }, element("div", { class: "row-actions" },
      button("Edit request " + task.id, "icon-button", () => openTask(key), icon("edit")),
      button("Delete request " + task.id, "icon-button ghost-danger", () => openTask(key, true), icon("trash"))))
  );
}

function buildForm(prefix) {
  const groups = prefix === "intake" ? FORM_GROUPS : [
    ...FORM_GROUPS,
    ["Workflow", ["status", "notes"]]
  ];
  $(prefix + "-fields").replaceChildren(...groups.map(([heading, names]) => {
    return element("section", { class: "form-section" }, element("h3", {}, heading),
      element("div", { class: "field-grid" }, names.map((name) => {
        const definition = FIELDS[name];
        const id = prefix + "-" + name;
        const attrs = {
          id, name, required: definition.required ? "" : null, maxlength: definition.max, "aria-describedby": [definition.help ? id + "-help" : "", id + "-error"].filter(Boolean).join(" ")
        };
        const control = LISTS[name] ? element("select", attrs)
          : definition.type === "textarea" ? element("textarea", { ...attrs, rows: name === "description" ? 3 : 2 })
            : element("input", { ...attrs, type: definition.type || "text", autocomplete: "off" });
        const label = prefix === "task" && name === "assignedTo" ? "Assigned To" : definition.label;
        control.addEventListener("input", () => {
          fieldError(control, "");
          if (prefix === "task" && name === "referenceLink") updateReference(control.value.trim());
        });
        const adminOnly = prefix === "intake" && name === "assignedTo";
        return element("div", {
          class: "field" + (definition.full ? " full" : ""),
          "data-admin-only": adminOnly ? "" : null,
          hidden: adminOnly ? "" : null
        },
          element("label", { for: id }, label, definition.required ? element("span", { class: "required-mark", "aria-hidden": "true" }, " *") : null),
          control,
          definition.help ? element("small", { class: "field-help", id: id + "-help" }, definition.help) : null,
          element("small", { class: "field-error", id: id + "-error", hidden: "" }));
      }))
    );
  }));
}

function fillForm(prefix, task = {}) {
  for (const field of [...$(prefix + "-form").elements]) {
    if (!FIELDS[field.name]) continue;
    const definition = FIELDS[field.name];
    const value = task[field.name] ?? definition.initial ?? "";
    if (LISTS[field.name]) {
      const placeholder = definition.prompt || (!value ? "Select " + definition.label.toLowerCase() : "");
      fillOptions(field, valuesFor(field.name), value, placeholder);
    } else field.value = value;
    fieldError(field, "");
  }
}

function fieldError(input, message) {
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
  showMessage($(input.id + "-error"), message);
}

function readForm(form, previous = null) {
  const values = {};
  let invalid;
  for (const input of [...form.elements]) {
    const definition = FIELDS[input.name];
    if (!definition || input.disabled) continue;
    const value = input.value.trim();
    values[input.name] = value;
    const changed = !previous || value !== previous[input.name];
    let message = "";
    if (changed && definition.required && !value) message = "Enter " + definition.label.toLowerCase() + ".";
    else if (changed && definition.max && value.length > definition.max) message = "Use " + definition.max + " characters or fewer.";
    else if (input.name === "dueDate" && (input.validity.badInput || (value && !validDate(value)))) message = "Enter a valid due date.";
    else if (input.name === "referenceLink" && value && !referenceUrl(value)) message = "Enter a valid URL beginning with https:// or http://.";
    fieldError(input, message);
    if (message && !invalid) invalid = input;
  }
  if (invalid) invalid.focus();
  return invalid ? null : values;
}

function intakePreview() {
  $("intake-id").textContent = state.nextId || "—";
  $("intake-submit").disabled = !state.nextId || intakeBusy || connection !== "ready";
  showMessage($("intake-error"), connection === "error" ? connectionError : "");
  if (newlyCreatedKey) {
    const record = recordFor(newlyCreatedKey);
    if (record) $("intake-success-id").textContent = record.task.id;
    else $("intake-success").hidden = true;
  }
}

function updateReference(value) {
  const anchor = $("task-reference");
  const safe = referenceUrl(value);
  if (safe) anchor.href = safe;
  else anchor.removeAttribute("href");
  anchor.hidden = !safe;
}

function openTask(key, confirmDelete = false) {
  const record = recordFor(key);
  if (!record) return;
  const baseline = { ...record.task, description: descriptionFor(record.task) };
  activeTask = { key, baseline, version: record.version };
  if (canManage()) fillForm("task", baseline);
  updateReference(record.task.referenceLink);
  updateTaskModal();
  $("task-dialog").showModal();
  setTaskConfirm(confirmDelete);
}

function updateTaskModal() {
  if (!activeTask) return;
  const task = recordFor(activeTask.key)?.task;
  const editable = canManage();
  $("task-fields").hidden = !task || !editable;
  $("task-overview").hidden = !task || editable;
  $("task-footer").hidden = !editable;
  showMessage($("task-unavailable"), task ? "" : "This request was removed while the details were open.");
  $("task-delete").disabled = !task || !editable || connection !== "ready";
  $("task-save").disabled = !task || !editable || connection !== "ready";
  $("task-confirm-delete").disabled = !task || !editable || connection !== "ready";
  if (!task || !editable) updateReference(task?.referenceLink || "");
  if (!task) return;
  const added = task.createdAt ? " · Created " + DATE_TIME.format(new Date(task.createdAt)) : "";
  const updated = task.updatedAt ? " · Updated " + DATE_TIME.format(new Date(task.updatedAt)) : "";
  $("task-meta").textContent = "#" + task.id + added + updated;
  if (!$("task-confirm").hidden) $("task-confirm-text").textContent = "Delete request #" + task.id + "?";
  if (!editable) showTaskOverview(task);
}

function showTaskOverview(task) {
  const details = [
    ["Task Description", task.description, true],
    ["Status", task.status], ["Assigned To", task.assignedTo || CONFIG.UNASSIGNED],
    ["Requesting Team", task.requestingTeam], ["Requester Name", task.requesterName],
    ["Task Category", task.category], ["Priority", task.priority],
    ["Due Date", task.dueDate ? dueLabel(task, TABLE_DATE) : ""],
    ["Material / Print Notes", task.materialNotes, true]
  ];
  $("task-overview").replaceChildren(...details.filter(([, value]) => value).map(([label, value, full]) =>
    element("div", { class: full ? "field full" : "field" }, element("dt", {}, label), element("dd", {}, value))));
}

function setTaskConfirm(show) {
  const confirming = show && canManage();
  $("task-confirm").hidden = !confirming;
  $("task-actions").hidden = confirming;
  if (confirming) {
    updateTaskModal();
    $("task-cancel-delete").focus();
  }
}

async function apiRequest(action, values = {}, extra = "") {
  const epoch = sessionEpoch;
  let response;
  try {
    response = await fetch("/api/tracker" + extra, {
      ...(action ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...values, action })
      } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(18_000)
    });
  } catch {
    throw new Error("Could not reach the workspace. Try again when connected.");
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "Workspace request failed. Try again.");
    error.status = response.status;
    if (error.status === 401 && action !== "login" && epoch === sessionEpoch) lockWorkspace();
    throw error;
  }
  return result;
}

function loadPreferences() {
  const defaults = { theme: "dark", pulse: false, hold: false };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY));
    if (!saved) return defaults;
    return {
      theme: saved.theme === "light" ? "light" : "dark",
      pulse: saved.pulse === true,
      hold: saved.hold === true
    };
  } catch {
    return defaults;
  }
}

function savePreferences(patch) {
  Object.assign(preferences, patch);
  try { localStorage.setItem(PREF_KEY, JSON.stringify(preferences)); }
  catch {
    // Theme and view preferences still work for the current session.
  }
  renderCurrent();
}

function showWorkspaceStatus() {
  const labels = {
    connecting: "Connecting", ready: state.signInRequired ? ROLE_LABELS[state.role] : "Local workspace",
    locked: "Sign in", error: "Retry connection"
  };
  const online = connection === "ready";
  $("workspace-open").dataset.mode = connection;
  $("workspace-label").textContent = labels[connection];
  $("workspace-open").setAttribute("aria-label", labels[connection] + " settings");
  $("workspace-detail").textContent = online
    ? ROLE_LABELS[state.role] + " · " + (state.shared ? "Team workspace" : "Local workspace")
    : labels[connection];
  showMessage($("workspace-error"), connectionError);
  for (const id of ["export-json", "import-json", "import-browser"]) $(id).disabled = !online || !canManage();
  $("import-browser").hidden = !canManage() || !previousRequests.length;
  $("sign-out").hidden = !state.signInRequired || !online;
  $("workspace-refresh").disabled = !!refreshJob || connection === "locked";
}

function clearTaskDetails() {
  if ($("task-dialog").open) $("task-dialog").close();
  activeTask = null;
  fillForm("task");
  updateReference("");
  $("task-overview").replaceChildren();
  stopDrag();
}

function lockWorkspace() {
  sessionEpoch++;
  state = { revision: -1, records: [], reports: [], nextId: "", role: null, shared: true, signInRequired: true };
  connection = "locked";
  connectionError = "";
  if ($("workspace-dialog").open) $("workspace-dialog").close();
  clearTaskDetails();
  if ($("shortcuts-dialog").open) $("shortcuts-dialog").close();
  previousRequests = [];
  $("intake-success").hidden = true;
  if (!$("login-dialog").open) $("login-dialog").showModal();
  go(view, false, false);
}

function adoptWorkspace(result) {
  const roleChanged = result.role !== state.role;
  if (roleChanged || result.revision >= state.revision) state = result;
  connection = "ready";
  connectionError = "";
  if (roleChanged) {
    clearTaskDetails();
    previousRequests = canManage() ? previousBrowserRequests() : [];
    go(location.hash.slice(1) || view, false, false);
    return;
  }
  renderCurrent();
}

async function refreshWorkspace(manual = false) {
  if (refreshJob) return refreshJob;
  const epoch = sessionEpoch;
  refreshJob = (async () => {
    try {
      const result = await apiRequest();
      if (epoch !== sessionEpoch) return;
      adoptWorkspace(result);
      if (manual) toast("Workspace refreshed.");
    } catch (error) {
      if (error.status === 401 || epoch !== sessionEpoch) return;
      connection = "error";
      connectionError = error.message;
      renderCurrent();
      if (manual || state.revision < 0) toast(error.message, "red");
    }
  })();
  showWorkspaceStatus();
  try { await refreshJob; }
  finally {
    refreshJob = null;
    showWorkspaceStatus();
  }
}

async function writeRequest(action, values) {
  if (action !== "create" && !canManage()) throw new Error("Admin access is required for this action.");
  const epoch = sessionEpoch;
  try {
    const result = await apiRequest(action, values);
    if (epoch !== sessionEpoch) throw new Error("Sign in to continue.");
    adoptWorkspace(result);
    return result;
  } catch (error) {
    if (error.status === 403 || error.status === 409) refreshWorkspace();
    throw error;
  }
}

async function createRecord(values) {
  const fingerprint = JSON.stringify(values);
  if (intakeAttempt?.fingerprint !== fingerprint) intakeAttempt = { fingerprint, key: newKey() };
  const { record } = await writeRequest("create", { key: intakeAttempt.key, values });
  intakeAttempt = null;
  return record;
}

async function editRecord(key, fields, previous = recordFor(key)?.task) {
  if (!previous) throw new Error("This request is no longer in the tracker.");
  const patch = Object.fromEntries(Object.entries(fields).filter(([name, value]) => previous[name] !== value));
  if (!Object.keys(patch).length) return;
  const base = Object.fromEntries(Object.keys(patch).map((field) => [field, previous[field]]));
  const { record } = await writeRequest("update", { key, patch, base });
  toast("Request #" + record.task.id + (patch.status ? " moved to " + patch.status + "." : " updated."));
}

async function deleteRecord(key, version) {
  const record = recordFor(key);
  if (!record) throw new Error("This request was already removed.");
  await writeRequest("delete", { key, version });
  toast("Request #" + record.task.id + " deleted.");
}

function download(content, name, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = element("a", { href: url, download: name, hidden: "" });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function csvValue(value, guard = true) {
  const raw = String(value ?? "");
  const safe = guard && /^[\s\u0000-\u001f]*[=+@-]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportCsv() {
  if (!canManage()) return;
  const fields = [
    ["id", "Request ID"], ["createdAt", "Date"], ["requestingTeam", "Requesting Team"], ["description", "Task Description"],
    ["category", "Task Category"], ["priority", "Priority"], ["dueDate", "Due Date"],
    ["assignedTo", "Assigned To"], ["status", "Status"], ["requesterName", "Requester Name"],
    ["referenceLink", "Reference Link"],
    ["materialNotes", "Material / Print Notes"], ["updatedAt", "Updated At"], ["notes", "Mechanical Team Notes"]
  ];
  const lines = [fields.map(([, label]) => csvValue(label)).join(",")];
  for (const { task } of orderRows(filtered("requests"))) {
    lines.push(fields.map(([name]) => csvValue(name === "description" ? descriptionFor(task) : task[name], name !== "id")).join(","));
  }
  download(lines.join("\r\n") + "\r\n", "mechanical-requests-" + dateKey() + ".csv", "text/csv;charset=utf-8");
  toast("Filtered requests exported.");
}

async function exportBackup() {
  if (!canManage()) return;
  const payload = await apiRequest(null, {}, "?backup=1");
  download(JSON.stringify(payload, null, 2) + "\n", "mechanical-workspace-" + dateKey() + ".json", "application/json");
  toast("Workspace backup exported.");
}

function previousBrowserRequests() {
  try {
    const data = JSON.parse(localStorage.getItem("mechanical-team-tracker.v1"));
    return Array.isArray(data?.records) ? data.records.filter(({ demo }) => !demo).map(({ task }) => task) : [];
  } catch {
    return [];
  }
}

async function importBackup(backup) {
  const { added } = await writeRequest("import", { backup });
  toast(added ? added + " requests imported." : "Backup processed. Matching requests were skipped.");
}

function monthLabel(month) {
  return MONTH_DATE.format(new Date(month + "-01T00:00:00Z"));
}

function reportGroup(title, rows) {
  return element("section", { class: "panel report-panel" },
    element("h2", {}, title),
    rows.length ? element("table", { "aria-label": title + " breakdown" },
      element("thead", {}, element("tr", {}, element("th", { scope: "col" }, title), element("th", { scope: "col" }, "Requests"))),
      element("tbody", {}, rows.map(([label, count]) =>
        element("tr", {}, element("th", { scope: "row" }, label), element("td", {}, count)))))
      : element("p", { class: "muted" }, "No requests for this month."));
}

function showReports() {
  const select = $("report-month");
  const periods = state.reports.map(({ month }) => month);
  const selected = periods.includes(select.value) ? select.value : periods[0];
  if (select.dataset.periods !== periods.join(",")) {
    select.replaceChildren(...periods.map((month) => element("option", { value: month }, monthLabel(month))));
    select.value = selected || "";
    select.dataset.periods = periods.join(",");
  }
  const report = state.reports.find(({ month }) => month === selected);
  select.disabled = !report;
  $("export-report").disabled = !report;
  $("print-report").disabled = !report;
  $("report-caption").textContent = report ? monthLabel(report.month) : "";
  $("report-scope").hidden = !report;
  $("report-note").textContent = report
    ? (report.archivedAt ? "Archived " + DATE_TIME.format(new Date(report.archivedAt)) : "Current month") + " · Dhaka time"
    : "Reports will appear when the workspace connects.";
  $("report-metrics").replaceChildren(...(report ? REPORT_METRICS.map(([field, label, color]) =>
    element("div", { class: "panel report-metric tone-" + color }, element("span", {}, label), element("strong", {}, report[field]))) : []));
  $("report-breakdown").replaceChildren(...(report ? REPORT_GROUPS.map(([field, label]) => reportGroup(label, report[field])) : []));
}

function exportMonthlyReport() {
  if (!canManage()) return;
  const report = state.reports.find(({ month }) => month === $("report-month").value);
  if (!report) return;
  const fields = [
    ["Month", "Section", "Measure", "Value"],
    [report.month, "Report", "Status", report.archivedAt ? "Archived" : "Current month"],
    ...REPORT_METRICS.map(([field, label]) => [report.month, "Summary", label, report[field]]),
    ...REPORT_GROUPS.flatMap(([field, label]) => report[field].map(([name, count]) => [report.month, label, name, count]))
  ];
  const csv = fields.map((row) => row.map((value) => csvValue(value)).join(",")).join("\r\n") + "\r\n";
  download(csv, "mechanical-monthly-report-" + report.month + ".csv", "text/csv;charset=utf-8");
  toast("Monthly report exported.");
}

function renderCurrent() {
  const admin = canManage();
  for (const control of document.querySelectorAll("[data-admin-only]")) control.hidden = !admin;
  $("intake-assignedTo").disabled = !admin;
  const { theme, pulse } = preferences;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.pulse = pulse ? "on" : "off";
  $("pulse-toggle").setAttribute("aria-checked", String(pulse));
  const themeLabel = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";
  $("theme-toggle").setAttribute("aria-label", themeLabel);
  $("theme-toggle").title = themeLabel;
  $("theme-toggle").replaceChildren(icon(theme === "dark" ? "sun" : "moon"));
  const count = rows().filter(({ task }) => task.status === PENDING).length;
  $("new-alert").dataset.active = String(count > 0);
  $("new-alert").setAttribute("aria-label", "View " + count + " pending requests");
  $("new-count").textContent = count + " NEW";
  showWorkspaceStatus();
  if ($("task-dialog").open) updateTaskModal();
  if (view === "dashboard") showDashboard();
  if (view === "board" && !draggedKey) showBoard();
  if (view === "requests") showTable();
  if (view === "intake") intakePreview();
  if (view === "reports") showReports();
}

function go(target, pushHistory = true, focusHeading = true) {
  view = canOpenView(target) ? target : VIEWS[0];
  document.documentElement.dataset.view = view;
  if (pushHistory && location.hash !== "#" + view) history.pushState(null, "", "#" + view);
  if (!pushHistory && state.role && VIEWS.includes(target) && target !== view && location.hash === "#" + target) {
    history.replaceState(null, "", "#" + view);
  }
  for (const section of VIEWS) {
    $("view-" + section).hidden = section !== view;
    const tab = document.querySelector('[data-nav="' + section + '"]');
    if (section === view) {
      tab.setAttribute("aria-current", "page");
      const tabs = tab.parentElement;
      if (tab.offsetLeft < tabs.scrollLeft || tab.offsetLeft + tab.offsetWidth > tabs.scrollLeft + tabs.clientWidth) {
        tabs.scrollLeft = tab.offsetLeft;
      }
    } else tab.removeAttribute("aria-current");
  }
  renderCurrent();
  if (focusHeading) {
    window.scrollTo(0, 0);
    $("view-" + view).querySelector("h1").focus({ preventScroll: true });
  }
}

function setUpEvents() {
  document.querySelector(".skip-link").addEventListener("click", (event) => {
    event.preventDefault();
    $("main").focus();
    $("main").scrollIntoView({ block: "start" });
  });
  for (const trigger of document.querySelectorAll("[data-go], [data-nav]")) {
    trigger.addEventListener("click", (event) => {
      if (trigger.matches("a") && (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) return;
      event.preventDefault();
      go(trigger.dataset.go || trigger.dataset.nav);
    });
  }
  for (const trigger of document.querySelectorAll("[data-close]")) {
    trigger.addEventListener("click", () => $(trigger.dataset.close).close());
  }
  window.addEventListener("popstate", () => go(location.hash.slice(1), false));
  $("new-alert").addEventListener("click", () => showPending());
  $("pulse-toggle").addEventListener("click", () => savePreferences({ pulse: !preferences.pulse }));
  $("theme-toggle").addEventListener("click", () => savePreferences({ theme: preferences.theme === "dark" ? "light" : "dark" }));
  $("workload-view-all").addEventListener("click", () => showMember(""));
  $("highlight-mode").addEventListener("change", showBoard);
  $("hold-toggle").addEventListener("click", () => savePreferences({ hold: !preferences.hold }));
  $("shortcuts-open").addEventListener("click", () => $("shortcuts-dialog").showModal());
  $("export-csv").addEventListener("click", exportCsv);
  $("print-requests").addEventListener("click", () => window.print());

  $("intake-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (intakeBusy || connection !== "ready") return;
    const values = readForm(event.currentTarget);
    if (!values) return;
    intakeBusy = true;
    intakePreview();
    run(async () => {
      try {
        const record = await createRecord(values);
        newlyCreatedKey = record.key;
        fillForm("intake");
        const success = $("intake-success");
        success.replaceChildren(
          element("span", {}, "Request #", element("strong", { id: "intake-success-id" }, record.task.id), " submitted."),
          button("View the new request on the Kanban board", "button secondary", () => showPending(record.key), "View on board", icon("arrow-right", true)));
        success.hidden = false;
        toast("Request #" + record.task.id + " submitted.");
      } finally {
        setTimeout(() => { intakeBusy = false; intakePreview(); }, 320);
      }
    });
  });

  $("task-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!canManage() || !activeTask || taskBusy || !$("task-confirm").hidden) return;
    const { key, baseline } = activeTask;
    const values = readForm(event.currentTarget, baseline);
    if (!values) return;
    const patch = Object.fromEntries(Object.entries(values).filter(([field, value]) => baseline[field] !== value));
    taskBusy = true;
    run(async () => {
      try {
        await editRecord(key, patch, baseline);
        $("task-dialog").close();
      } finally { taskBusy = false; }
    });
  });
  $("task-delete").addEventListener("click", () => setTaskConfirm(true));
  $("task-cancel-delete").addEventListener("click", () => {
    setTaskConfirm(false);
    $("task-delete").focus();
  });
  $("task-confirm-delete").addEventListener("click", () => {
    if (!canManage() || !activeTask || taskBusy) return;
    taskBusy = true;
    run(async () => {
      try { await deleteRecord(activeTask.key, activeTask.version); }
      finally { taskBusy = false; }
    });
  });
  $("task-dialog").addEventListener("close", () => {
    activeTask = null;
    setTaskConfirm(false);
  });

  $("workspace-open").addEventListener("click", () => {
    if (connection === "locked") $("login-dialog").showModal();
    else $("workspace-dialog").showModal();
  });
  $("workspace-refresh").addEventListener("click", () => refreshWorkspace(true));
  $("login-dialog").addEventListener("cancel", (event) => event.preventDefault());
  $("login-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const submit = $("login-submit");
    if (submit.disabled) return;
    submit.disabled = true;
    showMessage($("login-error"), "");
    (async () => {
      try {
        await apiRequest("login", { key: $("access-key").value });
        sessionEpoch++;
        $("login-form").reset();
        $("login-dialog").close();
        if (refreshJob) await refreshJob;
        await refreshWorkspace();
        if (connection === "ready") $("view-" + view).querySelector("h1").focus();
      } catch (error) {
        showMessage($("login-error"), error.message);
        $("access-key").focus();
      } finally {
        submit.disabled = false;
      }
    })();
  });
  $("sign-out").addEventListener("click", () => run(async () => {
    await apiRequest("logout");
    fillForm("intake");
    intakeAttempt = null;
    lockWorkspace();
  }));
  $("export-json").addEventListener("click", () => run(exportBackup));
  $("import-json").addEventListener("click", () => $("backup-file").click());
  $("import-browser").addEventListener("click", () => run(() => importBackup(previousRequests)));
  $("backup-file").addEventListener("change", (event) => {
    const [file] = event.target.files;
    event.target.value = "";
    if (!file) return;
    run(async () => {
      if (file.size > 3_900_000) throw new Error("This backup is too large for one upload. Import it in smaller batches.");
      let data;
      try { data = JSON.parse(await file.text()); }
      catch { throw new Error("The selected file is not valid JSON."); }
      await importBackup(data);
    });
  });
  $("report-month").addEventListener("change", showReports);
  $("export-report").addEventListener("click", exportMonthlyReport);
  $("print-report").addEventListener("click", () => window.print());

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || document.querySelector("dialog[open]")) return;
    if (event.target.closest("input, select, textarea, [contenteditable]")) return;
    const target = VIEWS[Number(event.key) - 1];
    if (canOpenView(target)) {
      event.preventDefault();
      go(target);
    } else if (event.key.toLowerCase() === "n") {
      event.preventDefault();
      go("intake");
      $("intake-requestingTeam").focus();
    } else if (event.key === "/" && (view === "board" || view === "requests")) {
      event.preventDefault();
      $(view + "-search").focus();
    }
  });
  const refreshIfOpen = () => {
    if (!document.hidden && connection !== "locked") refreshWorkspace();
  };
  window.addEventListener("online", refreshIfOpen);
  document.addEventListener("visibilitychange", refreshIfOpen);
  setInterval(refreshIfOpen, CONFIG.REFRESH_MS);
}

const preferences = loadPreferences();
let state = { revision: -1, records: [], reports: [], nextId: "", role: null, shared: false, signInRequired: false };
let previousRequests = [];
let connection = "connecting";
let connectionError = "";
let sessionEpoch = 0;
let refreshJob;
let intakeAttempt;
let view = VIEWS[0];
const filters = { board: {}, requests: {} };
const tableSort = { field: "id", direction: 1 };
let draggedKey = "";
let newlyCreatedKey = "";
let intakeBusy = false;
let taskBusy = false;
let activeTask = null;

buildFilters("board");
buildFilters("requests");
buildForm("intake");
buildForm("task");
fillForm("intake");
setUpEvents();
go(location.hash.slice(1), false, false);
refreshWorkspace();
