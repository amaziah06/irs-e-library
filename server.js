const express = require("express"), { Pool } = require("pg"), bcrypt = require("bcryptjs"),
  multer = require("multer"), crypto = require("crypto"), path = require("path");

const DB = process.env.DATABASE_URL || "";
const pool = new Pool({ connectionString: DB, ssl: /render\.com/.test(DB) ? { rejectUnauthorized: false } : false });
const q = (t, p) => pool.query(t, p);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const app = express();
app.set("trust proxy", 1);
app.use(express.urlencoded({ extended: false }));
for (const f of ["style.css", "logo.png"]) app.get("/static/" + f, (req, res) => res.sendFile(path.join(__dirname, f), { maxAge: "7d" }));

const COURSES = [
  ["irs101", "IRS 101", "Ancestors of the Contemporary International System", "Prof. Gerald Ezirim"],
  ["irs103", "IRS 103", "Introduction to African Politics", "Prof. D. A. Omemma"],
  ["irs105", "IRS 105", "History of Nigeria", "Prof. R. O. Oji"],
  ["irs107", "IRS 107", "Introduction to Peace and Security Studies", "Prof. D. A. Omemma"],
  ["irs109", "IRS 109", "Introduction to International Administration", "Prof. Stephen Ogbodo"],
  ["irs111", "IRS 111", "Introduction to International Relations", "Prof. Gerald Ezirim"],
  ["irs113", "IRS 113", "ECOWAS and Regional Integration in West Africa", "Prof. D. A. Omemma"],
  ["aiirs115", "AIIRS 115", "Foundations of Artificial Intelligence for International Relations", "Prof. Gerald Ezirim"],
  ["pol101", "POL 101", "Introduction to Political Science 1", "Dr. Immaculata Chukwu"],
  ["gst101", "GST 101", "Communication in English", "GS Unit"],
  ["gst121", "GST 121", "Use of Library", "GS Unit"],
];
const course = (id) => COURSES.find((c) => c[0] === id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const wrap = (f) => (req, res, next) => f(req, res, next).catch(next);
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");

async function init() {
  await q(`create table if not exists users(id serial primary key, name text not null, email text unique not null, pass text not null, is_admin boolean default false, created timestamptz default now());
create table if not exists sessions(token text primary key, user_id int references users(id) on delete cascade, expires timestamptz not null);
create table if not exists files(id serial primary key, name text, data bytea not null);
create table if not exists posts(id serial primary key, course text not null, type text not null, title text not null, body text, due text, file_id int references files(id) on delete set null, created timestamptz default now());`);
  const e = (process.env.ADMIN_EMAIL || "").trim().toLowerCase(), p = process.env.ADMIN_PASSWORD || "";
  if (e && p) {
    await q(`insert into users(name,email,pass,is_admin) values('Administrator',$1,$2,true)
      on conflict(email) do update set pass=$2, is_admin=true`, [e, await bcrypt.hash(p, 10)]);
    console.log("Admin account ready:", e);
  } else console.log("WARNING: set ADMIN_EMAIL and ADMIN_PASSWORD to create the admin account.");
}

const cookie = (r, k) => { const m = (r.headers.cookie || "").split(";").map((s) => s.trim()).find((s) => s.startsWith(k + "=")); return m ? decodeURIComponent(m.slice(k.length + 1)) : ""; };
app.use(wrap(async (req, res, next) => {
  req.user = null;
  const t = cookie(req, "sid");
  if (t) {
    const r = await q("select u.id,u.name,u.email,u.is_admin from sessions s join users u on u.id=s.user_id where s.token=$1 and s.expires>now()", [sha(t)]);
    req.user = r.rows[0] || null;
  }
  next();
}));
async function login(req, res, uid) {
  const t = crypto.randomBytes(32).toString("hex");
  await q("insert into sessions(token,user_id,expires) values($1,$2,now()+interval '30 days')", [sha(t), uid]);
  res.setHeader("Set-Cookie", `sid=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${req.secure ? "; Secure" : ""}`);
}

const page = (u, title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · IR E-Library</title><link rel="icon" href="/static/logo.png"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;800&family=Inter:wght@400;500;600&display=swap"><link rel="stylesheet" href="/static/style.css"></head><body>
<header><div class="bar"><a class="brand" href="/"><img src="/static/logo.png" alt=""><div><b>IR E-Library</b><small>ESUT · 2026/2027</small></div></a>${u ? `<nav><a href="/">Home</a><a href="/courses">Courses</a><a href="/assignments">Assignments</a>${u.is_admin ? '<span class="pill">Admin</span>' : ""}<form method="post" action="/logout"><button class="out">Logout</button></form></nav>` : ""}</div></header>
<main>${body}</main><footer>Department of International Relations and Diplomacy · Enugu State University of Science and Technology<br>Diplomacy · Cooperation · A Global Future</footer></body></html>`;

const post = (p, admin) => `<article class="post"><span class="pt ${p.type}">${p.type === "note" ? "Note" : "Assignment"}</span> <span class="pt gc">${esc((course(p.course) || [])[1])}</span><h3>${esc(p.title)}</h3>${p.body ? `<p>${esc(p.body)}</p>` : ""}${p.due ? `<p class="due">Due: ${esc(p.due)}</p>` : ""}<div class="row"><small>${new Date(p.created).toDateString()}</small>${p.file_id ? `<a class="btn" href="/file/${p.file_id}" target="_blank">Open PDF</a>` : ""}${admin ? `<form method="post" action="/delete/${p.id}" onsubmit="return confirm('Delete this post?')"><button class="btn ghost">Delete</button></form>` : ""}</div></article>`;
const posts = (a, admin, msg) => a.length ? a.map((p) => post(p, admin)).join("") : `<div class="empty">${msg}</div>`;
const form = (cid, type) => `<form class="box" method="post" action="/post" enctype="multipart/form-data"><h3>Post new material <span class="pill">Admin</span></h3>
<label>Type</label><select name="type"><option value="note"${type === "note" ? " selected" : ""}>Note</option><option value="assignment"${type === "assignment" ? " selected" : ""}>Assignment</option></select>
<label>Course</label><select name="course">${COURSES.map((c) => `<option value="${c[0]}"${c[0] === cid ? " selected" : ""}>${c[1]} – ${esc(c[2])}</option>`).join("")}</select>
<label>Title</label><input name="title" required placeholder="e.g. Week 3 notes">
<label>Details (optional)</label><textarea name="body" rows="3"></textarea>
<label>Due date (assignments only)</label><input name="due" type="date">
<label>PDF file (optional, max 15 MB)</label><input name="file" type="file" accept="application/pdf">
<p><button class="btn big">Post</button></p></form>`;
const authForm = (mode, err = "", v = {}) => page(null, mode === "login" ? "Log in" : "Sign up", `<div class="auth"><img src="/static/logo.png" alt=""><h1>${mode === "login" ? "Welcome back" : "Create your account"}</h1>${err ? `<p class="err">${esc(err)}</p>` : ""}
<form method="post" class="box">${mode === "signup" ? `<label>Full name</label><input name="name" required value="${esc(v.name)}">` : ""}<label>Email</label><input name="email" type="email" required value="${esc(v.email)}"><label>Password</label><input name="password" type="password" required minlength="6" placeholder="At least 6 characters"><p><button class="btn big">${mode === "login" ? "Log in" : "Sign up"}</button></p></form>
<p>${mode === "login" ? 'New here? <a href="/signup">Create an account</a>' : 'Already registered? <a href="/login">Log in</a>'}</p></div>`);

app.get("/login", (req, res) => (req.user ? res.redirect("/") : res.send(authForm("login"))));
app.get("/signup", (req, res) => (req.user ? res.redirect("/") : res.send(authForm("signup"))));
app.post("/login", wrap(async (req, res) => {
  const email = (req.body.email || "").trim().toLowerCase();
  const r = await q("select * from users where email=$1", [email]);
  if (!r.rows[0] || !(await bcrypt.compare(req.body.password || "", r.rows[0].pass))) return res.send(authForm("login", "Wrong email or password.", { email }));
  await login(req, res, r.rows[0].id); res.redirect("/");
}));
app.post("/signup", wrap(async (req, res) => {
  const name = (req.body.name || "").trim(), email = (req.body.email || "").trim().toLowerCase(), pw = req.body.password || "";
  const v = { name, email };
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return res.send(authForm("signup", "Enter your name and a valid email.", v));
  if (pw.length < 6) return res.send(authForm("signup", "Password must be at least 6 characters.", v));
  if ((await q("select 1 from users where email=$1", [email])).rowCount) return res.send(authForm("signup", "That email is already registered. Try logging in.", v));
  const r = await q("insert into users(name,email,pass) values($1,$2,$3) returning id", [name, email, await bcrypt.hash(pw, 10)]);
  await login(req, res, r.rows[0].id); res.redirect("/");
}));
app.post("/logout", wrap(async (req, res) => {
  const t = cookie(req, "sid"); if (t) await q("delete from sessions where token=$1", [sha(t)]);
  res.setHeader("Set-Cookie", "sid=; Path=/; Max-Age=0"); res.redirect("/login");
}));

app.use((req, res, next) => (req.user ? next() : res.redirect("/login")));
const admin = (req, res, next) => (req.user.is_admin ? next() : res.status(403).send("Admins only"));

app.get("/", wrap(async (req, res) => {
  const all = (await q("select type,count(*)::int n from posts group by type")).rows;
  const n = (t) => (all.find((r) => r.type === t) || {}).n || 0;
  const latest = (await q("select * from posts order by created desc limit 6")).rows;
  res.send(page(req.user, "Home", `<section class="hero"><img src="/static/logo.png" alt=""><h1>International Relations <span>E-Library</span></h1><p>Hello ${esc(req.user.name.split(" ")[0])}. Notes and assignments for every course, all in one place. 100 Level · 2026/2027 · ESUT</p><a class="btn big" href="/courses">Browse courses</a></section>
<div class="stats"><div><b>${COURSES.length}</b>Courses</div><div><b>${n("note")}</b>Notes</div><div><b>${n("assignment")}</b>Assignments</div></div><h2>Latest posts</h2>${posts(latest, req.user.is_admin, "Nothing posted yet. Check back soon.")}`));
}));
app.get("/courses", wrap(async (req, res) => {
  const c = (await q("select course,type,count(*)::int n from posts group by course,type")).rows;
  const n = (id, t) => (c.find((r) => r.course === id && r.type === t) || {}).n || 0;
  res.send(page(req.user, "Courses", `<h2>All courses · First Semester</h2><div class="grid">${COURSES.map((x) => `<a class="course" href="/course/${x[0]}"><b>${x[1]}</b><h3>${esc(x[2])}</h3><small>${x[3]} · ${n(x[0], "note")} notes · ${n(x[0], "assignment")} assignments</small></a>`).join("")}</div>`));
}));
app.get("/course/:id", wrap(async (req, res) => {
  const c = course(req.params.id); if (!c) return res.status(404).send(page(req.user, "Not found", "<h2>Course not found</h2>"));
  const r = (await q("select * from posts where course=$1 order by created desc", [c[0]])).rows, a = req.user.is_admin;
  res.send(page(req.user, c[1], `<a class="crumb" href="/courses">← All courses</a><h2>${c[1]}: ${esc(c[2])}</h2><p class="mut">Lecturer: ${c[3]}</p>${a ? form(c[0], "note") : ""}<h2>Notes</h2>${posts(r.filter((p) => p.type === "note"), a, "No notes posted for this course yet.")}<h2>Assignments</h2>${posts(r.filter((p) => p.type === "assignment"), a, "No assignments for this course yet.")}`));
}));
app.get("/assignments", wrap(async (req, res) => {
  const r = (await q("select * from posts where type='assignment' order by created desc")).rows, a = req.user.is_admin;
  res.send(page(req.user, "Assignments", `<h2>Assignments</h2>${a ? form("irs101", "assignment") : ""}${posts(r, a, "No assignments yet.")}`));
}));
app.get("/file/:id", wrap(async (req, res) => {
  const r = await q("select name,data from files where id=$1", [parseInt(req.params.id) || 0]);
  if (!r.rows[0]) return res.status(404).send("File not found");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(r.rows[0].name || "notes.pdf")}"`);
  res.send(r.rows[0].data);
}));
app.post("/post", admin, upload.single("file"), wrap(async (req, res) => {
  const b = req.body, c = course(b.course);
  if (!c || !["note", "assignment"].includes(b.type) || !(b.title || "").trim()) return res.status(400).send("Missing details");
  let fid = null;
  if (req.file) {
    if (req.file.buffer.slice(0, 4).toString() !== "%PDF") return res.status(400).send("Only PDF files are allowed");
    fid = (await q("insert into files(name,data) values($1,$2) returning id", [req.file.originalname, req.file.buffer])).rows[0].id;
  }
  await q("insert into posts(course,type,title,body,due,file_id) values($1,$2,$3,$4,$5,$6)", [c[0], b.type, b.title.trim(), (b.body || "").trim(), b.due || "", fid]);
  res.redirect(b.type === "assignment" ? "/assignments" : "/course/" + c[0]);
}));
app.post("/delete/:id", admin, wrap(async (req, res) => {
  const r = await q("delete from posts where id=$1 returning file_id,course", [parseInt(req.params.id) || 0]);
  if (r.rows[0] && r.rows[0].file_id) await q("delete from files where id=$1", [r.rows[0].file_id]);
  res.redirect(req.get("referer") || "/");
}));
app.use((err, req, res, next) => { console.error(err); res.status(500).send(err.code === "LIMIT_FILE_SIZE" ? "File too large (max 15 MB)" : "Something went wrong. Go back and try again."); });

init().then(() => app.listen(process.env.PORT || 3000, () => console.log("Running"))).catch((e) => { console.error(e); process.exit(1); });
