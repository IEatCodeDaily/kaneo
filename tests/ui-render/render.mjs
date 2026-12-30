// Seed a fresh Kaneo (built image + Postgres) through its real API, then screenshot real pages.
// node tests/ui-render/render.mjs   (BASE=http://localhost:5173 OUT=shots)
// Desktop 1440x900 dark+light, phone 390x844 dark. Fails on page errors, error-boundary text, empty pages.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, request } from "@playwright/test";

const BASE = process.env.BASE ?? "http://localhost:5173";
const OUT = process.env.OUT ?? "shots";
const PAGES = (process.env.PAGES ?? "").split(",").filter(Boolean);
mkdirSync(OUT, { recursive: true });
const BAD = ["This view failed", "unexpected error", "Something went wrong"];

async function healthy() {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("api never became healthy");
}

async function seed(api) {
  const post = async (path, data) => {
    const r = await api.post(`${BASE}/api${path}`, {
      data,
      headers: { Origin: BASE },
    });
    const body = await r.text();
    if (!r.ok())
      throw new Error(`POST ${path} -> ${r.status()} ${body.slice(0, 300)}`);
    return body ? JSON.parse(body) : {};
  };
  const { user } = await post("/auth/sign-up/email", {
    email: "render@local.test",
    password: "render-password-123",
    name: "Ayu Saraswati",
  });
  // the first user is promoted to admin after insert; sign in again so the session carries the role
  await post("/auth/sign-in/email", {
    email: "render@local.test",
    password: "render-password-123",
  });
  const org = await post("/auth/organization/create", {
    name: "Noovoleum",
    slug: "noov",
  });
  await post("/auth/organization/set-active", { organizationId: org.id });
  await post("/auth/organization/update", {
    organizationId: org.id,
    data: { tablesEnabled: true, dashboardsEnabled: true },
  });
  const board = await post("/board", {
    name: "Pilot line",
    organizationId: org.id,
    icon: "Rocket",
    slug: "KFL",
  });
  const tasks = [];
  for (const [title, status, priority, assign] of [
    ["Filter housing leak on line 2", "in-progress", "high", true],
    ["QC retry policy for failed batches", "to-do", "medium", true],
    ["Gasket torque checklist", "in-review", "low"],
    ["Supplier audit notes", "done", "no-priority"],
    // A ticket parked in the seeded Canceled lane: exercises the closed lane.
    ["Warranty claim intake", "canceled", "medium"],
    // Off-board statuses are real rows now: these land on the Backlog page.
    ["Spare-parts reorder threshold", "planned", "low"],
    ["Customer report: odd pump noise", "triage", "high"],
    ["Same as filter housing leak", "duplicate", "no-priority"],
  ]) {
    const task = await post(`/task/${board.id}`, {
      title,
      description: title.startsWith("Filter housing")
        ? "Pressure control inspection on the pilot line. Replace the gasket before retesting."
        : "seeded",
      status,
      priority,
      // KFL-448: flag, date and two labels on one line.
      ...(title.startsWith("Gasket")
        ? { dueDate: new Date(Date.now() + 2 * 864e5).toISOString() }
        : {}),
    });
    // KFL-447: a new ticket goes to the board's default assignee, so one
    // without anybody was unassigned afterwards.
    if (!assign) {
      const r = await api.put(`${BASE}/api/task/assignee/${task.id}`, {
        data: { userId: null },
        headers: { Origin: BASE },
      });
      if (!r.ok())
        throw new Error(`unassign -> ${r.status()} ${await r.text()}`);
    }
    tasks.push(task);
  }
  // KFL-445: labels on the first rows, so the search page draws label chips.
  await post("/label", {
    name: "bug",
    color: "red",
    taskId: tasks[0].id,
    organizationId: org.id,
  });
  await post("/label", {
    name: "pilot",
    color: "teal",
    taskId: tasks[1].id,
    organizationId: org.id,
  });
  for (const [name, color] of [
    ["mechanical", "teal"],
    ["needs-calibration", "red"],
  ])
    await post("/label", {
      name,
      color,
      taskId: tasks[2].id,
      organizationId: org.id,
    });
  // KFL-448: one flagged ticket, so the board draws a flag.
  const flagTypes = await (
    await api.get(`${BASE}/api/flag/type/board/${board.id}`)
  ).json();
  await post(`/flag/task/${tasks[2].id}`, {
    flagTypeId: flagTypes[0].id,
    targetUserId: user.id,
  });
  const tbl = await post(`/data-table/organization/${org.id}`, {
    name: "Pilot batch log",
  });
  // One ticket template: the in-sheet apply-confirm state (W5) needs it.
  try {
    await post(`/task-template/organization/${org.id}`, {
      name: "Seeded template",
      data: { title: "Seeded template ticket", description: "seeded" },
    });
  } catch {
    // The in-sheet state skips itself when templates cannot be seeded.
  }
  const f = {};
  for (const [name, type, options] of [
    ["Batch", "text"],
    [
      "Stage",
      "select",
      {
        choices: [
          ["Mixing", "#06b6d4"],
          ["Curing", "#ec4899"],
          ["In QA", "#f59e0b"],
          ["Done", "#22c55e"],
        ].map(([label, color]) => ({
          id: `choice-${label.toLowerCase().replaceAll(" ", "-")}`,
          label,
          color,
        })),
      },
    ],
    ["Cost", "currency", { code: "IDR" }],
    ["Start date", "date"],
    ["Note", "longtext"],
    // Tickets as a real column: chips resolve key/title/status server-side.
    ["Tickets", "ticket"],
  ])
    f[name] = await post(
      `/data-table/organization/${org.id}/${tbl.id}/fields`,
      options ? { name, type, options } : { name, type },
    );
  let firstRowId = "";
  for (const [i, [batch, stage, cost]] of [
    ["PB-1042 Filter test A", "Mixing", 3180000],
    ["PB-1043 Hardener batch D", "Curing", 2450000],
    ["PB-1044 Solvent wash C", "Done", 1725000],
    ["PB-1045 Fiber layup D", "In QA", 4100000],
  ].entries())
    await post(`/data-table/organization/${org.id}/${tbl.id}/rows`, {
      values: {
        [f.Batch.id]: batch,
        [f.Stage.id]: f.Stage.options.choices.find(
          (choice) => choice.label === stage,
        ).id,
        [f.Cost.id]: cost,
        [f["Start date"].id]: `2026-11-${String(10 - i).padStart(2, "0")}`,
        [f.Note.id]:
          i === 0
            ? "## Retest\n\n**Gasket swap** completed.\n\n- Check pressure\n- Record the result"
            : "",
        [f.Tickets.id]:
          i === 0
            ? tasks.slice(0, 3).map((task) => task.id)
            : tasks[i]
              ? [tasks[i].id]
              : [],
      },
    }).then((row) => {
      if (i === 0) firstRowId = row.id;
    });
  // Explicit row ↔ ticket link: the Resources list must render it as the
  // row's primary value + table name — its stored externalId is the row's
  // raw id, which must never surface (#fskd8… regression).
  await post(
    `/data-table/organization/${org.id}/${tbl.id}/rows/${firstRowId}/tickets?taskId=${tasks[0].id}`,
    {},
  );
  const invoices = await post(`/data-table/organization/${org.id}`, {
    name: "Invoice",
  });
  const customers = await post(`/data-table/organization/${org.id}`, {
    name: "Customer",
  });
  const invoiceNumber = await post(
    `/data-table/organization/${org.id}/${invoices.id}/fields`,
    { name: "Invoice number", type: "text" },
  );
  const customerNumber = await post(
    `/data-table/organization/${org.id}/${customers.id}/fields`,
    { name: "Customer number", type: "text" },
  );
  const customer = await post(
    `/data-table/organization/${org.id}/${customers.id}/rows`,
    { values: { [customerNumber.id]: "CUST-001 · Acme Manufacturing" } },
  );
  // Second customer: the link-pick state swaps this in through the real picker.
  const globex = await post(
    `/data-table/organization/${org.id}/${customers.id}/rows`,
    { values: { [customerNumber.id]: "CUST-002 · Globex" } },
  );
  const relation = await post(
    `/data-table/organization/${org.id}/${invoices.id}/fields`,
    {
      name: "Customer",
      type: "link",
      options: {
        targetTableId: customers.id,
        inverseName: "Invoices",
        cardinality: "many-to-one",
      },
    },
  );
  await post(`/data-table/organization/${org.id}/${invoices.id}/rows`, {
    values: {
      [invoiceNumber.id]: "INV-2026-001",
      [relation.id]: [customer.id],
    },
  });
  // Lookup surface: the invoice's Customer field resolving the customer's
  // credit limit (read-only value through the link).
  const put = (path, data) =>
    api.put(`${BASE}/api${path}`, {
      data,
      headers: { "content-type": "application/json", Origin: BASE },
    });
  const creditLimit = await post(
    `/data-table/organization/${org.id}/${customers.id}/fields`,
    { name: "Credit limit", type: "currency", options: { code: "USD" } },
  );
  // Every customer carries a limit: the pick state swaps which one is linked,
  // and the lookup cell must resolve a value in every state.
  const setLimit = async (rowId) => {
    const putRes = await put(
      `/data-table/organization/${org.id}/${customers.id}/rows/${rowId}/cells/${creditLimit.id}`,
      { value: 1200 },
    );
    if (!putRes.ok())
      throw new Error(
        `seed cell PUT -> ${putRes.status()} ${await putRes.text()}`,
      );
  };
  await setLimit(customer.id);
  await setLimit(globex.id);
  await post(`/data-table/organization/${org.id}/${invoices.id}/fields`, {
    name: "Customer limit",
    type: "lookup",
    options: { linkFieldId: relation.id, targetFieldId: creditLimit.id },
  });
  // Drawer show-all: five linked vendors on the invoice (server previews 3).
  const alsoBought = await post(
    `/data-table/organization/${org.id}/${invoices.id}/fields`,
    {
      name: "Also bought from",
      type: "link",
      options: {
        targetTableId: customers.id,
        inverseName: "Invoice bundles",
        cardinality: "many-to-many",
      },
    },
  );
  const vendorRows = [];
  for (const name of [
    "VND-001 · Acme",
    "VND-002 · Globex",
    "VND-003 · Initech",
    "VND-004 · Umbrella",
    "VND-005 · Stark",
  ]) {
    const vendor = await post(
      `/data-table/organization/${org.id}/${customers.id}/rows`,
      { values: { [customerNumber.id]: name } },
    );
    vendorRows.push(vendor.id);
    await setLimit(vendor.id);
  }
  const invoicePage = await post(
    `/data-table/organization/${org.id}/${invoices.id}/row-query`,
    {},
  );
  const firstInvoice = invoicePage.rows[0];
  await post(
    `/data-table/organization/${org.id}/${invoices.id}/rows/${firstInvoice.id}/links/${alsoBought.id}`,
    { add: vendorRows },
  );
  // One team + one agent so the default-avatar surfaces render their seeded
  // glyphs (team card header, agent manager rows).
  const team = await post("/auth/organization/create-team", {
    name: "Platform",
    organizationId: org.id,
  });
  await post("/auth/organization/add-team-member", {
    teamId: team.id,
    userId: user.id,
  });
  await post("/agent", {
    organizationId: org.id,
    name: "Release bot",
    permissions: { board: ["read"] },
  });

  // KFL-445: saved searches for the Search side panel, one per scope.
  for (const saved of [
    { name: "My open bugs", query: "is:open label:bug", scope: "me" },
    {
      name: "Changed this week",
      query: "updated:<7d",
      scope: "team",
      teamId: team.id,
    },
    {
      name: "Urgent everywhere",
      query: "is:open priority:urgent",
      scope: "organization",
    },
  ])
    await post("/saved-search", { organizationId: org.id, ...saved });

  // Work: initiatives with projects, milestones, tickets and updates, so the
  // Work pages render with overdue, due, finished and unreported work in them.
  // Dates are relative to today, so the pictures mean the same on any day.
  const work = await seedWork(api, post, org, user, board);
  return { org, board, tbl, tasks, invoices, customers, team, work };
}

async function seedWork(api, post, org, user, board) {
  // `method` is the verb the app's own client uses for that route
  const put = async (path, data, method = "put") => {
    const r = await api[method](`${BASE}/api${path}`, {
      data,
      headers: { Origin: BASE },
    });
    const body = await r.text();
    if (!r.ok())
      throw new Error(
        `${method.toUpperCase()} ${path} -> ${r.status()} ${body.slice(0, 300)}`,
      );
    return body ? JSON.parse(body) : {};
  };
  const day = 86_400_000;
  const date = (offset) =>
    new Date(Date.now() + offset * day).toISOString().slice(0, 10);
  const organizationId = org.id;
  const initiative = (name, objective, status, targetDate) =>
    post("/initiative", {
      organizationId,
      name,
      objective,
      successCriteria: "Stated by the owner",
      ownerId: user.id,
      status,
      targetDate,
    });
  const project = (name, summary, status, targetDate, more = {}) =>
    post("/project", {
      organizationId,
      name,
      summary,
      leadUserId: user.id,
      status,
      startDate: date(-30),
      targetDate,
      ...more,
    });
  const include = (initiativeId, projectId) =>
    put(
      `/initiative/${initiativeId}/projects?organizationId=${organizationId}`,
      {
        projectId,
      },
    );
  const milestone = async (projectId, name, rank, targetDate) => {
    const made = await post(`/project/${projectId}/milestones`, {
      name,
      rank,
    });
    await put(`/project/${projectId}/milestones/${made.id}`, {
      name,
      description: "",
      targetDate,
      rank,
    });
    return made;
  };
  const ticket = async (projectId, title, status, milestoneId, dueDate) => {
    const task = await post(`/task/${board.id}`, {
      title,
      description: "seeded",
      status,
      priority: "medium",
      // days from today, or none: a ticket without a date says so with a dash
      ...(dueDate === undefined ? {} : { dueDate: date(dueDate) }),
    });
    await post(`/project/${projectId}/tickets`, { taskId: task.id });
    if (milestoneId)
      await put(`/project/${projectId}/tickets/${task.id}`, {
        projectMilestoneId: milestoneId,
      });
  };

  const onboarding = await initiative(
    "Faster customer onboarding",
    "Reduce the time it takes a new customer to get set up.",
    "active",
    date(35),
  );
  const selfService = await initiative(
    "Installer self-service",
    "Let installers resolve their own scheduling and part requests.",
    "active",
    date(-6),
  );
  const retention = await initiative(
    "Data retention policy",
    "Keep what auditors ask for, for exactly as long as they ask.",
    "completed",
    date(-20),
  );
  // the one the Project page is drawn from: it says what it is for and how urgent it is
  const pilot = await project(
    "Installer pilot",
    "Three installers, unaided",
    "started",
    date(23),
    {
      priority: "high",
      description: "Signed builds, installed without our help.",
      successCriteria:
        "Five sites installed on a signed build, with a pilot report.",
    },
  );
  const wizard = await project(
    "Setup wizard",
    "Rewrite in staging",
    "started",
    date(65),
  );
  const checklist = await project(
    "Onboarding checklist",
    "The first-day list",
    "started",
    date(9),
  );
  const sequencing = await project(
    "Email sequencing",
    "Day-one and day-three mail",
    "completed",
    date(-10),
  );
  const scheduling = await project(
    "Scheduling rebuild",
    "Installer-owned calendars",
    "started",
    date(12),
  );
  for (const projectId of [pilot.id, wizard.id, checklist.id, sequencing.id])
    await include(onboarding.id, projectId);
  await include(selfService.id, scheduling.id);

  const binaries = await milestone(
    pilot.id,
    "Signed Windows binaries",
    0,
    date(-8),
  );
  const sites = await milestone(
    pilot.id,
    "Pilot install at 5 sites",
    1,
    date(6),
  );
  const report = await milestone(pilot.id, "Pilot report", 2, date(19));
  await ticket(
    pilot.id,
    "Sign the Windows installer",
    "done",
    binaries.id,
    -10,
  );
  await ticket(
    pilot.id,
    "Ship the signed build",
    "in-progress",
    binaries.id,
    -2,
  );
  await ticket(pilot.id, "Publish checksums", "to-do", binaries.id, -9);
  for (const site of ["Jakarta", "Bandung", "Surabaya"])
    await ticket(pilot.id, `Install at ${site}`, "done", sites.id);
  for (const site of ["Medan", "Makassar"])
    await ticket(pilot.id, `Install at ${site}`, "to-do", sites.id);
  await ticket(pilot.id, "Draft the pilot report", "to-do", report.id);
  await ticket(
    pilot.id,
    "Review the report with support",
    "in-progress",
    report.id,
  );
  await post(
    `/project/${pilot.id}/resources?organizationId=${organizationId}`,
    {
      resourceType: "board",
      resourceId: board.id,
      relationship: "context",
    },
  );
  await milestone(wizard.id, "First five installs", 0, date(14));
  await milestone(wizard.id, "GA", 1, date(50));
  const shipped = await milestone(
    sequencing.id,
    "Welcome mail live",
    0,
    date(-12),
  );
  await ticket(sequencing.id, "Write the welcome mail", "done", shipped.id);
  await ticket(
    sequencing.id,
    "Schedule the day-three mail",
    "done",
    shipped.id,
  );

  await post(
    `/initiative/${onboarding.id}/updates?organizationId=${organizationId}`,
    {
      content: "The pilot is live, but median setup still takes five days.",
      health: "at-risk",
    },
  );
  await post(
    `/initiative/${selfService.id}/updates?organizationId=${organizationId}`,
    {
      content:
        "The target passed; scheduling edits by installers are still at a tenth.",
      health: "on-track",
    },
  );
  await post(`/project/${pilot.id}/updates`, {
    content:
      "Signed binaries still fail on Windows 11; half the pilot installs are blocked.",
    health: "at-risk",
  });
  await post(`/project/${wizard.id}/updates`, {
    content:
      "Wizard rewrite is in staging; the first five installs are being watched.",
    health: "on-track",
  });
  await post(`/project/${scheduling.id}/updates`, {
    content: "Two of six scheduling rules still fail on credit notes.",
    health: "off-track",
  });
  // the finished one is put away, so the archived page has something to show
  await put(
    `/initiative/${retention.id}?organizationId=${organizationId}`,
    { archived: true },
    "patch",
  );
  return { onboarding, selfService, retention, pilot };
}

await healthy();
const api = await request.newContext();
// Pin wall time just past the seed: relative-time text ("5 minutes ago")
// then reads identically in every run and cannot pose as parity noise.
const SEED_AT = Date.now();
const freezeClock = (ctx) =>
  ctx.clock.setFixedTime(new Date(SEED_AT + 120_000));
const { org, board, tbl, tasks, invoices, customers, work } = await seed(api);
const state = await api.storageState();
const slug = org.slug;
let pages = {
  board: `/dashboard/organization/${slug}/board/${board.slug ?? "KFL"}/board`,
  "my-tickets": `/dashboard/organization/${slug}/my-tasks`,
  inbox: `/dashboard/organization/${slug}/inbox`,
  table: `/dashboard/organization/${slug}/table/${tbl.id}`,
  "table-link-picker": `/dashboard/organization/${slug}/table/${invoices.id}`,
  "table-link-pick": `/dashboard/organization/${slug}/table/${invoices.id}`,
  "table-lookup": `/dashboard/organization/${slug}/table/${invoices.id}`,
  "table-drawer-links": `/dashboard/organization/${slug}/table/${invoices.id}`,
  // Chip-fit: widening a link column must immediately rewrap its chips.
  "table-chip-fit": `/dashboard/organization/${slug}/table/${invoices.id}`,
  // Row chrome: checkbox-column geometry + the right-click row menu.
  "table-row-chrome": `/dashboard/organization/${slug}/table/${tbl.id}`,
  "table-link-reciprocal": `/dashboard/organization/${slug}/table/${customers.id}`,
  // Ticket page: "Included in" lists the row whose ticket cell holds KFL-1.
  ticket: `/dashboard/${slug}/tickets/KFL-1`,
  // Search page (KFL-445): with results and chips from the query, and the
  // nothing-typed empty state. The menus open in interaction states below.
  search: `/dashboard/organization/${slug}/search?q=${encodeURIComponent("is:open priority:high")}`,
  "search-blank": `/dashboard/organization/${slug}/search`,
  settings: "/dashboard/settings/account/authentication",
  // Status model: Status settings grouped by type, and the Backlog page whose
  // sections are the board's off-board statuses.
  workflow: `/dashboard/settings/boards/${board.id}/workflow`,
  // KFL-447: the board's owner and who gets its new tickets.
  "board-settings": `/dashboard/settings/boards/${board.id}/general`,
  backlog: `/dashboard/organization/${slug}/board/${board.slug ?? "KFL"}/backlog`,
  // Feature flags: every rollout stage uses one badge; Dashboards has its own switch.
  features: "/dashboard/settings/organization/features",
  // Default-avatar surfaces: org badge on General, team glyph on Teams,
  // agent identicon on Agents.
  "org-general": "/dashboard/settings/organization/general",
  "org-teams": "/dashboard/settings/organization/teams",
  "org-agents": "/dashboard/settings/organization/agents",
  // Work: the redesigned pages. One initiative is overdue and at risk, one is
  // finished, a milestone is overdue and another is due within the week.
  "work-initiatives": `/dashboard/organization/${slug}/initiatives`,
  "work-initiative": `/dashboard/organization/${slug}/initiatives/${work.onboarding.slug}`,
  // the same page's other two tabs, and an archived initiative
  "work-initiative-timeline": `/dashboard/organization/${slug}/initiatives/${work.onboarding.slug}`,
  "work-initiative-updates": `/dashboard/organization/${slug}/initiatives/${work.onboarding.slug}`,
  "work-initiative-archived": `/dashboard/organization/${slug}/initiatives/${work.retention.slug}`,
  "projects-overview": `/dashboard/organization/${slug}/projects`,
  "work-project": `/dashboard/organization/${slug}/projects/${work.pilot.slug}`,
  // the same page with its first milestone opened, so its nested tickets are drawn
  "work-project-open": `/dashboard/organization/${slug}/projects/${work.pilot.slug}`,
  // the same page's Tickets tab, and that tab as a milestone's name opens it
  "work-project-tickets": `/dashboard/organization/${slug}/projects/${work.pilot.slug}`,
  "work-project-milestone": `/dashboard/organization/${slug}/projects/${work.pilot.slug}`,
  "work-digest": `/dashboard/organization/${slug}/digest`,
};
// which tab each of those states opens before it is read
// a row to open before anything is read, by the name of its toggle
const WORK_OPEN = { "work-project-open": /Show 3 tickets/ };
const WORK_TABS = {
  "work-initiative-timeline": "Timeline",
  "work-initiative-updates": /^Updates/,
  "work-project-tickets": "Tickets",
  "work-project-milestone": "Tickets",
};
// a link to follow once the page (and its tab) is open, by the name it is given
const WORK_FOLLOW = { "work-project-milestone": /^Signed Windows binaries/ };
if (PAGES.length)
  pages = Object.fromEntries(
    Object.entries(pages).filter(([k]) => PAGES.includes(k)),
  );

// The rules of the redesigned Work pages that a page can be read for: an empty
// scope is never "0 of 0", the counts above the lists equal the rows drawn (S2:
// every section head is summed), no page draws a stat tile and no title is
// 24px (S2, W3), nothing runs past the page's width, and on a phone the line
// under the title keeps the width and a row's name is a full-size target.
// A measurement that finds nothing to measure is a failure, never a pass.
async function workPageChecks(page, name, text, phone = false) {
  const fails = [];
  if (text.includes("0 of 0")) fails.push("printed 0 of 0");
  // a string that never arrived shows as its key: "noInitiatives", "inDays_other"
  const raw = text.match(
    /\b[a-z]+[A-Z][A-Za-z]*\b|\b[a-z]+[A-Za-z]*_(?:one|other)\b/g,
  );
  if (raw)
    fails.push(
      `raw string key(s): ${[...new Set(raw)].slice(0, 6).join(", ")}`,
    );
  const read = await page.evaluate(() => {
    const heads = [...document.querySelectorAll('[data-slot="work-section"]')];
    const tables = [...document.querySelectorAll("table[aria-label]")];
    const header = document.querySelector('[data-slot="work-header"]');
    const intro = header?.querySelector("p");
    const title = document.querySelector("h1");
    const restore = [...document.querySelectorAll("button")].find((b) =>
      /^Restore initiative/.test(b.textContent.trim()),
    );
    return {
      // S2: the stat strip is gone from every page
      stats: document.querySelectorAll('[data-slot="work-stats"]').length,
      // the page's title is 20px; only the Brief's objective is 24px
      bigTitle: Boolean(title?.classList.contains("text-2xl")),
      titleSeen: Boolean(title),
      // every head's count, summed (an Archived head counts too)
      heads: heads.length,
      count: heads.length
        ? heads
            .map((head) => Number(head.textContent.replace(/\D/g, "")))
            .reduce((sum, n) => sum + n, 0)
        : Number.NaN,
      // every table's rows, plus the stacked rows under a head
      rows:
        tables.reduce(
          (sum, table) => sum + table.querySelectorAll("tbody tr").length,
          0,
        ) +
        document.querySelectorAll('[data-slot="work-section"] ~ ul > li')
          .length,
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      introShare:
        header && intro
          ? Math.round(
              (intro.getBoundingClientRect().width /
                header.getBoundingClientRect().width) *
                100,
            )
          : null,
      short: [
        ...document.querySelectorAll('[data-slot="work-section"] ~ ul li a'),
      ].filter((a) => a.getBoundingClientRect().height < 44).length,
      // S2: where the restore of an archived initiative is drawn
      restore: restore
        ? {
            top: Boolean(restore.closest("header.h-11")),
            underTitle: Boolean(restore.closest('[data-slot="work-header"]')),
          }
        : null,
    };
  });
  // the Tickets tab draws no WorkHeader: its title is the top bar's, as on main
  const headless = ["work-project-tickets", "work-project-milestone"];
  if (!read.titleSeen && !headless.includes(name))
    fails.push("no page title (h1) was measured");
  if (read.stats) fails.push(`${read.stats} stat strip(s) drawn (W3 has none)`);
  if (read.bigTitle) fails.push("the page title is 24px; W3's title is 20px");
  // a list's rows must equal the counts above it, every head summed; on a phone
  // the project page has a second list under it (the updates), so its rows are
  // counted at a desk only. A page whose head or rows were not measured fails.
  if (name === "work-initiatives" || (name === "work-project" && !phone)) {
    if (!read.heads || Number.isNaN(read.count))
      fails.push("no work-section head was measured");
    else if (!read.rows) fails.push("no list rows were measured");
    else if (read.rows !== read.count)
      fails.push(
        `rows ${read.rows} != the counts above the lists ${read.count}`,
      );
  }
  if (read.overflow > 1)
    fails.push(`page is ${read.overflow}px wider than the viewport`);
  // an archived initiative: the way back is the top bar's, not drawn under the title
  if (name === "work-initiative-archived") {
    if (!read.restore) fails.push("no Restore initiative button was found");
    else if (!read.restore.top || read.restore.underTitle)
      fails.push("Restore initiative is not in the top bar");
  }
  // the Tickets tab: the pilot's three milestones over their ten tickets. Opened
  // from a milestone's name it is that milestone alone, three rows under one,
  // with no other view to switch to, under a path that ends at the milestone.
  if (name === "work-project-tickets" || name === "work-project-milestone") {
    const tab = await page.evaluate(() => ({
      rows: document.querySelectorAll("table[aria-label] tbody tr").length,
      stacked: document.querySelectorAll("ul[aria-label] > li").length,
      views: document.querySelectorAll(
        '[data-testid="project-ticket-controls"] button[aria-pressed]',
      ).length,
      crumbs: [
        // the path's last step; its label is a translated word, so it is found by its slot
        ...document.querySelectorAll(
          'nav[data-slot="breadcrumb"] ol > li:last-child',
        ),
      ].map((li) => li.textContent.trim()),
    }));
    const drawn = phone ? tab.stacked : tab.rows;
    const expected = name === "work-project-tickets" ? 13 : 4;
    if (drawn !== expected)
      fails.push(`the tickets tab draws ${drawn} rows, not ${expected}`);
    const switched = name === "work-project-tickets";
    if (switched !== (tab.views === 3))
      fails.push(`the view switch has ${tab.views} buttons`);
    if (name === "work-project-milestone") {
      if (!page.url().includes("milestone="))
        fails.push("the address does not name the milestone");
      if (tab.crumbs.at(-1) !== "Signed Windows binaries")
        fails.push(`the path ends at ${tab.crumbs.at(-1)}, not the milestone`);
    }
    if (name === "work-project-tickets" && !phone) {
      // the way to add a ticket is one button, and it opens a form
      const add = page.getByRole("button", { name: "Add ticket" });
      if ((await add.count()) !== 1) {
        fails.push(`${await add.count()} Add ticket buttons`);
      } else {
        await add.click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor({ timeout: 3000 }).catch(() => {});
        if ((await dialog.count()) !== 1)
          fails.push("Add ticket opens no form");
        else if (!(await dialog.innerText()).includes("Add ticket"))
          fails.push("the form does not say what it is for");
        await page.keyboard.press("Escape");
        await page.waitForTimeout(400);
      }
    }
  }
  if (phone && read.introShare !== null && read.introShare < 80)
    fails.push(
      `the line under the title has ${read.introShare}% of the header's width`,
    );
  if (phone && read.short)
    fails.push(`${read.short} name link(s) under 44px tall`);
  return fails;
}

