// Schnelle To-dos – gemeinsame Ablage in Asana (Projekt "Schnelle To-dos").
// Abschnitt = Priorität, due_on = Fälligkeit, completed = erledigt.
// Zugriff nur mit gültigem Google-Login des Dashboards (Bearer-Token wird bei Google geprüft).

const PROJECT = process.env.QUICK_TODOS_PROJECT || "1221735137945472";
const ALLOWED_EMAIL = (process.env.QUICK_TODOS_EMAIL || "mail@christophriedl.at").toLowerCase();
const ASANA = "https://app.asana.com/api/1.0";
const PRIO_BY_SECTION = { "Dringend": "red", "Etwas dringend": "orange", "Nicht dringend": "blue", "Wartet auf andere": "purple" };
const SECTION_BY_PRIO = Object.fromEntries(Object.entries(PRIO_BY_SECTION).map(([k, v]) => [v, k]));

const okTokens = new Map(); // token -> ablauf (ms), Cache pro Serverinstanz

async function checkGoogle(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return false;
  const until = okTokens.get(token);
  if (until && until > Date.now()) return true;
  const r = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)", { headers: { Authorization: "Bearer " + token } });
  if (!r.ok) return false;
  const email = ((await r.json()).user?.emailAddress || "").toLowerCase();
  if (email !== ALLOWED_EMAIL) return false;
  okTokens.set(token, Date.now() + 10 * 60 * 1000);
  return true;
}

async function asana(path, token, options = {}) {
  const r = await fetch(ASANA + path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, ...(options.body ? { "Content-Type": "application/json" } : {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Asana ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

async function sections(token) {
  const d = await asana(`/projects/${PROJECT}/sections?opt_fields=name`, token);
  return Object.fromEntries((d.data || []).map(s => [s.name.trim(), s.gid]));
}

function toTodo(t) {
  const m = (t.memberships || []).find(x => x.project?.gid === PROJECT);
  return { gid: t.gid, text: t.name, priority: PRIO_BY_SECTION[m?.section?.name?.trim()] || "blue", due: t.due_on || "", url: t.permalink_url };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "https://riedlchr.github.io");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(200).end();

  const token = process.env.ASANA_TOKEN;
  if (!token) return res.status(500).json({ error: "ASANA_TOKEN not set" });

  try {
    if (!(await checkGoogle(req))) return res.status(401).json({ error: "Nicht angemeldet" });

    if (req.method === "GET") {
      const d = await asana(`/projects/${PROJECT}/tasks?completed_since=now&limit=100&opt_fields=name,due_on,completed,permalink_url,memberships.project.gid,memberships.section.name`, token);
      return res.status(200).json({ todos: (d.data || []).filter(t => !t.completed).map(toTodo) });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};

    if (req.method === "POST") {
      // { text, priority, due }  oder  { import: [{ text, priority, due }, …] }
      const list = Array.isArray(body.import) ? body.import : [body];
      const secs = await sections(token);
      const made = [];
      for (const item of list.slice(0, 100)) {
        const text = String(item.text || "").trim().slice(0, 500);
        if (!text) continue;
        const section = secs[SECTION_BY_PRIO[item.priority] || "Dringend"];
        const data = { name: text, projects: [PROJECT] };
        if (section) data.memberships = [{ project: PROJECT, section }];
        if (/^\d{4}-\d{2}-\d{2}$/.test(item.due || "")) data.due_on = item.due;
        const d = await asana(`/tasks?opt_fields=name,due_on,permalink_url,memberships.project.gid,memberships.section.name`, token, { method: "POST", body: JSON.stringify({ data }) });
        made.push(toTodo(d.data));
      }
      return res.status(200).json({ todos: made });
    }

    if (req.method === "PATCH") {
      // { gid, completed?, priority?, due?, text? }
      const gid = String(body.gid || "");
      if (!/^\d+$/.test(gid)) return res.status(400).json({ error: "gid fehlt" });
      const data = {};
      if (body.completed === true) data.completed = true;
      if (typeof body.text === "string" && body.text.trim()) data.name = body.text.trim().slice(0, 500);
      if ("due" in body) data.due_on = /^\d{4}-\d{2}-\d{2}$/.test(body.due || "") ? body.due : null;
      if (Object.keys(data).length) await asana(`/tasks/${gid}`, token, { method: "PUT", body: JSON.stringify({ data }) });
      if (body.priority && SECTION_BY_PRIO[body.priority]) {
        const section = (await sections(token))[SECTION_BY_PRIO[body.priority]];
        if (section) await asana(`/sections/${section}/addTask`, token, { method: "POST", body: JSON.stringify({ data: { task: gid } }) });
      }
      return res.status(200).json({ ok: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