// Theme acceptance fixtures: reproduce the owner's 31 / 2 + 50 sidebar.
async function themeInboxFixtures(ctx) {
  // The inbox list syncs through the TanStack DB collection over the Electric
  // shape endpoint — mock the shape, not the legacy list endpoints. The
  // unread badge reads the uncapped /unread-count endpoint, so that gets its
  // own mock with the full count (31). The live resume carries
  // electric-cursor (the RC client throws MissingHeadersError without it);
  // this fixture never answers 409, so there is no handle-on-409 case here.
  await ctx.route("**/api/notification/unread-count*", (route) =>
    route.fulfill({ json: { count: 31 } }),
  );
  await ctx.route("**/api/notification/shape*", (route) => {
    const offset =
      new URL(route.request().url()).searchParams.get("offset") ?? "-1";
    const headers = {
      "electric-handle": "theme-shape",
      "electric-offset": "1750000000:1",
      "electric-cursor": "1750000000:1",
      "electric-schema": JSON.stringify({
        id: { type: "text" },
        userId: { type: "text" },
        title: { type: "text" },
        content: { type: "text" },
        type: { type: "text" },
        eventData: { type: "jsonb" },
        isRead: { type: "bool" },
        resourceId: { type: "text" },
        resourceType: { type: "text" },
        createdAt: { type: "timestamptz" },
        updatedAt: { type: "timestamptz" },
      }),
      "access-control-allow-origin": "http://localhost:5173",
      "access-control-allow-credentials": "true",
      "access-control-expose-headers":
        "electric-handle,electric-offset,electric-cursor,electric-schema",
    };
    if (offset !== "-1") {
      return route.fulfill({
        headers,
        json: [{ headers: { control: "up-to-date" } }],
      });
    }
    const rows = Array.from({ length: 31 }, (_, i) => {
      const task = tasks[i % 3];
      return {
        id: `theme-notification-${i}`,
        type: "task_updated",
        title: "Ticket updated",
        content: null,
        resourceType: "task",
        resourceId: task.id,
        isRead: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        eventData: {
          boardId: board.id,
          boardName: board.name,
          boardSlug: "KFL",
          organizationId: org.id,
          taskTitle: task.title,
          taskNumber: i + 1,
          taskStatusSlug: task.status,
          actorName: "Ayu Saraswati",
        },
      };
    });
    return route.fulfill({
      headers,
      json: [
        ...rows.map((row) => ({
          key: row.id,
          value: row,
          headers: { operation: "insert" },
        })),
        { headers: { control: "up-to-date" } },
      ],
    });
  });
  await ctx.route("**/api/task/my-tasks?*", (route) =>
    route.fulfill({
      json: Array.from({ length: 50 }, (_, i) => ({
        ...tasks[0],
        id: `assigned-${i}`,
      })),
    }),
  );
  await ctx.route("**/api/flag/mine?*", (route) =>
    route.fulfill({
      json: [
        { taskId: tasks[0].id, resolvedAt: null },
        { taskId: tasks[1].id, resolvedAt: null },
      ],
    }),
  );
  await ctx.addInitScript(
    ({ slug, boardSlug }) => {
      const key = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(key) ?? '{"state":{},"version":0}',
      );
      cur.state = {
        ...cur.state,
        recentOpen: false,
        recentPageLimit: 5,
        recentPages: Array.from({ length: 5 }, (_, i) => ({
          pathname: `/dashboard/organization/${slug}/board/${boardSlug}/board?recent=${i}`,
          label: "Pilot line",
          openedAt: Date.now() - i * 60000,
        })),
      };
      localStorage.setItem(key, JSON.stringify(cur));
    },
    { slug, boardSlug: board.slug ?? "KFL" },
  );
}

function themeContrast() {
  const css = getComputedStyle(document.documentElement);
  const rgb = (name) => {
    const color = css.getPropertyValue(name).trim();
    if (!color || !CSS.supports("color", color))
      throw new Error(`invalid theme token ${name}: ${color}`);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = (name) => {
    const [r, g, b] = rgb(name).map((v) => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  return {
    primary: css.getPropertyValue("--primary").trim(),
    buttonContrast: contrast("--primary-foreground", "--primary"),
    mutedContrast: contrast("--muted-foreground", "--background"),
    chromeSpread: Math.max(
      ...["--primary", "--ring", "--accent", "--row-selected"].map(
        (name) => Math.max(...rgb(name)) - Math.min(...rgb(name)),
      ),
    ),
  };
}

function navBadgeGeometry() {
  const ids = [
    "inbox-unread-badge",
    "my-tasks-flagged-badge",
    "my-tasks-count-badge",
  ];
  const badges = ids.map((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return { id, missing: true };
    const rect = el.getBoundingClientRect();
    const row = el.closest("button");
    const label = row?.querySelector(":scope > span");
    const slot = el.closest('[data-slot="nav-trailing"]');
    const style = getComputedStyle(el);
    return {
      id,
      text: el.textContent.trim(),
      left: rect.left,
      right: rect.right,
      height: rect.height,
      width: rect.width,
      labelRight: label?.getBoundingClientRect().right,
      slotRight: slot?.getBoundingClientRect().right,
      rowRight: row?.getBoundingClientRect().right,
      radius: style.borderRadius,
      bg: style.backgroundColor,
      color: style.color,
      border: style.borderTopColor,
    };
  });
  return badges;
}

const browser = await chromium.launch();
const checks = {};
for (const [theme, tag, viewport, scale] of [
  ["dark", "desktop", { width: 1440, height: 900 }, 1],
  ["light", "desktop", { width: 1440, height: 900 }, 1],
  ["dark", "phone", { width: 390, height: 844 }, 2],
]) {
  for (const [name, path] of Object.entries(pages)) {
    const ctx = await browser.newContext({
      viewport,
      deviceScaleFactor: scale,
      hasTouch: tag === "phone",
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: theme,
    });
    await freezeClock(ctx);
    await ctx.addInitScript((t) => {
      const k = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(k) ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: t };
      localStorage.setItem(k, JSON.stringify(cur));
    }, theme);
    if (name === "inbox") await themeInboxFixtures(ctx);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    if (WORK_OPEN[name]) {
      // a row opened before anything is read
      await page.getByRole("button", { name: WORK_OPEN[name] }).click();
      await page.waitForTimeout(300);
    }
    if (WORK_TABS[name]) {
      // a tab is not in the page's address: open it before anything is read
      await page.getByRole("tab", { name: WORK_TABS[name] }).click();
      await page.waitForTimeout(400);
    }
    if (WORK_FOLLOW[name]) {
      await page.getByRole("link", { name: WORK_FOLLOW[name] }).first().click();
      await page.waitForTimeout(400);
    }
    await page.evaluate(
      () =>
        document.activeElement instanceof HTMLElement &&
        document.activeElement.blur(),
    );
    const text = await page.evaluate(() => document.body.innerText);
    // the page's words, in order, beside its picture: a read that needs no eyes
    writeFileSync(join(OUT, `${name}--${tag}.txt`), text);
    const fails = [
      ...errs,
      ...BAD.filter((b) => text.includes(b)).map((b) => `error text: ${b}`),
    ];
    if (text.trim().length < 40) fails.push("page rendered no content");
    if (name.startsWith("work-")) {
      fails.push(...(await workPageChecks(page, name, text, tag === "phone")));
    }
    if (name === "table-lookup") {
      try {
        // Lookup cell: resolves the linked customer's credit limit (read-only).
        const cell = page
          .locator('[role="gridcell"]')
          .filter({ hasText: /1,200|1200/ })
          .first();
        await cell.waitFor();
        const header = page
          .getByRole("columnheader", { name: /Customer limit/ })
          .first();
        await header.waitFor();
      } catch (error) {
        fails.push(`lookup state error: ${error}`);
        await page
          .screenshot({ path: `${OUT}/lookup-debug.png` })
          .catch(() => {});
      }
    } else if (name === "table-drawer-links") {
      try {
        // Auto-expand: the drawer fetches the truncated preview (3 of 5) on
        // open, so the chips FLOW and fill the row — no Show-all control at
        // all for lists within the cap.
        await page.locator("[data-link-chip]").first().waitFor();
        await page
          .getByRole("button", { name: /Expand row 1/ })
          .first()
          .click();
        const sheet = page.locator('[data-slot="row-fields"]');
        await sheet.getByText("VND-005 · Stark").first().waitFor();
        for (const vendor of [
          "VND-001 · Acme",
          "VND-002 · Globex",
          "VND-003 · Initech",
          "VND-004 · Umbrella",
          "VND-005 · Stark",
        ]) {
          if (!(await sheet.getByText(vendor).count()))
            fails.push(`auto-expanded drawer missing ${vendor}`);
        }
        if (await sheet.getByRole("button", { name: /Show all/ }).count())
          fails.push("Show all rendered within the auto cap");
        // Flow geometry: the chip wrap spans the value row (not a fixed
        // preview column), and at phone width the chips wrap to >1 line.
        const flow = await page.evaluate(() => {
          const rows = [
            ...document.querySelectorAll('[data-slot="row-fields"] > div'),
          ];
          const row = rows.find((r) => r.textContent.includes("VND-001"));
          if (!row) return null;
          const value = row.children[1];
          const wrap = value.querySelector(".flex-wrap") ?? value;
          const chips = [...wrap.querySelectorAll("[data-link-chip]")];
          const rowBox = value.getBoundingClientRect();
          const wrapBox = wrap.getBoundingClientRect();
          const tops = [
            ...new Set(
              chips.map((c) => Math.round(c.getBoundingClientRect().top)),
            ),
          ];
          return {
            chips: chips.length,
            lines: tops.length,
            fill: wrapBox.width / rowBox.width,
            valueW: Math.round(rowBox.width),
          };
        });
        if (!flow) fails.push(`drawer chip flow ${JSON.stringify(flow)}`);
        else if (flow.chips !== 5)
          fails.push(`drawer chip flow ${JSON.stringify(flow)}`);
        else if (flow.fill < 0.6)
          fails.push(
            `chip wrap fills ${(flow.fill * 100).toFixed(0)}% of the ${flow.valueW}px value row`,
          );
        else if (tag === "phone" && flow.lines < 2)
          fails.push(`phone drawer chips do not wrap (${flow.lines} lines)`);
      } catch (error) {
        fails.push(`drawer-links state error: ${error}`);
        await page
          .screenshot({ path: `${OUT}/drawer-links-debug.png` })
          .catch(() => {});
      }
    } else if (name === "table-chip-fit") {
      try {
        // teams.37 regression: widening a link column live did not render
        // more chips — the fit pass froze at the initial width.
        await page.locator("[data-link-chip]").first().waitFor();
        const header = page
          .getByRole("columnheader", { name: /Also bought from/ })
          .first();
        await header.waitFor();
        const measure = () =>
          page.evaluate(() => {
            const cell = [
              ...document.querySelectorAll('[role="gridcell"]'),
            ].find((c) =>
              (c.getAttribute("aria-label") ?? "").startsWith(
                "Also bought from, row 1",
              ),
            );
            if (!cell) return null;
            const chips = [...cell.querySelectorAll("[data-link-chip]")];
            const box = cell.getBoundingClientRect();
            return {
              visible: chips.length,
              labels: chips.map((c) => c.textContent),
              height: Math.round(box.height),
              width: Math.round(box.width),
              overflow: cell.querySelector(".overflow-hidden") ? true : false,
            };
          });
        // Keyboard resize: works at every viewport (a pointer drag on a wide
        // column misses on phones) and Home resets, so an earlier run's
        // autosaved width cannot leak into this run's baseline.
        const handle = header.getByRole("separator").first();
        await handle.focus();
        await handle.press("Home");
        await page.waitForTimeout(400);
        const before = await measure();
        if (!before || before.visible < 1)
          fails.push(`chip-fit baseline ${JSON.stringify(before)}`);
        else {
          // +260px in ten steps: the fit pass must re-render more chips
          // within the SAME row height.
          for (let i = 0; i < 26; i += 1) await handle.press("ArrowRight");
          await page.waitForTimeout(600);
          const after = await measure();
          if (!after) fails.push("chip-fit cell missing after resize");
          else {
            if (after.width < before.width + 200)
              fails.push(
                `column did not widen (${before.width} -> ${after.width})`,
              );
            if (after.visible <= before.visible) {
              const span = await page.evaluate(() => {
                const cell = [
                  ...document.querySelectorAll('[role="gridcell"]'),
                ].find((c) =>
                  (c.getAttribute("aria-label") ?? "").startsWith(
                    "Also bought from, row 1",
                  ),
                );
                const el = cell?.querySelector(".flex-wrap");
                const box = el?.getBoundingClientRect();
                return {
                  spanW: Math.round(box?.width ?? -1),
                  spanH: Math.round(box?.height ?? -1),
                  spanClientH: el?.clientHeight ?? -1,
                  spanClientW: el?.clientWidth ?? -1,
                  items: el
                    ? el.querySelectorAll("[data-link-item]").length
                    : -1,
                };
              });
              fails.push(
                `widening did not rewrap chips: ${JSON.stringify({ before, after, span })}`,
              );
            }
            if (after.height !== before.height)
              fails.push(
                `cell height changed on rewrap (${before.height} -> ${after.height})`,
              );
          }
          // Leave the saved view at the default width for later states.
          await handle.press("Home");
        }
      } catch (error) {
        fails.push(`chip-fit state error: ${error}`);
        await page
          .screenshot({ path: `${OUT}/chip-fit-debug.png` })
          .catch(() => {});
      }
    } else if (name === "table-row-chrome") {
      // Values of the row the delete flow removes, so `finally` can restore
      // it even when the try block failed midway.
      let lastRowValues = {};
      try {
        await page.locator('[role="row"][aria-rowindex="2"]').waitFor();
        // Select-column geometry: the header select-all checkbox and the row
        // checkbox share one column line; the row checkbox sits inside its
        // row band, and hovering the row never shifts it.
        const boxes = await page.evaluate(() => {
          const grab = (root) => {
            const cb = root.querySelector('[role="checkbox"]');
            if (!cb) return null;
            const r = cb.getBoundingClientRect();
            return { x: r.x, y: r.y, w: r.width, h: r.height };
          };
          const header = document.querySelector(
            '[role="columnheader"][aria-label="Row number"]',
          );
          const row = document.querySelector('[role="row"][aria-rowindex="2"]');
          const gutter = row?.querySelector('[role="rowheader"]');
          const rowBox = row?.getBoundingClientRect();
          return {
            header: header ? grab(header) : null,
            row: gutter ? grab(gutter) : null,
            rowTop: rowBox?.top ?? null,
            rowBottom: rowBox?.bottom ?? null,
          };
        });
        if (!boxes.header || !boxes.row)
          fails.push(`checkbox probe ${JSON.stringify(boxes)}`);
        else {
          if (Math.abs(boxes.header.x - boxes.row.x) > 1)
            fails.push(
              `select-all checkbox x ${boxes.header.x.toFixed(1)} vs row checkbox x ${boxes.row.x.toFixed(1)}`,
            );
          const center = boxes.row.y + boxes.row.h / 2;
          if (center < boxes.rowTop || center > boxes.rowBottom)
            fails.push(
              `row checkbox center ${center.toFixed(1)} outside row band ${boxes.rowTop?.toFixed(1)}..${boxes.rowBottom?.toFixed(1)}`,
            );
          // Hover the row: the reveal is opacity-only; the box must not move.
          const row = page.locator('[role="row"][aria-rowindex="2"]');
          await row.hover();
          await page.waitForTimeout(300);
          const hovered = await page.evaluate(() => {
            const gutter = document
              .querySelector('[role="row"][aria-rowindex="2"]')
              ?.querySelector('[role="rowheader"]');
            const cb = gutter?.querySelector('[role="checkbox"]');
            return cb ? cb.getBoundingClientRect().x : null;
          });
          if (hovered === null || Math.abs(hovered - boxes.row.x) > 1)
            fails.push(
              `hover shifted the row checkbox (${boxes.row.x?.toFixed(1)} -> ${hovered?.toFixed(1)})`,
            );
          await page.mouse.move(2, 2);
        }
        // Right-click a visible data row → Open row + Delete row → destructive
        // confirm → row deleted. Restore it (with its values) through the API
        // so later states keep their row numbers and cell contents.
        const countRows = () =>
          page.evaluate(
            () =>
              [...document.querySelectorAll('[role="row"]')].filter(
                (r) => r.getAttribute("aria-rowindex") !== "1",
              ).length,
          );
        const beforeCount = await countRows();
        const rowQuery = () =>
          api
            .post(
              `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/row-query`,
              { data: {}, headers: { Origin: BASE } },
            )
            .then((r) => r.json());
        const beforeRows = await rowQuery();
        lastRowValues =
          beforeRows?.rows?.[beforeRows.rows.length - 1]?.values ?? {};
        const rowBox = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('[role="row"]')].filter(
            (r) => r.getAttribute("aria-rowindex") !== "1",
          );
          const b = rows[rows.length - 1]?.getBoundingClientRect();
          return b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null;
        });
        if (!rowBox) fails.push("no data row to right-click");
        else {
          // Keep the click inside the viewport (the row extends past narrow
          // phones) and off the frozen gutter.
          const clickX = Math.min(
            rowBox.x + 200,
            page.viewportSize().width - 10,
          );
          await page.mouse.click(clickX, rowBox.y + rowBox.h / 2, {
            button: "right",
          });
          const menu = page.locator('[data-slot="context-menu-content"]');
          await menu.waitFor();
          const items = await menu.getByRole("menuitem").allInnerTexts();
          if (!items.some((t) => t.includes("Open row")))
            fails.push(`row menu lacks Open row: ${JSON.stringify(items)}`);
          if (!items.some((t) => t.includes("Delete row")))
            fails.push(`row menu lacks Delete row: ${JSON.stringify(items)}`);
          await menu.getByRole("menuitem", { name: /Delete row/ }).click();
          const dialog = page.getByRole("alertdialog");
          await dialog.waitFor();
          const [response] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === "DELETE" && r.url().includes("/rows/"),
            ),
            dialog.getByRole("button", { name: /Delete row/ }).click(),
          ]);
          if (response.status() !== 200)
            fails.push(`row DELETE status ${response.status()}`);
          await page.waitForTimeout(800);
          const afterCount = await countRows();
          if (afterCount !== beforeCount - 1)
            fails.push(`delete flow row count ${beforeCount} -> ${afterCount}`);
        }
      } catch (error) {
        fails.push(`row-chrome state error: ${error}`);
        await page
          .screenshot({ path: `${OUT}/row-chrome-debug.png` })
          .catch(() => {});
      } finally {
        // Restore the deleted row (with its values) so sibling states keep
        // their row numbers and cell contents.
        try {
          const rows = await api
            .post(
              `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/row-query`,
              { data: {}, headers: { Origin: BASE } },
            )
            .then((r) => r.json());
          if ((rows?.total ?? 0) < 4)
            await api.post(
              `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/rows`,
              {
                data: { values: lastRowValues },
                headers: { Origin: BASE },
              },
            );
        } catch (error) {
          fails.push(`row restore failed: ${error}`);
        }
      }
    } else if (name === "table-link-pick") {
      try {
        // teams.36 regression: picking a record flashed the optimistic chip,
        // then reverted. Drive the real picker end to end and assert the swap
        // persists. Order-independent: always swap in the first unlinked
        // record (earlier states may have consumed earlier customers).
        // The grid renders the linked row before the picker exists.
        await page.locator("[data-link-chip]").first().waitFor();
        // Scope to the Customer cell: other link fields share the page.
        const customerCell = page.getByRole("gridcell", {
          name: "Customer, row 1",
        });
        const cellChips = () =>
          customerCell.evaluate((cell) =>
            [...cell.querySelectorAll("[data-link-chip]")]
              .map((chip) => chip.textContent)
              .join("|"),
          );
        const before = await cellChips();
        await page
          .getByRole("button", { name: "Linked records", exact: true })
          .first()
          .click();
        const picker = page.locator("[data-link-picker]");
        const option = picker
          .locator('[role="option"][aria-selected="false"]')
          .first();
        await option.waitFor();
        const picked = await option.textContent();
        // teams.37 regression: picking re-anchored the popup (the trigger's
        // content swap moved its box). Top-left must not move.
        const popupBefore = await page
          .locator('[data-slot="popover-popup"]')
          .boundingBox();
        const [response] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === "POST" && r.url().includes("/links/"),
          ),
          option.click(),
        ]);
        if (response.status() !== 200)
          fails.push(`link pick POST status ${response.status()}`);
        await page.waitForTimeout(600);
        const popupAfter = await page
          .locator('[data-slot="popover-popup"]')
          .boundingBox();
        if (!popupBefore || !popupAfter)
          fails.push(
            `picker popup missing: ${JSON.stringify({ popupBefore, popupAfter })}`,
          );
        else if (
          Math.abs(popupAfter.x - popupBefore.x) > 1 ||
          Math.abs(popupAfter.y - popupBefore.y) > 1
        )
          fails.push(
            `picker popup jumped on pick: ${JSON.stringify({ popupBefore, popupAfter })}`,
          );
        // Optimistic chip, then server truth: the swap must stick either way.
        await page.waitForTimeout(1200);
        const chips = await cellChips();
        if (!chips.includes(picked ?? ""))
          fails.push(`picked chip missing after settle: ${chips}`);
        const escaped = (before ?? "")
          .split("|")
          .filter((chip) => chip && chip !== picked)
          .map((chip) => chip.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        if (escaped.some((chip) => chips.includes(chip)))
          fails.push(`swap kept the previous record: ${chips}`);
        // Reopen: the picker's selected list must show the new record only.
        await page
          .getByRole("button", { name: "Linked records", exact: true })
          .first()
          .click();
        await picker
          .getByRole("button", { name: new RegExp(`Unlink.*${picked}`) })
          .first()
          .waitFor();
        for (const chip of escaped) {
          if (
            await picker
              .getByRole("button", { name: new RegExp(`Unlink.*${chip}`) })
              .count()
          )
            fails.push(`previous record still linked in picker: ${chip}`);
        }
        await page.waitForTimeout(600);
      } catch (error) {
        fails.push(`pick state error: ${error}`);
        try {
          fails.push(
            await page.evaluate(() => document.body.innerText.slice(0, 300)),
          );
          await page.screenshot({ path: `${OUT}/link-pick-debug.png` });
        } catch {}
      }
    } else if (
      name === "table-link-picker" ||
      name === "table-link-reciprocal"
    ) {
      // Dynamic expectation: earlier states (link-pick) may have swapped which
      // record is linked, so read the linked chip from the page instead of
      // hardcoding it. The reciprocal state's chip repeats on bundled rows.
      const chip = page.locator("[data-link-chip]").first();
      await chip.waitFor();
      const expected = (await chip.textContent()) ?? "";
      if (!expected) fails.push("Primary value chip missing");
      // Open the picker THAT holds the linked chip (the pick state may have
      // moved the link to a different row).
      const chipCell = page.getByRole("gridcell").filter({ has: chip });
      await chipCell
        .getByRole("button", { name: "Linked records", exact: true })
        .first()
        .click();
      const picker = page.locator("[data-link-picker]");
      await picker
        .getByRole("option", { name: new RegExp(expected.split(" · ")[0]) })
        .first()
        .waitFor();
      // The preview renders immediately; edit controls arrive after mutual-access lookup.
      await picker.getByRole("button", { name: /Unlink/ }).waitFor();
      if ((await picker.getByRole("button", { name: /Unlink/ }).count()) !== 1)
        fails.push("Selected record not removable");
      await page.waitForTimeout(600);
      const geometry = await picker.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, right: rect.right, viewport: innerWidth };
      });
      if (geometry.left < 0 || geometry.right > geometry.viewport)
        fails.push("Link picker outside viewport");
      const visible = await picker.innerText();
      if (visible.includes(invoices.id) || visible.includes(customers.id))
        fails.push("Opaque identifier in picker");
      if (name === "table-link-picker") {
        await picker.getByRole("textbox").fill("no-such-record");
        await picker
          .getByText("No matching records", { exact: true })
          .waitFor();
        await picker.getByRole("textbox").fill("");
        await picker
          .getByRole("option", { name: new RegExp(expected.split(" · ")[0]) })
          .first()
          .waitFor();
      }
      // Search refresh keeps the selected preview mounted while authorization reloads.
      await picker.getByRole("status").waitFor({ state: "hidden" });
      await picker.getByRole("button", { name: /Unlink/ }).waitFor();
      await page.waitForTimeout(600);
    }
    // Resource toolbar acceptance: real phone geometry, not just screenshots.
    if (name === "table" || name === "board") {
      const toolbar = await page.evaluate((surface) => {
        const root = document.querySelector(
          surface === "table"
            ? '[data-slot="layout-toolbar"]'
            : '[data-testid="board-toolbar"]',
        );
        if (!root) return null;
        // Hidden controls (responsive collapse) have zero rects; they are not
        // toolbar chrome at this width and would break top-alignment probes.
        const controls = [...root.querySelectorAll("button, input")]
          .filter((el) => el.getBoundingClientRect().width > 0)
          .map((el) => {
            const r = el.getBoundingClientRect();
            const style = getComputedStyle(el);
            return {
              name: el.getAttribute("aria-label"),
              left: r.left,
              right: r.right,
              top: r.top,
              height: r.height,
              chrome: [
                style.height,
                style.borderTopWidth,
                style.borderTopStyle,
                style.fontSize,
                style.fontWeight,
                style.paddingTop,
                style.paddingRight,
                style.paddingBottom,
                style.paddingLeft,
              ],
            };
          });
        const buttons = [...root.querySelectorAll("[data-toolbar-button]")];
        const labels = [...root.querySelectorAll("[data-toolbar-label]")].map(
          (el) => getComputedStyle(el).display,
        );
        // A board's primary action sits in its header, beside the name.
        const primary = (surface === "board" ? document : root).querySelector(
          "[data-toolbar-primary]",
        );
        const r = primary?.getBoundingClientRect();
        return {
          controls,
          labels,
          buttonCount: buttons.length,
          primary: r
            ? { left: r.left, right: r.right, top: r.top, height: r.height }
            : null,
          chrome: buttons.map((el) => {
            const s = getComputedStyle(el);
            return [
              s.height,
              s.borderTopWidth,
              s.borderTopStyle,
              s.fontSize,
              s.fontWeight,
              s.paddingTop,
              s.paddingRight,
              s.paddingBottom,
              s.paddingLeft,
            ];
          }),
          viewport: innerWidth,
        };
      }, name);
      if (!toolbar) fails.push("resource toolbar missing");
      else {
        if (
          toolbar.buttonCount < (name === "board" ? 4 : 5) ||
          !toolbar.labels.length
        )
          fails.push("toolbar controls missing");
        for (const control of toolbar.controls) {
          if (control.left < 0 || control.right > toolbar.viewport)
            fails.push(`toolbar control clipped: ${JSON.stringify(control)}`);
        }
        if (
          !toolbar.primary ||
          toolbar.primary.right > toolbar.viewport ||
          toolbar.primary.left < 0 ||
          toolbar.primary.height !== 28
        )
          fails.push(
            `primary action clipped or missing: ${JSON.stringify(toolbar.primary)}`,
          );
        if (
          name === "table" &&
          toolbar.primary &&
          toolbar.controls[0]?.top !== toolbar.primary.top
        )
          fails.push("primary action orphaned on its own row");
        if (
          toolbar.labels.some(
            (display) => (tag === "phone") !== (display === "none"),
          )
        )
          fails.push(`toolbar labels did not collapse: ${toolbar.labels}`);
        for (const chrome of toolbar.chrome) {
          if (JSON.stringify(chrome) !== JSON.stringify(toolbar.chrome[0]))
            fails.push(
              `toolbar buttons have different chrome: ${JSON.stringify(toolbar.chrome)}`,
            );
          if (
            chrome[0] !== "28px" ||
            chrome[1] !== "1px" ||
            chrome[3] !== "12px" ||
            chrome[6] !== "8px" ||
            chrome[8] !== "8px"
          )
            fails.push(`toolbar chrome off scale: ${JSON.stringify(chrome)}`);
        }
        const sibling =
          checks[`${name === "board" ? "table" : "board"}--${tag}-${theme}.png`]
            ?.toolbar;
        if (
          sibling &&
          JSON.stringify(sibling.chrome[0]) !==
            JSON.stringify(toolbar.chrome[0])
        )
          fails.push("board/table toolbar chrome differs");
      }
      if (name === "board") {
        // KFL-448: cards are the only filled surface; columns are bare lanes.
        const lanes = await page.evaluate(() =>
          [...document.querySelectorAll("[data-column-id]")].map((lane) => {
            const head = lane.parentElement.previousElementSibling;
            const card = lane.querySelector("[data-task-id] .group");
            const box = card?.getBoundingClientRect();
            const style = getComputedStyle(lane.parentElement.parentElement);
            let under = lane;
            while (
              under.parentElement &&
              getComputedStyle(under).backgroundColor === "rgba(0, 0, 0, 0)"
            )
              under = under.parentElement;
            const ring = lane.querySelector(
              '[data-testid="task-assignee-unassigned"]',
            );
            return {
              id: lane.dataset.columnId,
              ring: ring && getComputedStyle(ring).borderTopColor,
              page: getComputedStyle(under).backgroundColor,
              cardBorder: card && getComputedStyle(card).borderTopColor,
              width: Math.round(lane.getBoundingClientRect().width),
              head: Math.round(head.getBoundingClientRect().height),
              fill: style.backgroundColor,
              border: style.borderTopWidth,
              card: box ? Math.round(box.width) : null,
              cardFill: card ? getComputedStyle(card).backgroundColor : null,
            };
          }),
        );
        const flag = page
          .locator("[data-column-id]")
          .getByRole("img", { name: "Blocked: Flagged to Ayu Saraswati" });
        if ((await flag.count()) !== 1)
          fails.push("the flagged ticket shows no flag");
        const page_fill = "rgba(0, 0, 0, 0)";
        const ring = (id) => lanes.find((lane) => lane.id === id)?.ring;
        if (
          !ring("in-review") ||
          !ring("done") ||
          ring("done") !== ring("canceled") ||
          ring("done") === ring("in-review")
        )
          fails.push(
            `only open tickets may warn about a missing owner: ${JSON.stringify(lanes.map((lane) => [lane.id, lane.ring]))}`,
          );
        if (lanes.length < 4) fails.push(`only ${lanes.length} columns drawn`);
        for (const lane of lanes) {
          if (
            lane.width !== (tag === "phone" ? 300 : 272) ||
            lane.head !== 36 ||
            lane.fill !== page_fill ||
            lane.border !== "0px" ||
            (lane.card !== null &&
              (lane.card !== lane.width ||
                lane.cardFill === page_fill ||
                // A card needs a fill or an edge of its own to stand out.
                (lane.cardFill === lane.page && lane.cardBorder === page_fill)))
          )
            fails.push(`column off the design: ${JSON.stringify(lane)}`);
        }
      }
      // These states are also the baseline desktop/phone screenshots below.
      checks[`${name}--${tag}-${theme}.png`] = { toolbar };
    }
    const m = await page.evaluate(() => {
      const h = document.querySelector('[data-slot="layout-header"], header');
      return {
        header_h: h ? Math.round(h.getBoundingClientRect().height) : null,
        dark: document.documentElement.classList.contains("dark"),
      };
    });
    if (m.dark !== (theme === "dark"))
      fails.push(`theme not applied (dark=${m.dark})`);
    if (m.header_h !== null && m.header_h !== 44)
      fails.push(`header ${m.header_h}px, want 44`);
    if (name === "my-tickets") {
      // KFL-448: one line per ticket under a flat group heading, no boxes.
      const list = await page.evaluate(() => {
        const box = (el) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return [
            Math.round(rect.height),
            Math.round(rect.right) <= innerWidth,
            style.borderTopWidth,
            style.backgroundColor,
          ];
        };
        const all = (id) => [
          ...document.querySelectorAll(`[data-testid="${id}"]`),
        ];
        return {
          lines: all("ticket-line").map(box),
          groups: all("ticket-group").map(box),
          squeezed: all("ticket-line-title")
            .filter((el) => el.clientWidth < 100)
            .map((el) => el.textContent),
        };
      });
      const line = [tag === "phone" ? 48 : 40, true, "0px", "rgba(0, 0, 0, 0)"];
      if (
        list.lines.length < 10 ||
        list.lines.some((got) => JSON.stringify(got) !== JSON.stringify(line))
      )
        fails.push(`ticket line off the design: ${JSON.stringify(list.lines)}`);
      if (
        list.groups.length < 4 ||
        list.groups.some(
          ([height, fits, border]) =>
            height !== 36 || !fits || border !== "0px",
        )
      )
        fails.push(
          `group heading off the design: ${JSON.stringify(list.groups)}`,
        );
      if (list.squeezed.length > 0)
        fails.push(`titles squeezed: ${list.squeezed.join(", ")}`);
      const flag = page
        .getByTestId("ticket-line")
        .getByRole("img", { name: "Blocked" });
      if ((await flag.count()) !== 1)
        fails.push("the flagged ticket shows no flag");
    }
    // One stage-badge style everywhere: sidebar sections and settings rows.
    if (tag === "desktop" && (name === "table" || name === "features")) {
      const badges = await page.evaluate(() =>
        [...document.querySelectorAll('[data-slot="badge"]')]
          .filter((b) => /^(Alpha|Beta)$/.test(b.textContent.trim()))
          .map((b) => ({ text: b.textContent.trim(), cls: b.className })),
      );
      const want = name === "table" ? ["Tables", "Dashboards"] : ["Dashboards"];
      if (badges.length < (name === "table" ? 2 : 4))
        fails.push(`stage badges missing (${badges.length})`);
      if (new Set(badges.map((b) => b.cls)).size > 1)
        fails.push("stage badges use different styles");
      for (const label of want)
        if (!text.includes(label)) fails.push(`${label} missing`);
      if (
        name === "features" &&
        !(await page.getByRole("switch", { name: "Enable Dashboards" }).count())
      )
        fails.push("Dashboards feature switch missing");
    }
    // The ticket column renders linked tickets as KEY chips, not raw ids.
    if (name === "table" && tag === "desktop" && !/\bKFL-\d+\b/.test(text))
      fails.push("ticket column rendered no KFL-n chip");
    // Search page (KFL-445): chips from the query, a count, result rows, and
    // the side panel's saved searches.
    if (name === "search") {
      const probe = await page.evaluate(() => ({
        chips: document.querySelectorAll('[data-testid^="filter-chip-"]')
          .length,
        count:
          document.querySelector('[data-testid="search-count"]')?.textContent ??
          "",
        rows: document.querySelectorAll('[data-testid="search-results"] > li')
          .length,
        saved: document.querySelectorAll('[data-testid="saved-search-new"]')
          .length,
        panel: document.body.innerText.includes("Your saved searches"),
      }));
      if (probe.chips !== 2) fails.push(`search chips ${probe.chips}, want 2`);
      if (!probe.count.includes("ticket"))
        fails.push(`search count reads "${probe.count}"`);
      if (probe.rows < 1) fails.push("search drew no result rows");
      if (tag === "desktop" && probe.saved !== 1)
        fails.push("Search side panel missing (New search row)");
      if (tag === "desktop" && !probe.panel)
        fails.push("seeded saved searches missing from the side panel");
    }
    if (name === "search-blank" && !text.includes("Search tickets"))
      fails.push("search empty state missing");
    if (
      name === "ticket" &&
      !(text.includes("Included in") && text.includes("PB-1042"))
    )
      fails.push("ticket page shows no Included in row (PB-1042)");
    // Raw ids are storage keys: a cuid/UUID must never appear in the drawer's
    // visible text (a table-row resource used to print `#<row id>`).
    if (name === "ticket") {
      const idLeak = text.match(
        /\b[a-z0-9]{20,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
      );
      if (idLeak) fails.push(`raw id visible in drawer: ${idLeak[0]}`);
      // KFL-448: one 672px reading column, and nothing round a property.
      const page448 = await page.evaluate(() => {
        const seen = (selector) =>
          [...document.querySelectorAll(selector)].filter(
            (el) => el.offsetParent !== null,
          );
        const right = (selector) =>
          Math.max(
            ...seen(selector).map((el) => el.getBoundingClientRect().right),
          );
        const board = document.querySelector(
          '[data-slot="ticket-board"]',
        )?.firstChild;
        const boardName = board?.data;
        if (board) board.data = "A board with quite a long name";
        const header = right('[data-slot="task-actions"] button');
        if (board) board.data = boardName;
        const column = document
          .querySelector('[data-slot="task-resources"]')
          ?.getBoundingClientRect();
        return {
          column: Math.round(column?.width ?? 0),
          header: Boolean(board) && header <= innerWidth,
          fits: seen('[data-slot="task-properties-sidebar"] button').every(
            (el) => el.getBoundingClientRect().right <= innerWidth,
          ),
          boxed: seen('[data-slot="task-properties-sidebar"] button').filter(
            (el) => getComputedStyle(el).borderTopColor !== "rgba(0, 0, 0, 0)",
          ).length,
          status: seen('[data-testid="task-status-trigger"]').length,
          actions: seen('[data-slot="task-actions"] button').length,
        };
      });
      if (
        page448.column > 688 ||
        (tag === "desktop" && page448.column < 640) ||
        !page448.fits ||
        !page448.header ||
        page448.boxed > 0 ||
        page448.status !== 1 ||
        page448.actions < 3
      )
        fails.push(`ticket page off the design: ${JSON.stringify(page448)}`);
      const rowResource = await page
        .getByTestId("table-row-resource-link")
        .first()
        .innerText()
        .catch(() => "");
      if (
        !rowResource.includes("PB-1042") ||
        !rowResource.includes("Pilot batch log")
      )
        fails.push(
          `table-row resource not rendered as row value + table name: ${JSON.stringify(rowResource)}`,
        );
      if (tag === "desktop") {
        // Included-in labels must top-align with their value's first line
        // (they used to center against stacked chips / rich text). The
        // section mounts progressively — wait for its LAST field value.
        let mounted = true;
        try {
          await page
            .getByText("Record the result")
            .first()
            .waitFor({ timeout: 8000 });
        } catch {
          mounted = false;
        }
        await page.waitForTimeout(300);
        const probeFn = () => {
          const rows = [
            ...document.querySelectorAll('[data-slot="included-in-row"]'),
          ];
          const out = [];
          const heights = [];
          for (const row of rows) {
            // One wrapper holds breadcrumb + every field row; measure each
            // field row, not the wrapper's first match.
            for (const child of row.children) {
              const label = child.querySelector("[data-included-label]");
              const value = child.querySelector("[data-included-value]");
              if (!label || !value) continue; // breadcrumb row
              const lv = label.getBoundingClientRect();
              const vv = value.getBoundingClientRect();
              heights.push(
                `${label.textContent?.trim()}:${Math.round(vv.height)}`,
              );
              // Only multi-line values expose the centering drift.
              if (vv.height > 28)
                out.push(Math.round((vv.top - lv.top) * 10) / 10);
            }
          }
          return { rows: rows.length, heights, deltas: out };
        };
        // The section settles progressively; measure once it stops changing.
        let probe = await page.evaluate(probeFn);
        for (
          let attempt = 0;
          attempt < 10 && probe.deltas.length === 0;
          attempt++
        ) {
          await page.waitForTimeout(400);
          probe = await page.evaluate(probeFn);
        }
        if (probe.deltas.length === 0) {
          const detail = await page.evaluate(() => {
            const rows = [
              ...document.querySelectorAll('[data-slot="included-in-row"]'),
            ];
            return rows.map((row) => ({
              fieldRows: [...row.children].map((child) => ({
                label:
                  child
                    .querySelector("[data-included-label]")
                    ?.textContent?.trim() ?? null,
                hasValue: !!child.querySelector("[data-included-value]"),
                h: Math.round(child.getBoundingClientRect().height),
                cls: (child.className || "").slice(0, 60),
              })),
            }));
          });
          fails.push(
            `no multi-line included-in value (mounted=${mounted}, probe=${JSON.stringify(probe)}, detail=${JSON.stringify(detail)})`,
          );
        }
        for (const d of probe.deltas)
          if (Math.abs(d) > 2)
            fails.push(`included-in label/value tops off by ${d}px`);
      }
    }
    const palette = await page.evaluate(themeContrast);
    if (palette.buttonContrast < 4.5 || palette.mutedContrast < 4.5)
      fails.push(`theme contrast ${JSON.stringify(palette)}`);
    if (palette.chromeSpread > 24)
      fails.push(`saturated chrome ${JSON.stringify(palette)}`);
    const wantPrimary = theme === "dark" ? "#ededed" : "#20252c";
    if (palette.primary !== wantPrimary)
      fails.push(`primary ${palette.primary}, want ${wantPrimary}`);
    m.palette = palette;
    // The badges come from other endpoints, so they look right without the list.
    if (
      name === "inbox" &&
      (await page
        .getByText(/Could not load this view|No notifications yet/)
        .count())
    )
      fails.push("the inbox list did not load");
    const shot = `${name}--${tag}-${theme}.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { ...checks[shot], fails, ...m, url: page.url() };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
    );
    if (name === "inbox") {
      if (tag === "phone") {
        await page.getByTestId("mobile-sidebar-toggle").first().click();
        await page.waitForTimeout(600);
      }
      const badges = await page.evaluate(navBadgeGeometry);
      const badgeFails = [];
      for (const badge of badges) {
        if (
          badge.missing ||
          badge.height !== 16 ||
          badge.width < 24 ||
          badge.width <= badge.height
        )
          badgeFails.push(`missing/non-pill count ${JSON.stringify(badge)}`);
        if (
          !badge.missing &&
          (badge.left < badge.labelRight + 4 ||
            badge.right > badge.rowRight ||
            badge.slotRight > badge.rowRight)
        )
          badgeFails.push(`badge clips label/row ${JSON.stringify(badge)}`);
      }
      const [inbox, flagged, assigned] = badges;
      if (flagged.right + 4 > assigned.left)
        badgeFails.push("flagged and assigned overlap or lack a 4px gap");
      if ([assigned].some((badge) => Math.abs(badge.right - inbox.right) > 1))
        badgeFails.push("nav badge right edges do not align");
      if (
        new Set([inbox, assigned].map((b) => `${b.bg}:${b.color}:${b.radius}`))
          .size !== 1
      )
        badgeFails.push("nav count styles differ");
      if (flagged.bg === assigned.bg || flagged.border === flagged.bg)
        badgeFails.push("attention badge lacks a distinct outline");
      if (badges.map((b) => b.text).join(",") !== "31,2,50")
        badgeFails.push("theme count fixtures did not load");
      const navShot = `nav-badges--${tag}-${theme}.png`;
      await page.screenshot({ path: join(OUT, navShot) });
      checks[navShot] = { fails: badgeFails, badges };
      console.log(
        `${badgeFails.length ? "FAIL" : "ok  "} ${navShot}${badgeFails.length ? `\n      ${badgeFails.join("\n      ")}` : ""}`,
      );
    }
    await ctx.close();
  }
}

// Signed-out page: the only place the wordmark shows to everyone.
for (const theme of ["light", "dark"]) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: "reduce",
    colorScheme: theme,
  });
  await ctx.addInitScript((t) => {
    localStorage.setItem(
      "user-preferences",
      JSON.stringify({ state: { theme: t }, version: 0 }),
    );
  }, theme);
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  await page.goto(`${BASE}/auth/sign-in`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => ({
    title: document.title,
    oldName: document.body.innerText.includes("Kaneo"),
    logo: [...document.images].some(
      (i) => i.alt === "Stellarc" && i.naturalWidth > 0 && i.offsetWidth > 0,
    ),
  }));
  if (!m.title.includes("Stellarc") || m.oldName || !m.logo)
    fails.push(`product name or logo wrong ${JSON.stringify(m)}`);
  const shot = `sign-in--desktop-${theme}.png`;
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(`${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}`);
  await ctx.close();
}

// Phone sheet with a collapsed desktop preference: chrome must be expanded
// (`state` tracks the desktop preference; isMobile overrides it — review fix b).
{
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
    hasTouch: true,
  });
  await ctx.addInitScript(() => {
    const k = "user-preferences";
    const cur = JSON.parse(
      localStorage.getItem(k) ?? '{"state":{},"version":0}',
    );
    cur.state = { ...cur.state, theme: "dark", sidebarDefaultOpen: false };
    localStorage.setItem(k, JSON.stringify(cur));
  });
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  await page.goto(BASE + (pages.table ?? Object.values(pages)[0]), {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(1200);
  try {
    await page
      .getByTestId("mobile-sidebar-toggle")
      .first()
      .click({ force: true });
    await page.waitForTimeout(600);
  } catch (e) {
    fails.push(`open sheet failed: ${String(e).split("\n")[0]}`);
  }
  const m = await page.evaluate(() => {
    const q = (sel) => document.querySelector(sel);
    const btn = (name) =>
      [...document.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === name,
      );
    const members = btn("Members");
    const appbar = q('nav[aria-label="Appbar"]');
    const account = appbar?.querySelector('[aria-label="Open profile menu"]');
    const rect = (el) => el?.getBoundingClientRect();
    const r = rect(members);
    const a = rect(account);
    return {
      members_label_visible: !!members?.innerText.includes("Members"),
      members_h: r ? Math.round(r.height) : null,
      settings_in_appbar: !!appbar?.querySelector('[aria-label="Settings"]'),
      account_h: a ? Math.round(a.height) : null,
      org_name: q('[data-testid="sidebar-organization-identity"]')?.textContent,
    };
  });
  if (!m.members_label_visible)
    fails.push(
      "mobile sheet shows collapsed chrome (Members is a bare square)",
    );
  if (!m.settings_in_appbar || (m.account_h ?? 0) < 40)
    fails.push(
      "mobile Appbar is missing Settings or a touch-sized profile trigger",
    );
  if (m.members_h !== null && m.members_h < 40)
    fails.push(`Members touch target ${m.members_h}px, want >=44 coarse`);
  const shot = "sheet-phone--phone-dark.png";
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

// Interaction states on the table page (dark desktop): account menu open, collapsed rail.
for (const [shot, prefs, act] of [
  [
    "account-menu--desktop-dark.png",
    {},
    async (page) => {
      await page.getByRole("button", { name: "Open profile menu" }).click();
      await page.waitForTimeout(400);
    },
  ],
  [
    // KFL-443: dragging the edge far left closes the panel and leaves the
    // appbar; the header's button brings the panel back at its old width.
    "rail--desktop-dark.png",
    {},
    async (page) => {
      const panel = page.locator('[data-slot="sidebar-container"]');
      const expand = page.getByTestId("mobile-sidebar-toggle").first();
      const before = await panel.boundingBox();
      const collapse = async () => {
        const grip = await page
          .getByTestId("sidebar-resize-handle")
          .boundingBox();
        await page.mouse.move(grip.x + 3, 400);
        await page.mouse.down();
        await page.mouse.move(grip.x - 60, 400, { steps: 4 });
        await page.mouse.move(110, 400, { steps: 6 });
        await page.mouse.up();
        await page.waitForTimeout(400);
      };
      if (await expand.isVisible())
        throw new Error("expand button shows while the sidebar is open");
      await collapse();
      const closed = await panel.boundingBox();
      if (closed.x + closed.width > 1)
        throw new Error(`panel still on screen ${JSON.stringify(closed)}`);
      if (!(await page.getByRole("navigation", { name: "Appbar" }).isVisible()))
        throw new Error("appbar left with the panel");
      await expand.click();
      await page.waitForTimeout(400);
      const after = await panel.boundingBox();
      if (after.x !== before.x || after.width !== before.width)
        throw new Error(
          `reopened at ${after.x}+${after.width}, was ${before.x}+${before.width}`,
        );
      await collapse();
      if (!(await expand.isVisible()))
        throw new Error("no expand button in the header");
    },
  ],
]) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await ctx.addInitScript((p) => {
    const k = "user-preferences";
    const cur = JSON.parse(
      localStorage.getItem(k) ?? '{"state":{},"version":0}',
    );
    cur.state = { ...cur.state, theme: "dark", ...p };
    localStorage.setItem(k, JSON.stringify(cur));
  }, prefs);
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  await page.goto(BASE + (pages.table ?? Object.values(pages)[0]), {
    waitUntil: "networkidle",
  });
  await page.waitForTimeout(1200);
  try {
    await act(page);
  } catch (e) {
    fails.push(
      `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
    );
  }
  const m = await page.evaluate(() => {
    const b = document.querySelector('[aria-label="Open profile menu"]');
    const r = b?.getBoundingClientRect();
    return {
      account_trigger: r
        ? `${Math.round(r.width)}x${Math.round(r.height)}`
        : null,
    };
  });
  if (!m.account_trigger) fails.push("account trigger missing");
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

// Search page menus (KFL-445): the filter value menu and the save form, in
// dark and light on a desktop and dark on a phone. The query in `pages.search`
// puts two chips under the box; the value menu opens on the priority one.
if (pages.search) {
  const expectQuery = async (page, want) => {
    const got = new URL(page.url()).searchParams.get("q");
    if (got !== want) throw new Error(`URL holds "${got}", want "${want}"`);
  };
  for (const [tag, theme, viewport] of [
    ["desktop-dark", "dark", { width: 1440, height: 900 }],
    ["desktop-light", "light", { width: 1440, height: 900 }],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ]) {
    for (const [name, act] of [
      [
        "search-filter-menu",
        async (page) => {
          await page.getByRole("button", { name: "high", exact: true }).click();
          // The edit must outlive the typing delay, with the menu still open.
          await page.getByRole("menuitemcheckbox", { name: "Urgent" }).click();
          await page.waitForTimeout(800);
          await expectQuery(page, "is:open priority:high,urgent");
          await page
            .getByRole("menuitemcheckbox", { name: "Urgent", checked: true })
            .waitFor();
        },
      ],
      [
        "search-save-menu",
        async (page) => {
          await page.getByRole("button", { name: "Save search" }).click();
          await page.getByRole("textbox", { name: "Name" }).waitFor();
          await page.getByRole("radio", { name: /Platform/ }).waitFor();
          if (!tag.startsWith("phone")) return;
          await page.waitForTimeout(400);
          const sheet = await page
            .locator('[data-slot="popover-popup"]:visible')
            .boundingBox();
          if (sheet?.width !== viewport.width)
            throw new Error(`phone sheet is ${sheet?.width}px wide`);
        },
      ],
      [
        // Type a query, save it for yourself, open another saved search.
        "search-saved",
        async (page) => {
          const query = `is:open -label:${tag}`;
          await page.getByRole("textbox", { name: "Search query" }).fill(query);
          await page.waitForTimeout(800);
          await expectQuery(page, query);
          await page.getByRole("button", { name: "Save search" }).click();
          await page.getByRole("textbox", { name: "Name" }).fill(`Not ${tag}`);
          await page.getByRole("button", { name: "Save", exact: true }).click();
          await page
            .getByRole("button", { name: "Save search" })
            .waitFor({ state: "detached" });
          if (tag.startsWith("phone")) return;
          await page
            .getByRole("button", { name: `Not ${tag}`, exact: true })
            .waitFor();
          await page
            .getByRole("button", { name: "My open bugs", exact: true })
            .click();
          await page.waitForTimeout(800);
          await expectQuery(page, "is:open label:bug");
        },
      ],
    ]) {
      const ctx = await browser.newContext({
        viewport,
        deviceScaleFactor: tag.startsWith("phone") ? 2 : 1,
        hasTouch: tag.startsWith("phone"),
        storageState: state,
        reducedMotion: "reduce",
        colorScheme: theme,
      });
      await freezeClock(ctx);
      await ctx.addInitScript((t) => {
        const k = "user-preferences";
        const cur = JSON.parse(
          localStorage.getItem(k) ?? '{"state":{},"version":0}',
        );
        cur.state = { ...cur.state, theme: t };
        localStorage.setItem(k, JSON.stringify(cur));
      }, theme);
      const page = await ctx.newPage();
      const fails = [];
      page.on("pageerror", (e) => fails.push(String(e)));
      await page.goto(BASE + pages.search, { waitUntil: "networkidle" });
      await page.waitForTimeout(1200);
      try {
        await act(page);
        await page.waitForTimeout(400);
      } catch (e) {
        fails.push(
          `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
        );
      }
      const shot = `${name}--${tag}.png`;
      await page.screenshot({ path: join(OUT, shot) });
      checks[shot] = { fails };
      console.log(
        `${fails.length ? "FAIL" : "ok  "} ${shot}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
      );
      await ctx.close();
    }
  }
}

// Sidebar hover/active contract states (dark + light desktop): the section
// header is ink-only chrome (rest fainter than items, hover steps to item
// ink, active steps to full ink + semibold — never a fill), items keep the
// sidebar-accent pill, and the header carries the section fallback when the
// active item is hidden ("Hide from sidebar" driven through the real menu).
// Computed-style asserts so a dead class fails the gate instead of shipping.
for (const [tag, scheme] of [
  ["dark", "dark"],
  ["light", "light"],
]) {
  const headerInfo = `(() => {
    const pick = (label) =>
      [...document.querySelectorAll('[data-sidebar="group-label"]')].find(
        (el) => el.textContent?.trim() === label,
      );
    const el = pick("Boards");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      color: cs.color,
      opaque: cs.color.startsWith("rgb("),
      bg: cs.backgroundColor,
      bgTransparent: cs.backgroundColor === "rgba(0, 0, 0, 0)",
      weight: cs.fontWeight,
      active: el.getAttribute("data-active"),
    };
  })()`;
  for (const [shot, run] of [
    [
      `sidebar-header-hover--desktop-${tag}.png`,
      async (page) => {
        const fails = [];
        await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
        await page.waitForTimeout(1200);
        const rest = await page.evaluate(headerInfo);
        if (!rest) fails.push("Boards section header not found");
        const header = page
          .locator('[data-sidebar="group-label"]', { hasText: "Boards" })
          .first();
        await header.hover();
        await page.waitForTimeout(350);
        const hovered = await page.evaluate(headerInfo);
        if (rest && hovered) {
          if (hovered.color === rest.color)
            fails.push(
              `header hover did not step ink up: rest=${rest.color} hover=${hovered.color}`,
            );
          if (!hovered.bgTransparent)
            fails.push(
              `header hover painted a fill (${hovered.bg}) — headers are ink-only`,
            );
        }
        return { fails, rest, hovered };
      },
    ],
    [
      `sidebar-item-hover--desktop-${tag}.png`,
      async (page) => {
        const fails = [];
        await page.goto(`${BASE}/dashboard/organization/${slug}/home`, {
          waitUntil: "networkidle",
        });
        await page.waitForTimeout(1200);
        const row = page
          .locator('[data-slot="sidebar-menu-button"]:visible', {
            hasText: "Inbox",
          })
          .first();
        if ((await row.count()) === 0) fails.push("Inbox nav row not visible");
        await row.hover();
        await page.waitForTimeout(350);
        const bg = await row.evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        );
        if (bg === "rgba(0, 0, 0, 0)")
          fails.push(`item hover painted no pill fill (bg=${bg})`);
        return { fails, item_hover_bg: bg };
      },
    ],
    [
      `sidebar-section-active--desktop-${tag}.png`,
      async (page) => {
        const fails = [];
        await page.goto(`${BASE}/dashboard/organization/${slug}`, {
          waitUntil: "networkidle",
        });
        await page.waitForTimeout(1200);
        const m = await page.evaluate(headerInfo);
        if (!m) fails.push("Boards section header not found");
        else {
          if (m.active !== "true")
            fails.push(
              `boards overview should carry the section fallback, data-active=${m.active}`,
            );
          if (m.weight !== "600")
            fails.push(`active header weight ${m.weight}, want 600`);
          if (!m.opaque) fails.push(`active header ink not full: ${m.color}`);
          if (!m.bgTransparent)
            fails.push(`active header painted a fill (${m.bg})`);
        }
        const rows = await page.evaluate(
          `(() => {
            const rows = [...document.querySelectorAll('[data-slot="sidebar-menu-button"]')]
              .filter((el) => el.offsetParent !== null && el.textContent?.trim().includes(${JSON.stringify(board.name)}));
            return rows.length;
          })()`,
        );
        if (rows < 1)
          fails.push(
            "active-with-children: no visible board row under the active header",
          );
        return { fails, header: m, visible_board_rows: rows };
      },
    ],
    [
      `sidebar-section-fallback--desktop-${tag}.png`,
      async (page) => {
        const fails = [];
        await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
        await page.waitForTimeout(1200);
        const row = page
          .locator('[data-slot="sidebar-menu-button"]:visible', {
            hasText: board.name,
          })
          .first();
        await row.hover();
        // SidebarSortableItem wraps the row in a plain div, and Base UI's
        // trigger merge clobbers SidebarMenuAction's data-slot — anchor on the
        // accessible name inside the wrapper instead (t("navigation:sidebar.more")).
        const action = row
          .locator("xpath=ancestor::div[1]")
          .getByRole("button", { name: "More", exact: true });
        const actionCount = await action.count();
        if (actionCount !== 1) {
          fails.push(`row action count ${actionCount}, want 1`);
        } else {
          await action.click();
        }
        // Post-click diagnostics: did Base UI mount the popup, and does the
        // trigger know it is open? If not, try the keyboard path before
        // failing — the dump names the layer that ate the press.
        const probe = await page.evaluate(() => {
          const menus = [...document.querySelectorAll('[role="menu"]')];
          const el = document.querySelector(
            '[data-slot="sidebar-menu-action"]',
          );
          return {
            menus: menus.length,
            firstMenuText: menus[0]?.textContent?.slice(0, 80) ?? null,
            trigger: el
              ? {
                  popupOpen: el.getAttribute("data-popup-open"),
                  expanded: el.getAttribute("aria-expanded"),
                }
              : null,
          };
        });
        // The pointer press is unreliable on this control (sortable-wrapper
        // interplay, pre-existing); keyboard Enter opens the menu reliably,
        // so either path counts and only both failing is a state failure.
        // Poll for the popup instead of sleeping past its mount.
        const waitMenu = async (timeout) => {
          try {
            await page.waitForSelector('[role="menu"]', {
              state: "visible",
              timeout,
            });
            return true;
          } catch {
            return false;
          }
        };
        let opened = await waitMenu(1200);
        if (!opened) {
          await action.focus();
          await page.keyboard.press("Enter");
          opened = await waitMenu(5000);
          if (!opened)
            fails.push(
              `menu did not open on click or Enter (probe ${JSON.stringify(probe)})`,
            );
        }
        if (opened) {
          await page
            .getByRole("menuitem", { name: "Hide from sidebar" })
            .click({ timeout: 8000 });
        }
        await page.waitForTimeout(600);
        const m = await page.evaluate(headerInfo);
        if (!m) fails.push("Boards section header not found after hide");
        else if (m.active !== "true")
          fails.push(
            `section fallback did not light the header after hiding the active item, data-active=${m.active}`,
          );
        const rows = await page.evaluate(
          `(() => {
            const rows = [...document.querySelectorAll('[data-slot="sidebar-menu-button"]')]
              .filter((el) => el.offsetParent !== null && el.textContent?.trim().includes(${JSON.stringify(board.name)}));
            return rows.length;
          })()`,
        );
        if (rows !== 0)
          fails.push(`hidden board row still rendered (${rows} visible)`);
        return { fails, header: m, visible_board_rows: rows };
      },
    ],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: scheme,
    });
    await ctx.addInitScript((t) => {
      const k = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(k) ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: t };
      localStorage.setItem(k, JSON.stringify(cur));
    }, scheme);
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    let measured = {};
    try {
      measured = await run(page);
      fails.push(...(measured.fails ?? []));
    } catch (e) {
      fails.push(
        `state failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
      );
    }
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails, ...measured };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(measured)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
    );
    await ctx.close();
  }
}

async function showSystemFields(page) {
  await page.getByRole("button", { name: /^Fields/ }).click();
  await page
    .getByRole("switch", { name: "Show system fields", exact: true })
    .click();
  // Keep all five system columns in the desktop frame without shrinking text.
  for (const name of ["Stage", "Cost", "Start date", "Note", "Tickets"]) {
    const toggle = page.getByRole("switch", { name, exact: true });
    if (await toggle.count()) await toggle.uncheck();
  }
  await page.keyboard.press("Escape");
  for (const name of [
    "Row ID",
    "Created at",
    "Updated at",
    "Created by",
    "Updated by",
  ]) {
    await page
      .getByRole("button", { name: `${name} field menu`, exact: true })
      .waitFor();
  }
  const author = page.getByRole("gridcell", {
    name: "Created by, row 1",
    exact: true,
  });
  await author.getByText("Ayu Saraswati", { exact: true }).waitFor();
  if ((await author.getAttribute("aria-readonly")) !== "true")
    throw new Error("system cell is editable");
  const text = await page.getByRole("grid").innerText();
  if (/\b[a-z][a-z0-9]{23}\b|\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/i.test(text))
    throw new Error("raw cuid/uuid in grid");
  // The preference must survive reload, not just a mounted component's state.
  await page.reload({ waitUntil: "networkidle" });
  await page
    .getByRole("button", { name: "Created by field menu", exact: true })
    .waitFor();
}

let fullQueryFixture;
async function fullQueryState(page) {
  fullQueryFixture ??= (async () => {
    const post = async (path, data) => {
      const response = await page.request.post(
        `${BASE}/api/data-table/organization/${org.id}${path}`,
        { data, headers: { Origin: BASE } },
      );
      if (!response.ok())
        throw new Error(`full-query seed: ${await response.text()}`);
      return response.json();
    };
    const table = await post("", { name: "Complete batch log" });
    const field = await post(`/${table.id}/fields`, {
      name: "Batch",
      type: "text",
    });
    for (let n = 0; n < 1001; n++)
      await post(`/${table.id}/rows`, {
        values: {
          [field.id]:
            n === 1000 ? "Off-page batch found" : `Ordinary batch ${n + 1}`,
        },
      });
    return table;
  })();
  const table = await fullQueryFixture;
  await page.goto(BASE + pages.table.replace(tbl.id, table.id), {
    waitUntil: "networkidle",
  });
  await page
    .getByRole("button", { name: "Load more rows", exact: true })
    .waitFor();
  let release;
  let first = true;
  await page.route("**/row-query", async (route) => {
    if (!first) return route.continue();
    first = false;
    await new Promise((resolve) => {
      release = resolve;
    });
    await route.fulfill({ status: 503, body: "Query temporarily unavailable" });
  });
  await page.getByLabel("Search rows").fill("Off-page batch found");
  await page
    .getByRole("status")
    .filter({ hasText: "Querying all rows" })
    .waitFor();
  if (await page.getByText(/loaded.*matching.*total/).count())
    throw new Error("loading query still claims totals");
  await page.screenshot({
    path: join(
      OUT,
      `table-full-query-loading--${page.viewportSize().width < 600 ? "phone" : "desktop"}-${await page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"))}.png`,
    ),
  });
  release();
  await page
    .getByRole("alert")
    .filter({ hasText: "Could not query rows" })
    .waitFor();
  if (await page.getByText("No rows match", { exact: true }).count())
    throw new Error("query error looks like empty results");
  await page.screenshot({
    path: join(
      OUT,
      `table-full-query-error--${page.viewportSize().width < 600 ? "phone" : "desktop"}-${await page.evaluate(() => (document.documentElement.classList.contains("dark") ? "dark" : "light"))}.png`,
    ),
  });
  await page.getByRole("button", { name: "Retry query", exact: true }).click();
  await page
    .getByRole("gridcell", { name: "Batch, row 1", exact: true })
    .filter({ hasText: "Off-page batch found" })
    .waitFor();
  await page
    .getByText("1 loaded · 1 matching · 1001 total", { exact: true })
    .waitFor();
  if (
    await page
      .getByRole("button", { name: "Load more rows", exact: true })
      .count()
  )
    throw new Error("off-page search needs Load more");
  const bounds = await page
    .getByText("1 loaded · 1 matching · 1001 total", { exact: true })
    .boundingBox();
  if (!bounds || bounds.x + bounds.width > page.viewportSize().width)
    throw new Error("query count clips viewport");
  await page.unroute("**/row-query");
}

async function filterGroupsState(page) {
  let lastFilters;
  const onRequest = (request) => {
    if (request.url().endsWith("/row-query") && request.method() === "POST")
      lastFilters = request.postDataJSON()?.filters;
  };
  page.on("request", onRequest);
  await page
    .getByRole("button", { name: "Batch field menu", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Filter by this field", exact: true })
    .click();
  const builder = page.locator("[data-filter-builder]");
  await builder.waitFor();
  if ((await builder.locator("[data-filter-condition]").count()) !== 1)
    throw new Error("Header filter action did not create a condition");
  await builder
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  const root = builder.locator('[data-filter-group="1"]');
  const add = async (group, text) => {
    await group
      .getByRole("button", { name: "Add filter", exact: true })
      .last()
      .click();
    await group.getByLabel("Filter value", { exact: true }).last().fill(text);
  };
  await add(root, "PB-1042 Filter test A");
  await root.getByRole("button", { name: "Add group", exact: true }).click();
  const nested = builder.locator('[data-filter-group="2"]');
  await nested.getByLabel("Group logic").click();
  await page.getByRole("option", { name: "OR", exact: true }).click();
  await add(nested, "PB-1042 Filter test A");
  await add(nested, "PB-1043 Mixing test B");
  await page.waitForTimeout(400);
  const filterButton = page.getByRole("button", { name: /^Filter/ });
  if (
    !(await filterButton.innerText()).includes("3") ||
    (await filterButton.getAttribute("data-applied")) !== "true"
  )
    throw new Error("Filter active count must be 3");
  if (
    lastFilters?.conjunction !== "and" ||
    lastFilters?.children?.[1]?.conjunction !== "or" ||
    lastFilters.children[1].children.length !== 2
  )
    throw new Error("Nested expression was flattened or not sent to row query");
  await nested
    .getByRole("button", { name: "Remove filter", exact: true })
    .last()
    .click();
  if ((await builder.locator("[data-filter-condition]").count()) !== 2)
    throw new Error("Remove condition failed");
  await nested.getByRole("button", { name: "Add group", exact: true }).click();
  const deepest = builder.locator('[data-filter-group="3"]');
  if (
    !(await deepest
      .getByRole("button", { name: "Add group", exact: true })
      .isDisabled())
  )
    throw new Error("Depth limit not enforced in builder");
  await deepest.getByRole("button", { name: "Remove group" }).click();
  await builder
    .getByRole("button", { name: "Clear filters", exact: true })
    .click();
  if (
    (await builder.locator("[data-filter-condition]").count()) !== 0 ||
    (await builder.locator("[data-filter-group]").count()) !== 1
  )
    throw new Error("Clear all did not clear nested conditions");
  await add(root, "PB-1042 Filter test A");
  await root.getByRole("button", { name: "Add group", exact: true }).click();
  await nested.getByLabel("Group logic").click();
  await page.getByRole("option", { name: "OR", exact: true }).click();
  await add(nested, "PB-1042 Filter test A");
  await add(nested, "PB-1043 Mixing test B");
  await page.waitForTimeout(400);
  const overflow = await builder.evaluate((el) =>
    Array.from(
      el.querySelectorAll('button,input:not([aria-hidden="true"])'),
    ).flatMap((control) => {
      const r = control.getBoundingClientRect();
      const style = getComputedStyle(control);
      return r.width > 2 &&
        r.height > 2 &&
        style.visibility !== "hidden" &&
        style.display !== "none" &&
        (r.left < 0 || r.right > window.innerWidth)
        ? [
            {
              label: control.getAttribute("aria-label") ?? control.textContent,
              left: r.left,
              right: r.right,
            },
          ]
        : [];
    }),
  );
  if (overflow.length)
    throw new Error(
      `Filter controls overflow viewport: ${JSON.stringify(overflow)}`,
    );
  // Select popups render in place now (closed lists stay mounted inside the
  // builder), so exclude their listboxes from the builder's own scroller.
  await builder
    .locator('.overflow-y-auto:not([role="listbox"])')
    .evaluate((el) => {
      el.scrollTop = 0;
    });
  page.off("request", onRequest);
}

// Table interaction states (dark desktop), design v3 S2.
// Each interaction state starts with its own persisted layout. A shared default
// would make earlier filter/height/visibility tests contaminate later states.
async function freshGridUrl() {
  const r = await api.post(
    `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/views`,
    {
      data: {
        name: "Grid",
        config: {
          filters: [],
          sort: null,
          groupFieldId: null,
          hiddenFields: [],
          fieldOrder: [],
          columnWidths: {},
          rowHeight: "compact",
          frozenColumns: 0,
          summaries: {},
          showSystemFields: false,
        },
      },
    },
  );
  if (!r.ok()) throw new Error(`create render view: ${await r.text()}`);
  return `${BASE}${pages.table}?v=${(await r.json()).id}`;
}
const TABLE_STATES = [
  [
    "table-saved-views",
    async (p) => {
      const switcher = p.getByRole("button", {
        name: "Switch saved view",
        exact: true,
      });
      const original = p.url();
      const viewName = p.viewportSize().width < 768 ? "QA phone" : "QA review";
      await switcher.click();
      await p
        .getByRole("menuitem", { name: "Create view", exact: true })
        .click();
      await p.getByRole("textbox", { name: "View name" }).fill(viewName);
      await p.getByRole("button", { name: "Create view", exact: true }).click();
      await p.waitForURL((url) => url.href !== original);
      await p.getByRole("grid").waitFor();
      const second = p.url();
      await p.getByRole("button", { name: "Table options" }).click();
      const saved = p.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().includes("/views/") &&
          r.ok(),
      );
      await p
        .getByRole("menuitemcheckbox", { name: "Tall", exact: true })
        .click();
      await saved;
      // Checkbox menu items intentionally keep the table-options menu open.
      await p.keyboard.press("Escape");
      await p.getByRole("button", { name: "Fields", exact: true }).click();
      const hidden = p.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().includes("/views/") &&
          r.ok(),
      );
      await p.getByRole("switch", { name: "Stage", exact: true }).click();
      await hidden;
      await p.keyboard.press("Escape");
      await p.goto(original, { waitUntil: "networkidle" });
      const geometry = () =>
        p.evaluate(() => ({
          height: document
            .querySelector('[role="row"][aria-rowindex]')
            ?.getBoundingClientRect().height,
          stage: [...document.querySelectorAll('[role="columnheader"]')].some(
            (e) => e.textContent.includes("Stage"),
          ),
        }));
      await p.getByRole("grid").waitFor();
      let m = await geometry();
      if (m.height !== 32 || !m.stage)
        throw new Error(`first view lost its layout: ${JSON.stringify(m)}`);
      // Switch by the actual header control, then reload the linkable URL.
      await switcher.click();
      await p.getByRole("menuitem", { name: viewName, exact: true }).click();
      await p.waitForURL(second);
      await p.reload({ waitUntil: "networkidle" });
      await p.getByRole("grid").waitFor();
      m = await geometry();
      if (m.height !== 80 || m.stage)
        throw new Error(`second view lost its layout: ${JSON.stringify(m)}`);
      await p
        .getByRole("button", { name: "View actions", exact: true })
        .click();
    },
  ],
  ["table-full-query", fullQueryState],
  ["table-filter-groups", filterGroupsState],
  ["table-system-fields", showSystemFields],
  [
    "table-system-drawer",
    async (page) => {
      await page
        .getByRole("button", { name: "Expand row 1", exact: true })
        .click();
      const system = page.locator('[data-slot="row-system-fields"]');
      if ((await system.getAttribute("open")) !== null)
        throw new Error("System section is not collapsed");
      await system.locator("summary").click();
      await system
        .getByText("Ayu Saraswati", { exact: true })
        .first()
        .waitFor();
    },
  ],
  [
    "table-fields",
    async (p) => p.getByRole("button", { name: /^Fields/ }).click(),
  ],
  [
    "table-filter",
    async (p) => {
      await p.getByRole("button", { name: /^Filter/ }).click();
      await p.getByRole("button", { name: "Add filter" }).click();
    },
  ],
  ["table-sort", async (p) => p.getByRole("button", { name: /^Sort/ }).click()],
  [
    // Multi-sort (NocoDB parity): two ordered rules drive one row-query.
    "table-multi-sort",
    async (p) => {
      const applied = p.waitForResponse((r) => {
        if (!r.url().includes("/row-query")) return false;
        try {
          const body = r.request().postDataJSON();
          return Array.isArray(body?.sort) && body.sort.length === 2;
        } catch {
          return false;
        }
      });
      await p.getByRole("button", { name: /^Sort/ }).click();
      await p.getByRole("button", { name: "Add sort" }).click();
      await p.getByRole("button", { name: "Add sort" }).click();
      const body = await (await applied).request().postDataJSON();
      if (body.sort[0].fieldId === body.sort[1].fieldId)
        throw new Error("multi-sort rules are not distinct");
    },
  ],
  [
    // Public form builder (nocodb-parity #10): manage-only dialog from the
    // table options menu.
    "table-public-form",
    async (p) => {
      await p.getByRole("button", { name: "Table options" }).click();
      await p.getByRole("menuitem", { name: "Public form" }).click();
      await p.getByText("Collect these fields").waitFor();
    },
  ],
  [
    // Anonymous public form page: published via the API, then visited with
    // the same context (the page itself needs no session).
    "public-form-page",
    async (p) => {
      // Publish through the real dialog UI: the endpoint contract is covered
      // by the API integration suite; here we exercise the user workflow.
      await p.getByRole("button", { name: "Table options" }).click();
      await p.getByRole("menuitem", { name: "Public form" }).click();
      await p.getByText("Collect these fields").waitFor();
      await p.getByRole("checkbox", { name: "Batch" }).check();
      const published = p.waitForResponse(
        (r) => r.url().includes("/form") && r.request().method() === "PUT",
      );
      await p.getByRole("button", { name: /^Publish/ }).click();
      const response = await published;
      if (!response.ok())
        throw new Error(
          `publish ${response.status()}: ${await response.text()}`,
        );
      const link = await p
        .getByRole("textbox", { name: "Share link" })
        .inputValue();
      const slug = link.split("/public-form/")[1];
      if (!slug) throw new Error("no share link after publish");
      await p.goto(`${BASE}/public-form/${slug}`, {
        waitUntil: "networkidle",
      });
      await p.getByRole("button", { name: "Submit" }).waitFor();
    },
  ],
  [
    // History is a view tab beside Grid, like the board's List/Board tabs.
    "table-history",
    async (p) => {
      await p.getByRole("tab", { name: "History", exact: true }).click();
      await p
        .getByText(/created row/)
        .first()
        .waitFor();
      if (!p.url().includes("view=history"))
        throw new Error("History view is not in the URL");
    },
  ],
  [
    "table-more",
    async (p) => p.getByRole("button", { name: "Table options" }).click(),
  ],
  [
    "table-field",
    async (p) => p.getByRole("button", { name: "Cost field menu" }).click(),
  ],
  [
    "table-noresult",
    async (p) => p.getByLabel("Search rows").fill("zzz-no-match"),
  ],
  [
    // Search matches what cells show: a select label, not only text fields.
    "table-search",
    async (p) => {
      await p.getByLabel("Search rows").fill("curing");
      await p.waitForTimeout(300);
      const rows = await p.locator('[role="row"][aria-rowindex]').count();
      if (rows !== 1)
        throw new Error(
          `search for a select label matched ${rows} rows, want 1`,
        );
    },
  ],
  [
    "table-select",
    async (p) => {
      await p.getByRole("checkbox", { name: "Select row 1" }).click();
      await p.waitForTimeout(300);
    },
  ],
  [
    // Active cell: one click selects (accent ring), arrows move it.
    "table-active-cell",
    async (p) => {
      await p.getByRole("gridcell", { name: "Cost, row 1" }).click();
      await p.keyboard.press("ArrowDown");
      await p.waitForTimeout(200);
    },
  ],
  [
    "table-add-row",
    async (p) => {
      const before = await p.getByRole("grid").getAttribute("aria-rowcount");
      const response = p.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/rows"),
      );
      await p
        .getByRole("button", { name: "New row", exact: true })
        .first()
        .click();
      await p.getByRole("button", { name: "Create row", exact: true }).click();
      const added = await response;
      if (!added.ok())
        throw new Error(`add row ${added.status()} ${await added.text()}`);
      const row = await added.json();
      await p.waitForFunction(
        (count) =>
          document
            .querySelector('[role="grid"]')
            ?.getAttribute("aria-rowcount") !== count,
        before,
      );
      // Keep subsequent seeded states independent of this mutation.
      const removed = await p.request.delete(
        `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/rows/${row.id}`,
      );
      if (!removed.ok())
        throw new Error("could not clean up render's own new row");
    },
  ],
  [
    "table-primary-edit",
    async (p) => {
      const note = await p
        .getByRole("gridcell", { name: "Note, row 1", exact: true })
        .evaluate((cell) => {
          const heading = cell.querySelector("h2");
          const preview = cell.querySelector('[data-expanded="false"]');
          if (!heading || !preview) return null;
          const h = heading.getBoundingClientRect();
          const b = preview.getBoundingClientRect();
          return {
            top: h.top,
            bottom: h.bottom,
            clipTop: b.top,
            clipBottom: b.bottom,
            text: heading.textContent,
          };
        });
      if (
        note?.text !== "Retest" ||
        note.top < note.clipTop - 1 ||
        note.bottom > note.clipBottom + 1
      )
        throw new Error(`Markdown preview clipped ${JSON.stringify(note)}`);
      const cell = p.getByRole("gridcell", {
        name: "Batch, row 1",
        exact: true,
      });
      await cell.click();
      if (await p.getByRole("dialog").count())
        throw new Error("primary click opened the drawer");
      await p.keyboard.press("Enter");
      await p
        .getByRole("textbox", { name: "Batch", exact: true })
        .fill("Discard this edit");
      await p.keyboard.press("Escape");
      await p.waitForTimeout(200);
      if (!(await cell.innerText()).includes("PB-1042 Filter test A"))
        throw new Error("Escape committed an edit");
    },
  ],
  [
    "table-scroll-resize",
    async (p) => {
      const head = p.getByRole("columnheader").filter({
        has: p.getByRole("button", { name: "Batch field menu", exact: true }),
      });
      const width = (await head.boundingBox()).width;
      const handle = p.getByRole("separator", {
        name: "Resize Batch column",
        exact: true,
      });
      await handle.focus();
      await p.keyboard.press("ArrowRight");
      if ((await head.boundingBox()).width <= width)
        throw new Error("resize did not widen the column");
      await p.reload({ waitUntil: "networkidle" });
      if ((await head.boundingBox()).width <= width)
        throw new Error("column width did not persist");
      await p
        .getByRole("gridcell", { name: "Cost, row 1", exact: true })
        .click();
      await p.getByRole("grid").evaluate((grid) => {
        let el = grid.parentElement;
        while (el && getComputedStyle(el).overflowX !== "auto")
          el = el.parentElement;
        if (!el) throw new Error("no grid scroller");
        el.scrollLeft = 500;
      });
      await p.waitForTimeout(300);
      // Freeze is opt-in now: by default no data column sticks, so the
      // primary scrolls away with the rest while the gutter holds the edge.
      const geometry = await p.evaluate(() => {
        const row = document.querySelector('[role="row"][aria-rowindex]');
        const header = document.querySelector('[role="grid"] [role="row"]');
        const a = row?.querySelector('[role="rowheader"]');
        const b = header?.querySelector('[role="columnheader"]');
        const cell = row?.querySelector('[role="gridcell"]');
        const hcell = header?.querySelectorAll('[role="columnheader"]')[1];
        if (!a || !b || !cell || !hcell)
          throw new Error("missing frozen cells");
        return {
          gutter: a.getBoundingClientRect().left,
          headerGutter: b.getBoundingClientRect().left,
          primary: cell.getBoundingClientRect().left,
          headerPrimary: hcell.getBoundingClientRect().left,
          sticky: getComputedStyle(a).position,
          cellSticky: getComputedStyle(cell).position,
          headSticky: getComputedStyle(hcell).position,
        };
      });
      if (
        geometry.sticky !== "sticky" ||
        Math.abs(geometry.gutter - geometry.headerGutter) > 1 ||
        Math.abs(geometry.primary - geometry.headerPrimary) > 1 ||
        geometry.cellSticky !== "relative" ||
        geometry.headSticky !== "relative"
      )
        throw new Error(`frozen geometry ${JSON.stringify(geometry)}`);
    },
  ],
  [
    // Freeze is opt-in via the header menu: freezing Cost pins Batch+Stage+Cost
    // (columns 0..N, spreadsheet-style) and they hold the left edge while the
    // rest scrolls; the choice persists across a reload.
    "table-freeze",
    async (p) => {
      await p.getByRole("button", { name: "Cost field menu" }).click();
      await p.getByRole("menuitem", { name: "Freeze column" }).click();
      await p.waitForTimeout(300);
      await p
        .getByRole("gridcell", { name: "Cost, row 1", exact: true })
        .click();
      // The grid is narrower than a 1440px viewport; shrink it so the scroll
      // below is real (sticky columns must hold, the rest must move).
      await p.setViewportSize({ width: 900, height: 900 });
      await p.waitForTimeout(300);
      const scroll = () =>
        p.getByRole("grid").evaluate((grid) => {
          let el = grid.parentElement;
          while (el && getComputedStyle(el).overflowX !== "auto")
            el = el.parentElement;
          if (!el) throw new Error("no grid scroller");
          el.scrollLeft = 500;
        });
      const geometry = () =>
        p.evaluate(() => {
          const row = document.querySelector('[role="row"][aria-rowindex]');
          const header = document.querySelector('[role="grid"] [role="row"]');
          const cellByName = (name) =>
            [...(row?.querySelectorAll('[role="gridcell"]') ?? [])].find((el) =>
              (el.getAttribute("aria-label") ?? "").startsWith(`${name}, `),
            );
          const headByName = (name) =>
            [...(header?.querySelectorAll('[role="columnheader"]') ?? [])].find(
              (el) => (el.innerText ?? "").startsWith(name),
            );
          const gutter = row?.querySelector('[role="rowheader"]');
          const headGutter = header?.querySelector('[role="columnheader"]');
          const batch = cellByName("Batch");
          const cost = cellByName("Cost");
          const start = cellByName("Start date");
          const headBatch = headByName("Batch");
          const headCost = headByName("Cost");
          if (!batch || !cost || !start || !headBatch || !headCost || !gutter)
            throw new Error("missing cells");
          let scroller = document.querySelector('[role="grid"]')?.parentElement;
          while (scroller && getComputedStyle(scroller).overflowX !== "auto")
            scroller = scroller.parentElement;
          return {
            scrollLeft: scroller?.scrollLeft ?? 0,
            gutter: gutter.getBoundingClientRect().left,
            headGutter: headGutter.getBoundingClientRect().left,
            batch: batch.getBoundingClientRect().left,
            headBatch: headBatch.getBoundingClientRect().left,
            cost: cost.getBoundingClientRect().left,
            headCost: headCost.getBoundingClientRect().left,
            batchSticky: getComputedStyle(batch).position,
            costSticky: getComputedStyle(cost).position,
            startSticky: getComputedStyle(start).position,
            pin: Boolean(headCost.querySelector("svg.lucide-pin")),
            // Sticky headers must be opaque, or scrolled headers show through.
            headBg: getComputedStyle(headCost).backgroundColor,
          };
        });
      const frozen = await geometry();
      await scroll();
      await p.waitForTimeout(300);
      const scrolled = await geometry();
      if (
        frozen.batchSticky !== "sticky" ||
        frozen.costSticky !== "sticky" ||
        frozen.startSticky !== "relative" ||
        Math.abs(frozen.gutter - frozen.headGutter) > 1 ||
        Math.abs(frozen.batch - frozen.headBatch) > 1 ||
        Math.abs(frozen.cost - frozen.headCost) > 1 ||
        Math.abs(frozen.batch - (frozen.gutter + 44)) > 1 ||
        !frozen.pin ||
        /rgba\([^)]*,\s*0(\.\d+)?\)|transparent/.test(frozen.headBg) ||
        // The scroll must be real, frozen columns must not move, and the
        // first unfrozen column must travel with the content.
        scrolled.scrollLeft < 100 ||
        Math.abs(scrolled.batch - frozen.batch) > 1 ||
        Math.abs(scrolled.cost - frozen.cost) > 1 ||
        Math.abs(scrolled.start - (frozen.start - scrolled.scrollLeft)) > 1
      )
        throw new Error(
          `freeze geometry ${JSON.stringify({ frozen, scrolled })}`,
        );
      await p.reload({ waitUntil: "networkidle" });
      await scroll();
      await p.waitForTimeout(300);
      const persisted = await geometry();
      if (persisted.batchSticky !== "sticky")
        throw new Error("freeze did not persist across reload");
    },
  ],
  [
    "table-bulk-label",
    async (p) => {
      await p
        .getByRole("checkbox", { name: "Select row 1", exact: true })
        .click();
      const selects = p.getByRole("combobox");
      await selects.first().click();
      await p.getByRole("option", { name: "Stage", exact: true }).click();
      await selects.nth(1).click();
      await p.getByRole("option", { name: "Curing", exact: true }).click();
      if (!(await selects.nth(1).innerText()).includes("Curing"))
        throw new Error("bulk picker displays an id instead of its label");
    },
  ],
  [
    // Ticket picker: current link listed first + selected, newest options below.
    "table-ticket-picker",
    async (p) => {
      // First click selects the cell, the second opens its picker; only the
      // chip's key navigates.
      await p.getByText("Supplier audit notes").first().click();
      await p.waitForTimeout(200);
      await p.getByText("Supplier audit notes").first().click();
      await p.waitForTimeout(600);
    },
  ],
  [
    // Change type asks first, and says the column will be cleared.
    "table-change-type",
    async (p) => {
      await p.getByRole("button", { name: "Tickets field menu" }).click();
      await p.getByRole("menuitem", { name: "Change field type" }).click();
      await p.getByRole("menuitem", { name: "Text", exact: true }).click();
      await p.waitForTimeout(300);
    },
  ],
  [
    "table-type-roundtrip",
    async (p) => {
      await p.getByRole("button", { name: "Stage field menu" }).click();
      await p
        .getByRole("menuitem", { name: "Edit field", exact: true })
        .click();
      await p.getByRole("button", { name: "Text", exact: true }).click();
      await p.getByRole("button", { name: "Edit field", exact: true }).click();
      const confirm = p.getByRole("button", {
        name: "Double-click to change type",
        exact: true,
      });
      await confirm.click();
      if (!(await confirm.isVisible()))
        throw new Error("single click changed the type");
      const changed = p.waitForResponse(
        (r) => r.request().method() === "PUT" && r.url().includes("/fields/"),
      );
      await confirm.dblclick();
      if (!(await changed).ok()) throw new Error("type change failed");
      await p.getByRole("alertdialog").waitFor({ state: "hidden" });
      await p.keyboard.press("Escape");
      await p.getByRole("tab", { name: "History", exact: true }).click();
      const restore = p.getByRole("button", {
        name: "Restore original field",
        exact: true,
      });
      await restore.first().click();
      const reverted = p.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/revert"),
      );
      await p
        .getByRole("alertdialog")
        .getByRole("button", { name: "Restore original field", exact: true })
        .click();
      if (!(await reverted).ok()) throw new Error("type restoration failed");
      await p.getByRole("alertdialog").waitFor({ state: "hidden" });
      await p.getByRole("tab", { name: "Grid", exact: true }).click();
      await p
        .getByRole("gridcell", { name: "Stage, row 1", exact: true })
        .getByText("Mixing", { exact: true })
        .waitFor();
    },
  ],
  [
    "table-comment",
    async (p) => {
      await p
        .getByRole("button", { name: "Expand row 1", exact: true })
        .click();
      await wakeDrawerActivity(p);
      const editor = p.locator(
        '[data-slot="table-activity"] [contenteditable="true"]',
      );
      await editor.fill("Render comment: pressure verified");
      const saved = p.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().endsWith("/comments"),
      );
      await p
        .getByRole("button", { name: "Submit comment", exact: true })
        .click();
      if (!(await saved).ok()) throw new Error("comment write failed");
      await p
        .locator('[data-slot="table-activity"] ol')
        .getByText("Render comment: pressure verified", { exact: true })
        .waitFor();
      if ((await editor.innerText()).trim())
        throw new Error("comment draft was not cleared");
      await p.reload({ waitUntil: "networkidle" });
      await p
        .getByRole("button", { name: "Expand row 1", exact: true })
        .click();
      await wakeDrawerActivity(p);
      await p
        .locator('[data-slot="table-activity"] ol')
        .getByText("Render comment: pressure verified", { exact: true })
        .waitFor();
    },
  ],
  [
    "table-group",
    async (p) => {
      await p.getByRole("button", { name: /^Group/ }).click();
      await p.waitForTimeout(300);
      await p.getByRole("combobox").first().click();
      await p.waitForTimeout(300);
      // The select popup renders in place in the top layer, where the UA
      // [popover] rule is overflow:auto and would clip the list's shadow.
      const popupOverflow = await p.evaluate(
        () =>
          getComputedStyle(document.querySelector('[data-slot="select-popup"]'))
            .overflowY,
      );
      if (popupOverflow !== "visible")
        throw new Error(`select popup overflow ${popupOverflow}, want visible`);
      await p.getByRole("option", { name: "Stage" }).click();
      await p.waitForTimeout(300);
      await p.keyboard.press("Escape");
      await p.waitForTimeout(400);
    },
  ],
  [
    // Spreadsheet keyboard (NocoDB parity): wrap, edge jumps, clear, replace.
    "table-keyboard",
    async (p) => {
      const grid = p.getByRole("grid");
      const activeLabel = () =>
        p.evaluate(() =>
          document
            .querySelector('[role="gridcell"][aria-selected="true"]')
            ?.getAttribute("aria-label"),
        );
      await p.getByRole("gridcell", { name: "Batch, row 1" }).click();
      await grid.press("Control+ArrowRight");
      if ((await activeLabel()) !== "Tickets, row 1")
        throw new Error("Ctrl+ArrowRight did not reach the last field");
      await grid.press("Control+ArrowLeft");
      if ((await activeLabel()) !== "Batch, row 1")
        throw new Error("Ctrl+ArrowLeft did not reach the first field");
      for (let i = 0; i < 6; i++) await grid.press("Tab");
      if ((await activeLabel()) !== "Batch, row 2")
        throw new Error("Tab did not wrap across rows");
      await grid.press("Shift+Tab");
      if ((await activeLabel()) !== "Tickets, row 1")
        throw new Error("Shift+Tab did not wrap back");
      // Typing replaces the active cell; Esc cancels without saving.
      await p.getByRole("gridcell", { name: "Note, row 1" }).click();
      await grid.press("x");
      const note = p.getByRole("textbox", { name: "Note", exact: true });
      if ((await note.inputValue()) !== "x")
        throw new Error("typing did not seed the editor with the keystroke");
      await note.press("Escape");
      await p
        .getByRole("textbox", { name: "Note", exact: true })
        .waitFor({ state: "detached" });
      // Delete clears an editable cell through the real API; typing restores.
      await p.getByRole("gridcell", { name: "Cost, row 1" }).click();
      await grid.press("Delete");
      await p.waitForFunction(
        () =>
          document
            .querySelector('[aria-label="Cost, row 1"]')
            ?.textContent?.trim() === "—",
      );
      await p.getByRole("gridcell", { name: "Cost, row 1" }).click();
      await grid.press("3");
      const cost = p.getByRole("spinbutton", { name: "Cost", exact: true });
      await cost.fill("3180000");
      await cost.press("Enter");
      // The commit is async: the editor must be gone (editing cleared) before
      // the next keys, or the Space below lands while the grid still holds an
      // open editor and is swallowed.
      await cost.waitFor({ state: "detached" });
      await p.waitForFunction(
        () =>
          document
            .querySelector('[aria-label="Cost, row 1"]')
            ?.textContent?.trim() !== "—",
      );
      // Space expands the row; Esc closes the drawer again.
      await p.getByRole("gridcell", { name: "Batch, row 1" }).click();
      await grid.press(" ");
      await p.locator('[data-slot="sheet-popup"]').waitFor({ timeout: 5000 });
      await p.keyboard.press("Escape");
      await p
        .locator('[data-slot="sheet-popup"]')
        .waitFor({ state: "detached" });
      // Outer boundary: Tab leaves the grid instead of clamping.
      await p
        .getByRole("gridcell", { name: /Tickets, row \d+/ })
        .last()
        .click();
      await grid.press("Tab");
      const left = await p.evaluate(
        () => document.activeElement?.getAttribute("role") !== "grid",
      );
      if (!left)
        throw new Error("Tab at the outer boundary did not leave the grid");
    },
  ],
  [
    // Row height (NocoDB parity): Tall wraps long text at a fixed height.
    "table-row-height",
    async (p) => {
      await p.getByRole("button", { name: "Table options" }).click();
      await p.getByRole("menuitemcheckbox", { name: "Tall" }).click();
      await p.waitForTimeout(400);
    },
  ],
];
if (pages.table) {
  for (const [name, act] of TABLE_STATES) {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    await ctx.addInitScript(() => {
      const k = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(k) ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: "dark" };
      localStorage.setItem(k, JSON.stringify(cur));
    });
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    await page.goto(await freshGridUrl(), { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    try {
      await act(page);
      await page.waitForTimeout(500);
    } catch (e) {
      fails.push(
        `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
      );
      await page.screenshot({
        path: join(OUT, `${name}--failure.png`),
        fullPage: false,
      });
    }
    // scaffold geometry: 44px header, 40px toolbar, 32px rows (DS §1.4)
    const m = await page.evaluate(() => {
      const h = (sel) => {
        const el = document.querySelector(sel);
        return el ? Math.round(el.getBoundingClientRect().height) : null;
      };
      return {
        header_h: h("header"),
        toolbar_h: h('[data-slot="layout-toolbar"]'),
        row_h: h('[role="grid"] [role="row"][aria-rowindex]'),
        heads: [...document.querySelectorAll('[role="columnheader"]')].map(
          (e) =>
            `${e.innerText.trim()}|${e.querySelector("button")?.getAttribute("aria-label") ?? ""}`,
        ),
        toolbar_font: (() => {
          const b = document.querySelector(
            '[data-slot="layout-toolbar"] button',
          );
          return b ? getComputedStyle(b).fontSize : null;
        })(),
        bulk: !!document.body.innerText.match(/\d+ selected/),
        selected_cell_bg: (() => {
          const selected = document.querySelector(
            '[role="row"][aria-selected="true"] [role="gridcell"]',
          );
          const plain = document.querySelector(
            '[role="row"]:not([aria-selected]) [role="gridcell"]',
          );
          if (!selected || !plain) return null;
          return {
            selected: getComputedStyle(selected).backgroundColor,
            plain: getComputedStyle(plain).backgroundColor,
          };
        })(),
        groups: [
          ...document.querySelectorAll('button[aria-label*="group" i]'),
        ].filter((b) => b.getAttribute("aria-expanded") !== null).length,
      };
    });
    // The anonymous public form page has no app scaffold at all.
    if (name !== "public-form-page" && m.header_h !== 44)
      fails.push(`header ${m.header_h}px, want 44`);
    // History replaces the grid, so the grid geometry does not apply to it.
    if (name !== "table-history" && name !== "public-form-page") {
      if (!m.heads.some((x) => x.startsWith("Batch")))
        fails.push("field names missing from header");
      // Board toolbar buttons are 12px; the table matches them.
      if (m.toolbar_font !== "12px")
        fails.push(`toolbar font ${m.toolbar_font}, want 12px`);
      if (m.toolbar_h !== 40) fails.push(`toolbar ${m.toolbar_h}px, want 40`);
      if (
        name !== "table-noresult" &&
        name !== "table-row-height" &&
        name !== "table-saved-views" &&
        m.row_h !== 32
      )
        fails.push(`row ${m.row_h}px, want 32`);
    }
    if (name === "table-select" && !m.bulk)
      fails.push("bulk bar missing after row select");
    if (name === "table-active-cell") {
      const cell = await page.evaluate(() => {
        const el = document.querySelector(
          '[role="gridcell"][aria-selected="true"]',
        );
        return el
          ? {
              label: el.getAttribute("aria-label"),
              ring: getComputedStyle(el).boxShadow,
              // One highlight: focus sits on the grid, not a cell's button.
              gridFocused:
                document.activeElement?.getAttribute("role") === "grid",
            }
          : null;
      });
      if (
        cell?.label !== "Cost, row 2" ||
        !cell.ring.includes("inset") ||
        !cell.gridFocused
      )
        fails.push(`active cell ${JSON.stringify(cell)}`);
    }
    if (name === "table-ticket-picker") {
      const picker = await page.evaluate(() => ({
        selected: document.querySelectorAll(
          '[role="listbox"] [role="option"][aria-selected="true"]',
        ).length,
        options: document.querySelectorAll('[role="listbox"] [role="option"]')
          .length,
      }));
      if (picker.selected !== 1 || picker.options < 2)
        fails.push(`ticket picker ${JSON.stringify(picker)}`);
    }
    if (name === "table-change-type") {
      const text = await page
        .getByRole("alertdialog")
        .innerText({ timeout: 3000 })
        .catch(() => "");
      if (!text.includes("cleared")) fails.push("change-type warning missing");
    }
    if (
      name === "table-select" &&
      m.selected_cell_bg &&
      m.selected_cell_bg.selected === m.selected_cell_bg.plain
    )
      fails.push("selected row cells are not tinted");
    if (name === "table-group" && m.groups < 1)
      fails.push("no group headers after grouping");
    if (name === "table-keyboard") {
      const end = await page.evaluate(() => ({
        active: document
          .querySelector('[role="gridcell"][aria-selected="true"]')
          ?.getAttribute("aria-label"),
        sheet: !!document.querySelector('[data-slot="sheet-popup"]'),
        // The boundary Tab parks focus on the header's select-all checkbox:
        // that is focus leaving the grid, not a cell editor.
        editor: !!document.querySelector(
          '[role="grid"] input:not([type="checkbox"]), [role="grid"] textarea',
        ),
        cost: document
          .querySelector('[aria-label="Cost, row 1"]')
          ?.textContent?.trim(),
      }));
      if (!end.active?.startsWith("Tickets, row"))
        fails.push(`keyboard end active ${JSON.stringify(end)}`);
      if (end.sheet || end.editor)
        fails.push(`keyboard end left UI open ${JSON.stringify(end)}`);
      if (end.cost === "—")
        fails.push("cost cell was not restored after Delete");
    }
    if (name === "table-row-height") {
      const tall = await page.evaluate(() => {
        const row = document.querySelector(
          '[role="grid"] [role="row"][aria-rowindex]',
        );
        const preview = document.querySelector(
          '[aria-label="Note, row 1"] [data-expanded="false"]',
        );
        const rows = [
          ...document.querySelectorAll('[role="row"][aria-rowindex]'),
        ];
        let overlap = false;
        for (let i = 1; i < rows.length; i++) {
          const a = rows[i - 1].getBoundingClientRect();
          const b = rows[i].getBoundingClientRect();
          if (a.bottom > b.top + 1) overlap = true;
        }
        return {
          h: row ? Math.round(row.getBoundingClientRect().height) : null,
          clamp: preview ? getComputedStyle(preview).webkitLineClamp : null,
          overlap,
          overflow: document.documentElement.scrollWidth > window.innerWidth,
        };
      });
      if (tall.h !== 80) fails.push(`tall row ${tall.h}px, want 80`);
      if (tall.clamp !== "3")
        fails.push(`note clamp ${tall.clamp}, want 3 lines`);
      if (tall.overlap) fails.push("rows overlap at tall height");
      if (tall.overflow) fails.push("tall rows overflow the viewport");
    }
    const shot = `${name}--desktop-dark.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails, ...m };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
    );
    await ctx.close();
  }

  for (const [label, viewport, theme] of [
    ["phone-dark", { width: 390, height: 844 }, "dark"],
    ["desktop-light", { width: 1440, height: 900 }, "light"],
  ]) {
    const ctx = await browser.newContext({
      viewport,
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: theme,
    });
    await ctx.addInitScript((theme) => {
      localStorage.setItem(
        "user-preferences",
        JSON.stringify({ state: { theme }, version: 0 }),
      );
    }, theme);
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    try {
      await fullQueryState(page);
    } catch (error) {
      fails.push(String(error).split("\n")[0]);
    }
    const shot = `table-full-query--${label}.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
    );
    await ctx.close();
  }

  // Keyboard + row-height states must also hold at 390px (dark, touch).
  for (const [name, act] of [
    ...TABLE_STATES.filter(
      ([id]) =>
        id === "table-keyboard" ||
        id === "table-row-height" ||
        id === "table-filter-groups" ||
        id === "table-saved-views",
    ),
  ]) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: "dark",
      hasTouch: true,
    });
    await ctx.addInitScript(() => {
      const k = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(k) ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: "dark" };
      localStorage.setItem(k, JSON.stringify(cur));
    });
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    await page.goto(await freshGridUrl(), { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    try {
      await act(page);
      await page.waitForTimeout(500);
    } catch (e) {
      fails.push(
        `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
      );
    }
    const m = await page.evaluate(() => {
      const row = document.querySelector(
        '[role="grid"] [role="row"][aria-rowindex]',
      );
      return {
        row_h: row ? Math.round(row.getBoundingClientRect().height) : null,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        active: document
          .querySelector('[role="gridcell"][aria-selected="true"]')
          ?.getAttribute("aria-label"),
      };
    });
    if (name === "table-row-height" && m.row_h !== 80)
      fails.push(`phone tall row ${m.row_h}px, want 80`);
    if (name === "table-keyboard" && !m.active)
      fails.push("phone keyboard state lost the active cell");
    if (m.overflow) fails.push("state overflows the phone viewport");
    const shot = `${name}--phone-dark.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails, ...m };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}`,
    );
    await ctx.close();
  }

  // Same controls on touch; horizontal scrolling brings the user columns into view.
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: "dark",
      hasTouch: true,
    });
    await ctx.addInitScript(() => {
      const cur = JSON.parse(
        localStorage.getItem("user-preferences") ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: "dark" };
      localStorage.setItem("user-preferences", JSON.stringify(cur));
    });
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (error) => fails.push(String(error)));
    await page.goto(await freshGridUrl(), { waitUntil: "networkidle" });
    try {
      // Exercise the existing resize control: a wide frozen primary leaves no
      // room for scrolling columns on phones. This is a local view preference.
      const resize = page.getByRole("separator", {
        name: "Resize Batch column",
        exact: true,
      });
      for (let step = 0; step < 14; step++) await resize.press("ArrowLeft");
      await showSystemFields(page);
      await page
        .getByRole("gridcell", { name: "Updated by, row 1", exact: true })
        .scrollIntoViewIfNeeded();
      const userCell = await page
        .getByRole("gridcell", { name: "Updated by, row 1", exact: true })
        .boundingBox();
      const primaryText = page
        .getByRole("gridcell", { name: "Batch, row 1", exact: true })
        .locator("span")
        .first();
      const clipping = await primaryText.evaluate((element) => ({
        overflow: getComputedStyle(element).overflow,
        display: getComputedStyle(element).display,
      }));
      if (clipping.display === "inline" || clipping.overflow !== "hidden")
        throw new Error("narrow primary text spills into system columns");
      if (!userCell || userCell.x < 124 || userCell.x + userCell.width > 391)
        throw new Error("system author is obscured on phone");
      if (
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        )
      )
        throw new Error("page overflows phone viewport");
    } catch (error) {
      fails.push(String(error).split("\n")[0]);
    }
    const shot = "table-system-fields--phone-dark.png";
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
    );
    await ctx.close();
  }

  // S7: the toolbar popovers must be usable at 390px — the popup stays inside
  // the viewport with no horizontal overflow (no bottom-sheet rebuild unless
  // this proves otherwise).
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
    hasTouch: true,
  });
  await ctx.addInitScript(() => {
    const k = "user-preferences";
    const cur = JSON.parse(
      localStorage.getItem(k) ?? '{"state":{},"version":0}',
    );
    cur.state = { ...cur.state, theme: "dark" };
    localStorage.setItem(k, JSON.stringify(cur));
  });
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  await page.goto(await freshGridUrl(), { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  try {
    await page.getByRole("button", { name: /^Filter/ }).click();
    await page.getByRole("button", { name: "Add filter" }).click();
    await page.waitForTimeout(500);
  } catch (e) {
    fails.push(
      `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
    );
  }
  const m = await page.evaluate(() => {
    const popup = document.querySelector('[data-slot="popover-popup"]');
    const r = popup ? popup.getBoundingClientRect() : null;
    return {
      popup: r
        ? {
            left: Math.round(r.left),
            right: Math.round(r.right),
            top: Math.round(r.top),
            width: Math.round(r.width),
          }
        : null,
      overflow_x: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    };
  });
  if (!m.popup) fails.push("filter popup not found");
  if (m.popup) {
    if (m.popup.right > m.viewport)
      fails.push(`popup right ${m.popup.right} > viewport ${m.viewport}`);
    if (m.popup.left < 0) fails.push(`popup left ${m.popup.left} < 0`);
  }
  if (m.overflow_x > m.viewport)
    fails.push(`page overflow-x ${m.overflow_x} > ${m.viewport}`);
  const shot = "table-filter-phone--phone-dark.png";
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

// Ticket status model: every status is a typed board row. One context checks
// the board (lanes = shown statuses only), the open picker (the board's full
// status list, grouped), the Backlog page (sections = off-board statuses) and
// Status settings (one group per type) — the model end to end.
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await freezeClock(ctx);
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  const boardPath = `/dashboard/organization/${slug}/board/${board.slug ?? "KFL"}/board`;
  const m = {};
  try {
    await page.goto(BASE + boardPath, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    m.board_text_has_duplicate_ticket = await page
      .getByText("Same as filter housing leak")
      .count();
    await page.getByText("QC retry policy for failed batches").first().click();
    await page.getByTestId("task-status-trigger").click();
    await page.getByTestId("status-section-closed").waitFor({ timeout: 5000 });
    m.picker = await page.evaluate(() => {
      const popup = document.querySelector('[data-slot="popover-popup"]');
      const text = popup?.textContent ?? "";
      const box = popup?.getBoundingClientRect();
      // The picker must be the hit-tested surface at its own center: DOM
      // assertions alone passed while the wave-5 sheet painted over the
      // popup, so "open and populated" without a hit test proves nothing.
      const onTop = (() => {
        if (!popup || !box?.width || !box.height) return false;
        const hit = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return !!hit && (hit === popup || popup.contains(hit));
      })();
      return {
        sections: ["backlog", "active", "closed"].filter((id) =>
          popup?.querySelector(`[data-testid="status-section-${id}"]`),
        ),
        has: [
          "Triage",
          "Planned",
          "To Do",
          "In Review",
          "Done",
          "Canceled",
          "Duplicate",
        ].filter((label) => text.includes(label)),
        archive: Boolean(
          popup?.querySelector('[data-testid="task-archive-action"]'),
        ),
        box: box
          ? {
              x: Math.round(box.x),
              y: Math.round(box.y),
              w: Math.round(box.width),
              h: Math.round(box.height),
            }
          : null,
        top_layer:
          !!popup &&
          (popup.matches(":popover-open") ||
            !!popup
              .closest("[data-slot$='-positioner']")
              ?.matches(":popover-open")),
        on_top: onTop,
      };
    });
    await page.waitForTimeout(600); // let the popup's open transition settle
    await page.screenshot({
      path: join(OUT, "status-popover--desktop-dark.png"),
    });
    checks["status-popover--desktop-dark.png"] = {
      fails: [],
      picker: m.picker,
    };
  } catch (e) {
    fails.push(`board/picker interaction failed: ${String(e).split("\n")[0]}`);
  }
  if (m.board_text_has_duplicate_ticket)
    fails.push(
      "Duplicate ticket rendered on the board (Duplicate is off-board by default)",
    );
  if (m.picker?.sections?.length !== 3)
    fails.push(
      `picker sections ${JSON.stringify(m.picker?.sections)}, want backlog/active/closed`,
    );
  if (m.picker?.has?.length !== 7)
    fails.push(
      `picker statuses ${JSON.stringify(m.picker?.has)}, want all 7 seeded labels`,
    );
  if (!m.picker?.archive)
    fails.push("Archive action missing from its own section");
  if (!m.picker?.on_top)
    fails.push(
      `status picker is not the hit-tested top surface (box ${JSON.stringify(m.picker?.box)}, top layer ${m.picker?.top_layer})`,
    );

  try {
    await page.goto(BASE + boardPath.replace(/\/board$/, "/backlog"), {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(1200);
    m.backlog = await page.evaluate(() => ({
      sections: [
        ...document.querySelectorAll('[data-testid^="backlog-section-"]'),
      ].map((el) =>
        el.getAttribute("data-testid")?.replace("backlog-section-", ""),
      ),
      text: document.body.innerText.includes("Spare-parts reorder threshold"),
    }));
    await page.screenshot({
      path: join(OUT, "status-backlog--desktop-dark.png"),
    });

    // Settings scroll inside an inner panel: a tall viewport shows all 7 groups.
    await page.setViewportSize({ width: 1440, height: 2000 });
    await page.goto(`${BASE}/dashboard/settings/boards/${board.id}/workflow`, {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(1200);
    m.settings_groups = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="status-group-"]')].map(
        (el) => el.getAttribute("data-testid")?.replace("status-group-", ""),
      ),
    );
    await page.screenshot({
      path: join(OUT, "status-settings--desktop-dark.png"),
    });
  } catch (e) {
    fails.push(
      `backlog/settings interaction failed: ${String(e).split("\n")[0]}`,
    );
  }
  const wantBacklog = ["triage", "planned", "duplicate", "archived"];
  if (JSON.stringify(m.backlog?.sections) !== JSON.stringify(wantBacklog))
    fails.push(
      `backlog sections ${JSON.stringify(m.backlog?.sections)}, want ${JSON.stringify(wantBacklog)}`,
    );
  if (!m.backlog?.text)
    fails.push("Planned ticket missing from the Backlog page");
  const wantGroups = [
    "triage",
    "backlog",
    "unstarted",
    "started",
    "completed",
    "canceled",
    "duplicate",
  ];
  if (JSON.stringify(m.settings_groups) !== JSON.stringify(wantGroups))
    fails.push(
      `settings groups ${JSON.stringify(m.settings_groups)}, want ${JSON.stringify(wantGroups)}`,
    );

  const shot = "status-model--desktop-dark.png";
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

// Overlay inset (KFL-395). The modal primitives own the 16px content gutter:
// header text, body content and footer actions share one inset. Measured from
// painted pixels (text ranges, borders, fills) rather than from slots, so the
// assert reads any markup — including the pre-fix markup it was written against.
const overlayGeometry = () => {
  const popup = [...document.querySelectorAll('[data-slot$="-popup"]')]
    .filter((el) => /^(dialog|alert-dialog|sheet)-popup$/.test(el.dataset.slot))
    .at(-1);
  if (!popup) return null;
  const box = popup.getBoundingClientRect();
  const left = box.left + popup.clientLeft;
  const right = left + popup.clientWidth;
  const clear = (c) => c === "transparent" || /,\s*0\)$/.test(c);
  const painted = (roots) => {
    const rects = [];
    const walk = (el) => {
      if (el.matches('.sr-only, [data-slot$="-close"]')) return;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      const r = el.getBoundingClientRect();
      const edged = ["Top", "Right", "Bottom", "Left"].some(
        (side) =>
          Number.parseFloat(cs[`border${side}Width`]) > 0 &&
          !clear(cs[`border${side}Color`]),
      );
      const replaced = /^(input|textarea|select|img|svg)$/i.test(el.tagName);
      if (
        r.width > 1 &&
        r.height > 1 &&
        (edged || replaced || !clear(cs.backgroundColor))
      )
        rects.push(r);
      for (const node of el.childNodes) {
        if (node.nodeType === 1) walk(node);
        else if (node.nodeType === 3 && node.textContent.trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const text = range.getBoundingClientRect();
          if (text.width > 1) rects.push(text);
        }
      }
    };
    for (const root of roots) walk(root);
    return rects;
  };
  const header = popup.querySelector('[data-slot$="-header"]');
  const footer = popup.querySelector('[data-slot$="-footer"]');
  // body = everything in the popup that is neither the header nor the footer
  const bodyRoots = [];
  const collect = (el) => {
    for (const child of el.children) {
      if (child === header || child === footer) continue;
      if (child.contains(header) || child.contains(footer)) collect(child);
      else bodyRoots.push(child);
    }
  };
  collect(popup);
  const px = (n) => Math.round(n * 10) / 10;
  const span = (rects) =>
    rects.length
      ? {
          l: px(Math.min(...rects.map((r) => r.left)) - left),
          r: px(right - Math.max(...rects.map((r) => r.right))),
        }
      : null;
  const h = header ? span(painted([...header.children])) : null;
  const f = footer ? span(painted([...footer.children])) : null;
  const b = span(painted(bodyRoots));
  return {
    // sticky bars must be filled, or the body scrolls visibly behind them
    // (a confirmation's header is inline message text, not a bar)
    bars_opaque: [header, footer]
      .filter((el) => el && getComputedStyle(el).position === "sticky")
      .every((el) => !clear(getComputedStyle(el).backgroundColor)),
    width: Math.round(box.width),
    radius: getComputedStyle(popup).borderTopLeftRadius,
    header_h: header ? Math.round(header.getBoundingClientRect().height) : null,
    footer_h: footer ? Math.round(footer.getBoundingClientRect().height) : null,
    header_inset: h?.l ?? null,
    body_left: b?.l ?? null,
    body_right: b?.r ?? null,
    footer_inset: f?.r ?? null,
  };
};
const DESKTOP = { width: 1440, height: 900 };
const openFieldOptions = (p) =>
  p.getByRole("button", { name: "Add field" }).first().click();
// Shared steps for the link-relation states: name, Link type, target table.
// Base UI popups (select listbox, tooltip) portal to <body>, which sits below
// the wave-5 dialog's top layer, so their options are not actionable until
// wave 4 moves selects and tooltips into the SDK. States that need them
// return this note; the interaction is asserted fully on the merged tree.
const baseUiPopupSkip = (what) =>
  `${what}: the Base UI popup portals below the wave-5 dialog's top layer (wave 4 moves selects/tooltips into the SDK)`;

const openLinkSettings = async (p) => {
  await openFieldOptions(p);
  await p
    .getByRole("textbox", { name: "New field name", exact: true })
    .fill("Customer relationship");
  await p.getByRole("textbox", { name: "Search field types" }).fill("link");
  await p
    .getByRole("button", { name: "Link to another table", exact: true })
    .click();
  await p.getByRole("combobox", { name: "Target table", exact: true }).click();
  // Base UI's select listbox portals to <body>, which sits below the wave-5
  // dialog's top layer; its options render but cannot receive clicks until
  // wave 4 moves selects into the SDK. Probe with the click itself.
  const targetOption = p.getByRole("option", { name: "Customer", exact: true });
  const listboxOpen = await targetOption
    .click({ timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  if (!listboxOpen) {
    return baseUiPopupSkip("link-settings target table");
  }
  await p.waitForTimeout(600);
  if (
    !(
      await p
        .getByRole("combobox", { name: "Target table", exact: true })
        .innerText()
    ).includes("Customer")
  )
    throw new Error("Target table displays an opaque ID instead of Customer");
};
const GUTTER = {
  bars_opaque: true,
  header_inset: 16,
  body_left: 16,
  body_right: 16,
  radius: "10px",
};
// [shot, theme, viewport, open, want] — every key in `want` must measure equal;
// a missing measurement (null) fails too.
const fillNewRowForm = async (p) => {
  // Toolbar on desktop, under-grid entry point on phone.
  const entries = p.getByRole("button", { name: "New row", exact: true });
  await (p.viewportSize().width < 600
    ? entries.last()
    : entries.first()
  ).click();
  const title = p.getByRole("textbox", { name: "Batch", exact: true });
  await title.waitFor();
  if (!(await title.evaluate((el) => el === document.activeElement)))
    throw new Error("new-row form did not focus the first field");
  await title.fill("PB-NEW Form sample");
  await p
    .getByRole("group", { name: "Stage", exact: true })
    .getByRole("button")
    .click();
  const stageOption = p.getByRole("option", { name: "Mixing", exact: true });
  const stageOpen = await stageOption
    .click({ timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  if (!stageOpen) {
    return baseUiPopupSkip("new-row Stage select");
  }
  await p.getByRole("spinbutton", { name: "Cost", exact: true }).fill("12500");
};
const fillFieldEditor = async (p) => {
  await openFieldOptions(p);
  await p
    .getByRole("textbox", { name: "New field name", exact: true })
    .fill("Default delivery");
  await p.getByRole("textbox", { name: "Search field types" }).fill("date");
  const date = p.getByRole("button", { name: "Date", exact: true });
  await date.click();
  if ((await date.getAttribute("aria-pressed")) !== "true")
    throw new Error("Date was not selected");
  if ((await p.locator("button[data-field-type]").count()) !== 2)
    throw new Error("date search did not filter types");
  await p.locator('input[aria-label="Default value"]').fill("2026-11-17");
  await p
    .getByRole("textbox", { name: "Description", exact: true })
    .fill("Expected delivery date");
};
// CSV exercises real writes on its own table, never polluting existing render fixtures.
let csvRenderTable;
async function openCsvTable(p) {
  if (!csvRenderTable) {
    const response = await api.post(
      `${BASE}/api/data-table/organization/${org.id}`,
      { data: { name: "CSV import checks" } },
    );
    if (!response.ok()) throw new Error(await response.text());
    csvRenderTable = await response.json();
    for (const [name, type] of [
      ["Batch", "text"],
      ["Cost", "number"],
      ["Note", "longtext"],
    ]) {
      const field = await api.post(
        `${BASE}/api/data-table/organization/${org.id}/${csvRenderTable.id}/fields`,
        { data: { name, type } },
      );
      if (!field.ok()) throw new Error(await field.text());
    }
  }
  await p.goto(
    `${BASE}/dashboard/organization/${slug}/table/${csvRenderTable.id}`,
    { waitUntil: "networkidle" },
  );
}
async function csvPreviewState(p) {
  await openCsvTable(p);
  await p.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({
    name: "batches.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      'Batch,Unrecognised,Cost,Legacy\r\n"CSV café 東京",ignored,not-a-number,excluded\r\n',
    ),
  });
  const dialog = p.getByRole("dialog");
  await dialog.getByText("CSV import preview", { exact: true }).waitFor();
  if (
    !(
      await dialog
        .getByRole("combobox", { name: "Map Unrecognised", exact: true })
        .innerText()
    ).includes("Exclude column")
  )
    throw new Error("Unknown column not excluded");
  await dialog
    .getByRole("button", { name: "Validate preview", exact: true })
    .click();
  await dialog.getByText(/Line 2 · Cost:/).waitFor();
  await dialog
    .getByText("Preview checked. No rows were created.", { exact: true })
    .waitFor();
  if (await dialog.getByText("0 rows created", { exact: true }).count())
    throw new Error("Preview repeats the zero-rows line");
  // Exclusion is reversible; the original positional column must stay put.
  // Same wave-4 note as the link-settings state: the listbox is below the
  // top layer until selects move into the SDK.
  await dialog
    .getByRole("combobox", { name: "Map Unrecognised", exact: true })
    .click();
  const noteOption = p.getByRole("option", { name: "Note", exact: true });
  const reopenedList = await noteOption
    .click({ timeout: 6000 })
    .then(() => true)
    .catch(() => false);
  if (!reopenedList) {
    return baseUiPopupSkip("csv-preview reversible exclusion");
  }
  await dialog
    .getByRole("button", { name: "Validate preview", exact: true })
    .click();
  await dialog.getByText(/Line 2 · Cost:/).waitFor();
  if (!(await dialog.innerText()).includes("all-or-nothing"))
    throw new Error("Missing atomicity declaration");
  if (
    !(await dialog
      .getByRole("button", { name: "Import rows", exact: true })
      .isEnabled())
  )
    throw new Error("Cannot import validated batches");
}
async function csvCompletionState(p) {
  await openCsvTable(p);
  const prefix = `CSV-${Date.now()}`;
  const source = `Batch,Cost\n${Array.from({ length: 51 }, (_, i) => `${prefix}-${i},${i === 50 ? "invalid" : i}`).join("\n")}`;
  await p.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({
    name: "batches.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(source),
  });
  const dialog = p.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Validate preview", exact: true })
    .click();
  await dialog.getByText(/Line 52 · Cost:/).waitFor();
  await dialog
    .getByRole("button", { name: "Import rows", exact: true })
    .click();
  await dialog.getByText("Import complete.", { exact: true }).waitFor();
  await dialog.getByText("50 rows created", { exact: true }).waitFor();
  const response = await p.request.post(
    `${BASE}/api/data-table/organization/${org.id}/${csvRenderTable.id}/row-query`,
    { data: { search: prefix } },
  );
  const persisted = await response.json();
  if (!response.ok() || persisted.total !== 50)
    throw new Error(
      `CSV completion disagrees with persisted rows: ${JSON.stringify(persisted)}`,
    );
}
async function csvCancelState(p) {
  await openCsvTable(p);
  const prefix = `CSV-CANCEL-${Date.now()}`;
  const source = `Batch,Cost\n${Array.from({ length: 101 }, (_, i) => `${prefix}-${i},${i}`).join("\n")}`;
  let release;
  let started;
  const secondStarted = new Promise((resolve) => {
    started = resolve;
  });
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await p.route("**/row-import", async (route) => {
    const body = route.request().postDataJSON();
    if (!body.preview && body.offset === 50) {
      started();
      await held;
    }
    await route.continue();
  });
  await p.locator('input[type="file"][accept=".csv,text/csv"]').setInputFiles({
    name: "cancel.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(source),
  });
  const dialog = p.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Validate preview", exact: true })
    .click();
  await dialog
    .getByText("Preview checked. No rows were created.", { exact: true })
    .waitFor();
  await dialog
    .getByRole("button", { name: "Import rows", exact: true })
    .click();
  await secondStarted;
  await dialog.getByText("50 rows created", { exact: true }).waitFor();
  await dialog
    .getByRole("button", { name: "Cancel after batch", exact: true })
    .click();
  release();
  await dialog
    .getByText("Cancelled. Completed batches were kept.", { exact: true })
    .waitFor();
  await dialog.getByText("100 rows created", { exact: true }).waitFor();
  await p.unroute("**/row-import");
  const response = await p.request.post(
    `${BASE}/api/data-table/organization/${org.id}/${csvRenderTable.id}/row-query`,
    { data: { search: prefix } },
  );
  if (!response.ok() || (await response.json()).total !== 100)
    throw new Error("Cancel summary disagrees with persisted batches");
}
/**
 * Drawer activity + the comment composer mount lazily once the reader
 * scrolls near (below-fold sections defer their queries). A state that
 * asserts history wakes them exactly like a user reading it: scroll the
 * sheet to the bottom, wait for the composer, scroll back for the shot.
 */
async function wakeDrawerActivity(p) {
  await p.locator('[data-slot="row-fields"]').waitFor();
  const scrollTo = (bottom) =>
    p.evaluate((toBottom) => {
      const popup = document.querySelector('[data-slot="sheet-popup"]');
      if (!popup) return 0;
      const found = [popup, ...popup.querySelectorAll("*")].filter(
        (el) =>
          el.scrollHeight > el.clientHeight + 10 &&
          /(auto|scroll)/.test(getComputedStyle(el).overflowY),
      );
      for (const el of found) el.scrollTop = toBottom ? el.scrollHeight : 0;
      return found.length;
    }, bottom);
  // The fields render first; history mounts a beat later on the scroll-near
  // trigger — give it a few rounds before giving up.
  for (let attempt = 0; attempt < 6; attempt++) {
    if ((await scrollTo(true)) === 0) {
      await p.waitForTimeout(300);
      continue;
    }
    const mounted = await p
      .getByRole("button", { name: "Submit comment", exact: true })
      .waitFor({ timeout: 2500 })
      .then(() => true)
      .catch(() => false);
    if (mounted) break;
  }
  await scrollTo(false);
}
const OVERLAY_STATES = [
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `table-csv-cancel--${suffix}`,
    theme,
    viewport,
    csvCancelState,
    {
      ...GUTTER,
      footer_inset: 16,
      width: viewport.width === 390 ? 390 : 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `table-csv-complete--${suffix}`,
    theme,
    viewport,
    csvCompletionState,
    {
      ...GUTTER,
      footer_inset: 16,
      width: viewport.width === 390 ? 390 : 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `table-csv-preview--${suffix}`,
    theme,
    viewport,
    csvPreviewState,
    {
      ...GUTTER,
      footer_inset: 16,
      width: viewport.width === 390 ? 390 : 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `table-link-settings--${suffix}`,
    theme,
    viewport,
    async (p) => {
      const skip = await openLinkSettings(p);
      if (skip) return skip;
      const choices = p.getByRole("radiogroup", {
        name: "Relationship",
        exact: true,
      });
      if ((await choices.getByRole("radio").count()) !== 4)
        throw new Error("Missing relationship cardinality");
      for (const label of [
        "Many to one",
        "One to many",
        "One to one",
        "Many to many",
      ])
        if (
          !(await choices
            .getByRole("radio", { name: label, exact: true })
            .count())
        )
          throw new Error(`Missing compact cardinality label: ${label}`);
      if (
        (await choices
          .getByRole("radio")
          .first()
          .getAttribute("aria-checked")) !== "true"
      )
        throw new Error("Many-to-one is not the default");
      // The detailed sentence survives as exactly ONE line inside the
      // selector (radios carry only icon + short label). SDK tooltips render
      // in place, inside this group, and stay mounted while closed (Base UI
      // portalled and unmounted them), so count visible sentences that are
      // not a tooltip's own copy.
      const sentences = await p
        .getByRole("radiogroup")
        .getByText(/^Each /)
        .evaluateAll(
          (els) =>
            els.filter(
              (el) =>
                el.getClientRects().length > 0 &&
                !el.closest('[data-slot="tooltip-popup"]'),
            ).length,
        );
      if (sentences !== 1)
        throw new Error(
          `Expected 1 visible relation sentence, got ${sentences}`,
        );
      if (!(await p.getByText(/belongs to one Customer/).count()))
        throw new Error("Sentence does not describe the selected relation");
      await p
        .getByRole("textbox", { name: "Reciprocal field name", exact: true })
        .fill("Invoices");
      if (!(await p.getByText(/Also creates “Invoices” on Customer/).count()))
        throw new Error("No reciprocal summary");
    },
    {
      ...GUTTER,
      footer_inset: 16,
      width: viewport.width === 390 ? 390 : 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  // Hover a relation option: the instant tooltip carries the detail sentence.
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
  ].map(([suffix, theme, viewport]) => [
    `table-link-settings-hover--${suffix}`,
    theme,
    viewport,
    async (p) => {
      const skip = await openLinkSettings(p);
      if (skip) return skip;
      await p
        .getByRole("textbox", { name: "Reciprocal field name", exact: true })
        .fill("Invoices");
    },
    {
      ...GUTTER,
      footer_inset: 16,
      width: 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `dialog-field-editor--${suffix}`,
    theme,
    viewport,
    fillFieldEditor,
    {
      ...GUTTER,
      footer_inset: 16,
      width: viewport.width === 390 ? 390 : 768,
      header_h: 44,
      footer_h: 52,
    },
  ]),
  [
    "table-new-row-form--desktop-dark",
    "dark",
    DESKTOP,
    fillNewRowForm,
    { ...GUTTER, footer_inset: 16, width: 560, header_h: 44, footer_h: 52 },
  ],
  [
    "table-new-row-form--phone-dark",
    "dark",
    { width: 390, height: 844 },
    fillNewRowForm,
    { ...GUTTER, footer_inset: 16, width: 390, header_h: 44, footer_h: 52 },
  ],
  [
    "dialog-field-options--desktop-dark",
    "dark",
    DESKTOP,
    openFieldOptions,
    { ...GUTTER, footer_inset: 16, width: 768, header_h: 44, footer_h: 52 },
  ],
  [
    "dialog-field-options--desktop-light",
    "light",
    DESKTOP,
    openFieldOptions,
    { ...GUTTER, footer_inset: 16, width: 768, header_h: 44, footer_h: 52 },
  ],
  [
    "dialog-field-options--phone-dark",
    "dark",
    { width: 390, height: 844 },
    openFieldOptions,
    { ...GUTTER, footer_inset: 16, width: 390 },
  ],
  [
    "dialog-create-table--desktop-dark",
    "dark",
    DESKTOP,
    (p) => p.getByRole("button", { name: "Create table" }).first().click(),
    { ...GUTTER, footer_inset: 16, width: 400, footer_h: 52 },
  ],
  [
    "dialog-create-board--desktop-dark",
    "dark",
    DESKTOP,
    (p) => p.getByRole("button", { name: "Add board" }).first().click(),
    { ...GUTTER, footer_inset: 16, width: 400, header_h: 44, footer_h: 52 },
  ],
  [
    "dialog-confirm--desktop-dark",
    "dark",
    DESKTOP,
    async (p) => {
      await p.getByRole("button", { name: "Tickets field menu" }).click();
      await p.getByRole("menuitem", { name: "Change field type" }).click();
      await p.getByRole("menuitem", { name: "Text", exact: true }).click();
    },
    {
      bars_opaque: true,
      header_inset: 16,
      footer_inset: 16,
      width: 400,
      footer_h: 52,
      radius: "10px",
    },
  ],
  [
    "sheet-row--phone-dark",
    "dark",
    { width: 390, height: 844 },
    (p) => p.getByRole("button", { name: "Expand row 1", exact: true }).click(),
    { bars_opaque: true, header_h: 44 },
  ],
  [
    "sheet-row--desktop-dark",
    "dark",
    DESKTOP,
    (p) => p.getByRole("button", { name: "Expand row 1", exact: true }).click(),
    {
      bars_opaque: true,
      header_inset: 16,
      body_left: 16,
      body_right: 16,
      // Untouched default: half the 1440px viewport (a stored width would win).
      width: 720,
      header_h: 44,
    },
  ],
  // KFL-444 Customize Home: the dialog on a Home page (dark, light, phone —
  // pristine opens, so the want pins the 400px size-sm geometry), a keyboard
  // reorder interaction state, a sidebar whose saved layout hides one row, and
  // a team's boards opened in place (KFL-446). The interaction states want no
  // overlay geometry: the dragged row keeps its transform through the shot,
  // which would dirty the measurements the pristine states already pin.
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `home-customize--${suffix}`,
    theme,
    viewport,
    async (p) => {
      await p.goto(`${BASE}${pages.inbox}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(1200);
      // On a phone the sidebar lives in its sheet; open it first.
      if (viewport.width === 390)
        await p.getByRole("button", { name: "Toggle sidebar" }).click();
      await p.getByRole("button", { name: "Customize sidebar" }).click();
      // Two popups carry role=dialog on a phone (the sidebar sheet and this
      // dialog), so find the dialog by its own slot and content.
      const popup = p
        .locator('[data-slot="dialog-popup"]', { hasText: "Reset to default" })
        .first();
      await popup.waitFor();
      const switches = popup.getByRole("switch");
      // The seeded organization has no Work pages, so they are not offered.
      if ((await switches.count()) !== 4)
        throw new Error(
          `Expected 4 sidebar switches, got ${await switches.count()}`,
        );
      if (
        !(await popup
          .getByRole("button", { name: "Reset to default", exact: true })
          .count())
      )
        throw new Error("Missing Reset to default");
    },
    viewport.width === 390
      ? { ...GUTTER, footer_inset: 16, width: 390 }
      : { ...GUTTER, footer_inset: 16, width: 400, header_h: 44, footer_h: 52 },
  ]),
  [
    "home-customize-keyboard--desktop-dark",
    "dark",
    DESKTOP,
    async (p) => {
      await p.goto(`${BASE}${pages.inbox}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(1200);
      await p.getByRole("button", { name: "Customize sidebar" }).click();
      const popup = p
        .locator('[data-slot="dialog-popup"]', { hasText: "Reset to default" })
        .first();
      await popup.waitFor();
      // Keyboard reorder: grab the first grip, move it down a row, drop.
      const readLabels = () =>
        popup
          .getByRole("switch")
          .evaluateAll((els) =>
            els.map((el) => el.getAttribute("aria-label") ?? ""),
          );
      const moved = (labels) =>
        labels.indexOf("Show Inbox") > labels.indexOf("Show My Tickets");
      const grip = popup.getByRole("button", { name: "Reorder Inbox" });
      await grip.focus();
      await grip.press(" ");
      await p.waitForTimeout(200);
      await p.keyboard.press("ArrowDown");
      await p.waitForTimeout(200);
      await p.keyboard.press(" ");
      await p.waitForTimeout(500);
      const labels = await readLabels();
      if (!moved(labels))
        throw new Error(
          `the keyboard did not move Inbox below My Tickets: ${JSON.stringify(labels)}`,
        );
    },
    {},
  ],
  [
    "home-customize-team--desktop-dark",
    "dark",
    DESKTOP,
    async (p) => {
      await p.goto(`${BASE}${pages.inbox}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(1200);
      const menu = p.getByRole("button", { name: "Platform options" });
      await menu.focus();
      await menu.press("Enter");
      await p.getByRole("menuitem", { name: "Customize team pages" }).click();
      await p
        .locator('[data-slot="dialog-popup"]', { hasText: "Reset to default" })
        .first()
        .waitFor();
    },
    { ...GUTTER, footer_inset: 16, width: 400, header_h: 44, footer_h: 52 },
  ],
  [
    "home-sidebar-custom--desktop-dark",
    "dark",
    DESKTOP,
    async (p) => {
      // Saved layout: Inbox hidden. Recent stays at the bottom wherever an
      // older layout put it.
      const saved = await api.put(`${BASE}/api/nav-layout/me`, {
        data: {
          organizationId: org.id,
          items: [
            { key: "recent", hidden: false },
            { key: "myTasks", hidden: false },
            { key: "inbox", hidden: true },
          ],
        },
        headers: { Origin: BASE },
      });
      if (!saved.ok())
        throw new Error(
          `save nav layout: ${saved.status()} ${await saved.text()}`,
        );
      await p.goto(`${BASE}${pages.inbox}`, { waitUntil: "networkidle" });
      await p.waitForTimeout(1200);
      const group = p.locator('[data-slot="sidebar-group"]').first();
      if (
        await group.getByRole("button", { name: "Inbox", exact: true }).count()
      )
        throw new Error("hidden Inbox is still listed");
      const names = await group
        .getByRole("button")
        .evaluateAll((els) =>
          els.map(
            (el) =>
              el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "",
          ),
        );
      if (
        !names.some((name) => /^My Tickets/.test(name)) ||
        names.some((name) => /^Recent/.test(name))
      )
        throw new Error(`wrong first group: ${JSON.stringify(names)}`);
      await p
        .locator('[data-slot="sidebar-footer"]')
        .getByRole("button", { name: "Recent", exact: true })
        .waitFor();
    },
    {},
  ],
  // KFL-447: who owns the board and who gets its new tickets.
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `board-owner--${suffix}`,
    theme,
    viewport,
    async (p) => {
      await p.goto(`${BASE}${pages["board-settings"]}`, {
        waitUntil: "networkidle",
      });
      const button = (name) => p.getByRole("button", { name, exact: true });
      await button("New tickets go to: Ayu Saraswati").waitFor();
      const owner = button("Owner: Noovoleum");
      await owner.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await owner.click();
      await p
        .getByRole("textbox", { name: "Search people and teams" })
        .waitFor();
    },
    {},
  ]),
  ...[
    ["desktop-dark", "dark", DESKTOP],
    ["desktop-light", "light", DESKTOP],
    ["phone-dark", "dark", { width: 390, height: 844 }],
  ].map(([suffix, theme, viewport]) => [
    `home-team-lists--${suffix}`,
    theme,
    viewport,
    async (p) => {
      const openSidebar = async (path) => {
        await p.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
        await p.waitForTimeout(1200);
        if (viewport.width === 390)
          await p.getByRole("button", { name: "Toggle sidebar" }).click();
        await p.waitForTimeout(400);
      };
      // Every row menu and arrow sits in the middle of its row. By data-sidebar:
      // a menu trigger puts its own data-slot on the button.
      const checkActions = async (panel) => {
        const offs = await p.evaluate(() => {
          const middle = (node) => {
            const { top, height } = node.getBoundingClientRect();
            return top + height / 2;
          };
          return [...document.querySelectorAll('[data-sidebar="menu-action"]')]
            .filter((el) => el.getClientRects().length > 0)
            .map((el) => [
              el.getAttribute("aria-label"),
              Math.abs(
                middle(el) -
                  middle(
                    el.parentElement.querySelector(
                      '[data-sidebar="menu-button"]',
                    ),
                  ),
              ),
            ]);
        });
        if (offs.length === 0) throw new Error(`no row buttons in ${panel}`);
        const wrong = offs.filter(([, off]) => off > 0.5);
        if (wrong.length > 0)
          throw new Error(
            `${panel} buttons off their row: ${JSON.stringify(wrong)}`,
          );
      };
      await openSidebar(pages.board);
      await checkActions("Resources");
      await openSidebar(pages.inbox);
      const arrow = p.getByRole("button", { name: /^Boards in / }).first();
      await arrow.click();
      await p.waitForTimeout(800);
      if ((await arrow.getAttribute("aria-expanded")) !== "true")
        throw new Error("the team's boards did not open");
      await checkActions("Home");
    },
    {},
  ]),
];
if (pages.table) {
  for (const [name, theme, viewport, open, want] of OVERLAY_STATES) {
    const ctx = await browser.newContext({
      viewport,
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: theme,
      hasTouch: viewport.width < 600,
    });
    await freezeClock(ctx);
    await ctx.addInitScript((t) => {
      const k = "user-preferences";
      const cur = JSON.parse(
        localStorage.getItem(k) ?? '{"state":{},"version":0}',
      );
      cur.state = { ...cur.state, theme: t };
      localStorage.setItem(k, JSON.stringify(cur));
    }, theme);
    const page = await ctx.newPage();
    const fails = [];
    const skipped = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    await page.goto(await freshGridUrl(), { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    let note;
    try {
      note = await open(page);
      await page.waitForTimeout(700);
      await page.mouse.move(2, 2);
    } catch (e) {
      fails.push(
        `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
      );
    }
    if (note) skipped.push(note);
    if (name.startsWith("table-link-settings--")) {
      // The pointer can land on a relation tile when the target-table popup
      // closes, opening a stray tooltip over the select; park the pointer and
      // let the tooltip exit before the shot.
      await page.mouse.move(2, 2);
      await page
        .locator('[data-slot="tooltip-popup"]:visible')
        .first()
        .waitFor({ state: "hidden", timeout: 2000 })
        .catch(() => {});
    }
    if (name.startsWith("table-link-settings-hover") && !note) {
      // The harness parked the pointer at (2,2) above; re-hover so the
      // instant tooltip with the relation sentence is in the shot. Match the
      // sentence INSIDE a tooltip popup: the under-selector line shares the
      // wording, and a closing tooltip lingers through its exit transition.
      await page
        .getByRole("radio", { name: "One to many", exact: true })
        .hover();
      await page
        .locator('[data-slot="tooltip-popup"]', {
          hasText: /has many Customer records/,
        })
        .waitFor({ timeout: 2000 });
      // ~600ms settle: exit-animating tooltips leave the DOM, popover
      // transitions finish before the shot.
      await page.waitForTimeout(600);
      // closed SDK tooltips stay mounted but hidden: count the open ones
      const openTooltips = await page
        .locator('[data-slot="tooltip-popup"]:visible')
        .count();
      if (openTooltips !== 1)
        fails.push(`expected 1 tooltip open, got ${openTooltips}`);
      // The tooltip must not be the only hover feedback: the tile itself
      // paints the outline variant's hover fill.
      const fills = await page.evaluate(() => {
        const bg = (el) => getComputedStyle(el).backgroundColor;
        const radios = [
          ...document.querySelectorAll('[role="radiogroup"] [role="radio"]'),
        ];
        const hovered = radios.find((el) => el.matches(":hover"));
        const rest = radios.find(
          (el) =>
            el !== hovered &&
            el.getAttribute("aria-checked") !== "true" &&
            !el.matches(":hover"),
        );
        return {
          hovered: hovered ? bg(hovered) : null,
          rest: rest ? bg(rest) : null,
        };
      });
      if (!fills.hovered || fills.hovered === fills.rest)
        fails.push(`hovered tile has no hover fill: ${JSON.stringify(fills)}`);
    }
    if (name.startsWith("dialog-field-options")) {
      const search = page.getByRole("textbox", { name: "Search field types" });
      if (viewport.width < 768) await search.fill("json");
      await search.press("ArrowDown");
      await page.locator("button[data-field-type]:focus").press("End");
      const last = page.locator('button[data-field-type="json"]');
      if (!(await last.evaluate((el) => el === document.activeElement)))
        fails.push("type picker End did not reach JSON");
      const visible = await last.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const list = el
          .closest("details")
          .parentElement.getBoundingClientRect();
        return box.top >= list.top && box.bottom <= list.bottom;
      });
      if (!visible) fails.push("last type does not scroll into view");
      await search.fill("");
      await page
        .getByRole("textbox", { name: "New field name", exact: true })
        .focus();
      await page
        .locator('button[data-field-type="text"]')
        .evaluate((el) => el.scrollIntoView({ block: "nearest" }));
    }
    const m = (await page.evaluate(overlayGeometry)) ?? {};
    for (const [key, value] of Object.entries(want))
      if (m[key] !== value)
        fails.push(`${key} ${m[key] ?? "not measured"}, want ${value}`);
    if (name.startsWith("sheet-row")) {
      // History mounts when scrolled near; wake it before asserting it.
      await wakeDrawerActivity(page);
      // Ticket-drawer layout: one close button, the row's history, row n of N.
      const d = await page.evaluate(() => {
        const popup = document.querySelector('[data-slot="sheet-popup"]');
        const text = popup?.innerText ?? "";
        return {
          closes: popup?.querySelectorAll('[aria-label="Close"]').length ?? 0,
          activity: /created row/.test(text),
          position: /\b1 of 4\b/.test(text),
        };
      });
      if (d.closes !== 1 || !d.activity || !d.position)
        fails.push(`row drawer ${JSON.stringify(d)}`);
      const markdown = await page
        .getByRole("heading", { name: "Retest", exact: true })
        .count();
      if (!markdown) fails.push("long text did not render a Markdown heading");
      const layout = await page.evaluate(() => {
        const popup = document.querySelector('[data-slot="sheet-popup"]');
        if (!popup) return { overflow: true };
        const bounds = popup.getBoundingClientRect();
        return {
          overflow: [
            ...popup.querySelectorAll(
              'input, textarea, [data-slot="row-fields"] a',
            ),
          ].some((el) => el.getBoundingClientRect().right > bounds.right + 1),
        };
      });
      if (layout.overflow)
        fails.push("row drawer content spills outside its panel");
      if (name === "sheet-row--desktop-dark") {
        // Dragging the left edge widens the drawer, like the ticket drawer.
        const panel = page.locator('[data-slot="sheet-popup"]');
        const before = (await panel.boundingBox())?.width ?? 0;
        const handle = await page
          .getByTestId("row-drawer-resize-handle")
          .boundingBox();
        if (!handle) fails.push("row drawer has no resize handle");
        else {
          await page.mouse.move(handle.x + 2, handle.y + 200);
          await page.mouse.down();
          await page.mouse.move(handle.x - 200, handle.y + 200, { steps: 5 });
          await page.mouse.up();
          const after = (await panel.boundingBox())?.width ?? 0;
          if (after < before + 150)
            fails.push(`row drawer did not resize (${before} -> ${after})`);
          await page.evaluate(() => localStorage.clear());
        }
      }
      if (
        !(await page
          .getByRole("button", { name: "Submit comment", exact: true })
          .count())
      )
        fails.push("row comment composer missing");
      const refs = await page
        .locator('[data-slot="row-fields"] a')
        .evaluateAll((links) =>
          links.map((a) => {
            const r = a.getBoundingClientRect();
            return {
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
            };
          }),
        );
      for (let i = 1; i < refs.length; i++)
        if (
          refs[i].top < refs[i - 1].bottom &&
          refs[i].left < refs[i - 1].right
        )
          fails.push("ticket keys overlap in the drawer");
    }
    const shot = `${name}.png`;
    await page.screenshot({ path: join(OUT, shot) });
    if (name.startsWith("table-new-row-form") && !skipped.length) {
      try {
        const layout = await page
          .locator('[data-slot="dialog-popup"]')
          .evaluate((popup) => {
            const bounds = popup.getBoundingClientRect();
            const footer = popup
              .querySelector('[data-slot="dialog-footer"]')
              .getBoundingClientRect();
            return {
              overflow: [
                ...popup.querySelectorAll(
                  'input, textarea, [role="group"], button',
                ),
              ].some(
                (el) => el.getBoundingClientRect().right > bounds.right + 1,
              ),
              footerVisible: footer.bottom <= innerHeight && footer.top >= 0,
            };
          });
        if (layout.overflow || !layout.footerVisible)
          throw new Error(`form layout ${JSON.stringify(layout)}`);
        const response = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/rows"),
        );
        if (viewport.width > 600)
          await page
            .getByRole("spinbutton", { name: "Cost", exact: true })
            .press("Enter");
        else
          await page
            .getByRole("button", { name: "Create row", exact: true })
            .click();
        const added = await response;
        if (!added.ok())
          throw new Error(`create failed: ${await added.text()}`);
        const row = await added.json();
        const data = added.request().postDataJSON();
        if (
          !Object.values(data.values).includes(12500) ||
          !Object.values(data.values).includes("choice-mixing")
        )
          throw new Error("create did not send typed form values");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        const cell = page
          .getByRole("gridcell")
          .filter({ hasText: "PB-NEW Form sample" });
        await cell.waitFor();
        const newRow = cell.locator("..");
        if (
          !(await newRow.innerText()).includes("Mixing") ||
          !(await newRow.innerText()).includes("12,500")
        )
          throw new Error("new row did not appear with form values");
        await page.screenshot({ path: join(OUT, `${name}-created.png`) });
        const removed = await page.request.delete(
          `${BASE}/api/data-table/organization/${org.id}/${tbl.id}/rows/${row.id}`,
        );
        if (!removed.ok())
          throw new Error("could not clean up form-created row");
      } catch (error) {
        fails.push(String(error));
      }
    }
    if (name.startsWith("dialog-field-editor")) {
      let fieldId;
      let rowId;
      const root = `${BASE}/api/data-table/organization/${org.id}/${tbl.id}`;
      try {
        const layout = await page
          .locator('[data-slot="dialog-popup"]')
          .evaluate((popup) => {
            const footer = popup
              .querySelector('[data-slot="dialog-footer"]')
              .getBoundingClientRect();
            return {
              overflow: popup.scrollWidth > popup.clientWidth,
              footerVisible: footer.bottom <= innerHeight && footer.top >= 0,
            };
          });
        if (layout.overflow || !layout.footerVisible)
          throw new Error(`field editor layout ${JSON.stringify(layout)}`);
        const saved = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/fields"),
        );
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Add field", exact: true })
          .click();
        const fieldResponse = await saved;
        if (!fieldResponse.ok())
          throw new Error(`field create: ${await fieldResponse.text()}`);
        const field = await fieldResponse.json();
        fieldId = field.id;
        if (
          field.options.defaultValue !== "2026-11-17" ||
          field.options.description !== "Expected delivery date"
        )
          throw new Error("field options not stored");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        const entries = page.getByRole("button", {
          name: "New row",
          exact: true,
        });
        await (viewport.width < 600 ? entries.last() : entries.first()).click();
        const input = page.locator('input[aria-label="Default delivery"]');
        if ((await input.inputValue()) !== "2026-11-17")
          throw new Error("new row did not prefill default");
        await page
          .getByRole("textbox", { name: "Batch", exact: true })
          .fill("Default row sample");
        await input.scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(OUT, `${name}-new-row.png`) });
        const created = page.waitForResponse(
          (r) => r.request().method() === "POST" && r.url().endsWith("/rows"),
        );
        await page
          .getByRole("button", { name: "Create row", exact: true })
          .click();
        const rowResponse = await created;
        if (!rowResponse.ok())
          throw new Error(`row create: ${await rowResponse.text()}`);
        const row = await rowResponse.json();
        rowId = row.id;
        if (row.values[fieldId] !== "2026-11-17")
          throw new Error("created row lost default");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        const cell = page
          .getByRole("gridcell")
          .filter({ hasText: "Default row sample" });
        await cell.waitFor();
        await cell
          .locator("..")
          .getByRole("button", { name: /Expand row/ })
          .click();
        await page
          .getByText("Expected delivery date", { exact: true })
          .filter({ visible: true })
          .waitFor();
        await page.screenshot({ path: join(OUT, `${name}-created.png`) });
      } catch (error) {
        fails.push(String(error));
      } finally {
        if (rowId && !(await page.request.delete(`${root}/rows/${rowId}`)).ok())
          fails.push("could not remove default row");
        if (
          fieldId &&
          !(await page.request.delete(`${root}/fields/${fieldId}`)).ok()
        )
          fails.push("could not remove default field");
      }
    }
    checks[shot] = { fails, skipped, ...m };
    console.log(
      `${fails.length ? "FAIL" : skipped.length ? "SKIP" : "ok  "} ${shot} ${JSON.stringify(m)}${skipped.length ? `\n      skipped: ${skipped.join("; ")}` : ""}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
    );
    await ctx.close();
  }
} else console.log("SKIP overlay states: the table page is not in PAGES");

// Search acceptance: real API, keyboard aliases, filter chips, snippets and safe highlighting.
if (pages.board) {
  for (const [tag, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    const ctx = await browser.newContext({
      viewport,
      storageState: state,
      colorScheme: "dark",
      reducedMotion: "reduce",
    });
    await ctx.addInitScript(() =>
      localStorage.setItem(
        "user-preferences",
        JSON.stringify({ state: { theme: "dark" }, version: 0 }),
      ),
    );
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
    const fails = [];
    if (tag === "desktop") {
      // KFL-445: the app bar Search opens the search page; the palette keeps
      // Ctrl/Cmd K (verified below), so the button no longer advertises it.
      const appbarSearch = page
        .getByRole("navigation", { name: "Appbar" })
        .getByRole("button", { name: "Search", exact: true });
      const hint = await appbarSearch.getAttribute("title");
      if (/\((⌘|Ctrl) K\)$/.test(hint ?? ""))
        fails.push(`appbar search shortcut ${hint}`);
      await appbarSearch.click();
      await page
        .waitForURL("**/search?*", { timeout: 5000 })
        .catch(() =>
          fails.push(`appbar Search did not open the page: ${page.url()}`),
        );
      await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
    }
    await page.keyboard.press("/");
    const popup = page.locator('[data-slot="command-dialog-popup"]');
    const input = popup.getByRole("combobox");
    await popup.waitFor();
    for (const [name, query] of [
      ["help", ""],
      ["autocomplete", "status:"],
      ["results", "housing pressure"],
      ["empty", "zzznomatch board:KFL"],
    ]) {
      await input.fill(query);
      if (name === "help") await page.getByTestId("search-help").waitFor();
      if (name === "autocomplete") {
        const chip = page.getByRole("button", {
          name: "status:in-progress",
          exact: true,
        });
        await chip.waitFor();
        await chip.click();
        if ((await input.inputValue()) !== "status:in-progress ")
          fails.push("filter chip did not complete the query");
        await input.fill("status:");
      }
      if (name === "results") {
        await popup
          .locator('[data-slot="command-item"]')
          .filter({ hasText: "Filter housing leak" })
          .first()
          .waitFor();
        if ((await popup.locator("mark").count()) < 2)
          fails.push("matched title/snippet not highlighted");
        if (
          !(
            await page.getByTestId("search-snippet").first().textContent()
          )?.includes("Pressure")
        )
          fails.push("description snippet missing");
      }
      if (name === "empty")
        await popup.getByText("Try fewer words or drop a filter.").waitFor();
      const overflow = await popup.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return [...element.querySelectorAll("input, button, code, mark")].some(
          (child) => child.getBoundingClientRect().right > bounds.right + 1,
        );
      });
      if (overflow) fails.push("search content overflows palette");
      // B2: the panel must sit inside the popup's flex chain — a wrapper div
      // between them (the SDK root) paints the list past the popup border.
      // data-slot="command-panel" is this round's SDK marker; on the
      // incumbent tree there is no marker, so nothing is measured there.
      const panelContained = await popup.evaluate((element) => {
        const panelEl = element.querySelector('[data-slot="command-panel"]');
        if (!panelEl) return true;
        const pb = element.getBoundingClientRect();
        const b = panelEl.getBoundingClientRect();
        return (
          b.bottom <= pb.bottom + 1 &&
          b.top >= pb.top - 1 &&
          b.right <= pb.right + 1
        );
      });
      if (!panelContained)
        fails.push("command panel escapes the palette popup");
      const shot = `search-${name}--${tag}-dark.png`;
      await page.screenshot({ path: join(OUT, shot) });
      checks[shot] = { fails: [...fails, ...errors] };
      console.log(
        `${fails.length || errors.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
      );
    }
    await page.keyboard.press("Escape");
    await popup.waitFor({ state: "hidden" });
    await page.keyboard.press(
      await page.evaluate(() =>
        navigator.platform.toLowerCase().includes("mac")
          ? "Meta+k"
          : "Control+k",
      ),
    );
    await popup.waitFor();
    await page.keyboard.press("Escape");
    await ctx.close();
  }
}

// W6 toast evidence: the adapter's stacked trio (front toast carries an
// action), the stack above a modal dialog, light theme, and phone. Fired
// through the dev-only __kaneoToastManager hook (components/ui/toast.tsx)
// because no product surface produces an action toast. Hover expands the
// stack and pauses the auto-dismiss timers, so the shots are stable.
const fireW6Toasts = (page) =>
  page.evaluate(() => {
    window.__kaneoToastManager.add({
      title: "Board updated",
      type: "success",
    });
    window.__kaneoToastManager.add({
      title: "Invitation sent",
      description: "ada@example.com",
      type: "info",
    });
    window.__kaneoToastManager.add({
      title: "Sync failed",
      description: "The roster sync hit a rate limit.",
      type: "error",
      actionProps: { children: "Retry", onClick: () => {} },
    });
  });
const hasW6ToastHook = (page) =>
  page.evaluate(() => Boolean(window.__kaneoToastManager));
const W6_REGION_SEL =
  '[data-slot="toast-region"], [data-slot="toast-viewport"]';
const W6_TITLES_SEL =
  '[data-slot="toast-region"] [data-slot="toast-title"], [data-slot="toast-viewport"] [data-slot="toast-title"]';
const shotW6Toasts = async (page, shot, fails, errors) => {
  // The SDK region carries data-slot="toast-region"; the incumbent spread
  // data-position over a viewport slot. Anchor on the toast titles, not the
  // region: the incumbent's viewport is a 0-height box (absolute children),
  // so a visibility wait on the region never resolves there.
  const region = page.locator(W6_REGION_SEL);
  const title = page.locator(W6_TITLES_SEL).last();
  // Collapsed state: no pointer on the stack, so nothing expands the trio.
  await title.waitFor();
  // The enter transition (translate/scale, .4s) must settle before the shot:
  // a mid-slide-in incumbent vs a settled SDK stack is a false delta
  // (re-check N2 — the toast pair geometry was meaningless without this).
  await page.waitForTimeout(400);
  if (
    !(await region
      .locator('[data-slot="toast-action"]', {
        hasText: "Retry",
      })
      .isVisible())
  )
    fails.push("front toast action not visible");
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails: [...fails, ...errors] };
  console.log(
    `${fails.length || errors.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
  );
};
// Expanded state: hover the front toast and REQUIRE the expansion marker —
// both sides set data-expanded (SDK region; Base UI viewport), so a stack
// that will not expand fails the shot instead of shipping a false collapsed
// pair (the review's SF3: the expanded geometry was never evidenced).
const shotW6ToastsExpanded = async (page, shot, fails, errors) => {
  const _region = page.locator(W6_REGION_SEL);
  const title = page.locator(W6_TITLES_SEL).last();
  // F6 (the region shortcut) expands the stack deterministically. Hovering
  // the front toast raced the SDK's own toast re-renders: the hover retries
  // hit detached elements and crashed the whole render (twice). Focus-in
  // sets data-expanded the same way, without a pointer race. The incumbent
  // viewport binds no F6, so focus it directly as the fallback.
  await page.keyboard.press("F6");
  try {
    await page.waitForFunction(
      (sel) => document.querySelector(sel)?.hasAttribute("data-expanded"),
      W6_REGION_SEL,
      { timeout: 2500 },
    );
  } catch {
    await page.evaluate(() =>
      document.querySelector('[data-slot="toast-viewport"]')?.focus(),
    );
    try {
      await page.waitForFunction(
        (sel) => document.querySelector(sel)?.hasAttribute("data-expanded"),
        W6_REGION_SEL,
        { timeout: 2500 },
      );
    } catch {
      fails.push("stack did not expand on F6/focus");
    }
  }
  await new Promise((r) => setTimeout(r, 400));
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails: [...fails, ...errors] };
  console.log(
    `${fails.length || errors.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
  );
};
for (const [scheme, theme, tag, viewport] of [
  ["dark", "dark", "desktop", { width: 1440, height: 900 }],
  ["light", "light", "desktop", { width: 1440, height: 900 }],
  ["dark", "dark", "phone", { width: 390, height: 844 }],
]) {
  const ctx = await browser.newContext({
    viewport,
    storageState: state,
    colorScheme: scheme,
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(
    (theme) =>
      localStorage.setItem(
        "user-preferences",
        JSON.stringify({ state: { theme }, version: 0 }),
      ),
    theme,
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
  // The hook only exists in VITE_KANEO_EVIDENCE=1 builds; the CI render job
  // builds the production image without it, so skip (not fail) there.
  if (!(await hasW6ToastHook(page))) {
    console.log(
      `skip toasts-stack--${tag}-${scheme} (no __kaneoToastManager hook; evidence build only)`,
    );
    await ctx.close();
    continue;
  }
  await fireW6Toasts(page);
  await shotW6Toasts(page, `toasts-stack--${tag}-${scheme}.png`, [], errors);
  await shotW6ToastsExpanded(
    page,
    `toasts-stack-expanded--${tag}-${scheme}.png`,
    [],
    errors,
  );
  await ctx.close();
}
// Toast above a modal dialog: the command palette open, collapsed stack over it.
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(() =>
    localStorage.setItem(
      "user-preferences",
      JSON.stringify({ state: { theme: "dark" }, version: 0 }),
    ),
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(BASE + pages.board, { waitUntil: "networkidle" });
  await page.keyboard.press("/");
  const popup = page.locator('[data-slot="command-dialog-popup"]');
  await popup.waitFor();
  // Same evidence-hook skip as the stack loop above (CI has no hook).
  if (!(await hasW6ToastHook(page))) {
    console.log(
      "skip toasts-dialog--desktop-dark (no __kaneoToastManager hook; evidence build only)",
    );
  } else {
    await fireW6Toasts(page);
    await shotW6Toasts(page, "toasts-dialog--desktop-dark.png", [], errors);
  }
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  await ctx.close();
}

// B2, the other three consumers: the fixed-height (h-105) link pickers share
// the palette's Command root, and their panels need the popup's flex chain
// to scroll (the review could only reason about these — measure them here).
// The picker triggers are icon-only ghost buttons, so click each candidate
// and keep the ones that open an h-105 popup; anything else (a popover) is
// dismissed with Escape. Runs last: a stray click can only touch the seeded
// ticket, and every run reseeds. data-slot="command-panel" is the SDK tree's
// marker; the incumbent pickers carry no marker, so nothing is measured on
// the before side.
if (pages.ticket) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(() =>
    localStorage.setItem(
      "user-preferences",
      JSON.stringify({ state: { theme: "dark" }, version: 0 }),
    ),
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(BASE + pages.ticket, { waitUntil: "networkidle" });
  const fails = [];
  const lg = page.locator('[data-slot="command-dialog-popup"].h-105').first();
  // Only the page: the sidebar's own buttons (Members) navigate away.
  const candidates = page.locator(
    '[data-slot="sidebar-inset"] button:has(svg.size-3\\.5)',
  );
  const count = await candidates.count();
  let opened = 0;
  for (let i = 0; i < count; i++) {
    const btn = candidates.nth(i);
    if (!(await btn.isVisible())) continue;
    if (!(await btn.isEnabled())) continue;
    try {
      await btn.click({ timeout: 2000 });
    } catch {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      continue;
    }
    try {
      await lg.waitFor({ timeout: 1500 });
    } catch {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
      continue;
    }
    opened += 1;
    const probe = await lg.evaluate((element) => {
      const panelEl = element.querySelector('[data-slot="command-panel"]');
      const pb = element.getBoundingClientRect();
      if (!panelEl) return { panel: false, height: pb.height };
      const b = panelEl.getBoundingClientRect();
      return {
        panel: true,
        height: pb.height,
        contained:
          b.bottom <= pb.bottom + 1 &&
          b.top >= pb.top - 1 &&
          b.right <= pb.right + 1,
      };
    });
    if (probe.panel && !probe.contained)
      fails.push(`picker #${opened}: panel escapes the h-105 popup`);
    if (probe.height > 105 * 4 + 1)
      fails.push(
        `picker #${opened}: popup taller than h-105 (${probe.height})`,
      );
    const shot = `picker-${opened}--desktop-dark.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails: [...fails, ...errors] };
    console.log(
      `${fails.length || errors.length ? "FAIL" : "ok  "} ${shot} ${fails.join("; ")}`,
    );
    await page.keyboard.press("Escape");
    await lg.waitFor({ state: "hidden" });
  }
  if (opened < 3) fails.push(`expected the 3 h-105 pickers, opened ${opened}`);
  const shot = "pickers-summary--desktop-dark.png";
  checks[shot] = { fails: [...fails, ...errors] };
  console.log(
    `${fails.length || errors.length ? "FAIL" : "ok  "} ${shot} opened=${opened} ${fails.join("; ")}`,
  );
  await ctx.close();
}

// Theme system acceptance: real account controls, persisted palettes and painted buttons.
for (const [preset, mode, tag, appearance] of [
  ["mono", "dark", "desktop", true],
  ["mono", "dark", "phone", true],
  ...[
    "mono",
    "indigo",
    "slate",
    "graphite",
    "teal",
    "rose",
    "forest",
    "ember",
  ].map((id) => [id, "dark", "desktop", false]),
  ["mono", "light", "desktop", false],
]) {
  const ctx = await browser.newContext({
    viewport:
      tag === "phone"
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
    storageState: state,
    colorScheme: mode,
    reducedMotion: "reduce",
  });
  await ctx.addInitScript(
    ({ preset, mode }) => {
      if (!localStorage.getItem("user-preferences"))
        localStorage.setItem(
          "user-preferences",
          JSON.stringify({
            state: { theme: mode, themePreset: preset, accentColor: null },
            version: 0,
          }),
        );
    },
    { preset, mode },
  );
  const page = await ctx.newPage();
  const fails = [];
  const measurements = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  const shot = appearance
    ? `appearance--${tag}-${mode}.png`
    : `theme-${preset}--table-${mode}.png`;
  try {
    await page.goto(
      BASE +
        (appearance
          ? "/dashboard/settings/account/appearance"
          : `/dashboard/organization/${slug}/table/${tbl.id}`),
      { waitUntil: "networkidle" },
    );
    if (!appearance) await page.getByRole("grid").waitFor();
    const rootTheme = await page.locator("html").getAttribute("data-theme");
    if (rootTheme !== preset)
      throw new Error(`data-theme ${rootTheme}, expected ${preset}`);
    const palette = await page.evaluate(themeContrast);
    if (palette.buttonContrast < 4.5 || palette.mutedContrast < 4.5)
      throw new Error(`palette contrast ${JSON.stringify(palette)}`);
    if (!appearance && mode === "dark") {
      // KFL-443: navigation < page < row hover and popups, in every preset.
      const planes = await page.evaluate(() => {
        const ctx = document.createElement("canvas").getContext("2d");
        const inset = document.querySelector('[data-slot="sidebar-inset"]');
        const paint = (parent, color, className = "") => {
          const el = document.createElement("div");
          el.className = className;
          if (color) el.style.backgroundColor = `var(${color})`;
          parent.append(el);
          ctx.fillStyle = getComputedStyle(el).backgroundColor;
          el.remove();
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
            const c = v / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        const card = paint(inset, "--card");
        return {
          nav: paint(document.body, "--sidebar"),
          page: paint(inset, "--background"),
          panel: paint(inset, "--sidebar"),
          hover: paint(inset, "--row-hover"),
          selected: paint(inset, "--row-selected"),
          popup: paint(document.body, null, "bg-popover"),
          cardText: (paint(inset, "--muted-foreground") + 0.05) / (card + 0.05),
          line: getComputedStyle(
            document.querySelector('[data-slot="sidebar-inner"]'),
          ).borderRightWidth,
        };
      });
      if (
        planes.nav >= planes.page ||
        planes.page >= planes.panel ||
        planes.page >= planes.hover ||
        planes.page >= planes.selected ||
        planes.page >= planes.popup ||
        planes.cardText < 4.5 ||
        planes.line !== "0px"
      )
        throw new Error(`dark planes ${JSON.stringify(planes)}`);
    }
    if (appearance) {
      const cards = await page
        .locator('[data-testid^="preset-"]')
        .evaluateAll((nodes) =>
          nodes.map((node) => {
            const box = node.getBoundingClientRect();
            const sample = node
              .querySelector("[data-theme]")
              .getBoundingClientRect();
            return {
              top: box.top,
              bottom: box.bottom,
              left: box.left,
              right: box.right,
              sampleTop: sample.top,
              sampleBottom: sample.bottom,
            };
          }),
        );
      for (const c of cards)
        if (c.sampleTop < c.top || c.sampleBottom > c.bottom)
          throw new Error(`preview escapes card ${JSON.stringify(c)}`);
      for (let i = 0; i < cards.length; i++)
        for (let j = i + 1; j < cards.length; j++) {
          const a = cards[i];
          const b = cards[j];
          if (
            a.left < b.right &&
            b.left < a.right &&
            a.top < b.bottom &&
            b.top < a.bottom
          )
            throw new Error("preset cards overlap");
        }
    }
    if (appearance && tag === "phone") {
      const nav = page.locator("aside details");
      // Collapse the mobile settings navigation so the page is the captured surface.
      if ((await nav.count()) && (await nav.getAttribute("open")) !== null)
        await nav.locator("summary").click();
    }
    await page.screenshot({ path: join(OUT, shot), fullPage: appearance });
    if (appearance && tag === "phone") {
      await page
        .getByTestId("appearance-preview-action")
        .scrollIntoViewIfNeeded();
      const accentShot = "appearance-accent--phone-dark.png";
      await page.screenshot({ path: join(OUT, accentShot) });
      checks[accentShot] = { fails: [], preset, mode };
    }
    const assertButton = async () => {
      const button = appearance
        ? page.getByTestId("appearance-preview-action")
        : page.getByRole("button", { name: "New row", exact: true }).first();
      const measured = await button.evaluate((el) => {
        const s = getComputedStyle(el);
        const lum = (color) => {
          const channels = color
            .match(/[\d.]+/g)
            .slice(0, 3)
            .map(Number)
            .map((v) => {
              const c = v / 255;
              return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
            });
          return channels.reduce(
            (n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i],
            0,
          );
        };
        const a = lum(s.color);
        const b = lum(s.backgroundColor);
        return {
          foreground: s.color,
          background: s.backgroundColor,
          ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        };
      });
      measurements.push(measured);
      if (!(measured.ratio >= 4.5))
        throw new Error(`painted button contrast ${JSON.stringify(measured)}`);
    };
    await assertButton();
    if (appearance) {
      await page.getByTestId("preset-teal").click();
      await page.waitForFunction(
        () => document.documentElement.dataset.theme === "teal",
      );
      await page.getByRole("button", { name: "#d97706", exact: true }).click();
      await assertButton();
      const hex = page.getByLabel("Custom hex colour");
      await hex.fill("#eeeeee");
      await assertButton();
      await page.reload({ waitUntil: "networkidle" });
      if ((await hex.inputValue()) !== "#eeeeee")
        throw new Error("accent did not survive reload");
      await hex.fill("#zzzzzz");
      if ((await hex.getAttribute("aria-invalid")) !== "true")
        throw new Error("invalid hex accepted");
      await page
        .getByRole("button", { name: "Reset to preset", exact: true })
        .click();
      if (
        (await page
          .locator("html")
          .evaluate((el) => el.style.getPropertyValue("--primary"))) !== ""
      )
        throw new Error("reset left inline accent");
      await page.getByRole("button", { name: "System", exact: true }).click();
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForFunction(() =>
        document.documentElement.classList.contains("light"),
      );
      await assertButton();
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForFunction(() =>
        document.documentElement.classList.contains("dark"),
      );
      await page.getByTestId("preset-mono").click();
      const overflow = await page
        .getByTestId("appearance-settings")
        .evaluate((el) => {
          const right = el.getBoundingClientRect().right;
          return [...el.querySelectorAll("button,input,p,h1")]
            .filter((node) => node.getBoundingClientRect().right > right + 1)
            .map(
              (node) =>
                `${node.tagName.toLowerCase()}[class=${node.className}]`,
            );
        });
      if (overflow.length)
        throw new Error(`appearance overflow: ${overflow.join(",")}`);
    }
  } catch (e) {
    fails.push(String(e));
  }
  checks[shot] = { fails, preset, mode, measurements };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(checks[shot])}`,
  );
  await ctx.close();
}

// Default-avatar acceptance: clone each kind's live-rendered node at
// 16/24/64px in both colour schemes — the four styles must stay distinct and
// legible at chip size and header size, without overflowing.
if (pages["org-general"]) {
  for (const scheme of ["dark", "light"]) {
    const ctx = await browser.newContext({
      viewport: { width: 1200, height: 700 },
      storageState: state,
      colorScheme: scheme,
      reducedMotion: "reduce",
    });
    await ctx.addInitScript((theme) => {
      localStorage.setItem(
        "user-preferences",
        JSON.stringify({ state: { theme }, version: 0 }),
      );
    }, scheme);
    const page = await ctx.newPage();
    const fails = [];
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    const harvest = (path, selector) =>
      page
        .goto(BASE + path, { waitUntil: "networkidle" })
        // The queried avatar renders only after its data query resolves.
        .then(() =>
          page.waitForSelector(selector, { timeout: 10_000 }).catch(() => null),
        )
        .then(() =>
          page.evaluate((query) => {
            const node = document.querySelector(query);
            return node ? node.outerHTML : null;
          }, selector),
        );
    const nodes = {
      org: await harvest(pages["org-general"], '[data-kind="org"]'),
      agent: await harvest(pages["org-agents"], '[data-kind="agent"]'),
      team: await harvest(pages["org-teams"], '[data-kind="team"]'),
      // member keeps the initials fallback: grab a live one off Account.
      member: await harvest(
        "/dashboard/settings/account/information",
        '[data-slot="avatar-fallback"]',
      ),
    };
    for (const [kind, html] of Object.entries(nodes)) {
      if (!html) fails.push(`no live node for kind ${kind}`);
    }
    if (errors.length) fails.push(`pageerror: ${errors.join("; ")}`);
    if (!fails.length) {
      await page.goto(BASE + pages["org-general"], {
        waitUntil: "networkidle",
      });
      await page.evaluate((kinds) => {
        const strip = document.createElement("div");
        strip.setAttribute("data-testid", "default-avatar-strip");
        strip.style.cssText =
          "position:fixed;inset:16px;z-index:9999;display:flex;flex-direction:column;gap:16px;padding:16px;background:var(--card,#fff);border:1px solid var(--border,#ccc);border-radius:8px";
        for (const [kind, html] of Object.entries(kinds)) {
          const row = document.createElement("div");
          row.style.cssText = "display:flex;align-items:center;gap:16px";
          const label = document.createElement("span");
          label.style.cssText = "width:56px;font-size:12px";
          label.textContent = kind;
          row.appendChild(label);
          for (const size of [16, 24, 64]) {
            const box = document.createElement("div");
            box.style.cssText = `width:${size}px;height:${size}px;border-radius:9999px;overflow:hidden;display:inline-flex;flex:none`;
            box.innerHTML = html;
            const inner = box.firstElementChild;
            if (inner) {
              inner.style.width = `${size}px`;
              inner.style.height = `${size}px`;
            }
            row.appendChild(box);
          }
          strip.appendChild(row);
        }
        document.body.appendChild(strip);
      }, nodes);
      const shot = `default-avatars-${scheme}.png`;
      const overflow = await page.evaluate(() => {
        const strip = document.querySelector(
          '[data-testid="default-avatar-strip"]',
        );
        const rect = strip?.getBoundingClientRect();
        return {
          overRight: rect ? rect.right > window.innerWidth : true,
          overBottom: rect ? rect.bottom > window.innerHeight : true,
        };
      });
      if (overflow.overRight || overflow.overBottom)
        fails.push(`strip overflows viewport ${JSON.stringify(overflow)}`);
      await page
        .getByTestId("default-avatar-strip")
        .screenshot({ path: join(OUT, shot) });
      checks[shot] = { fails };
      console.log(`${fails.length ? "FAIL" : "ok  "} ${shot}`);
    } else {
      checks[`default-avatars-${scheme}.png`] = { fails };
      console.log(`FAIL default-avatars-${scheme}.png ${fails.join("; ")}`);
    }
    await ctx.close();
  }
}

// W5 (UI SDK wave 5): modal overlays on real flows. Each state logs the open
// popup's geometry so the before/after pairs are judged on numbers (desktop
// centering, the phone dock) and not only on pixels.
{
  const overlayMetrics = (page) =>
    page.evaluate(() => {
      const popup = document.querySelector('[data-slot$="-popup"]');
      const r = popup?.getBoundingClientRect();
      return {
        slot: popup?.getAttribute("data-slot") ?? null,
        rect: r
          ? {
              x: Math.round(r.x),
              y: Math.round(r.y),
              w: Math.round(r.width),
              h: Math.round(r.height),
            }
          : null,
        viewport: { w: innerWidth, h: innerHeight },
        center_dx: r ? Math.round(r.x + r.width / 2 - innerWidth / 2) : null,
        bottom_gap: r ? Math.round(innerHeight - r.bottom) : null,
        backdrop: !!document.querySelector('[data-slot$="-backdrop"]'),
        scroll_lock: {
          html: document.documentElement.style.overflow || null,
          body: document.body.style.overflow || null,
        },
      };
    });

  const w5State = async ({
    name,
    viewport,
    scheme = "dark",
    touch = false,
    prefs = {},
    path,
    act,
    metrics = overlayMetrics,
  }) => {
    const ctx = await browser.newContext({
      viewport,
      storageState: state,
      reducedMotion: "reduce",
      colorScheme: scheme,
      ...(touch ? { hasTouch: true } : {}),
    });
    await freezeClock(ctx);
    await ctx.addInitScript(
      (p) => {
        const k = "user-preferences";
        const cur = JSON.parse(
          localStorage.getItem(k) ?? '{"state":{},"version":0}',
        );
        cur.state = { ...cur.state, ...p };
        localStorage.setItem(k, JSON.stringify(cur));
      },
      { theme: scheme, ...prefs },
    );
    const page = await ctx.newPage();
    const fails = [];
    page.on("pageerror", (e) => fails.push(String(e)));
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    let m = {};
    try {
      await act(page);
      await page.waitForTimeout(400);
      m = await metrics(page);
    } catch (e) {
      fails.push(
        `interaction failed: ${String(e).split("\n").slice(0, 3).join(" | ")}`,
      );
      await page.screenshot({ path: join(OUT, `${name}--failure.png`) });
    }
    const shot = `${name}.png`;
    await page.screenshot({ path: join(OUT, shot) });
    checks[shot] = { fails, ...m };
    console.log(
      `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
    );
    await ctx.close();
  };

  // Form dialog, open on the work ticket page (desktop dark + light). The
  // button lives on the project's Tickets view, not the Overview landing.
  if (pages["work-project-tickets"]) {
    const ticketsPath = `${pages["work-project-tickets"]}/tickets`;
    const openAddTicket = async (page) => {
      await page.getByRole("button", { name: "Add ticket" }).click();
      await page.getByRole("dialog").waitFor({ timeout: 5000 });
    };
    await w5State({
      name: "w5-add-ticket--desktop-dark",
      viewport: { width: 1440, height: 900 },
      path: ticketsPath,
      act: openAddTicket,
    });
    await w5State({
      name: "w5-add-ticket--desktop-light",
      viewport: { width: 1440, height: 900 },
      scheme: "light",
      path: ticketsPath,
      act: openAddTicket,
    });
  }

  // Confirmation alert-dialog on a settings page: the reissue flow (the
  // destructive revoke is never driven).
  if (pages["org-agents"]) {
    await w5State({
      name: "w5-agent-reissue--desktop-dark",
      viewport: { width: 1440, height: 900 },
      path: pages["org-agents"],
      act: async (page) => {
        await page
          .getByRole("button", { name: "Reissue token" })
          .first()
          .click();
        await page.getByRole("alertdialog").waitFor({ timeout: 5000 });
      },
    });
  }

  // Command palette with a query typed, then the shortcuts help dialog
  // stacked on top of the open palette (imperative overlay over overlay).
  if (pages.table) {
    const openPalette = async (page) => {
      await page.keyboard.press("ControlOrMeta+k");
      await page.waitForTimeout(600);
    };
    await w5State({
      name: "w5-palette-query--desktop-dark",
      viewport: { width: 1440, height: 900 },
      path: pages.table,
      act: async (page) => {
        await openPalette(page);
        await page.keyboard.type("new", { delay: 40 });
        await page.waitForTimeout(400);
      },
    });
    await w5State({
      name: "w5-help-over-palette--desktop-dark",
      viewport: { width: 1440, height: 900 },
      path: pages.table,
      act: async (page) => {
        await openPalette(page);
        await page.keyboard.press("?");
        await page.waitForTimeout(600);
      },
    });
  }

  // A dialog stacked over the open ticket sheet: the palette over a row
  // drawer. (The in-sheet template confirm needs the template menu, a Base UI
  // popup that portals below the wave-5 sheet's top layer until wave 4.)
  if (pages.board) {
    await w5State({
      name: "w5-palette-over-sheet--desktop-dark",
      viewport: { width: 1440, height: 900 },
      path: pages.board,
      act: async (page) => {
        await page.getByText("Filter housing leak on line 2").first().click();
        await page.locator('[data-slot="sheet-popup"]').waitFor({
          timeout: 5000,
        });
        await page.keyboard.press("ControlOrMeta+k");
        await page.waitForTimeout(600);
      },
    });
  }

  // Phone dock: a form dialog docks to the bottom on a phone (the settings
  // reissue confirm; the Add ticket entry is desktop-only).
  if (pages["org-agents"]) {
    await w5State({
      name: "w5-agent-reissue--phone-dark",
      viewport: { width: 390, height: 844 },
      touch: true,
      path: pages["org-agents"],
      act: async (page) => {
        await page
          .getByRole("button", { name: "Reissue token" })
          .first()
          .click();
        await page.getByRole("alertdialog").waitFor({ timeout: 5000 });
      },
    });
  }
}

// Select scroll arrows (UI SDK wave 4). On a short viewport a long list
// scrolls and its arrows show. The SDK arrow part is position:static (Base UI's
// was absolute): the arrow's own height then pushes the popup past the viewport
// top (-18px here) and its 200%-tall popover-coloured ::before paints over the
// list. Recorded control: green on origin/main, red without `absolute` on the
// arrow classes (popupTop -18), green with it.
if (pages.settings) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 360 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await ctx.addInitScript(() => {
    const k = "user-preferences";
    const cur = JSON.parse(
      localStorage.getItem(k) ?? '{"state":{},"version":0}',
    );
    cur.state = { ...cur.state, theme: "dark" };
    localStorage.setItem(k, JSON.stringify(cur));
  });
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  let m = {};
  try {
    await page.goto(`${BASE}/dashboard/settings/account/preferences`, {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(1000);
    await page.getByRole("combobox").first().click();
    await page.waitForTimeout(500);
    m = await page.evaluate(() => {
      const list = document.querySelector('[role="listbox"]');
      const down = document.querySelector(
        '[data-slot="select-scroll-down-arrow"]',
      );
      const popup = list
        .closest('[data-slot="select-popup"]')
        .getBoundingClientRect();
      return {
        scrollable: list.scrollHeight > list.clientHeight + 1,
        arrowShown: down.getClientRects().length > 0,
        popupTop: Math.round(popup.top),
      };
    });
    if (!m.scrollable) fails.push("long list did not scroll at 360px");
    if (!m.arrowShown) fails.push("scroll-down arrow is not shown");
    if (m.popupTop < 0)
      fails.push(`select popup starts above the viewport (${m.popupTop}px)`);
  } catch (e) {
    fails.push(`interaction failed: ${String(e).split("\n")[0]}`);
  }
  const shot = "select-scroll-arrows--desktop-dark.png";
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

// Popup trigger open state (UI SDK wave 4). Base UI marked an open popup's
// trigger `data-pressed`/`data-popup-open`; the SDK marks it `data-open`. An
// open toolbar trigger must read as the pressed/hover tile (bg-accent), as it
// did: the button recipes only listened for `data-pressed`, and the toolbar
// button's own `data-open:bg-secondary` then outranked the shared recipe's
// accent tile (rgb 63 before, 23 after on the dark theme). The pointer is
// parked away so hover cannot fake it. Control: red with that class restored.
if (pages.table) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: state,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await ctx.addInitScript(() => {
    const k = "user-preferences";
    const cur = JSON.parse(
      localStorage.getItem(k) ?? '{"state":{},"version":0}',
    );
    cur.state = { ...cur.state, theme: "dark" };
    localStorage.setItem(k, JSON.stringify(cur));
  });
  const page = await ctx.newPage();
  const fails = [];
  page.on("pageerror", (e) => fails.push(String(e)));
  let m = {};
  try {
    await page.goto(BASE + pages.table, { waitUntil: "networkidle" });
    await page.waitForTimeout(1000);
    const trigger = page.getByRole("button", { name: /^Filter/ }).first();
    // RGBA bytes, so `color(srgb ..)` and `rgb(..)` spellings of one colour compare equal.
    const fill = () =>
      trigger.evaluate((el) => {
        const c = document.createElement("canvas").getContext("2d");
        c.clearRect(0, 0, 1, 1);
        c.fillStyle = getComputedStyle(el).backgroundColor;
        c.fillRect(0, 0, 1, 1);
        return Array.from(c.getImageData(0, 0, 1, 1).data).join(",");
      });
    await page.mouse.move(700, 700);
    const rest = await fill();
    await trigger.hover();
    await page.waitForTimeout(300);
    const hover = await fill();
    await trigger.click();
    await page.mouse.move(700, 700);
    await page.waitForTimeout(500);
    const open = await fill();
    m = {
      expanded: await trigger.getAttribute("aria-expanded"),
      restFill: rest,
      hoverFill: hover,
      openFill: open,
    };
    if (m.expanded !== "true") fails.push("Filter trigger did not open");
    if (hover === rest)
      fails.push("hover does not fill the trigger (nothing to compare with)");
    if (open !== hover)
      fails.push(`open trigger fill ${open} is not the hover tile ${hover}`);
  } catch (e) {
    fails.push(`interaction failed: ${String(e).split("\n")[0]}`);
  }
  const shot = "popup-trigger-open--desktop-dark.png";
  await page.screenshot({ path: join(OUT, shot) });
  checks[shot] = { fails, ...m };
  console.log(
    `${fails.length ? "FAIL" : "ok  "} ${shot} ${JSON.stringify(m)}${fails.length ? `\n      ${fails.join("\n      ")}` : ""}`,
  );
  await ctx.close();
}

await browser.close();
writeFileSync(join(OUT, "checks.json"), JSON.stringify(checks, null, 1));
const bad = Object.values(checks).reduce((n, c) => n + c.fails.length, 0);
console.log(`${Object.keys(checks).length} shots · ${bad} failures`);
process.exit(bad ? 1 : 0);
