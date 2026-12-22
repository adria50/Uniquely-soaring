import { auth, db } from "./firebase.js?v=22";
import {
  GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, sendPasswordResetEmail, onAuthStateChanged, signOut, sendEmailVerification
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, getDocs, onSnapshot, setDoc, updateDoc, deleteDoc,
  writeBatch, runTransaction, serverTimestamp, FieldPath, deleteField
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---------- Stay up to date: when the app opens or comes back, check for a newer version and reload ----------
const MY_V = (new URL(import.meta.url).searchParams.get("v")) || "";
async function checkUpdate() {
  try {
    const r = await fetch("index.html?t=" + Date.now(), { cache: "no-store" }); const t = await r.text();
    const m = t.match(/app\.js\?v=(\d+)/);
    if (m && MY_V && m[1] !== MY_V && sessionStorage.getItem("us-reloaded") !== m[1]) { sessionStorage.setItem("us-reloaded", m[1]); location.reload(); }
  } catch (e) {}
}
checkUpdate();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUpdate(); });

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KIT = "KIT"; // the family Kitchen (recipes, plan, shopping)
const show = (id) => ["loading", "signin", "home", "client"].forEach((s) => ($(s).hidden = s !== id));

// ---------------- Sign in ----------------
let mode = "signin";
function setMsg(text, isError = true) { const m = $("msg"); m.textContent = text || ""; m.dataset.kind = isError ? "error" : "ok"; }
function friendly(err) {
  const c = (err && err.code) || "";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "That email and password don't match. Try again, or tap Forgot password.";
  if (c.includes("email-already-in-use")) return "There's already an account with that email. Tap Sign in instead.";
  if (c.includes("weak-password")) return "Please use at least 6 characters for your password.";
  if (c.includes("invalid-email")) return "That email doesn't look right.";
  if (c.includes("popup-closed")) return "";
  if (c.includes("popup-blocked")) return "Your browser blocked the Google window. Allow pop-ups and try again.";
  if (c.includes("unauthorized-domain")) return "This web address isn't allowed to sign in yet.";
  if (c.includes("network")) return "No connection. Check your internet and try again.";
  return "Something went wrong. Please try again.";
}
function setMode(m) {
  mode = m;
  $("form-title").textContent = m === "create" ? "Create your account" : "Sign in with email";
  $("submit").textContent = m === "create" ? "Create account" : "Sign in";
  $("password").autocomplete = m === "create" ? "new-password" : "current-password";
  $("switch").innerHTML = m === "create"
    ? 'Already have an account? <button type="button" class="link" id="switch-btn">Sign in</button>'
    : 'New here? <button type="button" class="link" id="switch-btn">Create an account</button>';
  $("switch-btn").onclick = () => setMode(mode === "create" ? "signin" : "create");
  $("forgot").hidden = m === "create";
  setMsg("");
}
$("google").onclick = async () => { setMsg(""); try { await signInWithPopup(auth, new GoogleAuthProvider()); } catch (e) { setMsg(friendly(e)); } };
$("email-form").onsubmit = async (ev) => {
  ev.preventDefault();
  const email = $("email").value.trim(), pw = $("password").value;
  $("submit").disabled = true; setMsg("");
  try {
    if (mode === "create") { const cred = await createUserWithEmailAndPassword(auth, email, pw); await sendEmailVerification(cred.user).catch(() => {}); }
    else await signInWithEmailAndPassword(auth, email, pw);
  }
  catch (e) { setMsg(friendly(e)); }
  $("submit").disabled = false;
};
$("forgot").onclick = async () => {
  const email = $("email").value.trim();
  if (!email) { setMsg("Type your email above first, then tap Forgot password."); return; }
  try { await sendPasswordResetEmail(auth, email); setMsg("Check your email for a link to reset your password.", false); } catch (e) { setMsg(friendly(e)); }
};
document.querySelectorAll("[data-signout]").forEach((b) => (b.onclick = () => signOut(auth)));
setMode("signin");

// ---------------- Who am I, and which clients can I see ----------------
let me = { user: null, admin: false, clients: [] }; // clients: [{id,label}]

// "Client: AW (Aria)" shows as "Client: AW"
const shortLabel = (l) => String(l).replace(/\s*\([^)]*\)\s*$/, "");
// Supervisors first, then clients
const sortKey = (c) => (c.id === "SUP" ? "0" : "1" + c.id);
async function loadAccess(user) {
  me = { user, admin: false, clients: [] };
  // Only the admin may list everyone's access, so if this works, it's Adria.
  try { await getDocs(collection(db, "access")); me.admin = true; } catch (e) { me.admin = false; }
  if (me.admin) {
    const snap = await getDocs(collection(db, "clients"));
    me.clients = snap.docs.map((d) => ({ id: d.id, label: shortLabel(d.data().label || "Client: " + d.id) }));
  } else {
    const a = await getDoc(doc(db, "access", (user.email || "").toLowerCase())).catch(() => null);
    const ids = (a && a.exists() && a.data().clients) || [];
    me.supTab = (a && a.exists() && a.data().supTab) || null;
    me.staffName = (a && a.exists() && a.data().staffName) || null;
    for (const id of ids) {
      const c = await getDoc(doc(db, "clients", id)).catch(() => null);
      me.clients.push({ id, label: shortLabel((c && c.exists() && c.data().label) || "Client: " + id) });
    }
  }
  // The Kitchen is stored like a client (id KIT) but has its own page, not a client card
  me.kitchen = me.admin || me.clients.some((c) => c.id === KIT);
  me.clients = me.clients.filter((c) => c.id !== KIT);
  me.clients.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

// ---------------- Email check (for people who signed up with a password) ----------------
$("verify-done").onclick = async () => {
  await auth.currentUser.reload();
  if (auth.currentUser.emailVerified) { await auth.currentUser.getIdToken(true); me.user = auth.currentUser; await loadAccess(me.user); route(); }
  else { $("verify-msg").textContent = "Not confirmed yet. Check your email (and spam) for the link."; $("verify-msg").className = "small error"; }
};
$("verify-resend").onclick = async () => {
  try { await sendEmailVerification(auth.currentUser); $("verify-msg").textContent = "Sent. Check your email."; $("verify-msg").className = "small ok"; }
  catch (e) { $("verify-msg").textContent = "Couldn't send right now. Wait a minute and try again."; $("verify-msg").className = "small error"; }
};

// ---------------- Access (Adria only): who can see which client ----------------
async function drawAccess() {
  const list = $("access-list");
  let rows = [];
  try { rows = (await getDocs(collection(db, "access"))).docs.map((d) => ({ email: d.id, clients: d.data().clients || [], supTab: d.data().supTab || null, staffName: d.data().staffName || null })); }
  catch (e) { list.innerHTML = `<p class="error small">Couldn't load the access list.</p>`; return; }
  const label = (id) => id === KIT ? "Kitchen" : (me.clients.find((c) => c.id === id) || { label: id }).label.replace(/^Client:\s*/, "");
  list.innerHTML = rows.length ? rows.map((r) => `<div class="access-row"><div><b>${esc(r.email)}</b><div class="muted small">${esc(r.clients.map(label).join(", ") || "Nothing")}${r.supTab ? " · edits " + esc((SUP_TABS.find((t) => t.id === r.supTab) || {}).name || r.supTab) : ""}${r.staffName ? " · staff: " + esc(r.staffName) : ""}</div><button class="btn small" type="button" data-kit="${esc(r.email)}">${r.clients.includes(KIT) ? "Turn off Kitchen" : "🍳 Turn on Kitchen"}</button></div><button class="link del" data-rm="${esc(r.email)}">Remove</button></div>`).join("")
    : `<p class="muted small">Only you, so far.</p>`;
  $("access-picks").innerHTML = me.clients.map((c) => `<label class="pick"><input type="checkbox" value="${esc(c.id)}"> ${esc(c.label.replace(/^Client:\s*/, ""))}</label>`).join("")
    + `<label class="pick"><input type="checkbox" value="${KIT}"> Kitchen</label>`
    + `<label for="access-tab">If they're a supervisor: their tab</label><select id="access-tab"><option value="">None</option>${SUP_TABS.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join("")}</select>`
    + `<label for="access-staff">If they're direct staff: their name as it shows on the schedule (like Jai)</label><input id="access-staff" placeholder="Leave blank for supervisors" autocomplete="off">
      <p class="hint">Direct staff only see their own shifts, where they mark ＋ or － and add notes, plus the Kitchen if you check it.</p>`;
  // Turn the Kitchen on or off for someone who already has access; everything else they can see stays the same
  list.querySelectorAll("[data-kit]").forEach((b) => (b.onclick = async () => {
    const row = rows.find((x) => x.email === b.dataset.kit), on = row.clients.includes(KIT), msg = $("access-msg");
    b.disabled = true;
    try {
      await updateDoc(doc(db, "access", row.email), { clients: on ? row.clients.filter((c) => c !== KIT) : [...row.clients, KIT], updatedAt: serverTimestamp() });
      msg.textContent = on ? `Kitchen is off for ${row.email}.` : `Kitchen is on for ${row.email}. They need to close and reopen the site to see it.`; msg.className = "small ok";
      drawAccess();
    } catch (err) { b.disabled = false; msg.textContent = "Didn't save. Try again."; msg.className = "small error"; }
  }));
  list.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
    if (!confirm(`Remove ${b.dataset.rm}? They won't be able to see anything.`)) return;
    await deleteDoc(doc(db, "access", b.dataset.rm)); drawAccess();
  }));
}
$("access-form").onsubmit = async (e) => {
  e.preventDefault();
  const email = $("access-email").value.trim().toLowerCase();
  const clients = [...document.querySelectorAll("#access-picks input:checked")].map((x) => x.value);
  const msg = $("access-msg");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = "That email doesn't look right."; msg.className = "small error"; return; }
  if (!clients.length) { msg.textContent = "Check at least one client."; msg.className = "small error"; return; }
  try {
    const staffName = $("access-staff").value.trim().replace(/^jay$/i, "Jai") || null;
    const supTab = staffName ? null : $("access-tab").value || null;
    if (supTab && !clients.includes("SUP")) clients.push("SUP");
    const list = staffName ? clients.filter((c) => c !== "SUP") : clients;
    await setDoc(doc(db, "access", email), { clients: list, supTab, staffName, updatedAt: serverTimestamp() });
    msg.textContent = `Done. ${email} can sign in at uniquelysoaring.com now.`; msg.className = "small ok";
    $("access-email").value = ""; drawAccess();
  } catch (err) { msg.textContent = "Didn't save. Try again."; msg.className = "small error"; }
};

// ---------------- Pages ----------------
const PAGES = [
  ["todo", "To-do"],
  ["staffing", "Staffing"],
  ["schedule", "Schedule"],
  ["goals", "Goals & progress"],
  ["services", "Services"]
];
let unsub = null;
const stopLive = () => { if (unsub) { unsub(); unsub = null; } };

function route() {
  stopLive();
  if (!me.user) return;
  // Dec 22: Adria's Daily Rhythm sends its grocery list here as #/kitchen/shop?dr=<list>. Add it to the family list, then clean up the address.
  if (/^#\/kitchen\/shop\?dr=/.test(location.hash) && me.kitchen) { takeDailyRhythm(); return; }
  const km = location.hash.match(/^#\/kitchen(?:\/([a-z]+))?(?:\/([A-Za-z0-9]+))?/);
  if (km && me.kitchen) return renderKitchen(km[1] || "cook", km[2] || null);
  // Direct staff (like the chef) get their own shifts, plus the Kitchen if it's turned on for them
  if (me.staffName && !me.admin) return renderStaffHome();
  if (location.hash === "#/mine") return renderStaffHome();
  if (location.hash === "#/review" && me.admin) return renderReview();
  const m = location.hash.match(/^#\/c\/([A-Za-z]+)(?:\/([a-z]+))?/);
  const client = m && me.clients.find((c) => c.id === m[1]);
  if (!client) return renderHome();
  if (me.clients.length === 1 && !m && !me.kitchen) return (location.hash = "#/c/" + client.id + "/todo");
  renderClient(client, (m && m[2]) || "todo");
}
window.addEventListener("hashchange", route);

function renderHome() {
  if (me.clients.length === 1 && !me.admin && !me.kitchen) { location.hash = "#/c/" + me.clients[0].id + "/todo"; return; }
  $("who").textContent = me.user.displayName || me.user.email;
  $("who-email").textContent = me.user.email;
  $("client-list").innerHTML = (me.admin ? `<a class="client-card mine-card" href="#/review"><span>✅ Kids' to-dos for me</span><span aria-hidden="true">›</span></a>` : "") + (me.admin || me.supTab ? `<a class="client-card mine-card" href="#/mine"><span>📋 My shifts · take data</span><span aria-hidden="true">›</span></a>` : "") + (me.kitchen ? `<a class="client-card mine-card" href="#/kitchen/cook"><span>🍳 Kitchen</span><span aria-hidden="true">›</span></a>` : "") + (me.clients.length
    ? me.clients.map((c) => `<a class="client-card" href="#/c/${esc(c.id)}/todo"><span>${esc(c.label)}</span><span aria-hidden="true">›</span></a>`).join("")
    : `<p class="muted">${me.admin ? "No clients yet. Tap Import to add one." : "Your access is being set up. Once it's ready, you'll see your client here."}</p>`);
  $("admin-tools").hidden = !me.admin;
  $("verify-box").hidden = !!me.user.emailVerified;
  $("access-box").hidden = !me.admin;
  if (me.admin) drawAccess();
  show("home");
}

function renderClient(client, page) {
  $("client").classList.remove("kitchen");
  $("client-title").textContent = client.label;
  $("back-home").hidden = !me.admin && me.clients.length === 1 && !me.kitchen;
  const pages = client.id === "SUP" ? SUP_TABS.filter((t) => me.admin || t.id === me.supTab).map((t) => [t.id, t.name]) : client.id === "EzW" ? PAGES.slice(0, 4).concat([["iep", "IEP"]], PAGES.slice(4)) : PAGES;
  if (!pages.some(([k]) => k === page)) page = pages[0][0];
  $("page-tabs").innerHTML = pages.map(([k, l]) =>
    `<a href="#/c/${esc(client.id)}/${k}" class="tab" aria-current="${k === page}">${l}</a>`).join("");
  show("client");
  if (client.id === "SUP") return renderSupTab(client, SUP_TABS.find((t) => t.id === page));
  if (page === "todo") return renderTodo(client);
  if (page === "staffing") return renderStaffing(client);
  if (page === "schedule") return renderSchedule(client);
  if (page === "services") return renderServices(client);
  if (page === "goals") return renderGoals(client);
  if (page === "iep") return renderIEP(client);
  $("page").innerHTML = `<div class="card"><p class="muted">Coming soon. We're building this page next.</p></div>`;
}

// ---------------- Supervisors: one tab per supervisor ----------------
const SUP_TABS = [
  { id: "ujourni", name: "UJourni", supervises: "AW" },
  { id: "dlipscomb", name: "DLipscomb", supervises: "EzW" },
  { id: "third", name: "TSupervisor", supervises: "EdW" }
];
let supWeek = 0, supEdit = null, supForm = null; // supForm: null, or {i: index or -1}
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const wkText = (w) => !w || w.length === 5 ? "every week" : "week " + w.join(", ");
// Hours per day for each week of the month, to catch days over 8 hours
function overLimits(all) {
  const out = [];
  for (let w = 1; w <= 5; w++) DAY_ORDER.forEach((d) => {
    const m = all.filter((it) => (it.d || []).includes(d) && (!it.w || it.w.includes(w))).reduce((t, it) => t + mins(it.e) - mins(it.s), 0);
    if (m > 480) out.push(`${DAYS[d]} in week ${w}: ${Math.round(m / 6) / 10} hrs`);
  });
  return out;
}
function drawSupEditor(client, tab, all, flex) {
  const box = $("sup-sched");
  const sorted = all.map((it, i) => ({ it, i })).sort((a, b) => DAY_ORDER.indexOf(a.it.d[0]) - DAY_ORDER.indexOf(b.it.d[0]) || mins(a.it.s) - mins(b.it.s));
  const f = supForm ? (supForm.i >= 0 ? all[supForm.i] : { d: [], w: [1, 2, 3, 4, 5], s: "09:00", e: "10:00", t: "", sb: "" }) : null;
  const warn = overLimits(all);
  box.innerHTML = `
    <p class="hint">Changes save for everyone right away.</p>
    ${warn.length ? `<div class="notice small"><b>Over 8 hours:</b> ${esc(warn.join(" · "))}</div>` : ""}
    ${f ? `<form id="sup-form" class="edit-form">
        <h3>${supForm.i >= 0 ? "Change this block" : "Add a block"}</h3>
        <label for="sf-t">What</label><input id="sf-t" required value="${esc(f.t)}" placeholder="Observe morning PA">
        <label for="sf-sb">Notes (optional)</label><input id="sf-sb" value="${esc(f.sb || "")}">
        <label>Day</label><div class="checks">${DAY_ORDER.map((d) => `<label class="pick"><input type="checkbox" name="sf-d" value="${d}" ${(f.d || []).includes(d) ? "checked" : ""}> ${DAYS[d].slice(0, 3)}</label>`).join("")}</div>
        <div class="add-row"><label class="due-label">From <input id="sf-s" type="time" value="${esc(f.s)}" required></label><label class="due-label">To <input id="sf-e" type="time" value="${esc(f.e)}" required></label></div>
        <label>Which weeks of the month</label><div class="checks">${[1, 2, 3, 4, 5].map((w) => `<label class="pick"><input type="checkbox" name="sf-w" value="${w}" ${!f.w || f.w.includes(w) ? "checked" : ""}> Week ${w}</label>`).join("")}</div>
        <div class="add-row"><button class="btn" type="button" id="sf-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div>
        <div id="sf-msg" class="small error" role="status"></div>
      </form>` : `<button class="btn primary" id="sup-add" type="button">+ Add a block</button>`}
    <div class="edit-list">${sorted.map(({ it, i }) => `<div class="block-row"><div class="block-main"><b>${esc(it.t)}</b>
        <div class="muted small">${(it.d || []).map((d) => DAYS[d].slice(0, 3)).join(", ")} · ${fmtHM(it.s)}–${fmtHM(it.e)} · ${wkText(it.w)}</div></div>
        <button class="link" data-edit="${i}">Change</button><button class="link del" data-delb="${i}">Delete</button></div>`).join("") || `<p class="muted">No blocks yet.</p>`}</div>
    <form id="flex-form" class="edit-form">
      <h3>Hours they schedule themselves</h3>
      <div class="add-row"><label class="due-label">Hours a week <input id="fx-h" type="number" min="0" max="6" step="0.5" value="${esc(flex ? flex.hours : 0)}"></label></div>
      <label for="fx-sb">What they're for</label><input id="fx-sb" value="${esc(flex ? flex.sb || "" : "")}" placeholder="School observation, meetings…">
      <button class="btn" type="submit">Save hours</button><div id="fx-msg" class="small" role="status"></div>
    </form>
    <button class="btn primary" id="sup-done" type="button">Done editing</button>`;
  const ref = doc(db, "clients", "SUP", "people", tab.id);
  const redraw = () => renderSupTab(client, tab);
  $("sup-done").onclick = () => { supEdit = null; supForm = null; stopLive(); redraw(); };
  if ($("sup-add")) $("sup-add").onclick = () => { supForm = { i: -1 }; stopLive(); redraw(); };
  box.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => { supForm = { i: +b.dataset.edit }; stopLive(); redraw(); window.scrollTo({ top: box.offsetTop - 60, behavior: "smooth" }); }));
  box.querySelectorAll("[data-delb]").forEach((b) => (b.onclick = async () => {
    const it = all[+b.dataset.delb]; if (!confirm(`Delete "${it.t}"?`)) return;
    await setDoc(ref, { schedule: all.filter((_, j) => j !== +b.dataset.delb) }, { merge: true }); supForm = null; stopLive(); redraw();
  }));
  if (f) {
    $("sf-cancel").onclick = () => { supForm = null; stopLive(); redraw(); };
    $("sup-form").onsubmit = async (e) => {
      e.preventDefault();
      const d = [...box.querySelectorAll('input[name="sf-d"]:checked')].map((x) => +x.value);
      const w = [...box.querySelectorAll('input[name="sf-w"]:checked')].map((x) => +x.value);
      const st = $("sf-s").value, en = $("sf-e").value;
      if (!d.length) return ($("sf-msg").textContent = "Pick at least one day.");
      if (!w.length) return ($("sf-msg").textContent = "Pick at least one week.");
      if (mins(en) <= mins(st)) return ($("sf-msg").textContent = "The end time needs to be after the start time.");
      const item = { d, w, s: st, e: en, t: $("sf-t").value.trim(), sb: $("sf-sb").value.trim() };
      const next = all.slice(); if (supForm.i >= 0) next[supForm.i] = item; else next.push(item);
      try { await setDoc(ref, { schedule: next }, { merge: true }); supForm = null; stopLive(); redraw(); }
      catch (err) { $("sf-msg").textContent = "Didn't save. Check your connection."; }
    };
  }
  $("flex-form").onsubmit = async (e) => {
    e.preventDefault();
    const h = Math.max(0, Math.min(6, +$("fx-h").value || 0));
    try { await setDoc(ref, { flex: { hours: h, t: (flex && flex.t) || "They schedule", sb: $("fx-sb").value.trim() } }, { merge: true }); $("fx-msg").textContent = "Saved ✓"; $("fx-msg").className = "small ok"; }
    catch (err) { $("fx-msg").textContent = "Didn't save."; $("fx-msg").className = "small error"; }
  };
}
async function drawSupOff(tab) {
  const box = $("sup-off"); if (!box) return;
  const path = ["clients", "SUP", "people", tab.id, "timeoff"], mine = me.supTab === tab.id;
  const list = (await loadTimeOff(path)).filter((r) => r.status === "pending" || (r.to || r.from) >= todayKey()).sort((a, b) => (a.from < b.from ? -1 : 1));
  if (!mine && !me.admin) { box.remove(); return; }
  box.innerHTML = `<h2>Time off</h2>${list.map((r) => toRow(r, me.admin)).join("") || `<p class="muted small">No requests.</p>`}
    ${mine || me.admin ? `<button class="btn" id="to-open" type="button" style="margin-top:10px">Request time off${me.admin && !mine ? " for " + esc(tab.name) : ""}</button>` : ""}`;
  box.querySelectorAll("[data-toyes],[data-tono]").forEach((b) => (b.onclick = async () => {
    b.disabled = true; const id = b.dataset.toyes || b.dataset.tono;
    try { await updateDoc(doc(db, ...path, id), { status: b.dataset.toyes ? "approved" : "denied", decidedBy: me.user.email, decidedAt: Date.now() }); drawSupOff(tab); } catch (e) { b.disabled = false; }
  }));
  if ($("to-open")) $("to-open").onclick = () => {
    box.innerHTML = timeOffFormHTML();
    wireTimeOff(async (r) => { await setDoc(doc(db, ...path, "t" + Date.now().toString(36)), { ...r, who: (REVIEWS[tab.supervises] || {}).with || tab.name }); drawSupOff(tab); }, () => drawSupOff(tab));
  };
}
async function drawSupHelp(tab) {
  const box = $("sup-help"); if (!box) return;
  const r = REVIEWS[tab.supervises] || {}, who = r.with || tab.name;
  try {
    const list = (await getDocs(collection(db, "clients", tab.supervises, "todos"))).docs.map((d) => ({ id: d.id, ...d.data() })).filter((t) => t.help && t.status !== "done");
    box.innerHTML = `<h3 style="margin-top:14px">Admin meeting with ${esc(who)}</h3><p class="hint">Only you see this. Things ${esc(who)} asked you to show her.</p>
      ${list.length ? list.map((t) => `<div class="skill-row"><span>${esc(t.text)}</span><button class="btn small" type="button" data-helpdone="${esc(t.id)}">Shown ✓</button></div>`).join("") : `<p class="muted small">Nothing right now.</p>`}`;
    box.querySelectorAll("[data-helpdone]").forEach((b) => (b.onclick = async () => { b.disabled = true; try { await updateDoc(doc(db, "clients", tab.supervises, "todos", b.dataset.helpdone), { help: false }); drawSupHelp(tab); } catch (e) { b.disabled = false; } }));
  } catch (e) { box.innerHTML = `<p class="error small">Couldn't load the admin meeting list.</p>`; }
}
async function renderSupTab(client, tab) {
  $("page").innerHTML = `
    <div class="card"><h2>${esc(tab.name)}</h2>
      <p class="muted">${tab.supervises ? "Supervises Client: " + esc(tab.supervises) : "Not hired yet"}</p>
      ${me.admin && tab.supervises ? `<div id="sup-help"></div>` : ""}</div>
    <div class="card"><h2>Schedule</h2><div id="sup-sched"><p class="muted">Loading…</p></div></div>
    <div class="card" id="sup-off"></div>
    <div id="sup-todo"></div>`;
  drawSupOff(tab);
  // Adria only: what this supervisor asked to be shown how to do (from the client's To-do "Show me how")
  if (me.admin && tab.supervises) drawSupHelp(tab);
  // their to-do list (re-uses the To-do page, saved under this supervisor)
  $("sup-todo").innerHTML = `<div id="todo-wrap"><p class="muted">Loading…</p></div>`;
  const col = collection(db, "clients", "SUP", "people", tab.id, "todos");
  todoPath = ["clients", "SUP", "people", tab.id, "todos"];
  todoReadOnly = !(me.admin || me.supTab === tab.id);
  unsub = onSnapshot(col, (snap) => { todos = snap.docs.map((d) => ({ id: d.id, ...d.data() })); drawTodo(client); },
    () => { $("todo-wrap").innerHTML = `<div class="card"><p class="error">Couldn't load the to-do list.</p></div>`; });
  // their weekly schedule
  try {
    const sd = await getDoc(doc(db, "clients", "SUP", "people", tab.id));
    const all = (sd.exists() && sd.data().schedule) || [];
    const flex = (sd.exists() && sd.data().flex) || null; // hours they schedule themselves
    const mine = me.admin || me.supTab === tab.id;
    if (supEdit === tab.id && mine) return drawSupEditor(client, tab, all, flex);
    const rotates = all.some((it) => it.w);
    if (!supWeek) supWeek = Math.min(5, Math.ceil(new Date().getDate() / 7));
    const items = all.filter((it) => !it.w || it.w.includes(supWeek));
    const byDay = [1, 2, 3, 4, 5, 6, 0].map((d) => [d, items.filter((it) => (it.d || []).includes(d)).sort((a, b) => mins(a.s) - mins(b.s))]).filter(([, l]) => l.length);
    const total = items.reduce((m, it) => m + (it.d || []).length * (mins(it.e) - mins(it.s)), 0);
    const nowWk = Math.min(5, Math.ceil(new Date().getDate() / 7));
    const weekBtns = rotates ? `<div class="days">${[1, 2, 3, 4, 5].map((w) => `<button class="day" aria-pressed="${w === supWeek}" data-supwk="${w}">Week ${w}${w === nowWk ? " · now" : ""}</button>`).join("")}</div>` : "";
    const flexH = flex ? flex.hours || 0 : 0;
    const sumTxt = total ? `${Math.round(total / 6) / 10} hrs set${flexH ? ` + ${flexH} hrs they schedule = ${Math.round(total / 6) / 10 + flexH} hrs` : ""} ${rotates ? "in week " + supWeek + " of the month" : "a week"}` : "";
    const flexRow = flex ? `<div class="block-row flex-row"><div class="block-time">${flexH} hrs</div><div class="block-main"><b>${esc(flex.t || "Flexible")}</b>${flex.sb ? `<div class="muted small">${esc(flex.sb)}</div>` : ""}</div></div>` : "";
    $("sup-sched").innerHTML = weekBtns + (sumTxt ? `<p class="hint">${sumTxt}</p>` : "") + flexRow + (byDay.length ? byDay.map(([d, l]) => `<div class="block-row"><div class="block-time">${DAYS[d]}</div><div class="block-main">${l.map((it) => `<div><b>${fmtHM(it.s)}–${fmtHM(it.e)}</b> ${esc(it.t || "")}${it.sb ? `<div class="muted small">${esc(it.sb)}</div>` : ""}</div>`).join("")}</div></div>`).join("")
      : `<p class="muted">No hours set yet.</p>`);
    if (mine) $("sup-sched").insertAdjacentHTML("beforeend", `<button class="btn" id="sup-edit" type="button" style="margin-top:14px">✏️ Edit schedule</button>`);
    if (mine) $("sup-edit").onclick = () => { supEdit = tab.id; supForm = null; stopLive(); renderSupTab(client, tab); };
    $("sup-sched").querySelectorAll("[data-supwk]").forEach((b) => (b.onclick = () => { supWeek = +b.dataset.supwk; stopLive(); renderSupTab(client, tab); }));
  } catch (e) { $("sup-sched").innerHTML = `<p class="error small">Couldn't load the schedule.</p>`; }
}


// ---------------- Adria's review: one list of the kids' to-dos that need her ----------------
// 1) past-due to-dos from kids WITH a supervisor (look into what and why)
// 2) every open to-do for kids WITHOUT a supervisor (REVIEWS[id].with is empty -> hers)
function renderReview() {
  $("client").classList.remove("kitchen");
  show("client"); $("client-title").textContent = "Kids' to-dos for me"; $("back-home").hidden = false; $("page-tabs").innerHTML = "";
  $("page").innerHTML = `<div id="rev-wrap"><p class="muted">Loading…</p></div>`;
  const ids = ["AW", "EzW", "EdW"].filter((id) => me.clients.some((c) => c.id === id));
  const lists = {}; const subs = [];
  const draw = () => {
    const t = todayKey(), late = [], mine = [];
    ids.forEach((id) => (lists[id] || []).filter((x) => x.status === "todo").forEach((x) => {
      const item = { ...x, cid: id };
      if (REVIEWS[id] && REVIEWS[id].with) { if (x.due && x.due < t) late.push(item); } else mine.push(item);
    }));
    late.sort(byDue); mine.sort(byDue);
    const r = (x) => `<div class="todo-row"><button class="check" aria-label="Mark done" data-cid="${esc(x.cid)}" data-id="${esc(x.id)}"></button>
      <div class="todo-text"><span class="chip">${esc(x.cid)}</span> ${esc(x.text)}<div>${dueLabel(x.due)}</div>${emailBits(x, x.cid)}</div></div>`;
    const sup = (id) => (REVIEWS[id] && REVIEWS[id].with) || "";
    $("rev-wrap").innerHTML = `
      <div class="card"><h2>Past due with a supervisor <span class="count">${late.length}</span></h2>
        <p class="hint">The supervisor hasn't handled these by the due date. Look into what happened and why.</p>
        ${late.length ? late.map((x) => r({ ...x, text: x.text + (sup(x.cid) ? " (" + sup(x.cid) + ")" : "") })).join("") : `<p class="muted">Nothing past due. 🎉</p>`}</div>
      <div class="card"><h2>No supervisor yet: yours <span class="count">${mine.length}</span></h2>
        ${mine.length ? mine.map(r).join("") : `<p class="muted">All caught up. 🎉</p>`}</div>`;
    $("rev-wrap").querySelectorAll("[data-cid]").forEach((b) => (b.onclick = () => { b.disabled = true; updateDoc(doc(db, "clients", b.dataset.cid, "todos", b.dataset.id), { status: "done", doneAt: Date.now() }).catch(() => (b.disabled = false)); }));
  };
  ids.forEach((id) => subs.push(onSnapshot(collection(db, "clients", id, "todos"), (snap) => { lists[id] = snap.docs.map((d) => ({ id: d.id, ...d.data() })); draw(); },
    () => { $("rev-wrap").innerHTML = `<div class="card"><p class="error">Couldn't load. Check your connection.</p></div>`; })));
  unsub = () => subs.forEach((u) => u());
}
// ---------------- Page 1: To-do ----------------
let todos = [], doneOpen = false;
const todayKey = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
function dueLabel(due) {
  if (!due) return "";
  const t = todayKey();
  const [y, m, d] = due.split("-").map(Number);
  const nice = new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (due < t) return `<span class="chip late">Overdue · ${nice}</span>`;
  if (due === t) return `<span class="chip today">Due today</span>`;
  return `<span class="chip">Due ${nice}</span>`;
}
const byDue = (a, b) => (a.due || "9999") < (b.due || "9999") ? -1 : (a.due || "9999") > (b.due || "9999") ? 1 : 0;

let todoPath = [], todoReadOnly = false;
function renderTodo(client, path) {
  todoReadOnly = false;
  todoPath = path || ["clients", client.id, "todos"];
  $("page").innerHTML = `<div id="todo-wrap"><p class="muted">Loading…</p></div>`;
  const col = collection(db, ...todoPath);
  unsub = onSnapshot(col, (snap) => {
    todos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    drawTodo(client);
  }, () => { $("todo-wrap").innerHTML = `<div class="card"><p class="error">Couldn't load the to-do list. Check your connection.</p></div>`; });
}

// Email to-dos (added by the Google script): who wrote, subject, link; Claude fills in what they want + a suggested reply
// "Send reply" sends the suggested reply from 3weissburgs, through a small Google script in that account.
const SEND_URL = "https://script.google.com/macros/s/AKfycbxYHEgLqLQNTKR3NxUurXgJgwAAZflg65JndDRQxdeVCWwikYAFppoV1JD-79tBJaAt/exec";
const SENDERS = { "adriaweissburg@gmail.com": "*", "dlipscomb.soaring@gmail.com": "EzW", "ujourni.soaring@gmail.com": "AW" };
// Supervisors with their own helper send FROM their Soaring Gmail (3weissburgs CC'd). Paste each Web app link here.
const OWN_SEND = { "dlipscomb.soaring@gmail.com": "https://script.google.com/macros/s/AKfycbzCzYMpbNtbsqB8OrkzqLPiWksg6oSfTi7PiaJmntat_nOl15U76yitWFQyV9PhEjaMPw/exec", "ujourni.soaring@gmail.com": "" };
const ownSendUrl = () => OWN_SEND[String((me.user && me.user.email) || "").toLowerCase()] || "";
function canSend(cid) {
  const s = SENDERS[String((me.user && me.user.email) || "").toLowerCase()];
  return !!SEND_URL && (me.admin || (!!s && (s === "*" || s === cid)));
}
function emailBits(t, cid) {
  const e = t.email; if (!e) return "";
  // Adria: opens the forwarded copy in her Gmail. Supervisors: searches their own Soaring Gmail for the same email.
  const myEmail = String((me.user && me.user.email) || "").toLowerCase();
  let href = "";
  if (me.admin && e.link) href = e.link;
  else if (myEmail && (e.subject || t.text)) {
    const subj = String(e.subject || t.text).replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, "").replace(/"/g, "").trim();
    href = "https://mail.google.com/mail/?authuser=" + encodeURIComponent(myEmail) +
      "#search/" + encodeURIComponent('subject:"' + subj + '"');
  }
  const link = href ? ` · <a href="${esc(href)}" target="_blank" rel="noopener">Open email</a>` : "";
  const sent = t.sentAt ? `<p class="email-sent">✓ Reply sent ${esc(new Date(t.sentAt).toLocaleDateString([], { month: "short", day: "numeric" }))}${t.sentBy ? " by " + esc(t.sentBy.split("@")[0]) : ""}</p>` : "";
  const sendBox = t.reply && !t.sentAt && t.status !== "done" && canSend(cid)
    ? `<textarea class="email-reply-edit" id="rep-${esc(cid)}-${esc(t.id)}" rows="6" aria-label="Reply">${esc(t.reply)}</textarea>
       <div class="send-row"><button class="btn primary small" type="button" data-send="${esc(t.id)}" data-scid="${esc(cid)}">Send reply</button><span class="send-msg muted small"></span></div>`
    : (t.reply ? `<p class="email-reply">${esc(t.reply)}</p>` : "");
  const more = (t.ask || t.reply) ? `<details class="email-more"><summary>${t.reply ? "What they want + suggested reply" : "What they want"}</summary>
      ${t.ask ? `<p><b>What they want:</b> ${esc(t.ask)}</p>` : ""}
      ${t.reply ? `<p><b>${t.sentAt ? "Reply:" : "Suggested reply:"}</b></p>${sendBox}` : ""}${sent}</details>`
    : `<div class="email-wait">Details coming soon</div>`;
  return `<div class="email-from">✉️ ${esc(e.from || "")}${link}</div>${more}`;
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-send]"); if (!b) return;
  const cid = b.dataset.scid, id = b.dataset.send, msg = b.parentElement.querySelector(".send-msg");
  const box = document.getElementById("rep-" + cid + "-" + id); const text = box ? box.value.trim() : "";
  if (!text) { msg.textContent = "The reply is empty."; return; }
  if (/\[[^\]]*\]/.test(text)) { msg.textContent = "Fill in the [blanks] first."; return; }
  const ref = doc(db, "clients", cid, "todos", id);
  const t = (await getDoc(ref)).data() || {}; const e = t.email || {};
  const own = ownSendUrl();
  if (!confirm(own ? `Send this reply to ${e.from || "them"} from your Soaring email (${me.user.email}), with 3weissburgs CC'd?`
    : `Send this reply to ${e.from || "them"} from the kids' email (3weissburgs)?`)) return;
  b.disabled = true; msg.textContent = "Sending…";
  try {
    const idToken = await auth.currentUser.getIdToken();
    const r = await fetch(own || SEND_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ idToken, child: cid, subject: e.subject || "", from: e.from || "", msgId: e.msgId || "", reply: text }) });
    const res = await r.json();
    if (!res.ok) { msg.textContent = res.error || "Couldn't send. Try again."; b.disabled = false; return; }
    await updateDoc(ref, { reply: text, sentAt: Date.now(), sentBy: me.user.email, status: "done", doneAt: Date.now() });
  } catch (err) { msg.textContent = "Couldn't send. Check your connection and try again."; b.disabled = false; }
});

function row(t, client) {
  const done = t.status === "done";
  return `<div class="todo-row" data-done="${done}">
    <button class="check" aria-label="${done ? "Mark not done" : "Mark done"}" data-act="toggle" data-id="${esc(t.id)}">${done ? "✓" : ""}</button>
    <div class="todo-text"><div>${esc(t.text)}</div>${done ? "" : dueLabel(t.due)}${t.help && !done ? `<span class="help-tag">🙋 Show me · for the admin meeting</span>` : ""}${emailBits(t, client.id)}</div>
    <select aria-label="Move" data-act="move" data-id="${esc(t.id)}">
      <option value="">⋯</option>
      ${t.status !== "todo" ? '<option value="todo">Move to To-do</option>' : ""}
      ${t.status !== "pending" ? '<option value="pending">Move to Pending</option>' : ""}
      ${t.status !== "done" ? '<option value="done">Mark done</option>' : ""}
      ${!done && todoPath[0] === "clients" && todoPath[2] === "todos" && REVIEWS[client.id] && REVIEWS[client.id].with ? (t.help ? '<option value="nohelp">I\'ve got it now</option>' : '<option value="help">🙋 Show me how</option>') : ""}
      <option value="text">Change wording</option>
      <option value="due">Change due date</option>
      <option value="delete">Delete</option>
    </select></div>`;
}

function drawTodo(client) {
  const open = todos.filter((t) => t.status === "todo").sort(byDue);
  const pending = todos.filter((t) => t.status === "pending").sort(byDue);
  const done = todos.filter((t) => t.status === "done").sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  $("todo-wrap").innerHTML = `
    <div class="card">
      <h2>To-do <span class="count">${open.length}</span></h2>
      ${open.length ? open.map((t) => row(t, client)).join("") : `<p class="muted">All caught up. 🎉</p>`}
      <form id="add-form" class="add">
        <input id="add-text" placeholder="Add a to-do" autocomplete="off" required>
        <div class="add-row"><label class="due-label">Due <input id="add-due" type="date"></label><button class="btn primary small" type="submit">Add</button></div>
      </form>
    </div>
    <div class="card">
      <h2>Pending <span class="count">${pending.length}</span></h2>
      <p class="hint">Waiting on someone else. Nothing to do yet.</p>
      ${pending.length ? pending.map((t) => row(t, client)).join("") : `<p class="muted">Nothing pending.</p>`}
    </div>
    <div class="card">
      <details ${doneOpen ? "open" : ""} id="done-box"><summary><h2>Completed <span class="count">${done.length}</span></h2></summary>
      ${done.map((t) => row(t, client)).join("") || `<p class="muted">Nothing completed yet.</p>`}</details>
    </div>`;
  $("done-box").ontoggle = (e) => (doneOpen = e.target.open);
  if (todoReadOnly) {
    $("add-form").remove();
    $("todo-wrap").querySelectorAll("[data-act]").forEach((el) => (el.disabled = true));
    return;
  }
  $("add-form").onsubmit = async (e) => {
    e.preventDefault();
    const text = $("add-text").value.trim(); if (!text) return;
    const id = "u" + Date.now().toString(36);
    await setDoc(doc(db, ...todoPath, id), { text, status: "todo", due: $("add-due").value || null, doneAt: null, createdAt: serverTimestamp(), createdBy: me.user.email });
  };
  $("todo-wrap").querySelectorAll("[data-act]").forEach((el) => {
    const ref = doc(db, ...todoPath, el.dataset.id);
    const t = todos.find((x) => x.id === el.dataset.id);
    if (el.dataset.act === "toggle") el.onclick = () => updateDoc(ref, t.status === "done" ? { status: "todo", doneAt: null } : { status: "done", doneAt: Date.now() });
    else el.onchange = async () => {
      const v = el.value; el.value = "";
      if (v === "help") {
        await updateDoc(ref, { help: true });
      }
      else if (v === "nohelp") await updateDoc(ref, { help: false });
      else if (v === "delete") { if (confirm("Delete this to-do?")) await deleteDoc(ref); }
      else if (v === "text") { const t2 = prompt("Change the wording:", t.text); if (t2 !== null && t2.trim()) await updateDoc(ref, { text: t2.trim() }); }
      else if (v === "due") { const d = prompt("New due date (like 2026-12-04). Leave blank for none.", t.due || ""); if (d !== null) await updateDoc(ref, { due: /^\d{4}-\d{2}-\d{2}$/.test(d.trim()) ? d.trim() : null }); }
      else if (v === "done") await updateDoc(ref, { status: "done", doneAt: Date.now() });
      else if (v) await updateDoc(ref, { status: v, doneAt: null });
    };
  });
}

// ---------------- Schedule helpers (shared by Staffing and Schedule) ----------------
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const mins = (hm) => { const [h, m] = String(hm).split(":").map(Number); return h * 60 + (m || 0); };
const fmtHM = (hm) => { let [h, m] = String(hm).split(":").map(Number); if (h === 24) h = 0; const ap = h < 12 ? "am" : "pm"; const hh = h % 12 || 12; return m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`; };
const dateKey = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
// Which week of the month. A weekend counts from its Friday, so Sat/Sun belong to that Friday's weekend.
function weekOfMonth(date, it) {
  const d = new Date(date);
  if (it.wk === "weekend") d.setDate(d.getDate() - ((d.getDay() + 2) % 7));
  return Math.ceil(d.getDate() / 7);
}
const applies = (it, date) => (it.d || []).includes(date.getDay()) && (!it.w || it.w.includes(weekOfMonth(date, it)));
function pickNote(it, date) {
  if (it.sbByDay && it.sbByDay[date.getDay()]) return it.sbByDay[date.getDay()];
  if (it.sbRot) return it.sbRot[date.getMonth()];
  if (it.sbByWk) { const w = weekOfMonth(date, it); return it.sbByWk[w] || ""; }
  return it.sb || "";
}
function timeRange(it) { if (!it.s) return ""; if (it.s === "00:00" && it.e === "24:00") return "All day"; return fmtHM(it.s) + "–" + fmtHM(it.e); }
// Who covers a block, in plain words
function coverOf(it) {
  const c = it.cover || "";
  const you = (s) => s.replace(/^You\b/, "Adria");
  if (it.open) return { who: you(it.byWho || (c.includes("·") ? c.split("·")[1].trim() : /^You\b/.test(c) ? c : "No one yet")), kind: "gap" };
  if (it.who) return { who: it.who, kind: "staff" };
  if (/^IHSS \(you\)$/i.test(c) || /^You\b/.test(c)) return { who: "Adria", kind: "you" };
  if (c.includes("·")) { const [svc, who] = c.split("·").map((x) => x.trim()); return { who, svc, kind: "staff" }; }
  if (c) return { who: c, kind: "staff" };
  return { who: it.t, kind: "program" };
}

let sched = { current: [], sdp: [], switchDate: null, staff: [] }, plans = {}, upcoming = [];
// What a "Day Program" block holds on a given date (from the day program plans)
const PLAN_DAY = { 2: "tue", 3: "wed", 4: "thu", 5: "fri" };
function planOn(it, date) {
  const k = it.plan || (it.t === "Day Program" ? PLAN_DAY[date.getDay()] : null);
  const p = k && plans[k]; if (!p) return null;
  if (p.tasks) return { title: p.title, tasks: p.tasks };
  const v = p.by && p.by[Math.ceil(date.getDate() / 7) + "-" + date.getMonth()]; if (!v) return null;
  return { title: v[0], options: v[1].map((i) => p.opts[i]).filter(Boolean) };
}
function planHTML(pl) {
  if (!pl) return "";
  if (pl.tasks) return `<ul class="tasks">${pl.tasks.map((t) => `<li><span class="muted">${fmtHM(t.s)}–${fmtHM(t.e)}</span> ${esc(t.t)}${t.sb ? ` <span class="muted">· ${esc(t.sb)}</span>` : ""}</li>`).join("")}</ul>`;
  return `<ul class="tasks">${pl.options.length > 1 ? `<li class="muted">Pick one:</li>` : ""}${pl.options.map((o) => `<li>${esc(o.t)}${o.ad ? ` <span class="muted">· ${esc(o.ad)}</span>` : ""}${o.sb ? ` <span class="muted">· ${esc(o.sb)}</span>` : ""}</li>`).join("")}</ul>`;
}
const blockTitle = (it, date) => { const pl = planOn(it, date); return pl ? `${it.t}: ${pl.title}` : it.t; };
async function loadSchedule(client) {
  const [cur, sdp, top, staff, pa, pb, up] = await Promise.all([
    getDoc(doc(db, "clients", client.id, "schedule", "current")),
    getDoc(doc(db, "clients", client.id, "schedule", "sdp")),
    getDoc(doc(db, "clients", client.id)),
    getDocs(collection(db, "clients", client.id, "staff")),
    getDoc(doc(db, "clients", client.id, "info", "plans-a")).catch(() => null),
    getDoc(doc(db, "clients", client.id, "info", "plans-b")).catch(() => null),
    getDoc(doc(db, "clients", client.id, "info", "upcoming")).catch(() => null)
  ]);
  upcoming = (up && up.exists() && up.data().list) || [];
  await loadBlockLogs(client);
  const timeoff = await loadTimeOff(["clients", client.id, "timeoff"]);
  const fixEnd = (list) => list.map((it) => it.tasks && it.tasks.length ? { ...it, e: it.tasks.reduce((m, t) => (mins(t.e) > mins(m) ? t.e : m), it.e) } : it);
  plans = {};
  [pa, pb].forEach((x) => { if (x && x.exists()) { const v = x.data(); Object.entries(v.plans || {}).forEach(([k, p]) => (plans[k] = { ...p, opts: v.opts || [] })); } });
  sched = {
    current: fixEnd(cur.exists() ? cur.data().items || [] : []).map((it, i) => ({ ...it, _plan: "current", _i: i })),
    sdp: fixEnd(sdp.exists() ? sdp.data().items || [] : []).map((it, i) => ({ ...it, _plan: "sdp", _i: i })),
    switchDate: top.exists() ? top.data().switchDate || null : null,
    staff: staff.docs.map((d) => d.data()),
    timeoff
  };
}
const planFor = (date) => (sched.switchDate && dateKey(date) >= sched.switchDate && sched.sdp.length ? "sdp" : "current");
function blocksFor(date) {
  const list = sched[planFor(date)].length ? sched[planFor(date)] : sched.current.length ? sched.current : sched.sdp;
  return list.filter((it) => applies(it, date)).sort((a, b) => (a.s ? mins(a.s) : -1) - (b.s ? mins(b.s) : -1));
}
// Blocks happening right now, including last night's overnight that runs past midnight
function blocksNow() {
  const now = new Date(), nm = now.getHours() * 60 + now.getMinutes();
  const y = new Date(now); y.setDate(y.getDate() - 1);
  const hits = blocksFor(now).filter((it) => it.s && (mins(it.e) > mins(it.s) ? nm >= mins(it.s) && nm < mins(it.e) : nm >= mins(it.s)));
  blocksFor(y).forEach((it) => { if (it.s && mins(it.e) <= mins(it.s) && it.e !== "24:00" && nm < mins(it.e)) hits.push(it); });
  return hits;
}

// ---------------- Block steps and notes (like Daily Rhythm) ----------------
// Each schedule block can have steps. Tap a block's "0/5" button to open it:
// tap each step for ✓ (done) or − (skipped), say who worked, and add notes.
// What happened each day is saved in "sessions" (kind: "block").
let blockLogs = {}; // "date|key" -> log
const bKey = (it) => `${it.t}@${it.s || ""}`;
const bDocId = (date, it) => "b_" + date + "_" + bKey(it).replace(/[^A-Za-z0-9]/g, "").slice(0, 80);
// Steps that come from Daily Rhythm, used until steps are saved on the block itself
const DEFAULT_STEPS = {
  // Aria: from her schedule notes (Tuesday is her food and money day; chores by day)
  "AW|Personal assistance|2": ["Budget", "Banking", "Bills", "Menu", "Grocery list", "Grocery shopping"],
  "AW|Personal assistance|1": ["Clean bathroom"],
  "AW|Personal assistance|3": ["Clean bedroom"],
  "AW|Personal assistance|5": ["Put away laundry"],
  "EdW|Morning routine": ["Wash his hands", "Make his breakfast", "Clean up after himself", "Eat his breakfast", "Get ready for shower", "Get in the shower", "Brush his teeth", "Check his clothes", "Hygiene"]
};
// Tasks that sit under each skill (category), from Daily Rhythm. Saved tasks are added to these.
const DEFAULT_TASKS = {
  "EdW|Personal health and hygiene": ["Wash his hands", "Get ready for shower", "Get in the shower", "Brush his teeth", "Hygiene"],
  "EdW|Cooking": ["Make his breakfast"],
  "EdW|Cleaning": ["Clean up after himself"]
};
let curClient = "";
function stepsOf(it, date) {
  const byDay = it.stepsByDay && it.stepsByDay[date.getDay()];
  if (byDay && byDay.length) return byDay;
  if (it.steps && it.steps.length) return it.steps;
  if (it.tasks && it.tasks.length) return it.tasks.map((t) => t.t);
  return DEFAULT_STEPS[curClient + "|" + it.t + "|" + date.getDay()] || DEFAULT_STEPS[curClient + "|" + it.t] || [];
}
async function loadBlockLogs(client) {
  blockLogs = {}; curClient = client.id;
  try {
    const snap = await getDocs(collection(db, "clients", client.id, "sessions"));
    snap.docs.forEach((d) => { const v = d.data(); if (v.kind === "block") (blockLogs[v.date + "|" + v.block] = blockLogs[v.date + "|" + v.block] || []).push({ id: d.id, ...v }); });
  } catch (e) {}
}
// Everyone who took data on this block that day (each person has their own log, so they can be compared)
const logsFor = (it, date) => blockLogs[dateKey(date) + "|" + bKey(it)] || [];
const logFor = (it, date) => logsFor(it, date).find((l) => l.by === (me.user && me.user.email)) || null;
const mySlug = () => String((me.user && me.user.email) || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 40);
// The name this person goes by on the schedule
function myName() {
  if (me.staffName) return me.staffName;
  if (me.admin) return "Adria";
  const t = SUP_TABS.find((x) => x.id === me.supTab); return (t && REVIEWS[t.supervises] && REVIEWS[t.supervises].with) || (me.user && me.user.displayName) || "";
}
const promptOf = (log, step) => { const m = log && (log.marks || []).find((x) => x.t === step); return (m && m.p) || ""; };
const markOf = (log, step) => { const m = log && (log.marks || []).find((x) => x.t === step); return m ? m.m : ""; };
function progBtn(it, date) {
  const log = logFor(it, date), base = stepsOf(it, date);
  const steps = base.concat((log && log.today) || []).filter((t, i, a) => a.indexOf(t) === i);
  const n = steps.length, marked = steps.filter((s) => markOf(log, s)).length;
  let label;
  if (n) label = marked === n ? "✓" : `${marked}/${n}`;
  else label = log && (log.note || "").trim() ? "📝" : "Notes";
  const cls = n && marked === n ? " all" : "";
  return `<button class="prog${cls}" type="button" data-blk="${esc(it._plan)}|${it._i}|${dateKey(date)}" aria-label="Open ${esc(it.t)}">${label}</button>`;
}
function wireBlocks(client, back) {
  $("page").querySelectorAll("[data-blk]").forEach((b) => (b.onclick = () => {
    const [plan, i, dk] = b.dataset.blk.split("|");
    const it = (sched[plan] || [])[+i]; if (!it) return;
    const [y, m, d] = dk.split("-").map(Number);
    blockScreen(client, it, new Date(y, m - 1, d), back, b.dataset.mode || "plan");
  }));
}
let stepEdit = false;
const PSHORT = { ind: "I", ges: "G", ver: "V", mod: "M", pp: "PP", fp: "FP" };
const targetOf = (it, step) => (it.stepPrompts && it.stepPrompts[step]) || "";
// Three ways to open a block:
//  "plan" = supervisor (Schedule): build the steps from the skill list and set the prompt for each. No checking off.
//  "log"  = staff (their shift): see the steps with the set prompt in bold, mark + or −, pick the prompt they used, add notes.
//  "ro"   = view only (On right now): what staff logged so far today.
async function blockScreen(client, it, date, back, mode = "plan") {
  stopLive();
  window.scrollTo({ top: 0 });
  const dk = dateKey(date), day = date.getDay(), id = (logFor(it, date) || {}).id || bDocId(dk, it) + "_" + mySlug(), ref = doc(db, "clients", client.id, "sessions", id);
  let skillGroups = [];
  try { const g = await getDoc(doc(db, "clients", client.id, "info", "goals")); skillGroups = (g.exists() && g.data().groups) || []; } catch (e) {}
  let allSkills = skillGroups.flatMap((g, gi) => (g.items || []).map((x, xi) => ({ ...x, g: g.g, gi, xi })));
  const tasksOf = (x) => ((DEFAULT_TASKS[client.id + "|" + x.t] || []).concat(x.tasks || [])).filter((t, i, a) => a.indexOf(t) === i);
  const catOf = (step) => { const x = allSkills.find((k) => k.t === step || tasksOf(k).includes(step)); return x ? x.t : ""; };
  let openSkill = null;
  const cv = coverOf(it), nice = date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  let log = logFor(it, date) || { marks: [], note: "", who: "" };
  const save = async (extra) => {
    log = { ...log, ...extra };
    const data = { kind: "block", block: bKey(it), date: dk, marks: log.marks || [], today: [], note: log.note || "", who: log.who || "", by: me.user.email, byName: me.user.displayName || me.user.email, at: Date.now() };
    await setDoc(ref, data); const k = dk + "|" + bKey(it); blockLogs[k] = (blockLogs[k] || []).filter((l) => l.by !== me.user.email).concat([{ id, ...data }]);
  };
  // Save the plan on the block: its steps (this weekday only if that's where they came from) and their prompts
  const savePlan = async (list, prompts) => {
    const sref = doc(db, "clients", client.id, "schedule", it._plan);
    const snap = await getDoc(sref); const items = (snap.exists() && snap.data().items) || [];
    let k = items.findIndex((x) => bKey(x) === bKey(it) && JSON.stringify(x.d) === JSON.stringify(it.d) && JSON.stringify(x.w || null) === JSON.stringify(it.w || null));
    if (k < 0 && items[it._i] && items[it._i].t === it.t) k = it._i;
    if (k < 0) throw new Error("not found");
    const byDay = !!(it.stepsByDay && it.stepsByDay[day]) || (!(it.steps && it.steps.length) && !!DEFAULT_STEPS[client.id + "|" + it.t + "|" + day]);
    const x = { ...items[k] };
    if (list) { if (byDay) x.stepsByDay = { ...(x.stepsByDay || {}), [day]: list }; else x.steps = list; }
    if (prompts) x.stepPrompts = prompts;
    items[k] = x; await setDoc(sref, { items }, { merge: true });
    if (list) { if (byDay) it.stepsByDay = x.stepsByDay; else it.steps = list; }
    if (prompts) it.stepPrompts = prompts;
  };
  const say = (t, ok) => { const m = $("stp-msg"); if (m) { m.textContent = t; m.className = "small " + (ok ? "ok" : "error"); } };
  const head = `<div class="blk-bar"><button class="link" id="blk-back" type="button">‹ Back</button><div><b>${esc(blockTitle(it, date))}</b> <span class="muted small">${esc(nice)} · ${timeRange(it) || "any time"}${cv.who && cv.kind !== "program" ? " · " + esc(cv.who) : ""}</span></div></div>`;

  function drawPlan() {
    const S = stepsOf(it, date), names = new Set(S);
    $("page").innerHTML = head + (dk <= todayKey() ? `<button class="btn primary" id="blk-data" type="button" style="margin-bottom:12px">📝 Enter data for ${dk === todayKey() ? "today" : esc(nice)}</button>` : "") + `
    <div class="card">
      <h2>Steps</h2>
      ${S.length ? `<p class="hint">Set the prompt staff should use for each step. Staff see it in bold.</p>
        ${S.map((s, k) => { const cat = catOf(s), tp = targetOf(it, s);
          return `<div class="stp-line"><span class="stp-move"><button class="link" type="button" data-mv="${k}|-1" aria-label="Move ${esc(s)} up" ${k ? "" : "disabled"}>▲</button><button class="link" type="button" data-mv="${k}|1" aria-label="Move ${esc(s)} down" ${k < S.length - 1 ? "" : "disabled"}>▼</button></span>
          <span class="step-dot sm">${stepIcon(s) || esc(s.trim().charAt(0).toUpperCase())}</span>
          <button type="button" class="stp-t stp-name" data-ren="${k}" aria-label="Rename ${esc(s)}">${esc(s)} <span class="muted small">✏️</span>${cat && cat !== s ? `<small class="stp-cat">${esc(cat)}</small>` : ""}</button>
          <select class="pr-pick${tp ? " set" : ""}" data-tp="${k}" aria-label="Prompt for ${esc(s)}"><option value="">Set prompt</option>${PROMPTS.map(([v, l]) => `<option value="${v}"${tp === v ? " selected" : ""}>${l}</option>`).join("")}</select>
          <button class="link del" type="button" data-rm="${k}" aria-label="Take off ${esc(s)}">✕</button></div>`; }).join("")}`
        : `<p class="muted">No steps yet.</p>`}
      <form class="add-row" id="stp-add" style="margin-top:10px"><input id="stp-new" placeholder="Add a step (like: Brush teeth)" aria-label="New step" autocomplete="off"><button class="btn small primary" type="submit">+ Add</button></form>
      <p class="hint" style="margin-top:6px">Tap a step's name to rename it. ▲▼ move it. ✕ takes it off.</p>
      <div id="stp-msg" class="small" role="status"></div>
    </div>
    <div class="card">
      <h2>Skill list</h2>
      <p class="hint">Optional: tap a skill to add one of its tasks, so the step counts toward that skill's progress.</p>
      ${skillGroups.length ? skillGroups.map((g) => `<details class="skill-grp"${skillGroups.length === 1 ? " open" : ""}><summary>${esc(g.g)}</summary>
        ${(g.items || []).map((x) => { const sk = allSkills.find((a) => a.id === x.id) || x, ts = tasksOf(sk), isOpen = openSkill === x.id;
          return `<div class="skill-item"><button class="skill-head" type="button" data-skopen="${esc(x.id)}"><span>${esc(x.t)}</span><span class="muted small">${ts.length ? ts.length + " " : ""}${isOpen ? "▴" : "▾"}</span></button>
          ${isOpen ? `<div class="skill-tasks">${ts.map((t) => `<div class="skill-row"><span>${esc(t)}</span>${names.has(t) ? `<span class="small ok">In steps ✓</span>` : `<button class="btn small" type="button" data-tadd="${esc(t)}">+ Add</button>`}</div>`).join("")}
            <form class="add-row" data-tnew="${esc(x.id)}"><input placeholder="Task (like: Brush teeth)" aria-label="New task under ${esc(x.t)}"><button class="btn small" type="submit">+ Add</button></form></div>` : ""}</div>`; }).join("")}</details>`).join("")
        : `<p class="muted">No skill list yet.</p>`}
    </div>
    <button class="btn" id="blk-change" type="button">✏️ Change time, days or who's working</button>`;
    if ($("blk-data")) $("blk-data").onclick = () => blockScreen(client, (sched[it._plan] || [])[it._i] || it, date, () => blockScreen(client, (sched[it._plan] || [])[it._i] || it, date, back, "plan"), "log");
    const redraw = () => { const o = [...document.querySelectorAll(".skill-grp")].map((d) => d.open); const y = window.scrollY; drawPlan(); [...document.querySelectorAll(".skill-grp")].forEach((d, k) => { if (o[k]) d.open = true; }); window.scrollTo({ top: y }); };
    $("blk-back").onclick = back;
    $("blk-change").onclick = () => { edPlan = it._plan; edItem = it._i; edReturn = () => blockScreen(client, (sched[it._plan] || [])[it._i] || it, date, back, "plan"); scheduleEditor(client); window.scrollTo({ top: 0 }); };
    $("page").querySelectorAll("[data-skopen]").forEach((b) => (b.onclick = () => { openSkill = openSkill === b.dataset.skopen ? null : b.dataset.skopen; redraw(); }));
    const addStep = async (t) => { await savePlan(S.filter((x) => x !== t).concat([t])); redraw(); };
    $("page").querySelectorAll("[data-tadd]").forEach((b) => (b.onclick = async () => { b.disabled = true; try { await addStep(b.dataset.tadd); } catch (e) { b.disabled = false; say("Didn't save. Check your connection."); } }));
    $("page").querySelectorAll("[data-tnew]").forEach((f) => (f.onsubmit = async (e) => {
      e.preventDefault(); const t = f.querySelector("input").value.trim(); if (!t) return;
      const sk = allSkills.find((a) => a.id === f.dataset.tnew); if (!sk) return;
      try {
        if (!tasksOf(sk).includes(t)) {
          const gref = doc(db, "clients", client.id, "info", "goals"), gs = await getDoc(gref), gd = gs.exists() ? gs.data() : { groups: [] };
          const item = gd.groups[sk.gi] && gd.groups[sk.gi].items[sk.xi];
          if (item && item.id === sk.id) { item.tasks = (item.tasks || []).concat([t]); await setDoc(gref, gd); skillGroups = gd.groups; allSkills = skillGroups.flatMap((g, gi) => (g.items || []).map((x, xi) => ({ ...x, g: g.g, gi, xi }))); }
        }
        await addStep(t);
      } catch (err) { say("Didn't save. Check your connection."); }
    }));
    $("page").querySelectorAll("[data-tp]").forEach((sel) => (sel.onchange = async () => {
      const s = S[+sel.dataset.tp], p = { ...(it.stepPrompts || {}) }; if (sel.value) p[s] = sel.value; else delete p[s];
      try { await savePlan(null, p); redraw(); } catch (e) { say("Didn't save. Check your connection."); }
    }));
    $("stp-add").onsubmit = async (e) => {
      e.preventDefault(); const t = $("stp-new").value.trim(); if (!t) return;
      if (names.has(t)) { say("That step is already there."); return; }
      try { await addStep(t); } catch (err) { say("Didn't save. Check your connection."); }
    };
    $("page").querySelectorAll("[data-mv]").forEach((b) => (b.onclick = async () => {
      const [k, dir] = b.dataset.mv.split("|").map(Number), j = k + dir; if (j < 0 || j >= S.length) return;
      const L = S.slice(); [L[k], L[j]] = [L[j], L[k]];
      try { await savePlan(L); redraw(); } catch (e) { say("Didn't save. Check your connection."); }
    }));
    $("page").querySelectorAll("[data-ren]").forEach((b) => (b.onclick = async () => {
      const k = +b.dataset.ren, old = S[k], t = prompt("Rename this step:", old); if (t === null || !t.trim() || t.trim() === old) return;
      const L = S.slice(); L[k] = t.trim(); const p = { ...(it.stepPrompts || {}) }; if (p[old]) { p[t.trim()] = p[old]; delete p[old]; }
      try { await savePlan(L, p); redraw(); } catch (e) { say("Didn't save. Check your connection."); }
    }));
    $("page").querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
      const s = S[+b.dataset.rm]; if (!confirm(`Take "${s}" off this block?`)) return;
      try { await savePlan(S.filter((x) => x !== s)); redraw(); } catch (e) { say("Didn't save. Check your connection."); }
    }));
  }

  // Side by side: everyone who took data on this block today. Differences are highlighted.
  function compareHTML(S, logs, title) {
    if (!logs.length) return `<div class="card"><h2>${title}</h2><p class="muted">No one has taken data yet.</p></div>`;
    const c = (l, st) => { const m = markOf(l, st), p = promptOf(l, st); return m === "done" ? "＋" + (p ? " " + PSHORT[p] : "") : m === "skip" ? "－" + (p ? " " + PSHORT[p] : "") : "·"; };
    return `<div class="card"><h2>${title}</h2><div class="cmp-wrap"><table class="cmp"><tr><th></th>${logs.map((l) => `<th>${esc(l.who || l.byName || "")}</th>`).join("")}</tr>
      ${S.map((st) => { const vals = logs.map((l) => c(l, st)), diff = new Set(vals.filter((v) => v !== "·")).size > 1;
        return `<tr class="${diff ? "diff" : ""}"><td>${esc(st)}${targetOf(it, st) ? ` <b class="tp">${esc(PSHORT[targetOf(it, st)])}</b>` : ""}</td>${vals.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`; }).join("")}</table></div>
      ${logs.some((l) => l.note) ? logs.filter((l) => l.note).map((l) => `<p class="small"><b>${esc(l.who || l.byName)}:</b> ${esc(l.note)}</p>`).join("") : ""}
      <p class="hint">＋ did it, － didn't, then the prompt used (I, G, V, M, PP, FP). Rows in yellow mean people logged it differently.</p></div>`;
  }
  function drawLog() {
    const S = stepsOf(it, date), ro = mode === "ro";
    if (ro) {
      $("page").innerHTML = `<p class="hint ro-note">View only. This is what's been logged so far.</p>` + head + compareHTML(S, logsFor(it, date), "Data so far");
      $("blk-back").onclick = back; return;
    }
    const others = logsFor(it, date).filter((l) => l.by !== me.user.email);
    $("page").innerHTML = (dk < todayKey() ? `<p class="hint ro-note">Catching up: this data saves to ${esc(nice)}.</p>` : "") + head + `
    <div class="card">
      <h2>Steps</h2>
      ${S.length ? `<p class="hint">${ro ? "" : "Tap ＋ if they did it, － if they didn't. Then pick the prompt you used. The prompt to use is in bold."}</p>
        ${S.map((s, k) => { const m = markOf(log, s), pr = promptOf(log, s), tp = targetOf(it, s), cat = catOf(s);
          return `<div class="log-line"><div class="stp-t">${esc(s)}${tp ? ` <b class="tp">${esc(pName(tp))}</b>` : ""}${cat && cat !== s ? `<small class="stp-cat">${esc(cat)}</small>` : ""}</div>
          <div class="log-ctl"><button class="pm plus${m === "done" ? " on" : ""}" type="button" data-pm="${k}|done" ${ro ? "disabled" : ""}>＋</button><button class="pm minus${m === "skip" ? " on" : ""}" type="button" data-pm="${k}|skip" ${ro ? "disabled" : ""}>－</button>
          <select class="pr-pick${pr ? " set" : ""}" data-pr="${k}" aria-label="Prompt used for ${esc(s)}" ${ro ? "disabled" : ""}><option value="">Prompt used</option>${PROMPTS.map(([v, l]) => `<option value="${v}"${pr === v ? " selected" : ""}>${l}${v === tp ? " ★" : ""}</option>`).join("")}</select></div></div>`; }).join("")}`
        : `<p class="muted">No steps set for this block yet.</p>`}
    </div>
    <div class="card">
      <h2>Notes</h2>
      ${ro ? `<p>${log.note ? esc(log.note) : `<span class="muted">No notes yet.</span>`}</p>${log.who ? `<p class="muted small">From ${esc(log.who)}</p>` : ""}`
        : `<textarea id="blk-note" rows="5" placeholder="How it went, anything the supervisor should know">${esc(log.note || "")}</textarea>
      <button class="btn primary" id="blk-save" type="button" style="margin-top:12px">Save notes</button><div id="blk-msg" class="small" role="status"></div>`}
    </div>
    ${others.length ? compareHTML(S, [{ ...log, who: "You" }].concat(others), "Compare") : ""}`;
    $("blk-back").onclick = back;
    if (ro) return;
    const who = myName() || me.user.displayName || me.user.email;
    $("page").querySelectorAll("[data-pm]").forEach((b) => (b.onclick = async () => {
      const [k, v] = b.dataset.pm.split("|"), s = S[+k], prev = (log.marks || []).find((x) => x.t === s);
      const marks = (log.marks || []).filter((x) => x.t !== s), next = prev && prev.m === v ? "" : v;
      if (next || (prev && prev.p)) marks.push({ t: s, m: next, ...(prev && prev.p ? { p: prev.p } : {}) });
      try { await save({ marks, who }); drawLog(); } catch (e) { b.style.borderColor = "var(--error)"; }
    }));
    $("page").querySelectorAll("[data-pr]").forEach((sel) => (sel.onchange = async () => {
      const s = S[+sel.dataset.pr], prev = (log.marks || []).find((x) => x.t === s), marks = (log.marks || []).filter((x) => x.t !== s);
      marks.push({ t: s, m: (prev && prev.m) || "", ...(sel.value ? { p: sel.value } : {}) });
      try { await save({ marks, who }); drawLog(); } catch (e) { sel.style.borderColor = "var(--error)"; }
    }));
    $("blk-save").onclick = async () => {
      try { await save({ who, note: $("blk-note").value.trim() }); $("blk-msg").textContent = "Saved ✓"; $("blk-msg").className = "small ok"; }
      catch (e) { $("blk-msg").textContent = "Didn't save. Check your connection."; $("blk-msg").className = "small error"; }
    };
  }
  if (mode === "plan") drawPlan(); else drawLog();
}

// ---------------- Time off ----------------
// Requests live at clients/<client>/timeoff (staff) or clients/SUP/people/<tab>/timeoff (supervisors).
const toRange = (r) => { const a = niceDate(r.from), b = r.to && r.to !== r.from ? " – " + niceDate(r.to) : "";
  return a + b + (r.allDay === false && r.s ? ` · ${fmtHM(r.s)}–${fmtHM(r.e)}` : " · all day"); };
function offFor(list, who, date, it) {
  const dk = dateKey(date);
  return (list || []).find((r) => r.status === "approved" && dk >= r.from && dk <= (r.to || r.from) && isStaff({ name: r.who }, who) &&
    (r.allDay !== false || !it || !it.s || (mins(it.s) < mins(r.e) && mins(r.s) < (it.e === "24:00" ? 1440 : mins(it.e)))));
}
function timeOffFormHTML(extra = "") {
  const t = todayKey();
  return `<form id="to-form" class="edit-form"><h3>Request time off</h3>${extra}
    <div class="add-row"><label class="due-label">From <input id="to-from" type="date" value="${t}" required></label><label class="due-label">To <input id="to-to" type="date" value="${t}"></label></div>
    <label class="pick" style="margin-top:10px"><input type="checkbox" id="to-all" checked> All day</label>
    <div class="add-row" id="to-times" hidden><label class="due-label">From <input id="to-s" type="time" value="09:00"></label><label class="due-label">To <input id="to-e" type="time" value="13:00"></label></div>
    <label for="to-why">Reason (optional)</label><input id="to-why" placeholder="Appointment, vacation…">
    <div class="add-row"><button class="btn" type="button" id="to-cancel">Cancel</button><button class="btn primary" type="submit">Send request</button></div>
    <div id="to-msg" class="small error" role="status"></div></form>`;
}
function wireTimeOff(onSend, onCancel) {
  $("to-all").onchange = () => { $("to-times").hidden = $("to-all").checked; };
  $("to-cancel").onclick = onCancel;
  $("to-form").onsubmit = async (e) => {
    e.preventDefault();
    const from = $("to-from").value, to = $("to-to").value || from, allDay = $("to-all").checked;
    if (!from) return ($("to-msg").textContent = "Pick a date.");
    if (to < from) return ($("to-msg").textContent = "The end date is before the start date.");
    const r = { from, to, allDay, ...(allDay ? {} : { s: $("to-s").value, e: $("to-e").value }), reason: $("to-why").value.trim(), status: "pending", by: me.user.email, at: Date.now() };
    try { await onSend(r); } catch (err) { $("to-msg").textContent = "Didn't send. Check your connection."; }
  };
}
const toRow = (r, canDecide) => `<div class="block-row"><div class="block-main"><b>${esc(r.who)}</b> <span class="small">${esc(toRange(r))}</span>${r.reason ? `<div class="muted small">${esc(r.reason)}</div>` : ""}</div>
  ${r.status === "pending" ? (canDecide ? `<button class="btn small" type="button" data-toyes="${esc(r.id)}">Approve</button><button class="link del" type="button" data-tono="${esc(r.id)}">Deny</button>` : `<span class="who prog">Waiting</span>`)
    : r.status === "approved" ? `<span class="who staff">Approved</span>` : `<span class="who gap">Denied</span>`}</div>`;
async function loadTimeOff(path) { try { return (await getDocs(collection(db, ...path))).docs.map((d) => ({ id: d.id, ...d.data() })); } catch (e) { return []; } }

// ---------------- Direct staff: my shifts ----------------
let shDay = 0;
async function renderStaffHome() {
  const isStaffLogin = !!me.staffName && !me.admin;
  $("client").classList.remove("kitchen");
  show("client"); $("client-title").textContent = "My shifts"; $("back-home").hidden = isStaffLogin; $("page-tabs").innerHTML = "";
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + shDay);
  const nm = myName();
  const mine = (who) => { if (!who || who === "No one yet" || !nm) return false; if (isStaff({ name: nm }, who)) return true; return sched.staff.some((r) => isStaff(r, nm) && isStaff(r, who)); };
  const out = [], myOff = [], myClients = me.clients.filter((x) => x.id !== "SUP");
  try {
    for (const c of myClients) {
      await loadSchedule(c);
      (sched.timeoff || []).filter((r) => r.by === me.user.email && ((r.to || r.from) >= todayKey() || r.status === "pending") && !myOff.some((x) => x.id === r.id)).forEach((r) => myOff.push(r));
      blocksFor(d).filter((it) => mine(coverOf(it).who)).forEach((it) => {
        const st = stepsOf(it, d), lg = logFor(it, d);
        out.push({ c, plan: it._plan, i: it._i, it, n: st.length, done: st.filter((x) => markOf(lg, x)).length });
      });
    }
  } catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load your shifts. Check your connection.</p></div>`; return; }
  const dayBtns = Array.from({ length: 7 }, (_, k) => { const x = new Date(); x.setDate(x.getDate() - k);
    return `<button class="day" aria-pressed="${-k === shDay}" data-shd="${-k}">${k === 0 ? "Today" : k === 1 ? "Yesterday" : DAYS[x.getDay()].slice(0, 3)}</button>`; }).join("");
  $("page").innerHTML = `${isStaffLogin && me.kitchen ? `<a class="client-card mine-card" href="#/kitchen/plan"><span>🍳 Kitchen</span><span aria-hidden="true">›</span></a>` : ""}<div class="card"><h2>Hi ${esc(nm)}</h2><div class="days">${dayBtns}</div>
    <label class="due-label small">Earlier day <input type="date" id="sh-pick" value="${dateKey(d)}" max="${todayKey()}"></label>
    <p class="hint">${esc(d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }))}. Tap a shift to open its steps.</p>
    ${out.map((x, k) => `<button type="button" class="block-row tap-row" data-mine="${k}"><div class="block-time">${timeRange(x.it) || "Any time"}</div>
      <div class="block-main"><b>${esc(x.it.t)}</b><div class="muted small">${esc(shortLabel(x.c.label))}${x.n ? ` · ${x.done} of ${x.n} steps marked` : ""}</div></div>${x.n && x.done === x.n ? `<span class="who staff">Done ✓</span>` : ""}<span class="chev">›</span></button>`).join("") || `<p class="muted">No shifts this day.</p>`}
    </div>
    ${isStaffLogin ? "" : `<!--`}<div class="card" id="to-box"><h2>Time off</h2>${myOff.map((r) => toRow(r, false)).join("") || `<p class="muted small">No requests.</p>`}
      <button class="btn" id="to-open" type="button" style="margin-top:10px">Request time off</button></div>${isStaffLogin ? "" : `-->`}
    ${isStaffLogin ? `<button class="btn" id="sh-out" type="button">Sign out</button>` : ""}`;
  $("page").querySelectorAll("[data-shd]").forEach((b) => (b.onclick = () => { shDay = +b.dataset.shd; renderStaffHome(); }));
  $("sh-pick").onchange = (e) => { const v = e.target.value; if (!v || v > todayKey()) return; const [y, m, dd] = v.split("-").map(Number);
    const t0 = new Date(); t0.setHours(0, 0, 0, 0); shDay = Math.round((new Date(y, m - 1, dd) - t0) / 864e5); renderStaffHome(); };
  $("page").querySelectorAll("[data-mine]").forEach((b) => (b.onclick = async () => {
    const x = out[+b.dataset.mine]; await loadSchedule(x.c);
    blockScreen(x.c, (sched[x.plan] || [])[x.i] || x.it, d, () => renderStaffHome(), "log");
  }));
  if ($("sh-out")) $("sh-out").onclick = () => signOut(auth);
  if ($("to-open")) $("to-open").onclick = () => {
    $("to-box").innerHTML = timeOffFormHTML(myClients.length > 1 ? `<p class="small">This goes to the supervisor for each person you work with.</p>` : "");
    wireTimeOff(async (r) => {
      const id = "t" + Date.now().toString(36);
      for (const c of myClients) await setDoc(doc(db, "clients", c.id, "timeoff", id), { ...r, who: me.staffName });
      renderStaffHome();
    }, () => renderStaffHome());
  };
}

// ---------------- Page 2: Staffing ----------------
let staffDay = 0; // days from today
async function renderStaffing(client) {
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  try { await loadSchedule(client); } catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load staffing. Check your connection.</p></div>`; return; }
  await loadBoard().catch(() => null);
  drawStaffing(client);
}
function whoChip(it) {
  const c = coverOf(it);
  const cls = c.kind === "gap" ? "gap" : c.kind === "you" ? "you" : c.kind === "program" ? "prog" : "staff";
  const label = c.kind === "gap" ? (c.who === "No one yet" ? "Not covered" : `Not covered · ${esc(c.who)} covers`) : esc(c.who);
  return `<span class="who ${cls}">${label}</span>`;
}
function drawStaffing(client) {
  if (!sched.current.length && !sched.sdp.length) {
    $("page").innerHTML = `<div class="card"><p class="muted">No schedule yet. Add one on the Schedule page.</p></div>` + editBtn("ed-staff", "Edit staff");
    $("ed-staff").onclick = () => { edStaff = null; staffEditor(client); }; return;
  }
  const now = blocksNow();
  const day = new Date(); day.setDate(day.getDate() + staffDay);
  const blocks = blocksFor(day);
  const plan = planFor(day);
  const sw = sched.switchDate ? new Date(sched.switchDate + "T00:00") : null;
  const swNice = sw ? sw.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : "";
  const dayBtns = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i);
    return `<button class="day" aria-pressed="${i === staffDay}" data-day="${i}">${i === 0 ? "Today" : DAYS[d.getDay()].slice(0, 3)}</button>`; }).join("");
  $("page").innerHTML = `
    <div class="card now-card">
      <h2>On right now</h2>
      ${now.length ? now.map((it) => `<button type="button" class="now-row tap-row" data-mode="${isStaff({ name: myName() }, coverOf(it).who) ? "log" : "ro"}" data-blk="${esc(it._plan)}|${it._i}|${dateKey(new Date())}"><div><b>${esc(blockTitle(it, new Date()))}</b><div class="muted small">${timeRange(it)}</div></div>${whoChip(it)}<span class="chev">›</span></button>`).join("") : `<p class="muted">Nothing scheduled right now.</p>`}
    </div>
    <div class="card">
      <h2>Who's working</h2>
      <div class="days">${dayBtns}</div>
      <p class="hint">${DAYS[day.getDay()]}, ${day.toLocaleDateString(undefined, { month: "long", day: "numeric" })} · ${plan === "sdp" ? "SDP plan" : "Current schedule"}${sw ? (plan === "sdp" ? ` (since ${swNice})` : ` (SDP plan starts ${swNice})`) : ""}</p>
      ${whoList(blocks, client.id, day)}
    </div>
    <div id="staff-week-all"></div>`;
  const canDecide = me.admin || (supFor(client.id) && me.supTab === supFor(client.id).id);
  const tl = (sched.timeoff || []).filter((r) => r.status === "pending" || (r.to || r.from) >= todayKey()).sort((a, b) => (a.status === "pending" ? 0 : 1) - (b.status === "pending" ? 0 : 1) || (a.from < b.from ? -1 : 1));
  $("page").insertAdjacentHTML("beforeend", `<div class="card"><h2>Time off</h2>${tl.map((r) => toRow(r, canDecide)).join("") || `<p class="muted small">No requests.</p>`}</div>`);
  $("page").querySelectorAll("[data-toyes],[data-tono]").forEach((b) => (b.onclick = async () => {
    b.disabled = true; const id = b.dataset.toyes || b.dataset.tono;
    try { await updateDoc(doc(db, "clients", client.id, "timeoff", id), { status: b.dataset.toyes ? "approved" : "denied", decidedBy: me.user.email, decidedAt: Date.now() }); await loadSchedule(client); drawStaffing(client); } catch (e) { b.disabled = false; }
  }));
  $("page").insertAdjacentHTML("beforeend", editBtn("ed-staff", "Edit staff"));
  // Staff week: this client's staff, with their whole week across all three kids
  if (board) {
    const mine = boardPeople(board).filter((p) => p.kids.has(client.id));
    $("staff-week-all").outerHTML = boardCards(mine, "Staff week");
    wireBoard(() => drawStaffing(client), () => renderStaffing(client));
  } else $("staff-week-all").outerHTML = `<div class="card"><p class="muted">Couldn't load the staff week.</p></div>`;
  $("ed-staff").onclick = () => { edStaff = null; staffEditor(client); };
  $("page").querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => { staffDay = +b.dataset.day; drawStaffing(client); }));
  wireBlocks(client, () => drawStaffing(client));
  $("page").querySelectorAll("[data-swk]").forEach((b) => (b.onclick = () => { staffWk += +b.dataset.swk; drawStaffing(client); $("staff-week").scrollIntoView(); }));
  $("page").querySelectorAll("[data-shift]").forEach((b) => (b.onclick = () => { const [pl, i] = b.dataset.shift.split("|"); edPlan = pl; edItem = +i; edReturn = () => drawStaffing(client); scheduleEditor(client); window.scrollTo({ top: 0 }); }));
}

// ---------------- Page 3: Schedule ----------------
let schedWeek = 0, schedPlan = "auto", gridOpen = false, schedDay = null; // schedDay: 0 = Mon … 6 = Sun
// Little pictures for steps, like Daily Rhythm. Matched by words in the step's name.
const STEP_ICONS = [[/hand/i, "🧼"], [/breakfast|cook|meal/i, "🍳"], [/clean up|clean bath|bathroom/i, "🧽"], [/eat|lunch|dinner|snack/i, "🍽️"],
  [/shower|bath/i, "🚿"], [/teeth|brush/i, "🪥"], [/cloth|dress/i, "👕"], [/hygiene|deodorant|lotion/i, "🧴"], [/laundry/i, "🧺"],
  [/bedroom|bed/i, "🛏️"], [/budget|money/i, "💵"], [/bank/i, "🏦"], [/bill/i, "🧾"], [/menu|plan/i, "📋"], [/grocery|shop/i, "🛒"],
  [/medic|pill/i, "💊"], [/walk|exercise/i, "🚶"], [/read/i, "📚"], [/water|plant/i, "🪴"], [/dish/i, "🍽️"], [/trash/i, "🗑️"], [/phone|call/i, "📞"]];
const stepIcon = (t) => (STEP_ICONS.find(([re]) => re.test(t)) || [0, ""])[1];
function lenText(it) {
  if (!it.s || (it.s === "00:00" && it.e === "24:00")) return "All day";
  let m = (it.e === "24:00" ? 1440 : mins(it.e)) - mins(it.s); if (m <= 0) m += 1440;
  const h = Math.floor(m / 60), r = m % 60;
  return `${fmtHM(it.s)} · ${h ? h + "h" : ""}${h && r ? " " : ""}${r ? r + "m" : ""}`;
}
function weekStart(offset) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7); return d; }
function itemsOn(date) {
  if (schedPlan === "auto") return blocksFor(date);
  const list = sched[schedPlan] || [];
  return list.filter((it) => applies(it, date)).sort((a, b) => (a.s ? mins(a.s) : -1) - (b.s ? mins(b.s) : -1));
}
async function renderSchedule(client) {
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  try { await loadSchedule(client); } catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load the schedule. Check your connection.</p></div>`; return; }
  drawSchedule(client);
}
// Family colors, the same for all three kids:
// blue IHSS/overnight · green weekend respite · gray school/day program/internship ·
// teal after school, Edward's morning routine, evening skills · purple personal assistance ·
// red not scheduled or not covered · yellow no support needed
const CAL = {
  ihss: ["IHSS and overnight", "#cfe2ff", "#2b5ea8"],
  resp: ["Weekend respite", "#d4f0d8", "#2e7d3e"],
  prog: ["School, day program, internship", "#e3e3e3", "#555"],
  teal: ["After school, morning routine, evening skills", "#cdeef0", "#1f7a82"],
  pa: ["Personal assistance", "#eadcff", "#6a3fb5"],
  free: ["No support needed", "#fff1bf", "#7a5c00"],
  gap: ["Not scheduled or not covered", "#fde2df", "#b4372f"]
};
function calKind(it, clientId) {
  if (it.open) return "gap";
  const t = it.t || "", c = it.cover || "", both = t + " " + c;
  if (/respite/i.test(both)) return "resp";
  if (/\b(sleep|bedtime)\b/i.test(t)) return "ihss"; // the 8-hour sleep block shows blue
  if (/free time|asleep|own time|on (her|his) own|dinner and hygiene|^(family )?dinner$/i.test(t)) return "free";
  if (/after.?school|evening skills|\bILS\b|\bAST\b|ABA/i.test(both) || (clientId === "EdW" && /morning/i.test(t))) return "teal";
  if (/IHSS|overnight|weekend with/i.test(both)) return "ihss";
  if (/school|day program|internship|ethos|pawa|basketball/i.test(t)) return "prog";
  if (/personal assistance|\bPA\b/i.test(both)) return "pa";
  return c ? "pa" : "prog";
}
// Who's working: for each time, the service, the person and who they work through.
// Each row uses the same family colors as the Schedule, and any time nothing covers shows red.
function whoList(blocks, clientId, day = new Date()) {
  const pieces = blocks.filter((it) => it.s).map((it) => { const s = mins(it.s), e = it.e === "24:00" ? 1440 : mins(it.e); return [s, e > s ? e : 1440, it]; });
  const prev = new Date(day); prev.setDate(prev.getDate() - 1);
  blocksFor(prev).forEach((it) => { if (it.s && it.e !== "24:00" && mins(it.e) <= mins(it.s) && mins(it.e) > 0) pieces.push([0, mins(it.e), it, true]); });
  const gaps = []; let at = 0;
  pieces.slice().sort((a, b) => a[0] - b[0]).forEach(([s, e]) => { if (s > at) gaps.push([at, s]); at = Math.max(at, e); });
  if (at < 1440) gaps.push([at, 1440]);
  const hm = (m) => fmtHM(String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"));
  const used = new Set();
  const paint = (k) => { used.add(k); return `style="background:${CAL[k][1]};border-left:5px solid ${CAL[k][2]}"`; };
  const rows = pieces.filter(([, , it, carry]) => !carry).map(([s, e, it]) => {
    const k = calKind(it, clientId), cv = coverOf(it), c = it.cover || "";
    // Free time: yellow, no staff needed
    if (k === "free") return [s, `<div class="who-row" ${paint("free")}><div class="block-time">${timeRange(it) || "Any time"}</div>
      <div class="who-svc">No staff needed</div><div class="who-name"><span class="muted">${esc(it.t)}</span></div></div>`];
    let svc = cv.svc || "", who = cv.who;
    // Not covered yet: still say which service it is (like P.A.), in red
    if (cv.kind === "gap" && c) svc = c.includes("·") ? c.split("·")[0].trim() : c;
    if (/^IHSS/i.test(c)) { svc = "IHSS"; who = cv.kind === "you" ? "Adria" : (c.split("·")[1] || "").trim() || who; }
    else if (cv.kind === "program") { svc = it.t; who = ""; }
    else if (!svc) { if (/respite/i.test(c)) { svc = "Respite"; who = cv.kind === "gap" ? cv.who : (it.who || ""); } else svc = cv.kind === "you" ? "No service yet" : it.t; }
    if (cv.kind === "gap") who = cv.who === "No one yet" ? "Not covered" : cv.who + " covers";
    const off = cv.kind === "staff" && offFor(sched.timeoff, cv.who, day, it);
    if (off) return [s, `<div class="who-row is-gap" ${paint("gap")}><div class="block-time">${timeRange(it) || "Any time"}</div><div class="who-svc">${esc(SVC_SHORT(svc))}</div>
      <div class="who-name"><b>${esc(who)} is off</b><div class="small error">Needs someone to cover</div></div></div>`];
    const st = sched.staff.find((x) => who && (x.name === who || x.name.split(" ")[0] === who.split(" ")[0] || (x.name.match(/\((\w+)\)/) || [])[1] === who));
    let through = st && st.agencies && st.agencies.length ? "through " + st.agencies.join(", ") : "";
    // Not covered: show what the block is (like the pottery class) under "Not covered"
    if (cv.kind === "gap" && it.t && it.t.toLowerCase() !== String(svc).toLowerCase()) through = it.t;
    return [s, `<div class="who-row" ${paint(k)}><div class="block-time">${timeRange(it) || "Any time"}</div>
      <div class="who-svc">${esc(SVC_SHORT(svc))}</div>
      <div class="who-name">${who ? `<b>${esc(who)}</b>` : `<span class="muted">—</span>`}${through ? `<div class="muted small">${esc(through)}</div>` : ""}</div></div>`];
  });
  gaps.filter(([s, e]) => e - s >= 15).forEach(([s, e]) => rows.push([s, `<div class="who-row" ${paint("gap")}><div class="block-time">${hm(s)}–${hm(e)}</div>
    <div class="who-svc">Not scheduled</div><div class="who-name"><b>Not covered</b><div class="small error">Needs someone</div></div></div>`]));
  const legend = Object.keys(CAL).filter((k) => used.has(k)).map((k) => `<span class="cal-key"><i style="background:${CAL[k][1]};border-color:${CAL[k][2]}"></i>${CAL[k][0]}</span>`).join("");
  return rows.length ? rows.sort((a, b) => a[0] - b[0]).map((r) => r[1]).join("") + `<div class="legend">${legend}</div>` : `<p class="muted">No one scheduled.</p>`;
}
// One day, like the week view: each block says the service and who's working
const SVC_SHORT = (svc) => /personal assistance|^PA$/i.test(svc) ? "P.A." : /^ILS$/i.test(svc) ? "ILS" : svc;
function dayGridHTML(d, clientId) {
  const H = 34;
  const pieces = [];
  blocksFor(d).forEach((it) => { if (!it.s) return; const s = mins(it.s), e = it.e === "24:00" ? 1440 : mins(it.e); pieces.push([s, e > s ? e : 1440, it]); });
  const prev = new Date(d); prev.setDate(prev.getDate() - 1);
  blocksFor(prev).forEach((it) => { if (it.s && it.e !== "24:00" && mins(it.e) <= mins(it.s) && mins(it.e) > 0) pieces.push([0, mins(it.e), it]); });
  const gaps = []; let at = 0;
  pieces.slice().sort((a, b) => a[0] - b[0]).forEach(([s, e]) => { if (s > at) gaps.push([at, s]); at = Math.max(at, e); });
  if (at < 1440) gaps.push([at, 1440]);
  const used = new Set();
  const box = (s, e, k, top, sub) => { used.add(k);
    return `<div class="g-block d-block" style="top:${s / 60 * H}px;height:${Math.max(16, (e - s) / 60 * H - 2)}px;background:${CAL[k][1]};color:${CAL[k][2]}"><b>${esc(top)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}<em>${fmtHM(String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"))}–${fmtHM(String(Math.floor(e / 60) % 24).padStart(2, "0") + ":" + String(e % 60).padStart(2, "0"))}</em></div>`; };
  const bl = pieces.map(([s, e, it]) => {
    const k = calKind(it, clientId), cv = coverOf(it);
    let top;
    if (cv.kind === "gap") top = `${it.t} · ${cv.who === "No one yet" ? "not covered" : cv.who + " covers"}`;
    else if (cv.svc) top = `${SVC_SHORT(cv.svc)} · ${cv.who}`;
    else if (cv.kind === "program" || k === "free") top = it.t;
    else top = cv.who === it.t || it.t.includes(cv.who) ? it.t : `${it.t} · ${cv.who}`;
    return box(s, e, k, top, cv.svc || cv.kind === "gap" ? it.t : "");
  }).join("") + gaps.filter(([s, e]) => e - s >= 15).map(([s, e]) => box(s, e, "gap", "Not scheduled", "")).join("");
  const hours = Array.from({ length: 25 }, (_, h) => `<div class="g-line" style="top:${h * H}px"></div>${h < 24 ? `<div class="g-hr" style="top:${h * H}px">${(h % 12) || 12}${h < 12 ? "a" : "p"}</div>` : ""}`).join("");
  const legend = Object.keys(CAL).filter((k) => used.has(k)).map((k) => `<span class="cal-key"><i style="background:${CAL[k][1]};border-color:${CAL[k][2]}"></i>${CAL[k][0]}</span>`).join("");
  return `<div class="grid-wrap day-grid"><div class="g-hours"><div class="g-body" style="height:${24 * H}px">${hours}</div></div><div class="g-col"><div class="g-body" style="height:${24 * H}px">${bl}</div></div></div><div class="legend">${legend}</div>`;
}
function gridHTML(days, clientId) {
  const H = 22; // px per hour
  const hours = Array.from({ length: 25 }, (_, h) => `<div class="g-line" style="top:${h * H}px"></div>${h < 24 ? `<div class="g-hr" style="top:${h * H}px">${(h % 12) || 12}${h < 12 ? "a" : "p"}</div>` : ""}`).join("");
  const used = new Set();
  const cols = days.map((d) => {
    const pieces = [];
    itemsOn(d).forEach((it) => {
      if (!it.s) return;
      const s = mins(it.s), e = it.e === "24:00" ? 1440 : mins(it.e);
      pieces.push([s, e > s ? e : 1440, it]);
    });
    // overnight blocks from the day before that run past midnight
    const prev = new Date(d); prev.setDate(prev.getDate() - 1);
    itemsOn(prev).forEach((it) => { if (it.s && it.e !== "24:00" && mins(it.e) <= mins(it.s) && mins(it.e) > 0) pieces.push([0, mins(it.e), it]); });
    // red for any hour nothing covers
    const gaps = []; let at = 0;
    pieces.slice().sort((a, b) => a[0] - b[0]).forEach(([s, e]) => { if (s > at) gaps.push([at, s]); at = Math.max(at, e); });
    if (at < 1440) gaps.push([at, 1440]);
    const box = (s, e, k, title, who) => { used.add(k);
      return `<div class="g-block" style="top:${s / 60 * H}px;height:${Math.max(14, (e - s) / 60 * H - 2)}px;background:${CAL[k][1]};color:${CAL[k][2]}" title="${esc(title)}${who ? " · " + esc(who) : ""}"><b>${esc(title)}</b>${(e - s) >= 90 && who ? `<span>${esc(who)}</span>` : ""}</div>`; };
    const bl = pieces.map(([s, e, it]) => { const k = calKind(it, clientId), cv = coverOf(it);
      return box(s, e, k, it.t, k === "free" || k === "prog" && cv.kind === "program" ? "" : (k === "gap" && cv.who !== "No one yet" ? cv.who + " covers" : cv.who)); }).join("")
      + gaps.filter(([s, e]) => e - s >= 15).map(([s, e]) => box(s, e, "gap", "Not scheduled", "")).join("");
    return `<div class="g-col"><div class="g-head">${DAYS[d.getDay()].slice(0, 3)}<small>${d.getMonth() + 1}/${d.getDate()}</small></div><div class="g-body" style="height:${24 * H}px">${bl}</div></div>`;
  }).join("");
  const legend = Object.keys(CAL).filter((k) => used.has(k)).map((k) => `<span class="cal-key"><i style="background:${CAL[k][1]};border-color:${CAL[k][2]}"></i>${CAL[k][0]}</span>`).join("");
  return `<div class="grid-wrap"><div class="g-hours"><div class="g-head"></div><div class="g-body" style="height:${24 * H}px">${hours}</div></div>${cols}</div>
    <div class="legend">${legend}</div>`;
}
// One schedule block as a card, like a Daily Rhythm routine: time · length, title, a round icon per step,
// and on today: Due now / Done, steps colored by what staff marked, and a 0/9 count.
const nowClock = () => new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
setInterval(() => document.querySelectorAll("[data-usclock]").forEach((c) => (c.textContent = nowClock())), 30000);
function blockCard(it, d, isToday) {
  const logs = isToday ? logsFor(it, d) : [];
  const extra = logs.flatMap((l) => l.today || []);
  const st = stepsOf(it, d).concat(extra).filter((t, i, a) => a.indexOf(t) === i);
  const mark = (x) => { const ms = logs.map((l) => markOf(l, x)); return ms.includes("done") ? "done" : ms.includes("skip") ? "skip" : ""; };
  const nDone = st.filter((x) => mark(x)).length, all = st.length && nDone === st.length;
  let badge = "";
  if (isToday && all) badge = `<span class="badge good">Done</span>`;
  else if (isToday && it.s && !(it.s === "00:00" && it.e === "24:00")) {
    const nm = new Date().getHours() * 60 + new Date().getMinutes(), s0 = mins(it.s); let e0 = it.e === "24:00" ? 1440 : mins(it.e); if (e0 <= s0) e0 += 1440;
    if (nm >= s0 && nm < e0) badge = `<span class="badge">Due now</span>`;
  }
  const count = isToday && st.length ? `<span class="prog-count${all ? " all" : ""}">${all ? "✓" : nDone + "/" + st.length}</span>` : "";
  const ck = CAL[calKind(it, curClient)] || CAL.prog;
  return `<div role="button" tabindex="0" class="card blk-card tap-row${badge.includes("Due now") ? " is-now" : ""}" style="background:${ck[1]};border-color:${ck[1]};border-left:8px solid ${ck[2]};" title="${esc(ck[0])}" data-blk="${esc(it._plan)}|${it._i}|${dateKey(d)}">
    <div class="blk-top"><span class="muted small">${lenText(it)} ${badge}</span>${whoChip(it)}</div>
    <div class="blk-row"><div class="blk-title">${esc(blockTitle(it, d))}</div>${count}</div>
    ${st.length ? `<div class="step-dots">${st.map((x) => `<span class="step-dot${mark(x) === "done" ? " ok" : mark(x) === "skip" ? " skip" : ""}" title="${esc(x)}">${stepIcon(x) || esc(x.trim().charAt(0).toUpperCase())}</span>`).join("")}</div>` : ""}
  </div>`;
}
function drawSchedule(client) {
  const ws = weekStart(schedWeek);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(ws); d.setDate(d.getDate() + i); return d; });
  const fmt = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const sw = sched.switchDate ? new Date(sched.switchDate + "T00:00").toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }) : "";
  const planBtns = [["auto", "By date"], ["current", "Current"], ["sdp", "SDP plan"]].filter(([k]) => k !== "sdp" || sched.sdp.length)
    .map(([k, l]) => `<button class="day" aria-pressed="${schedPlan === k}" data-plan="${k}">${l}</button>`).join("");
  const today = dateKey(new Date());
  if (schedDay === null) schedDay = schedWeek === 0 ? (new Date().getDay() + 6) % 7 : 0;
  const di = schedDay, isToday = dateKey(days[di]) === today;
  // Weekend 1, 2, 3 … of the month on screen: weekend n is the nth Friday's weekend
  const fri = days[4], firstFri = new Date(fri.getFullYear(), fri.getMonth(), 1 + ((5 - new Date(fri.getFullYear(), fri.getMonth(), 1).getDay() + 7) % 7));
  const nWend = Math.floor((new Date(fri.getFullYear(), fri.getMonth() + 1, 0).getDate() - firstFri.getDate()) / 7) + 1;
  const curWend = Math.ceil(fri.getDate() / 7), onWend = di === 5 || di === 6;
  const wendRow = `<div class="days" role="group" aria-label="Weekends this month">${Array.from({ length: nWend }, (_, k) => `<button class="day" data-wend="${k}" aria-pressed="${onWend && curWend === k + 1}">Weekend ${k + 1}</button>`).join("")}</div>`;
  $("page").innerHTML = `
    <div class="card">
      <div class="week-nav"><button class="day" data-wk="-1" aria-label="Previous week">‹</button><h2>${fmt(days[0])} – ${fmt(days[6])}</h2><button class="day" data-wk="1" aria-label="Next week">›</button></div>
      <div class="days">${planBtns}</div>
      <p class="hint">${schedPlan === "auto" ? (sw ? `Current schedule until ${sw}, then the SDP plan.` : "Current schedule.") : schedPlan === "sdp" ? "Showing the SDP plan for every day." : "Showing the current schedule for every day."}</p>
      <div class="grid-box" id="grid-box"><button type="button" class="grid-toggle" id="grid-toggle" aria-expanded="${gridOpen}"><span>📅 Week view</span><span class="muted small">tap to ${gridOpen ? "close" : "open"}</span></button>${gridOpen ? gridHTML(days, client.id) + `<button type="button" class="btn" id="grid-close" style="margin-top:10px">Close week view</button>` : ""}</div>
    </div>
    <div class="day-head"><div><h2 class="big-day">${DAYS[days[di].getDay()]}</h2><div class="muted">${fmt(days[di])}${isToday ? "" : " · preview, data is taken on the day"}</div></div>${isToday ? `<div class="big-clock" data-usclock>${nowClock()}</div>` : ""}</div>
    <div class="days">${days.map((d, i) => `<button class="day${dateKey(d) === today ? " is-today-btn" : ""}" aria-pressed="${i === di}" data-dpick="${i}">${DAYS[d.getDay()].slice(0, 3)}${dateKey(d) === today ? " •" : ""}</button>`).join("")}</div>
    ${onWend ? wendRow : ""}
    ${itemsOn(days[di]).map((it) => blockCard(it, days[di], isToday)).join("") || `<div class="card blk-card" style="background:${CAL.gap[1]};border-color:${CAL.gap[1]};border-left:8px solid ${CAL.gap[2]};"><div class="blk-top"><span class="muted small">All day</span></div><div class="blk-row"><div class="blk-title">Not scheduled or not covered</div></div></div>`}
    ${itemsOn(days[di]).length ? "" : `<div class="legend"><span class="cal-key"><i style="background:${CAL.gap[1]};border-color:${CAL.gap[2]}"></i>${CAL.gap[0]}</span></div>`}
    <div class="legend">${[...new Set(itemsOn(days[di]).map((it) => calKind(it, client.id)))].map((k) => `<span class="cal-key"><i style="background:${CAL[k][1]};border-color:${CAL[k][2]}"></i>${CAL[k][0]}</span>`).join("")}</div>
    ${isToday ? `<p class="hint" style="text-align:center">Tap a block to see its steps. The icons turn green when staff mark a step done, and gray when skipped.</p>` : ""}`;
  const soon = upcoming.filter((u) => u.date >= dateKey(new Date())).slice(0, 6);
  if (soon.length) $("page").insertAdjacentHTML("afterbegin", `<div class="card"><h2>Coming up</h2>${soon.map((u) => `<div class="block-row"><div class="block-time">${esc(niceDate(u.date))}</div><div class="block-main">${esc(u.t)}</div></div>`).join("")}</div>`);
  $("page").insertAdjacentHTML("afterbegin", editBtn("ed-sched", "Edit schedule"));
  $("ed-sched").onclick = () => { edPlan = schedPlan === "auto" ? null : schedPlan; edItem = null; scheduleEditor(client); };
  $("page").querySelectorAll("[data-wk]").forEach((b) => (b.onclick = () => { schedWeek += +b.dataset.wk; schedDay = schedWeek === 0 ? null : 0; drawSchedule(client); }));
  $("page").querySelectorAll("[data-wend]").forEach((b) => (b.onclick = () => {
    const f = new Date(firstFri); f.setDate(f.getDate() + 7 * +b.dataset.wend);
    const mon = new Date(f); mon.setDate(f.getDate() - 4);
    schedWeek = Math.round((mon - weekStart(0)) / (7 * 864e5)); schedDay = 5; drawSchedule(client);
  }));
  $("page").querySelectorAll("[data-dpick]").forEach((b) => (b.onclick = () => { schedDay = +b.dataset.dpick; drawSchedule(client); }));
  $("page").querySelectorAll("[data-plan]").forEach((b) => (b.onclick = () => { schedPlan = b.dataset.plan; drawSchedule(client); }));
  wireBlocks(client, () => drawSchedule(client));
  $("grid-toggle").onclick = () => { gridOpen = !gridOpen; drawSchedule(client); };
  if ($("grid-close")) $("grid-close").onclick = () => { gridOpen = false; drawSchedule(client); window.scrollTo({ top: 0, behavior: "smooth" }); };
}

// ---------------- Page 4: Goals & progress ----------------
// Each goal: start date, a checkpoint every 3 months (target % + most help allowed), a report every 6 months.
// Staff log trials with ＋/－ and the prompt they used. A ＋ only counts when the prompt was at the allowed level or less.
// Met = 4 of the last 5 days with data at the target or higher. Then the next checkpoint starts.
const PROMPTS = [["ind", "Independent"], ["ges", "Gestural"], ["ver", "Verbal"], ["mod", "Model"], ["pp", "Partial physical"], ["fp", "Full physical"]];
const pIdx = (p) => Math.max(0, PROMPTS.findIndex((x) => x[0] === p));
const pName = (p) => (p ? (PROMPTS.find((x) => x[0] === p) || PROMPTS[0])[1] : "Not set yet");
const addMonths = (k, n) => { const [y, m, d] = k.split("-").map(Number); return dateKey(new Date(y, m - 1 + n, d)); };
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return dateKey(new Date(y, m - 1, d + n)); };
let goals = null, g2 = [], sessions = [], tapState = {}, goalOpen = {}, g2Edit = null, reportOpen = null;
const sortedSteps = (g) => (g.steps || []).slice().sort((a, b) => (a.by < b.by ? -1 : 1));
function curCheckpoint(g) { return sortedSteps(g).find((x) => !x.metAt) || null; } // first one not met yet
// The checkpoint that was being worked on on a given day
function cpAt(g, date) { return sortedSteps(g).find((x) => !x.metAt || x.metAt >= date) || null; }
// Baseline: the first month, any help counts as ＋. Adria sets the help level after.
const inBase = (g, k = todayKey()) => !!g.baseEnd && k < g.baseEnd;
const needsLevel = (g) => { if (g.draft) return false; const cp = curCheckpoint(g); return !inBase(g) && !!cp && !cp.prompt; };
// A draft is a goal Adria hasn't approved yet. Staff don't log on it. Approving starts the baseline month that day.
const approveGoal = (g) => { const start = todayKey(), baseEnd = addMonths(start, 1);
  return { ...g, draft: false, start, baseEnd, steps: (g.steps || []).map((x, i) => ({ ...x, by: addMonths(baseEnd, 3 * (i + 1)) })) }; };
// Starting drafts for Edward: one goal for each part of his week. Adria changes or approves them.
const DRAFTS = {
  EdW: [
    ["Mornings with Loren", "Makes his own lunch (like a sandwich or wrap) by following the steps", "Loren", "Each step = 1 trial"],
    ["Evenings with Jai", "Helps make dinner by doing the cooking step Jai gives him (wash, measure, stir, set the table)", "Jai", "Each step = 1 trial"],
    ["Basketball", "Says hi to a coach or teammate when he arrives, and bye when he leaves", "Basketball staff", "Each hello or goodbye = 1 trial"],
    ["Outings", "Pays for his own item: hands over the money or card, then waits for change or the receipt", "Whoever is with him", "Each purchase = 1 trial"],
    ["Job training", "Checks in a device: reads its label and plugs it into the matching charging spot", "Job coach", "Each device = 1 trial"]
  ].map(([area, t, who, note], i) => ({ id: "gd" + i + "e", draft: true, area, t, who, note, start: null, steps: [1, 2, 3, 4].map(() => ({ by: "", pct: 80, prompt: "" })) }))
};
// ＋ and total trials for a goal. A ＋ only counts if the help was at the allowed level or less
// (during baseline, or before the level is set, any help counts). strict = judge everything by checkpoint cp.
function tally(g, cp, o = {}) {
  const by = {};
  sessions.filter((s) => s.goal === g.id && (!o.from || s.date >= o.from) && (!o.to || s.date < o.to)).forEach((s) => (s.taps || []).forEach((t) => {
    const c = o.strict ? cp : o.byDate ? cpAt(g, s.date) : cp;
    const open = !c || !c.prompt || (!o.strict && g.baseEnd && s.date < g.baseEnd);
    const d = (by[s.date] = by[s.date] || { ok: 0, n: 0 });
    d.n++; if (t.r === "+" && (open || pIdx(t.p) <= pIdx(c.prompt))) d.ok++;
  }));
  return by;
}
function dayScores(g, cp, o) {
  const by = tally(g, cp, o);
  return Object.keys(by).sort().map((k) => ({ date: k, pct: Math.round(by[k].ok / by[k].n * 100), n: by[k].n, ok: by[k].ok }));
}
const pctOf = (days) => { const n = days.reduce((t, d) => t + d.n, 0); return n ? Math.round(days.reduce((t, d) => t + d.ok, 0) / n * 100) : null; };
function g2Stat(g) {
  const cp = curCheckpoint(g), base = inBase(g);
  // Only days after baseline, and after the last checkpoint was met, count toward the next one
  const lastMet = (g.steps || []).map((x) => x.metAt).filter(Boolean).sort().pop();
  const from = base ? null : [g.baseEnd, lastMet && addDays(lastMet, 1)].filter(Boolean).sort().pop();
  const days = dayScores(g, cp, { from }), last5 = days.slice(-5);
  const hit = last5.filter((d) => d.pct >= (cp ? cp.pct : 80)).length;
  const ready = !!cp && !!cp.prompt && !base;
  return { cp, days, last5, hit, base, needs: needsLevel(g), met: ready && last5.length >= 4 && hit >= 4 };
}
// Stuck = past baseline 30+ days, no checkpoint met in the last 30 days, and the % didn't go up
// (both 30-day stretches judged by today's help level).
function isStuck(g, end = todayKey()) {
  const cp = curCheckpoint(g); if (g.draft || !cp || !cp.prompt) return false;
  const since = g.baseEnd || g.start; if (!since || addDays(since, 30) > end) return false;
  const a = addDays(end, -30), b = addDays(end, -60);
  if ((g.steps || []).some((x) => x.metAt && x.metAt >= a && x.metAt < end)) return false;
  const now = pctOf(dayScores(g, cp, { from: a, to: end, strict: true }));
  const before = pctOf(dayScores(g, cp, { from: b > since ? b : since, to: a, strict: true }));
  if (now == null) return true; // no data at all in 30 days
  return before != null && now <= before;
}
// Who supervises each client, and their monthly data review (nth Friday of the month, 9–9:30am)
const REVIEWS = {
  EzW: { n: 1, tab: "dlipscomb", with: "Dee" },
  AW: { n: 2, tab: "ujourni", with: "Uriayah" },
  EdW: { n: 3, tab: "third", with: "" }
};
const supFor = (cid) => SUP_TABS.find((t) => t.supervises === cid);
// Add a to-do to a supervisor's list once (same id = never added twice, and a done one stays done)
async function addSupTodo(tabId, id, text) {
  try {
    const ref = doc(db, "clients", "SUP", "people", tabId, "todos", id);
    if ((await getDoc(ref)).exists()) return;
    await setDoc(ref, { text, status: "todo", due: todayKey(), doneAt: null, createdAt: serverTimestamp(), createdBy: "site" });
  } catch (e) {}
}
// Goals & progress (HOW / WHY): every task the supervisor put in a schedule block, with each day's ＋/－ and the prompt used.
// Met = 80% or better on 4 of the last 5 days, at the set prompt or less help (after a one-month baseline).
// When met, the supervisor is told to move down to the next prompt.
let goalsOpen = {};
async function renderGoals(client) {
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  let groups = [], logs = [];
  try {
    await loadSchedule(client);
    const [g, ss] = await Promise.all([getDoc(doc(db, "clients", client.id, "info", "goals")), getDocs(collection(db, "clients", client.id, "sessions"))]);
    groups = (g.exists() && g.data().groups) || [];
    logs = ss.docs.map((d) => d.data()).filter((x) => x.kind === "block");
  } catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load goals. Check your connection.</p></div>`; return; }
  const skills = groups.flatMap((g) => g.items || []);
  const tasksOfSkill = (x) => ((DEFAULT_TASKS[client.id + "|" + x.t] || []).concat(x.tasks || []));
  const catOf = (t) => { const x = skills.find((k) => k.t === t || tasksOfSkill(k).includes(t)); return x ? x.t : "Other"; };
  // tasks from the plan in use now
  const plan = planFor(new Date()), list = sched[plan].length ? sched[plan] : sched.current;
  const tasks = new Map();
  list.forEach((it) => (it.d || []).forEach((wd) => {
    const dd = new Date(); dd.setDate(dd.getDate() + ((wd - dd.getDay() + 7) % 7));
    (it.stepsByDay && it.stepsByDay[wd] || it.steps || DEFAULT_STEPS[client.id + "|" + it.t + "|" + wd] || DEFAULT_STEPS[client.id + "|" + it.t] || []).forEach((t) => {
      const x = tasks.get(t) || { t, target: "", where: new Set() };
      x.target = x.target || targetOf(it, t); x.where.add(it.t); tasks.set(t, x);
    });
  }));
  // each day's trials for each task
  // When more than one person took data on the same shift, count the scheduled person's data (the others are for comparing)
  const pick = {};
  logs.forEach((l) => { const k = l.date + "|" + l.block, it = list.find((x) => bKey(x) === l.block), cw = it ? coverOf(it).who : "";
    const isSched = cw && isStaff({ name: l.who || "" }, cw);
    if (!pick[k] || (isSched && !pick[k].s)) pick[k] = { l, s: isSched }; });
  logs = Object.values(pick).map((x) => x.l);
  const byTask = {};
  logs.forEach((l) => (l.marks || []).forEach((m) => { if (m.m !== "done" && m.m !== "skip") return;
    ((byTask[m.t] = byTask[m.t] || {})[l.date] = byTask[m.t][l.date] || []).push({ ok: m.m === "done", p: m.p || "" }); }));
  const P = (p) => PROMPTS.findIndex((x) => x[0] === p);
  const stat = (x) => {
    const days = Object.keys(byTask[x.t] || {}).sort();
    if (!days.length) return { days, state: "none" };
    const baseEnd = addDays(days[0], 30), today = todayKey();
    const score = (dk) => { const tr = byTask[x.t][dk]; const good = tr.filter((r) => r.ok && (!x.target || (r.p && P(r.p) <= P(x.target)))).length; return Math.round(good / tr.length * 100); };
    if (today < baseEnd) return { days, score, state: "base", baseEnd };
    const last5 = days.filter((dk) => dk >= baseEnd).slice(-5), pass = last5.filter((dk) => score(dk) >= 80).length;
    const met = last5.length === 5 && pass >= 4 && !!x.target;
    return { days, score, state: met ? (x.target === "ind" ? "mastered" : "met") : "going", pass, n: last5.length };
  };
  const all = [...tasks.values()].map((x) => ({ ...x, s: stat(x), cat: catOf(x.t) }));
  const ready = all.filter((x) => x.s.state === "met");
  // tell the supervisor (their to-do list) once per task and prompt
  const sup = supFor(client.id);
  if (sup) ready.forEach((x) => addSupTodo(sup.id, ("move-" + client.id + "-" + x.t + "-" + x.target).replace(/[^A-Za-z0-9-]/g, "").slice(0, 120),
    `${shortLabel(client.label)} · ${x.t}: met at ${pName(x.target)}. Move down to ${pName(PROMPTS[P(x.target) - 1][0])} (Goals & progress).`));
  const cell = (x, dk) => { const tr = byTask[x.t][dk], sc = x.s.score(dk), [, mo, da] = dk.split("-").map(Number);
    const used = [...new Set(tr.map((r) => PSHORT[r.p] || "?"))].join(",");
    return `<div class="dcell${sc >= 80 ? " good" : ""}"><small>${mo}/${da}</small><b>${tr.filter((r) => r.ok).length}/${tr.length}</b><span>${esc(used)}</span></div>`; };
  const card = (x) => {
    const s = x.s, open = goalsOpen[x.t];
    const status = s.state === "none" ? `<span class="muted small">No data yet</span>`
      : s.state === "base" ? `<span class="small">Baseline until ${esc(niceDate(s.baseEnd))}</span>`
      : s.state === "mastered" ? `<span class="small ok"><b>★ Mastered, no prompts needed</b></span>`
      : s.state === "met" ? `<span class="small ok"><b>Met ✓</b></span>`
      : `<span class="small">${s.pass} of last ${s.n} days at 80%+</span>`;
    return `<div class="goal-row"><button type="button" class="goal-head" data-gopen="${esc(x.t)}"><span><b>${esc(x.t)}</b><small class="stp-cat">${esc([...x.where].join(", "))} · Prompt: <b>${esc(x.target ? pName(x.target) : "not set")}</b></small></span>${status}</button>
      ${open && s.days.length ? `<div class="dcells">${s.days.slice(-14).map((dk) => cell(x, dk)).join("")}</div><p class="hint">Each day: ＋ out of tries, and the prompts used (I independent, G gestural, V verbal, M model, PP partial physical, FP full physical). Green = 80%+ at the set prompt or less.</p>` : ""}</div>`;
  };
  const cats = [...new Set(all.map((x) => x.cat))].sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b));
  $("page").innerHTML = `
    ${ready.length ? `<div class="card now-card"><h2>Ready to move down a prompt</h2>${ready.map((x) => { const nx = PROMPTS[P(x.target) - 1];
      return `<div class="skill-row"><span><b>${esc(x.t)}</b><small class="stp-cat">Met at ${esc(pName(x.target))}</small></span><button class="btn small" type="button" data-move="${esc(x.t)}" data-to="${nx[0]}">Move to ${esc(nx[1])}</button></div>`; }).join("")}</div>` : ""}
    ${all.length ? cats.map((c) => `<div class="card"><h2>${esc(c)}</h2>${all.filter((x) => x.cat === c).map(card).join("")}</div>`).join("")
      : `<div class="card"><p class="muted">No tasks yet. Open a block on the Schedule and add tasks from the skill list. They'll show up here.</p></div>`}
    <p class="hint">Met = 80% or better on 4 of the last 5 days, at the set prompt or less help. The first month is the baseline.</p>`;
  $("page").querySelectorAll("[data-gopen]").forEach((b) => (b.onclick = () => { goalsOpen[b.dataset.gopen] = !goalsOpen[b.dataset.gopen]; renderGoals(client); }));
  $("page").querySelectorAll("[data-move]").forEach((b) => (b.onclick = async () => {
    const t = b.dataset.move, to = b.dataset.to; b.disabled = true;
    try {
      for (const pl of ["current", "sdp"]) {
        const ref = doc(db, "clients", client.id, "schedule", pl), snap = await getDoc(ref); if (!snap.exists()) continue;
        const items = (snap.data().items || []).map((it) => { const has = (it.steps || []).includes(t) || Object.values(it.stepsByDay || {}).some((l) => l.includes(t)) || (it.stepPrompts && it.stepPrompts[t]);
          return has ? { ...it, stepPrompts: { ...(it.stepPrompts || {}), [t]: to } } : it; });
        await setDoc(ref, { items }, { merge: true });
      }
      renderGoals(client);
    } catch (e) { b.disabled = false; alert("Didn't save. Check your connection."); }
  }));
}
// When a checkpoint is met, mark it (with the date) so the next one starts
async function checkMet(client) {
  const newlyMet = [];
  g2 = g2.map((g) => { const s = g2Stat(g); if (!s.met) return g;
    newlyMet.push({ g, cp: s.cp });
    return { ...g, steps: g.steps.map((x) => (x === s.cp ? { ...x, metAt: todayKey() } : x)) }; });
  if (!newlyMet.length) return;
  try { await setDoc(doc(db, "clients", client.id, "info", "goals2"), { goals: g2 }, { merge: true }); } catch (e) { return; }
  // Tell the supervisor right away, so staff fade the help now (not at the monthly review)
  const sup = supFor(client.id); if (!sup) return;
  for (const { g, cp } of newlyMet) {
    const next = sortedSteps(g).find((x) => x.by > cp.by);
    const text = next
      ? `${client.id} · ${g.t}: Met. Tell staff to fade to the next prompt level${next.prompt ? ` (${pName(next.prompt).toLowerCase()} or less)` : ""}.`
      : `${client.id} · ${g.t}: Met the last checkpoint. Time to write a new goal.`;
    await addSupTodo(sup.id, `met-${client.id}-${g.id}-${cp.by}`, text);
  }
}
// Her name is Jai, not Jay (Adria, Dec 21, 2026). Runs once: changes schedules, staff lists, goals and services, time off,
// shift data and her login together, so her shifts stay matched to her. Email addresses and to-dos are left alone.
const toJai = (v) => typeof v === "string" ? v.replace(/\bJay\b(?![\w.+-]*@[A-Za-z][\w-]*\.)/g, "Jai")
  : Array.isArray(v) ? v.map(toJai)
  : v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toJai(x)])) : v;
async function renameJai() {
  const flag = doc(db, "clients", "SUP"), f = await getDoc(flag);
  if (!f.exists() || f.data().jaiDone) return;
  const paths = [["access"], ["clients", "SUP", "people"]];
  KID_IDS.forEach((id) => ["schedule", "staff", "info", "timeoff", "sessions"].forEach((sub) => paths.push(["clients", id, sub])));
  const has = (d) => JSON.stringify(toJai(d)) !== JSON.stringify(d);
  const refs = (await Promise.all(paths.map((p) => getDocs(collection(db, ...p))))).flatMap((sn) => sn.docs.filter((d) => has(d.data())).map((d) => d.ref));
  await runTransaction(db, async (tx) => {
    const now = await Promise.all(refs.map((ref) => tx.get(ref)));
    now.forEach((d) => { if (d.exists() && has(d.data())) tx.set(d.ref, toJai(d.data())); });
    tx.set(flag, { jaiDone: true }, { merge: true });
  });
  if (!refs.length) return;
  if (!location.hash || location.hash === "#/") await drawAccess(); else route();
  const m = $("access-msg"); m.textContent = "Jay is now Jai across the site."; m.className = "small ok";
}
// Adria only, when she signs in: baseline reminders and the monthly review blocks
async function adminSweep() {
  await renameJai().catch((e) => { const m = $("access-msg"); m.textContent = `Couldn't change Jay to Jai${e && e.code ? ` (${e.code})` : ""}. Tell Claude what this says.`; m.className = "small error"; });
  for (const c of me.clients) {
    if (c.id === "SUP") continue;
    try {
      const s = await getDoc(doc(db, "clients", c.id, "info", "goals2"));
      for (const g of (s.exists() && s.data().goals) || []) if (needsLevel(g))
        await addSupTodo("third", `base-${c.id}-${g.id}`, `${c.id} · ${g.t}: Baseline month is done. Set the prompt level.`);
    } catch (e) {}
  }
  // Starting drafts (added once; if Adria deletes them they stay gone)
  for (const [cid, list] of Object.entries(DRAFTS)) {
    try {
      const ref = doc(db, "clients", cid, "info", "goals2"), sd = await getDoc(ref);
      if (sd.exists() && sd.data().draftsAdded) continue;
      const cur = (sd.exists() && sd.data().goals) || [];
      await setDoc(ref, { goals: cur.concat(list.filter((d) => !cur.some((g) => g.id === d.id))), draftsAdded: true }, { merge: true });
    } catch (e) {}
  }
  for (const [cid, r] of Object.entries(REVIEWS)) {
    try {
      const ref = doc(db, "clients", "SUP", "people", r.tab), sd = await getDoc(ref);
      if (sd.exists() && sd.data().reviewAdded) continue;
      const block = { d: [5], w: [r.n], s: "09:00", e: "09:30", t: `Monthly data review (${cid})`, sb: r.with ? "With Adria" : "On her own", review: true };
      await setDoc(ref, { schedule: ((sd.exists() && sd.data().schedule) || []).concat([block]), reviewAdded: true }, { merge: true });
    } catch (e) {}
  }
}
function reportsDue() {
  const t = todayKey(), soon = addMonths(t, 1), out = [];
  g2.forEach((g) => { if (!g.start) return; for (let m = 6; m <= 36; m += 6) { const due = addMonths(g.start, m); if (due >= addMonths(t, -1) && due <= soon) { out.push(due); break; } } });
  return [...new Set(out)].sort();
}
function drawGoals(client) {
  const P = $("page"), work = (goals && goals.work) || {};
  const due = reportsDue();
  P.innerHTML = `
    ${goals && goals.focus ? `<div class="card focus-card"><h2>Focus</h2><p>${esc(goals.focus)}</p>${work.goal ? `<h3>Work goal</h3><p>${esc(work.goal)}</p>` : ""}</div>` : ""}
    ${due.length ? `<div class="card notice"><b>📋 Progress report due ${esc(niceDate(due[0]))}</b><p class="small">The report pulls together each goal's start, where it is now, and the checkpoints met.</p><button class="btn primary" id="mk-report" type="button">Make the report</button></div>` : ""}
    ${g2.length ? "" : `<div class="card"><p class="muted">No goals yet. Tap "Add a goal" below to pick one from the skill list.</p></div>`}
    ${g2.map((g) => goalCard(g)).join("")}
    <div class="row-btns">${editBtn("g2-add", "Add a goal")}${editBtn("ed-goals", "Edit focus and skill list")}${g2.length && REVIEWS[client.id] ? `<button class="btn" id="mk-review" type="button">📊 Monthly review</button>` : ""}${g2.length ? `<button class="btn" id="mk-report2" type="button">📋 Progress report</button>` : ""}</div>`;
  if ($("mk-review")) $("mk-review").onclick = () => { reviewStep = 0; showReview(client); };
  P.querySelectorAll("[data-approve]").forEach((b) => (b.onclick = async () => {
    const g = g2.find((x) => x.id === b.dataset.approve);
    if (!confirm(`Approve "${g.t}"? The baseline month starts today.`)) return;
    const next = g2.map((x) => (x.id === g.id ? approveGoal(x) : x));
    try { await setDoc(doc(db, "clients", client.id, "info", "goals2"), { goals: next }, { merge: true }); g2 = next; drawGoals(client); }
    catch (e) { alert("Didn't save. Check your connection and try again."); }
  }));
  P.querySelectorAll("[data-setlevel]").forEach((b) => (b.onclick = () => { g2Edit = { i: g2.findIndex((g) => g.id === b.dataset.setlevel) }; goal2Editor(client); }));
  $("ed-goals").onclick = () => goalsEditor(client);
  $("g2-add").onclick = () => { g2Edit = { i: -1 }; goal2Editor(client); };
  [$("mk-report"), $("mk-report2")].forEach((b) => b && (b.onclick = () => showReport(client)));
  P.querySelectorAll("[data-gopen]").forEach((el) => (el.ontoggle = () => (goalOpen[el.dataset.gopen] = el.open)));
  P.querySelectorAll("[data-gedit]").forEach((b) => (b.onclick = () => { g2Edit = { i: g2.findIndex((g) => g.id === b.dataset.gedit) }; goal2Editor(client); }));
  P.querySelectorAll("[data-prompt]").forEach((sel) => (sel.onchange = () => { const s = tapState[sel.dataset.prompt] = tapState[sel.dataset.prompt] || { taps: [], p: "ind" }; s.p = sel.value; }));
  P.querySelectorAll("[data-tap]").forEach((b) => (b.onclick = () => {
    const [gid, r] = b.dataset.tap.split("|"); const s = tapState[gid] = tapState[gid] || { taps: [], p: "ind" };
    if (r === "undo") s.taps.pop(); else s.taps.push({ r, p: s.p });
    drawGoals(client);
  }));
  P.querySelectorAll("[data-gsave]").forEach((b) => (b.onclick = async () => {
    const gid = b.dataset.gsave, s = tapState[gid]; if (!s || !s.taps.length) return;
    b.disabled = true;
    try {
      await setDoc(doc(db, "clients", client.id, "sessions", "s" + Date.now().toString(36)), { goal: gid, date: todayKey(), taps: s.taps, by: me.user.email, byName: me.user.displayName || me.user.email, at: Date.now() });
      tapState[gid] = { taps: [], p: s.p };
    } catch (e) { b.disabled = false; alert("Didn't save. Check your connection and try again."); }
  }));
}
function goalCard(g) {
  if (g.draft) return `<div class="card goal2 draft-card">
    <div class="svc-top"><h2 style="font-size:1.05rem">${esc(g.t)}</h2><span class="who prog">Draft</span></div>
    <p class="small" style="margin:0 0 4px">${g.area ? `<b>${esc(g.area)}</b> · ` : ""}${g.who ? "Who: " + esc(g.who) : ""}${g.note ? " · " + esc(g.note) : ""}</p>
    <p class="small muted" style="margin:0 0 8px">Draft for Adria to look over. Staff don't log on it yet. Approving starts the baseline month that day.</p>
    ${me.admin ? `<div class="add-row"><button class="btn small" data-gedit="${esc(g.id)}" type="button">Change</button><button class="btn primary small" data-approve="${esc(g.id)}" type="button">Approve and start baseline</button></div>` : ""}
  </div>`;
  const s = g2Stat(g), cp = s.cp, st = tapState[g.id] || { taps: [], p: "ind" };
  const plus = st.taps.filter((t) => t.r === "+").length, n = st.taps.length;
  const doneAll = !cp;
  const met = (g.steps || []).filter((x) => x.metAt).length;
  const stuck = !s.base && isStuck(g);
  const badge = doneAll ? `<span class="who staff">★ All met</span>` : s.base ? `<span class="who prog">Baseline</span>` : s.needs ? `<span class="who gap">Needs prompt level</span>` : stuck ? `<span class="who gap">Stuck</span>` : `<span class="who you">${s.hit} of 4 days</span>`;
  let line;
  if (!cp) line = `<p class="small muted">Every checkpoint is met. Time to set a new goal.</p>`;
  else if (s.base) line = `<p class="small" style="margin:0 0 8px"><b>Baseline month, until ${esc(niceDate(g.baseEnd))}:</b> any help counts as ＋. Still pick the help you gave, so we can see where things stand.</p>`;
  else if (s.needs) {
    const bd = dayScores(g, null, { to: g.baseEnd }), used = {};
    sessions.filter((x) => x.goal === g.id && x.date < g.baseEnd).forEach((x) => (x.taps || []).forEach((t) => (used[t.p] = (used[t.p] || 0) + 1)));
    const top = Object.entries(used).sort((a, b) => b[1] - a[1])[0];
    line = `<div class="notice small"><b>Baseline done.</b> ${pctOf(bd) == null ? "No data was logged." : `Baseline: ${pctOf(bd)}% over ${bd.length} days${top ? `, most often with ${esc(pName(top[0]).toLowerCase())} help` : ""}.`} ${me.admin ? `Set the prompt level for each checkpoint.<br><button class="btn primary small" data-setlevel="${esc(g.id)}" type="button" style="margin-top:8px">Set the prompt level</button>` : "Waiting for Adria to set the prompt level. Keep logging."}</div>`;
  } else line = `<p class="small" style="margin:0 0 8px"><b>Checkpoint ${met + 1} of ${(g.steps || []).length}:</b> ${cp.pct}% by ${esc(niceDate(cp.by))}, with ${esc(pName(cp.prompt).toLowerCase())} help or less</p>`;
  return `<div class="card goal2">
    <div class="svc-top"><h2 style="font-size:1.05rem">${esc(g.t)}</h2>${badge}</div>
    ${line}
    <div class="day-chips">${s.last5.map((d) => `<span class="chip ${s.base || (cp && d.pct >= cp.pct) ? "good" : "low"}" title="${d.n} trials">${esc(d.date.slice(5).replace("-", "/"))} · ${d.pct}%</span>`).join("") || `<span class="muted small">No data yet</span>`}</div>
    ${cp ? `<div class="tapper">
      <label class="small">Help given <select data-prompt="${esc(g.id)}">${PROMPTS.map(([k, l]) => `<option value="${k}" ${st.p === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <div class="tap-row"><button class="tap plus" data-tap="${esc(g.id)}|+" aria-label="Correct">＋</button><button class="tap minus" data-tap="${esc(g.id)}|-" aria-label="Incorrect">－</button>
      <div class="tap-sum"><b>${plus} / ${n}</b>${n ? `<span class="small muted">${Math.round(plus / n * 100)}%</span>` : `<span class="small muted">tap per trial</span>`}</div></div>
      ${n ? `<div class="tap-row"><button class="link" data-tap="${esc(g.id)}|undo">Undo last</button><button class="btn primary small" data-gsave="${esc(g.id)}">Save ${n} trial${n > 1 ? "s" : ""}</button></div>` : ""}
    </div>` : ""}
    <details data-gopen="${esc(g.id)}" ${goalOpen[g.id] ? "open" : ""}><summary class="small link">More about this goal</summary>
      ${g.area ? `<p class="small"><b>Skill area:</b> ${esc(g.area)}</p>` : ""}${g.who ? `<p class="small"><b>Who works on it:</b> ${esc(g.who)}</p>` : ""}
      <p class="small"><b>Started:</b> ${g.start ? esc(niceDate(g.start)) : "—"}${g.baseEnd ? ` · baseline until ${esc(niceDate(g.baseEnd))}` : ""}${g.start ? ` · reports due ${esc(niceDate(addMonths(g.start, 6)))} and ${esc(niceDate(addMonths(g.start, 12)))}` : ""}</p>
      <ul class="tasks">${(g.steps || []).map((x) => `<li><b>${esc(niceDate(x.by))}</b> · ${x.pct}% · ${x.prompt ? esc(pName(x.prompt)) + " or less" : "prompt level not set yet"}${x.metAt ? ` · <span class="ok">★ met ${esc(niceDate(x.metAt))}</span>` : ""}</li>`).join("")}</ul>
      <button class="link" data-gedit="${esc(g.id)}">Change this goal</button>
    </details>
  </div>`;
}

// ---------- Add or change a goal ----------
function goal2Editor(client) {
  stopLive();
  const skills = ((goals && goals.groups) || []).flatMap((gr) => gr.items.map((it) => ({ ...it, area: gr.g })));
  const isNew = g2Edit.i < 0, g = isNew ? null : g2[g2Edit.i];
  const start = (g && g.start) || todayKey();
  const hasBase = g ? !!g.baseEnd || !!g.draft : true, baseEnd = g && g.baseEnd ? g.baseEnd : addMonths(start, 1);
  const DEF_P = ["mod", "ver", "ges", "ind"];
  // New goals start with a baseline month; checkpoints count from the end of it, prompt level set after
  const steps = g ? g.steps : [3, 6, 9, 12].map((m) => ({ by: addMonths(baseEnd, m), pct: 80, prompt: "" }));
  const pOpts = (sel) => `<option value="" ${!sel ? "selected" : ""}>Not set yet</option>` + PROMPTS.map(([k, l]) => `<option value="${k}" ${sel === k ? "selected" : ""}>${l}</option>`).join("");
  $("page").innerHTML = backBar(isNew ? "Add a goal" : "Change this goal") + `<form id="g2-form" class="card">
    ${isNew && skills.length ? `<label for="g2-skill">Pick from the skill list</label><select id="g2-skill"><option value="">Choose a skill…</option>${skills.map((s) => `<option value="${esc(s.id)}">${esc(s.area)} · ${esc(s.t)}</option>`).join("")}</select>` : ""}
    <label for="g2-t">The goal, in plain words</label><textarea id="g2-t" rows="2" required placeholder="Makes a grocery list from his menu, on his own">${esc(g ? g.t : "")}</textarea>
    <label for="g2-who">Who works on it (optional)</label><input id="g2-who" value="${esc(g ? g.who || "" : "")}" placeholder="ILS staff, Jai">
    <label for="g2-start">Start date</label><input id="g2-start" type="date" value="${esc(start)}">
    <label class="pick" style="margin-top:12px"><input type="checkbox" id="g2-base" ${hasBase ? "checked" : ""}> Baseline month first (any help counts as ＋)</label>
    <div id="g2-base-row" ${hasBase ? "" : "hidden"}><label for="g2-baseend">Baseline ends</label><input id="g2-baseend" type="date" value="${esc(baseEnd)}"></div>
    <h3 style="margin:16px 0 4px">Checkpoints (every 3 months)</h3>
    <p class="hint">Each one: the % to reach, and the most help allowed. Leave the help at "Not set yet" until baseline is done. A good plan steps the help down over the year.</p>
    ${steps.map((x, i) => `<div class="cp-row"><b>${i + 1}</b><input type="date" data-cpby="${i}" value="${esc(x.by)}" aria-label="Checkpoint ${i + 1} date"><input type="number" min="1" max="100" data-cppct="${i}" value="${x.pct}" aria-label="Target %"><span class="small">%</span><select data-cpp="${i}" aria-label="Most help allowed">${pOpts(x.prompt)}</select>${x.metAt ? `<span class="small ok">★</span>` : ""}</div>`).join("")}
    <div class="add-row" style="margin-top:14px">${isNew ? "" : `<button class="btn" type="button" id="g2-del" style="color:var(--error)">Delete goal</button>`}<button class="btn primary" type="submit">Save</button></div>
    <div id="g2-msg" class="small error" role="status"></div></form>`;
  wireDone(() => { g2Edit = null; renderGoals(client); });
  if ($("g2-skill")) $("g2-skill").onchange = (e) => { const s = skills.find((x) => x.id === e.target.value); if (s && !val("g2-t")) $("g2-t").value = s.t; };
  // moving the start date (or turning baseline on/off) moves the checkpoints with it, for a new goal
  const moveDates = (fromStart) => {
    const b = $("g2-base").checked, st0 = $("g2-start").value || todayKey();
    if (fromStart) $("g2-baseend").value = addMonths(st0, 1);
    const from = b ? $("g2-baseend").value || addMonths(st0, 1) : st0;
    if (isNew) [3, 6, 9, 12].forEach((m, i) => { const el = document.querySelector(`[data-cpby="${i}"]`); if (el) el.value = addMonths(from, m); });
  };
  $("g2-start").onchange = () => moveDates(true);
  $("g2-baseend").onchange = () => moveDates(false);
  $("g2-base").onchange = () => {
    $("g2-base-row").hidden = !$("g2-base").checked; moveDates(false);
    // no baseline: start with the usual help levels; baseline: leave them for after
    if (isNew) DEF_P.forEach((p, i) => { const el = document.querySelector(`[data-cpp="${i}"]`); if (el) el.value = $("g2-base").checked ? "" : p; });
  };
  if ($("g2-del")) $("g2-del").onclick = async () => { if (!confirm("Delete this goal? Its data stays saved but won't show.")) return; g2 = g2.filter((_, j) => j !== g2Edit.i); await setDoc(doc(db, "clients", client.id, "info", "goals2"), { goals: g2 }); g2Edit = null; renderGoals(client); };
  $("g2-form").onsubmit = async (e) => {
    e.preventDefault();
    if (!val("g2-t")) return ($("g2-msg").textContent = "Write the goal first.");
    const sk = $("g2-skill") ? skills.find((x) => x.id === $("g2-skill").value) : null;
    const st2 = steps.map((x, i) => ({ ...x, by: document.querySelector(`[data-cpby="${i}"]`).value, pct: +document.querySelector(`[data-cppct="${i}"]`).value || 80, prompt: document.querySelector(`[data-cpp="${i}"]`).value }));
    const item = { ...(g || { id: newId("g") }), t: val("g2-t"), who: val("g2-who"), start: $("g2-start").value || todayKey(), steps: st2 };
    if ($("g2-base").checked) item.baseEnd = $("g2-baseend").value || addMonths(item.start, 1); else delete item.baseEnd;
    if (item.draft) { item.start = null; delete item.baseEnd; } // dates are set when Adria approves it
    if (sk) { item.skill = sk.id; item.area = sk.area; }
    const next = g2.slice(); if (isNew) next.push(item); else next[g2Edit.i] = item;
    try {
      await setDoc(doc(db, "clients", client.id, "info", "goals2"), { goals: next }); g2 = next; g2Edit = null;
      // prompt level is set now, so the "set the prompt level" reminder is done
      if (me.admin && item.baseEnd && !needsLevel(item)) updateDoc(doc(db, "clients", "SUP", "people", "third", "todos", `base-${client.id}-${item.id}`), { status: "done", doneAt: Date.now() }).catch(() => {});
      renderGoals(client);
    }
    catch (err) { $("g2-msg").textContent = "Didn't save. Check your connection."; }
  };
}

// ---------- Progress report (every 6 months) ----------
function showReport(client) {
  stopLive();
  const label = (me.clients.find((c) => c.id === client.id) || client).label;
  const rows = g2.map((g) => {
    const all = dayScores(g, null), first = all.slice(0, 5), last = all.slice(-5);
    const avg = (a) => (a.length ? Math.round(a.reduce((t, d) => t + d.pct, 0) / a.length) : null);
    const met = (g.steps || []).filter((x) => x.metAt), cp = curCheckpoint(g);
    return `<div class="report-goal"><h3>${esc(g.t)}</h3>
      <p><b>Started:</b> ${g.start ? esc(niceDate(g.start)) : "—"} · <b>Days with data:</b> ${all.length}</p>
      <p><b>At the start:</b> ${avg(first) == null ? "no data" : avg(first) + "% (first " + first.length + " days)"} · <b>Now:</b> ${avg(last) == null ? "no data" : avg(last) + "% (last " + last.length + " days)"}</p>
      <p><b>Checkpoints met:</b> ${met.length} of ${(g.steps || []).length}${met.length ? " (" + met.map((x) => x.pct + "% with " + pName(x.prompt).toLowerCase() + " help, met " + niceDate(x.metAt)).join("; ") + ")" : ""}</p>
      <p><b>Working on now:</b> ${cp ? cp.pct + "% by " + niceDate(cp.by) + ", with " + pName(cp.prompt).toLowerCase() + " help or less" : "all checkpoints met"}</p></div>`;
  }).join("");
  $("page").innerHTML = backBar("Progress report") + `<div class="card report"><h2>${esc(label)} · Progress report</h2><p class="muted">${esc(new Date().toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" }))}</p>${rows || "<p>No goals yet.</p>"}
    <p class="hint">To save or send it: tap Share in Safari, then Print or Save to Files.</p></div>`;
  wireDone(() => renderGoals(client));
}

// ---------- Monthly data review (30 min, nth Friday, 9–9:30am) ----------
// Covers the month since that supervisor's last review day. Stuck goals first.
let reviewStep = 0; // 0 = the next review, -1 = the one before, ...
function nthFri(y, m, n) { const d = new Date(y, m, 1); d.setDate(1 + ((5 - d.getDay() + 7) % 7) + 7 * (n - 1)); return d; }
function reviewPeriod(n, step) {
  const t = new Date(); t.setHours(0, 0, 0, 0);
  let y = t.getFullYear(), m = t.getMonth();
  if (nthFri(y, m, n) < t) m++; // this month's review already happened, so the next one is next month
  m += step;
  return { day: nthFri(y, m, n), from: dateKey(nthFri(y, m - 1, n)), to: dateKey(nthFri(y, m, n)) };
}
function reviewGoal(g, from, to) {
  const cp = curCheckpoint(g), stuck = isStuck(g, to < todayKey() ? to : todayKey());
  const days = dayScores(g, cp, { from, to, byDate: true });
  // trend: week by week through the month
  const weeks = [];
  for (let k = from; k < to; k = addDays(k, 7)) { const e = addDays(k, 7) < to ? addDays(k, 7) : to; const w = days.filter((d) => d.date >= k && d.date < e); weeks.push({ k, pct: pctOf(w), n: w.reduce((t, d) => t + d.n, 0) }); }
  const withData = weeks.filter((w) => w.pct != null);
  const first = withData[0], last = withData[withData.length - 1];
  const metHere = (g.steps || []).filter((x) => x.metAt && x.metAt >= from && x.metAt < to);
  // prompts: what staff used vs. what they should use (the level for that day)
  const used = {}, staff = {}; let total = 0, right = 0;
  const levels = new Set();
  sessions.filter((s) => s.goal === g.id && s.date >= from && s.date < to).forEach((s) => {
    const c = cpAt(g, s.date), open = inBase(g, s.date) || !c || !c.prompt;
    if (!open) levels.add(c.prompt);
    const who = s.byName || s.by || "Someone";
    staff[who] = staff[who] || { n: 0, right: 0 };
    (s.taps || []).forEach((t) => {
      const ok = open || pIdx(t.p) <= pIdx(c.prompt);
      used[t.p] = used[t.p] || { n: 0, over: 0 }; used[t.p].n++; if (!ok) used[t.p].over++;
      total++; if (ok) right++; staff[who].n++; if (ok) staff[who].right++;
    });
  });
  const allowed = cp && cp.prompt ? cp.prompt : null;
  const status = stuck ? ["gap", "Stuck"] : inBase(g, to) ? ["prog", "Baseline"] : needsLevel(g) ? ["gap", "Needs prompt level"] : metHere.length ? ["staff", "★ Met a checkpoint"] : first && last && last.pct > first.pct ? ["staff", "Going up"] : ["you", "Holding steady"];
  const fmt = (k) => { const [y, m, d] = k.split("-").map(Number); return `${m}/${d}`; };
  return { stuck, html: `<div class="card goal2${stuck ? " stuck-card" : ""}">
    <div class="svc-top"><h2 style="font-size:1.05rem">${esc(g.t)}</h2><span class="who ${status[0]}">${status[1]}</span></div>
    ${stuck ? `<p class="small error" style="margin:0 0 8px">No checkpoint met and no rise in the last 30 days. Talk about what to change.</p>` : ""}
    <h3 class="rv-h">Trend this month</h3>
    ${withData.length ? `<div class="wk-bars">${weeks.map((w) => `<div class="wk-bar"><b>${w.pct == null ? "–" : w.pct + "%"}</b><i style="height:${Math.round((w.pct || 0) * 0.7)}px"></i><span>${fmt(w.k)}</span></div>`).join("")}</div>
      <p class="small" style="margin:4px 0">${first === last ? `${first.pct}% the one week with data.` : `${first.pct}% → ${last.pct}% (${last.pct === first.pct ? "no change" : (last.pct > first.pct ? "up " : "down ") + Math.abs(last.pct - first.pct)})`} · ${days.length} days, ${total} trials${cp ? ` · target ${cp.pct}%` : ""}</p>`
      : `<p class="small muted">No data this month.</p>`}
    ${metHere.length ? `<p class="small ok">★ Met: ${metHere.map((x) => `${x.pct}% with ${esc(pName(x.prompt).toLowerCase())} help, on ${esc(niceDate(x.metAt))}`).join("; ")}</p>` : ""}
    <h3 class="rv-h">Prompts used</h3>
    <p class="small" style="margin:0 0 6px"><b>Should use:</b> ${inBase(g, to) ? "Baseline: any help is OK." : allowed ? `${esc(pName(allowed))} or less${levels.size > 1 ? ` (changed this month: ${[...levels].map((p) => esc(pName(p).toLowerCase())).join(" → ")})` : ""}` : "Not set yet."}</p>
    ${total ? PROMPTS.filter(([k]) => used[k]).map(([k, l]) => `<div class="p-row${used[k].over ? " over" : ""}"><span>${l}</span><div class="track"><i style="width:${Math.round(used[k].n / total * 100)}%"></i></div><span>${used[k].n}</span></div>`).join("")
      + (right < total ? `<p class="small" style="margin:6px 0 0"><b>${Math.round(right / total * 100)}%</b> of trials used the right help or less. Red = more help than allowed.</p>` : `<p class="small ok" style="margin:6px 0 0">Every trial used the right help or less. ✓</p>`)
      + (Object.keys(staff).length > 1 || right < total ? `<div class="small" style="margin-top:6px">${Object.entries(staff).map(([w, v]) => `<div><b>${esc(w)}</b>: ${v.n} trials · ${Math.round(v.right / v.n * 100)}% right help</div>`).join("")}</div>` : "")
      : `<p class="small muted">No trials logged.</p>`}
  </div>` };
}
function showReview(client) {
  stopLive();
  const r = REVIEWS[client.id], p = reviewPeriod(r.n, reviewStep);
  const toLast = addDays(p.to, -1);
  const items = g2.filter((g) => !g.draft).map((g) => reviewGoal(g, p.from, p.to)).sort((a, b) => b.stuck - a.stuck);
  const stuckN = items.filter((x) => x.stuck).length;
  const dayTxt = p.day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  $("page").innerHTML = backBar("Monthly review") + `<div class="card report">
      <div class="week-nav"><button class="day" data-rv="-1" aria-label="Earlier review">‹</button><h2>${esc(client.id)} · ${esc(p.day.toLocaleDateString(undefined, { month: "long", year: "numeric" }))}</h2><button class="day" data-rv="1" aria-label="Later review" ${reviewStep >= 0 ? "disabled" : ""}>›</button></div>
      <p class="small" style="margin:4px 0"><b>${esc(dayTxt)}, 9–9:30am</b> · ${r.with ? "with " + esc(r.with) : "on your own"}</p>
      <p class="small muted" style="margin:0">Covers ${esc(niceDate(p.from))} – ${esc(niceDate(toLast))}</p>
      ${stuckN ? `<div class="notice small" style="margin-bottom:0"><b>${stuckN} stuck goal${stuckN > 1 ? "s" : ""}</b>, listed first.</div>` : ""}
    </div>
    ${items.map((x) => x.html).join("") || `<div class="card"><p class="muted">No goals yet.</p></div>`}
    <p class="hint">To save or send it: tap Share in Safari, then Print or Save to Files.</p>`;
  wireDone(() => renderGoals(client));
  $("page").querySelectorAll("[data-rv]").forEach((b) => (b.onclick = () => { reviewStep = Math.min(0, reviewStep + +b.dataset.rv); showReview(client); }));
}

// ---------------- Page 5: Services ----------------
async function renderServices(client) {
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  let list = {};
  try { const s = await getDoc(doc(db, "clients", client.id, "info", "services")); list = s.exists() ? s.data().list || {} : {}; }
  catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load services. Check your connection.</p></div>`; return; }
  // Group blocks that share the same service (like Respite and Overnight respite)
  const groups = new Map();
  Object.entries(list).forEach(([block, s]) => {
    if (!s.service) return;
    const key = s.service + "|" + (s.vendor || "") + "|" + (s.through && s.through.name || "");
    if (!groups.has(key)) groups.set(key, { ...s, blocks: [] });
    groups.get(key).blocks.push(block);
  });
  const who = (o) => o && typeof o === "object" ? `<div><b>${esc(o.name)}</b></div>${o.sub ? `<div class="muted small">${linkify(o.sub)}</div>` : ""}` : "";
  const cards = [...groups.values()].sort((a, b) => a.service.localeCompare(b.service)).map((s) => {
    const authorized = s.auth && !/^Not authorized/i.test(s.auth);
    const people = (s.staff || []).map((x) => x.n === "Adria" ? "Adria" : x.n).join(", ");
    return `<div class="card svc-card">
      <div class="svc-top"><h2>${esc(s.service)}</h2><span class="who ${authorized ? "staff" : "gap"}">${authorized ? "Authorized" : "Not yet"}</span></div>
      <div class="svc-grid">
        <div class="lab">Hours</div><div>${esc(s.auth || "—")}</div>
        ${s.by ? `<div class="lab">Paid by</div><div>${who(s.by)}</div>` : ""}
        <div class="lab">Through</div><div>${s.through && typeof s.through === "object" ? who(s.through) : s.through === "none" ? "No agency" : "Not chosen yet"}</div>
        ${s.vendor ? `<div class="lab">Vendor #</div><div>${esc(s.vendor)}</div>` : ""}
        ${people ? `<div class="lab">Provider</div><div>${esc(people)}</div>` : ""}
        <div class="lab">Used for</div><div class="muted">${esc(s.blocks.join(", "))}</div>
      </div></div>`;
  }).join("");
  $("page").innerHTML = editBtn("ed-svc", "Edit services") + (cards || `<div class="card"><p class="muted">No services added yet.</p></div>`);
  $("ed-svc").onclick = () => { edSvc = null; servicesEditor(client); };
}
// Turn emails and phone numbers into tappable links
function linkify(text) {
  return esc(text)
    .replace(/([\w.+-]+@[\w-]+\.[\w.]+)/g, '<a href="mailto:$1">$1</a>')
    .replace(/(\(?\d{3}\)?[\s-]\d{3}-\d{4})/g, (m) => `<a href="tel:${m.replace(/\D/g, "")}">${m}</a>`);
}


// =====================================================================
// Editing (Adria, and each supervisor for their own client)
// =====================================================================
const editBtn = (id, label) => `<button class="btn edit-btn" id="${id}" type="button">✏️ ${label}</button>`;
const val = (id) => ($(id) ? $(id).value.trim() : "");
const lines = (t) => String(t || "").split("\n").map((x) => x.trim()).filter(Boolean);
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
function backBar(title, onDone) {
  return `<div class="card edit-head"><h2>${esc(title)}</h2><p class="hint">Changes save right away for everyone.</p><button class="btn primary" id="ed-done" type="button">Done editing</button></div>`;
}
function wireDone(onDone) { $("ed-done").onclick = onDone; }
function dayChecks(name, sel) { return `<div class="checks">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<label class="pick"><input type="checkbox" name="${name}" value="${d}" ${(sel || []).includes(d) ? "checked" : ""}> ${DAYS[d].slice(0, 3)}</label>`).join("")}</div>`; }
function weekChecks(name, sel) { return `<div class="checks">${[1, 2, 3, 4, 5].map((w) => `<label class="pick"><input type="checkbox" name="${name}" value="${w}" ${!sel || sel.includes(w) ? "checked" : ""}> Week ${w}</label>`).join("")}</div>`; }
const checked = (name) => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map((x) => +x.value);

// Quick-tap choices in the schedule editor
function svcChoices(items) {
  const set = new Set(["PA", "ILS", "Respite", "IHSS"]);
  items.forEach((it) => { const c = it.cover || ""; if (c.includes("·")) set.add(c.split("·")[0].trim()); });
  return [...set];
}
function whoChoices() {
  const set = new Set();
  sched.staff.forEach((x) => { const nick = (x.name.match(/\((\w+)\)/) || [])[1]; set.add(nick || x.name.split(" ")[0]); });
  set.add("Adria");
  return [...set];
}
// ---------- Schedule editor ----------
let edPlan = null, edItem = null; // edItem: null or index (-1 = new)
async function scheduleEditor(client) {
  stopLive();
  if (!edPlan) edPlan = planFor(new Date());
  const ref = doc(db, "clients", client.id, "schedule", edPlan);
  const snap = await getDoc(ref); const items = (snap.exists() && snap.data().items) || [];
  const order = [1, 2, 3, 4, 5, 6, 0];
  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => order.indexOf((a.it.d || [0])[0]) - order.indexOf((b.it.d || [0])[0]) || (a.it.s ? mins(a.it.s) : -1) - (b.it.s ? mins(b.it.s) : -1));
  const f = edItem === null ? null : edItem >= 0 ? items[edItem] : { d: [], s: "09:00", e: "10:00", t: "", sb: "", cover: "", ...(edPrefill || {}) };
  const coverWho = f ? (String(f.cover || "").includes("·") ? f.cover.split("·")[1].trim() : f.byWho || f.who || "") : "";
  const coverSvc = f ? (String(f.cover || "").includes("·") ? f.cover.split("·")[0].trim() : f.cover || "") : "";
  $("page").innerHTML = backBar("Edit schedule") + `
    <div class="card">
      <div class="days">${[["current", "Current"], ["sdp", "SDP plan"]].map(([k, l]) => `<button class="day" aria-pressed="${edPlan === k}" data-edplan="${k}">${l}</button>`).join("")}</div>
      <form id="sw-form" class="add-row"><label class="due-label">SDP plan starts <input id="sw-date" type="date" value="${esc(sched.switchDate || "")}"></label><button class="btn small" type="submit">Save</button></form>
      <div id="sw-msg" class="small" role="status"></div>
    </div>
    <div class="card">
      ${f ? `<form id="it-form" class="edit-form">
        <h3>${edItem >= 0 ? "Change this block" : "Add a block"}</h3>
        <label for="it-t">What</label><input id="it-t" required value="${esc(f.t)}" placeholder="Personal assistance">
        <label for="it-sb">Notes (optional)</label><input id="it-sb" value="${esc(f.sb || "")}">
        <label>Day</label>${dayChecks("it-d", f.d)}
        <div class="add-row"><label class="due-label">From <input id="it-s" type="time" value="${esc(f.s || "")}"></label><label class="due-label">To <input id="it-e" type="time" value="${esc(f.e === "24:00" ? "23:59" : f.e || "")}"></label></div>
        <p class="hint">An overnight block can end the next morning (like 11pm to 7am).</p>
        <label>Which weeks of the month</label>${weekChecks("it-w", f.w)}
        <label for="it-svc">Service</label><input id="it-svc" value="${esc(coverSvc)}" placeholder="Tap one below or type">
        <div class="chips">${svcChoices(items).map((x) => `<button type="button" class="chip" data-fill="it-svc" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>
        <label for="it-who">Who's working</label><input id="it-who" value="${esc(coverWho)}" placeholder="Tap one below or type">
        <div class="chips">${whoChoices().map((x) => `<button type="button" class="chip" data-fill="it-who" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>
        <label class="pick" style="margin-top:10px"><input type="checkbox" id="it-open" ${f.open ? "checked" : ""}> Not covered yet (show it in red)</label>
        <div class="add-row"><button class="btn" type="button" id="it-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div>
        <div id="it-msg" class="small error" role="status"></div>
      </form>` : `<button class="btn primary" id="it-add" type="button">+ Add a block</button>`}
      <div class="edit-list">${sorted.map(({ it, i }) => `<div class="block-row${it.open ? " is-gap" : ""}"><div class="block-main"><b>${esc(it.t)}</b>
        <div class="muted small">${(it.d || []).map((d) => DAYS[d].slice(0, 3)).join(", ")} · ${timeRange(it) || "any time"}${it.w ? " · week " + it.w.join(", ") : ""}${it.cover ? " · " + esc(it.cover) : ""}</div></div>
        <button class="link" data-ed="${i}">Change</button><button class="link del" data-edel="${i}">Delete</button></div>`).join("")}</div>
    </div>`;
  const again = () => scheduleEditor(client);
  const leave = () => { edPlan = null; edItem = null; edPrefill = null; const r = edReturn; edReturn = null; if (r) loadSchedule(client).then(r); else renderSchedule(client); };
  wireDone(leave);
  $("page").querySelectorAll("[data-edplan]").forEach((b) => (b.onclick = () => { edPlan = b.dataset.edplan; edItem = null; again(); }));
  $("sw-form").onsubmit = async (e) => { e.preventDefault(); await setDoc(doc(db, "clients", client.id), { switchDate: $("sw-date").value || null }, { merge: true }); sched.switchDate = $("sw-date").value || null; $("sw-msg").textContent = "Saved ✓"; $("sw-msg").className = "small ok"; };
  if ($("it-add")) $("it-add").onclick = () => { edItem = -1; again(); };
  $("page").querySelectorAll("[data-ed]").forEach((b) => (b.onclick = () => { edItem = +b.dataset.ed; again(); window.scrollTo({ top: 0, behavior: "smooth" }); }));
  $("page").querySelectorAll("[data-edel]").forEach((b) => (b.onclick = async () => { const it = items[+b.dataset.edel]; if (!confirm(`Delete "${it.t}"?`)) return; await setDoc(ref, { items: items.filter((_, j) => j !== +b.dataset.edel) }); edItem = null; again(); }));
  if (f) {
    $("page").querySelectorAll("[data-fill]").forEach((b) => (b.onclick = () => { $(b.dataset.fill).value = b.dataset.v; }));
    $("it-cancel").onclick = () => { if (edReturn) return leave(); edItem = null; again(); };
    $("it-form").onsubmit = async (e) => {
      e.preventDefault();
      const d = checked("it-d"), w = checked("it-w");
      if (!d.length) return ($("it-msg").textContent = "Pick at least one day.");
      if (!w.length) return ($("it-msg").textContent = "Pick at least one week.");
      const st = val("it-s"), en0 = val("it-e"), en = en0 === "23:59" ? "24:00" : en0;
      const svc = val("it-svc"), who = val("it-who"), open = $("it-open").checked;
      const item = { ...f, d, t: val("it-t"), sb: val("it-sb"), s: st, e: en, open };
      delete item.byWho; delete item.who;
      item.cover = svc && who ? `${svc} · ${who}` : svc || who || "";
      if (open && who) item.byWho = who;
      if (w.length === 5) { delete item.w; delete item.wk; } else { item.w = w; if (d.some((x) => [0, 5, 6].includes(x))) item.wk = "weekend"; }
      if (!item.sb) delete item.sb;
      const next = items.slice(); if (edItem >= 0) next[edItem] = item; else next.push(item);
      const warn = await crossKidWarnings(client.id, edPlan, next, item).catch(() => []);
      if (warn.length && !confirm(`Heads up, across all the kids:\n\n${warn.join("\n")}\n\nSave anyway?`)) return;
      try { await setDoc(ref, { items: next }); if (edReturn) return leave(); edItem = null; again(); } catch (err) { $("it-msg").textContent = "Didn't save. Check your connection."; }
    };
  }
}

// A staff member's shifts = the schedule blocks they work (one source of truth)
const isStaff = (rec, who) => { if (!who) return false; const w = who.toLowerCase(), n = rec.name.toLowerCase(), nick = ((rec.name.match(/\((\w+)\)/) || [])[1] || "").toLowerCase();
  return n === w || n.split(" ")[0] === w || nick === w || n.includes(w); };
const nickOf = (rec) => (rec.name.match(/\((\w+)\)/) || [])[1] || rec.name.split(" ")[0];
function shiftsOf(rec, plan) { return (sched[plan] || []).filter((it) => { const c = coverOf(it); return c.kind !== "gap" && isStaff(rec, c.who); }); }
const dayList = (d) => { const o = [1, 2, 3, 4, 5, 6, 0].filter((x) => (d || []).includes(x)); return o.length === 5 && !o.includes(0) && !o.includes(6) ? "Mon–Fri" : o.map((x) => DAYS[x].slice(0, 3)).join(", "); };
const shiftText = (it) => `${SVC_SHORT((coverOf(it).svc) || it.t)} · ${dayList(it.d)} · ${timeRange(it) || "any time"}${it.w ? " · week " + it.w.join(", ") : ""}`;
let edReturn = null, edPrefill = null;
// Everyone's shifts for the week, with names. Tap a name in the staff list to light up their shifts.
let staffWk = 0, staffHi = null;
function staffWeekHTML(clientId) {
  const ws = weekStart(staffWk), days = Array.from({ length: 7 }, (_, i) => { const d = new Date(ws); d.setDate(d.getDate() + i); return d; });
  const fmt = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const recOf = (who) => sched.staff.find((r) => isStaff(r, who));
  const per = days.map((d) => blocksFor(d).filter((it) => it.s && coverOf(it).kind === "staff" && recOf(coverOf(it).who)));
  const all = per.flat(); if (!all.length) return `<h2>Staff week</h2><p class="muted">No staff shifts yet.</p>`;
  let first = 1440, last = 0;
  all.forEach((it) => { const a = mins(it.s), b = it.e === "24:00" ? 1440 : mins(it.e); first = Math.min(first, a); last = Math.max(last, b > a ? b : 1440); });
  const top = Math.floor(first / 60) * 60, bot = Math.min(1440, Math.ceil(last / 60) * 60), span = (bot - top) / 60, H = 30;
  const hours = Array.from({ length: span + 1 }, (_, h) => { const hh = top / 60 + h; return `<div class="g-line" style="top:${h * H}px"></div>${h < span ? `<div class="g-hr" style="top:${h * H}px">${(hh % 12) || 12}${hh < 12 ? "a" : "p"}</div>` : ""}`; }).join("");
  const cols = days.map((d, i) => {
    // side by side when two people overlap
    const list = per[i].map((it) => { const a = mins(it.s), b0 = it.e === "24:00" ? 1440 : mins(it.e); return { it, a, b: b0 > a ? b0 : 1440 }; }).sort((x, y) => x.a - y.a);
    const lanes = []; list.forEach((x) => { let l = lanes.findIndex((end) => end <= x.a); if (l < 0) { l = lanes.length; lanes.push(0); } lanes[l] = x.b; x.l = l; });
    const n = Math.max(1, lanes.length);
    return `<div class="g-col"><div class="g-head">${DAYS[d.getDay()].slice(0, 3)}<small>${d.getMonth() + 1}/${d.getDate()}</small></div><div class="g-body" style="height:${span * H}px">${list.map(({ it, a, b, l }) => {
      const r = recOf(coverOf(it).who), hi = staffHi && r && r.id === staffHi, dim = staffHi && !hi, off = offFor(sched.timeoff, coverOf(it).who, d, it);
      return `<button type="button" class="g-block sw-block${hi ? " hi" : ""}${dim ? " dim" : ""}${off ? " off" : ""}" data-shift="${it._plan}|${it._i}" style="top:${(a - top) / 60 * H}px;height:${Math.max(18, (b - a) / 60 * H - 2)}px;left:calc(${l * 100 / n}% + 1px);width:calc(${100 / n}% - 2px);right:auto"><b>${esc(nickOf(r))}${off ? " · OFF" : ""}</b><span>${esc(SVC_SHORT(coverOf(it).svc || it.t))}</span></button>`; }).join("")}</div></div>`; }).join("");
  return `<div class="week-nav"><button class="day" data-swk="-1" aria-label="Previous week">‹</button><h2>Staff week · ${fmt(days[0])} – ${fmt(days[6])}</h2><button class="day" data-swk="1" aria-label="Next week">›</button></div>
    <div class="grid-wrap"><div class="g-hours"><div class="g-head"></div><div class="g-body" style="height:${span * H}px">${hours}</div></div>${cols}</div>
    <p class="hint" style="margin-top:8px">Tap a shift to change it.</p>`;
}
// ---------- Staff editor ----------
let edStaff = null; // null, id, or "new"
async function staffEditor(client) {
  stopLive();
  const snap = await getDocs(collection(db, "clients", client.id, "staff"));
  const staff = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const f = edStaff === null ? null : edStaff === "new" ? { name: "", contact: "", agencies: [], hours: {}, target: "", offTime: "" } : staff.find((s) => s.id === edStaff);
  $("page").innerHTML = backBar("Edit staff") + `<div class="card">
    ${f ? `<form id="st-form" class="edit-form"><h3>${edStaff === "new" ? "Add someone" : "Change " + esc(f.name)}</h3>
      <label for="st-name">Name</label><input id="st-name" required value="${esc(f.name)}">
      <label for="st-contact">Email or phone</label><input id="st-contact" value="${esc(f.contact || "")}">
      <label for="st-ag">Agency (who they work through)</label><input id="st-ag" value="${esc((f.agencies || []).join(", "))}" placeholder="Wood Quality Care">
      <label for="st-target">Hours goal (optional)</label><input id="st-target" value="${esc(f.target || "")}" placeholder="24 hrs a week">
      <label for="st-off">When they're off (optional)</label><input id="st-off" value="${esc(f.offTime || "")}">
      <div class="add-row"><button class="btn" type="button" id="st-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>
    ${edStaff !== "new" ? `<div class="shift-box"><h3>${esc(f.name.split(" ")[0])}'s shifts</h3>
      ${["current", "sdp"].filter((pl) => pl === "current" || sched.sdp.length).map((pl) => { const list = shiftsOf(f, pl);
        return `${sched.sdp.length ? `<p class="hint" style="margin-top:8px">${pl === "sdp" ? "After SDP" : "Now"}</p>` : ""}
        ${list.map((it) => `<div class="block-row"><div class="block-main"><b>${esc(shiftText(it))}</b><div class="muted small">${esc(it.t)}</div></div>
          <button class="link" type="button" data-shed="${pl}|${it._i}">Change</button><button class="link del" type="button" data-shoff="${pl}|${it._i}">Take off</button></div>`).join("") || `<p class="muted small">No shifts.</p>`}
        <button class="btn small" type="button" data-shadd="${pl}" style="margin-top:8px">+ Add a shift${sched.sdp.length ? (pl === "sdp" ? " (after SDP)" : " (now)") : ""}</button>`; }).join("")}
      <p class="hint" style="margin-top:10px">Taking someone off a shift leaves it on the schedule as not covered.</p></div>` : ""}` : `<button class="btn primary" id="st-add" type="button">+ Add someone</button>`}
    <div class="edit-list">${staff.map((s) => `<div class="block-row"><div class="block-main"><b>${esc(s.name)}</b><div class="muted small">${esc((s.agencies || []).join(", "))}</div></div>
      <button class="link" data-st="${esc(s.id)}">Change</button><button class="link del" data-stdel="${esc(s.id)}">Remove</button></div>`).join("") || `<p class="muted">No staff yet.</p>`}</div></div>`;
  const again = () => staffEditor(client);
  wireDone(() => { edStaff = null; renderStaffing(client); });
  if ($("st-add")) $("st-add").onclick = () => { edStaff = "new"; again(); };
  $("page").querySelectorAll("[data-st]").forEach((b) => (b.onclick = () => { edStaff = b.dataset.st; again(); window.scrollTo({ top: 0, behavior: "smooth" }); }));
  $("page").querySelectorAll("[data-stdel]").forEach((b) => (b.onclick = async () => { const s = staff.find((x) => x.id === b.dataset.stdel); if (!confirm(`Remove ${s.name}?`)) return; await deleteDoc(doc(db, "clients", client.id, "staff", s.id)); again(); }));
  if (f) {
    const back = () => staffEditor(client);
    $("page").querySelectorAll("[data-shadd]").forEach((b) => (b.onclick = () => { edPlan = b.dataset.shadd; edItem = -1; edPrefill = { cover: " · " + nickOf(f) }; edReturn = back; scheduleEditor(client); window.scrollTo({ top: 0 }); }));
    $("page").querySelectorAll("[data-shed]").forEach((b) => (b.onclick = () => { const [pl, i] = b.dataset.shed.split("|"); edPlan = pl; edItem = +i; edReturn = back; scheduleEditor(client); window.scrollTo({ top: 0 }); }));
    $("page").querySelectorAll("[data-shoff]").forEach((b) => (b.onclick = async () => {
      const [pl, i] = b.dataset.shoff.split("|"), it = sched[pl][+i];
      if (!confirm(`Take ${f.name.split(" ")[0]} off ${shiftText(it)}? It will show as not covered.`)) return;
      const ref = doc(db, "clients", client.id, "schedule", pl), snap = await getDoc(ref), items = (snap.exists() && snap.data().items) || [];
      const x = items[+i]; if (!x || bKey(x) !== bKey(it)) return alert("The schedule changed. Go back and try again.");
      const svc = String(x.cover || "").includes("·") ? x.cover.split("·")[0].trim() : "";
      items[+i] = { ...x, open: true, cover: svc }; delete items[+i].byWho; delete items[+i].who;
      await setDoc(ref, { items }); await loadSchedule(client); again();
    }));
    $("st-cancel").onclick = () => { edStaff = null; again(); };
    $("st-form").onsubmit = async (e) => {
      e.preventDefault();
      const hours = f.hours || {};
      const id = edStaff === "new" ? newId("s") : edStaff;
      await setDoc(doc(db, "clients", client.id, "staff", id), { id, name: val("st-name"), contact: val("st-contact"), agencies: val("st-ag").split(",").map((x) => x.trim()).filter(Boolean), hours, target: val("st-target"), offTime: val("st-off") });
      edStaff = null; again();
    };
  }
}

// ---------- Goals editor ----------
async function goalsEditor(client) {
  stopLive();
  const ref = doc(db, "clients", client.id, "info", "goals");
  const snap = await getDoc(ref); const g = snap.exists() ? snap.data() : { focus: "", groups: [{ g: "Skills", items: [] }] };
  const groups = (g.groups || []).map((x) => ({ ...x, items: (x.items || []).slice() }));
  $("page").innerHTML = backBar("Edit goals") + `<form id="g-form">
    <div class="card"><label for="g-focus">Focus</label><textarea id="g-focus" rows="3">${esc(g.focus || "")}</textarea>
      <label for="g-work">Work goal (optional)</label><textarea id="g-work" rows="3">${esc((g.work && g.work.goal) || "")}</textarea>
      <label for="g-places">Places to look, one per line (optional)</label><textarea id="g-places" rows="3">${esc(((g.work && g.work.places) || []).join("\n"))}</textarea>
      <label for="g-own">Wording for doing it alone</label><input id="g-own" value="${esc(g.ownLabel || "On his own")}"></div>
    ${groups.map((grp, gi) => `<div class="card"><label for="gg-${gi}">Section name</label><input id="gg-${gi}" value="${esc(grp.g)}">
      ${grp.items.map((it, ii) => `<div class="skill-edit"><input data-sk="${gi}-${ii}" value="${esc(it.t)}" aria-label="Skill"><input data-skn="${gi}-${ii}" value="${esc(it.note || "")}" placeholder="Note (optional)" aria-label="Note"><label class="pick small"><input type="checkbox" data-skdel="${gi}-${ii}"> Remove</label></div>`).join("")}
      <label for="gadd-${gi}">Add skills, one per line</label><textarea id="gadd-${gi}" rows="2"></textarea></div>`).join("")}
    <div class="card"><label for="g-newgroup">Add a new section (optional)</label><input id="g-newgroup" placeholder="Section name"></div>
    <button class="btn primary" type="submit">Save goals</button><div id="g-msg" class="small" role="status"></div></form>`;
  wireDone(() => renderGoals(client));
  $("g-form").onsubmit = async (e) => {
    e.preventDefault();
    const out = groups.map((grp, gi) => {
      const items = grp.items.map((it, ii) => ({ ...it, t: document.querySelector(`[data-sk="${gi}-${ii}"]`).value.trim(), note: document.querySelector(`[data-skn="${gi}-${ii}"]`).value.trim(), _del: document.querySelector(`[data-skdel="${gi}-${ii}"]`).checked }))
        .filter((it) => !it._del && it.t).map(({ _del, ...it }) => it);
      lines($("gadd-" + gi).value).forEach((t) => items.push({ id: newId("k"), t }));
      return { ...grp, g: val("gg-" + gi) || grp.g, items };
    });
    if (val("g-newgroup")) out.push({ g: val("g-newgroup"), items: [] });
    const work = val("g-work") || lines($("g-places").value).length ? { goal: val("g-work"), places: lines($("g-places").value) } : null;
    const next = { ...g, focus: val("g-focus"), groups: out, ownLabel: val("g-own") || "On his own" };
    if (work) next.work = work; else delete next.work;
    try { await setDoc(ref, next); $("g-msg").textContent = "Saved ✓"; $("g-msg").className = "small ok"; goalsEditor(client); }
    catch (err) { $("g-msg").textContent = "Didn't save. Check your connection."; $("g-msg").className = "small error"; }
  };
}

// ---------- Services editor ----------
let edSvc = null; // null, key, or "\u0000new"
async function servicesEditor(client) {
  stopLive();
  const ref = doc(db, "clients", client.id, "info", "services");
  const snap = await getDoc(ref); const list = (snap.exists() && snap.data().list) || {};
  const isNew = edSvc === "\u0000new", f = edSvc === null ? null : isNew ? { service: "", by: null, through: null, vendor: "", auth: "", staff: [] } : list[edSvc];
  const o = (x) => (x && typeof x === "object" ? x : { name: "", sub: "" });
  $("page").innerHTML = backBar("Edit services") + `<div class="card">
    ${f ? `<form id="sv-form" class="edit-form"><h3>${isNew ? "Add a service" : "Change " + esc(edSvc)}</h3>
      <label for="sv-key">Schedule block it covers</label><input id="sv-key" required value="${esc(isNew ? "" : edSvc)}" placeholder="Personal assistance">
      <label for="sv-service">Service</label><input id="sv-service" required value="${esc(f.service || "")}" placeholder="Personal Assistance (PA)">
      <label for="sv-auth">Authorized hours (leave blank if not authorized yet)</label><input id="sv-auth" value="${esc(f.auth || "")}" placeholder="56 hrs/month">
      <label for="sv-by">Paid by</label><input id="sv-by" value="${esc(o(f.by).name)}" placeholder="North LA County Regional Center">
      <label for="sv-bysub">Their contact (optional)</label><input id="sv-bysub" value="${esc(o(f.by).sub || "")}">
      <label for="sv-th">Through (agency)</label><input id="sv-th" value="${esc(f.through === "none" ? "none" : o(f.through).name)}" placeholder="Wood Quality Care, or none">
      <label for="sv-thsub">Agency contact (optional)</label><input id="sv-thsub" value="${esc(o(f.through).sub || "")}">
      <label for="sv-vendor">Vendor # (optional)</label><input id="sv-vendor" value="${esc(f.vendor || "")}">
      <label for="sv-staff">Provider(s), comma between (optional)</label><input id="sv-staff" value="${esc((f.staff || []).map((x) => x.n).join(", "))}">
      <div class="add-row"><button class="btn" type="button" id="sv-cancel">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>` : `<button class="btn primary" id="sv-add" type="button">+ Add a service</button>`}
    <div class="edit-list">${Object.entries(list).map(([k, s]) => `<div class="block-row"><div class="block-main"><b>${esc(k)}</b><div class="muted small">${esc(s.service || "")}${s.auth ? " · " + esc(s.auth) : ""}</div></div>
      <button class="link" data-sv="${esc(k)}">Change</button><button class="link del" data-svdel="${esc(k)}">Delete</button></div>`).join("") || `<p class="muted">No services yet.</p>`}</div></div>`;
  const again = () => servicesEditor(client);
  wireDone(() => { edSvc = null; renderServices(client); });
  if ($("sv-add")) $("sv-add").onclick = () => { edSvc = "\u0000new"; again(); };
  $("page").querySelectorAll("[data-sv]").forEach((b) => (b.onclick = () => { edSvc = b.dataset.sv; again(); window.scrollTo({ top: 0, behavior: "smooth" }); }));
  $("page").querySelectorAll("[data-svdel]").forEach((b) => (b.onclick = async () => { if (!confirm(`Delete "${b.dataset.svdel}"?`)) return; const n = { ...list }; delete n[b.dataset.svdel]; await setDoc(ref, { list: n }); again(); }));
  if (f) {
    $("sv-cancel").onclick = () => { edSvc = null; again(); };
    $("sv-form").onsubmit = async (e) => {
      e.preventDefault();
      const th = val("sv-th");
      const item = { service: val("sv-service"), auth: val("sv-auth") || "Not authorized yet",
        by: val("sv-by") ? { name: val("sv-by"), sub: val("sv-bysub") } : null,
        through: /^none$/i.test(th) ? "none" : th ? { name: th, sub: val("sv-thsub") } : null,
        staff: val("sv-staff").split(",").map((x) => x.trim()).filter(Boolean).map((n) => ({ n })) };
      if (val("sv-vendor")) item.vendor = val("sv-vendor");
      const n = { ...list }; if (!isNew && edSvc !== val("sv-key")) delete n[edSvc]; n[val("sv-key")] = item;
      await setDoc(ref, { list: n }); edSvc = null; again();
    };
  }
}


// =====================================================================
// IEP tracker (EzW): school data entered by the supervisor
// 4 of 5 days at the checkpoint target = mastered.
// =====================================================================
const IEP_ROLES = { teacher: "Teacher", at: "Assistive technology", slpa: "Speech (SLPA)", slp: "Speech-language pathologist (SLP)", ot: "Occupational therapist (OT)", cota: "COTA", pt: "Physical therapist (PT)", ape: "Adaptive PE", bcba: "BCBA", bid: "Behavior (BID)" };
let iepInfo = null, iepData = {}, iepWeek = 0, iepOpenG = {};
const iepPct = (v) => { const s = String(v || "").trim(); let m = s.match(/^(\d+)\s*\/\s*(\d+)$/); if (m && +m[2]) return Math.round(+m[1] / +m[2] * 100); m = s.match(/^(\d+(?:\.\d+)?)\s*%?$/); return m ? Math.round(+m[1]) : null; };
function iepCur(g) { const st = (g.steps || []).slice().sort((a, b) => (a.by < b.by ? -1 : 1)); if (!st.length) return null; const t = todayKey(); return st.find((x) => x.by >= t) || st[st.length - 1]; }
const iepTarget = (g) => { const c = iepCur(g); return (c && c.pct) || 80; };
// 4 of 5 rule: "x of 5" = days that reached the checkpoint among the last 5 days with data; met once any 5 such days in a row have 4+
function fourOfFive(results) { let star = false; for (let i = 4; i < results.length; i++) if (results.slice(i - 4, i + 1).filter(Boolean).length >= 4) star = true; if (results.length >= 4 && results.length < 5 && results.filter(Boolean).length >= 4) star = true; return { hits: results.slice(-5).filter(Boolean).length, star }; }
function iepStat(g) {
  const d = iepData[g.id] || {}, T = iepTarget(g), res = [];
  for (const k of Object.keys(d).sort()) { const p = iepPct(d[k]); if (p != null) res.push(p >= T); }
  return fourOfFive(res);
}
// ---------- Step-by-step (task analysis) goals: each numbered step tracked on its own, school and home kept apart ----------
// Saved in iepdata/<goal id>__steps as days: { "2026-12-11": { school: ["i","p",""...], home: [...] } }  i = met, p = not met (entered by the supervisor from staff data)
const RESTROOM_STEPS = ["Gathering restroom belongings", "Entering the restroom", "Managing clothing and pull-up", "Sitting on the toilet for 3 minutes", "Communicating “dry” or “soiled” using his AAC device", "Attempting to wipe himself", "Disposing of a soiled pull-up in the designated receptacle when needed", "Pulling clothing/pull-up back up", "Washing and drying his hands", "Retrieving belongings and returning to the classroom"];
function taSteps(g) {
  const parts = String(g.goal || "").split(/\((\d{1,2})\)\s*/);
  if (parts.length >= 7) { const out = []; for (let i = 1; i < parts.length; i += 2) { let t = (parts[i + 1] || "").split(/\.\s/)[0].replace(/[,;.\s]+$/, "").replace(/,?\s+and$/i, "").replace(/[,;.\s]+$/, "").trim(); if (t) out.push(t.charAt(0).toUpperCase() + t.slice(1)); } if (out.length >= 3) return out; }
  return /restroom|toilet|bathroom/i.test((g.label || "") + " " + (g.goal || "")) && /step/i.test(g.goal || "") ? RESTROOM_STEPS : null;
}
const TA_ID = (g) => g.id + "__steps";
const TA_PLACES = [["school", "School"], ["home", "Home"]];
function taTarget(g, n) { const c = iepCur(g); const m = String(((c && c.note) || "") + " " + ((c && c.cues) || "")).match(/(\d+)\s*of\s*(\d+)/); if (m) return Math.round(+m[1] * n / +m[2]); return c && c.pct ? Math.round(c.pct * n / 100) : Math.ceil(n * 0.8); }
const taIndep = (arr) => (arr || []).filter((x) => x === "i").length;
function taStat(g, place) {
  const d = iepData[TA_ID(g)] || {}, T = taTarget(g, taSteps(g).length), res = [];
  for (const k of Object.keys(d).sort()) { const a = (d[k] || {})[place]; if (a && a.some(Boolean)) res.push(taIndep(a) >= T); }
  return fourOfFive(res);
}
const goalMet = (g) => (taSteps(g) ? TA_PLACES.every(([p]) => taStat(g, p).star) : iepStat(g).star);
function taCardHTML(g, days) {
  const steps = taSteps(g), n = steps.length, T = taTarget(g, n), c = iepCur(g), d = iepData[TA_ID(g)] || {};
  const week = days.concat([5, 6].map((o) => { const x = new Date(days[0]); x.setDate(x.getDate() + o); return x; }));
  const keys = week.map(dateKey), letters = week.map((x) => DAYS[x.getDay()].slice(0, 2));
  const isSchool = (j) => j < 5;
  const badge = ([p, l]) => { const st = taStat(g, p); return `<span class="who ${st.hits >= 4 ? "prog" : "you"}">${l}: ${st.hits} of 5 days${st.hits >= 4 ? " · reduce prompting" : ""}</span>`; };
  const total = (p, j) => { const a = (d[keys[j]] || {})[p]; if (!a || !a.some(Boolean)) return `<span class="ta-tot"></span>`; const sc = taIndep(a); return `<span class="ta-tot ${sc >= T ? "ok" : "low"}">${sc}/${n}</span>`; };
  const cell = (p, i, j) => { if (p === "school" && !isSchool(j)) return `<span class="ta-cell off"></span>`; const v = ((d[keys[j]] || {})[p] || [])[i] || "";
    return `<button type="button" class="ta-cell${v ? " " + v : ""}" data-tac="${esc(g.id)}|${p}|${keys[j]}|${i}" aria-label="${p} ${letters[j]}">${v === "i" ? "✓" : v === "p" ? "–" : `<small>${letters[j]}</small>`}</button>`; };
  return `<div class="card iep-card">
    <h2 style="font-size:1.05rem">${esc(g.label)}</h2>
    <div class="ta-badges">${TA_PLACES.map(badge).join("")}</div>
    ${c ? `<p class="small muted" style="margin:6px 0 10px"><b>Now:</b> ${T} of ${n} steps met by ${esc(niceDate(c.by))}</p>` : ""}
    <div class="ta-grid ta-head"><span></span>${week.map((x) => `<span>${letters[keys.indexOf(dateKey(x))]}<br>${x.getDate()}</span>`).join("")}</div>
    ${TA_PLACES.map(([p, l]) => `<div class="ta-grid"><b class="ta-lbl">${l}</b>${week.map((x, j) => (p === "school" && !isSchool(j) ? `<span class="ta-tot"></span>` : total(p, j))).join("")}</div>`).join("")}
    <p class="hint" style="margin:4px 0 8px">Steps met that day. Tap a box below: once = ✓ met, twice = – not met, three times = clear.</p>
    ${steps.map((t, i) => `<div class="ta-step"><div class="small"><b>${i + 1}.</b> ${esc(t)}</div>
      ${TA_PLACES.map(([p, l]) => `<div class="ta-grid"><span class="ta-lbl">${l}</span>${week.map((x, j) => cell(p, i, j)).join("")}</div>`).join("")}</div>`).join("")}
    <p class="hint">School and home are tracked separately: a step he's mastered at school still needs to be mastered at home.</p>
    <details ${iepOpenG[g.id] ? "open" : ""} data-iepo="${esc(g.id)}"><summary class="small link">More about this goal</summary>
      <p class="small">${esc(g.goal || "")}</p>
      <p class="small"><b>Started at:</b> ${esc(g.baseline || "")}</p>
      <p class="small"><b>Who works on it:</b> ${esc(g.who || "")}</p>
      <ul class="tasks">${(g.steps || []).map((x) => `<li><b>${esc(niceDate(x.by))}</b>${x.pct ? " · " + x.pct + "%" : ""}${x.cues ? " · " + esc(x.cues) : ""}${x.note ? " · " + esc(x.note) : ""}</li>`).join("")}</ul>
    </details>
  </div>`;
}
const niceDate = (k) => { const [y, m, d] = String(k).split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
// ---------- Bathroom log (EzW): the school's daily sheet ----------
// Saved in iepdata/_bathroom as days: { "2026-11-19": { checks: ["dry",...6], acc: [{ t: "13:05", type: "BM", by: "R.n." }], note } }
const BATH_ID = "_bathroom";
const BATH_HOURS = ["9:00–10:00", "10:00–11:00", "11:00–12:00", "12:00–1:00", "1:00–2:00", "2:00–3:00"];
const BATH_MARKS = [["dry", "Dry"], ["wet", "Wet"], ["acc", "Accident"]];
let bathAll = false;
const bathDays = () => iepData[BATH_ID] || {};
const bathScore = (b) => { const c = (b && b.checks) || [], n = c.filter(Boolean).length; return n ? { dry: c.filter((x) => x === "dry").length, n } : null; };
const niceTime = (t) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return ((h + 11) % 12 + 1) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM"); };
const accType = (t) => (t === "Wet" ? "Urine" : t || "");
// every accident on a day, counted once: between-check ones, plus hourly ones with no between-check accident in that hour
const bathAccs = (b) => { if (!b) return []; const between = (b.acc || []).map((a) => ({ ...a, type: accType(a.type) }));
  const hourly = ((b.checks || []).map((c, i) => (c === "acc" ? i : -1)).filter((i) => i >= 0)
    .filter((i) => !between.some((a) => a.t && +a.t.split(":")[0] === 9 + i))
    .map((i) => { const t = (b.ctime || [])[i]; return { t: t || String(9 + i).padStart(2, "0") + ":00", hour: t ? "" : BATH_HOURS[i], type: accType((b.ctype || [])[i]) }; }));
  return between.concat(hourly).sort((x, y) => ((x.t || "") < (y.t || "") ? -1 : 1)); };
const bathGoal = () => ((iepInfo && iepInfo.goals) || []).find((g) => !taSteps(g) && /toilet|bathroom|restroom|potty/i.test((g.label || "") + " " + (g.goal || "") + " " + (g.area || "")));
function bathCardHTML(days) {
  const all = bathDays();
  const list = Object.keys(all).sort().reverse().flatMap((k) => bathAccs(all[k]).reverse().map((a) => ({ k, ...a })));
  const byHour = {}; list.forEach((a) => { if (!a.t) return; const h = +a.t.split(":")[0]; byHour[h] = (byHour[h] || 0) + 1; });
  const hours = Object.entries(byHour).sort((a, b) => b[1] - a[1]);
  const shown = bathAll ? list : list.slice(0, 5), g = bathGoal();
  return `<div class="card"><h2>🚽 Bathroom log</h2>
    <p class="hint">Tap a day to enter the school's sheet: the 6 hourly checks and any accidents.${g ? ` The day's score also fills in "${esc(g.label)}" below.` : ""}</p>
    <div class="week-nav"><button class="day" data-iw="-1" aria-label="Previous week">‹</button><h2>Week of ${days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" })}</h2><button class="day" data-iw="1" aria-label="Next week">›</button></div>
    <div class="bath-week">${days.map((d) => { const k = dateKey(d), b = all[k], s = bathScore(b), acc = bathAccs(b);
      return `<button type="button" class="bath-day${s ? (s.dry === s.n && !acc.length ? " good" : " low") : ""}" data-bday="${k}"><span>${DAYS[d.getDay()].slice(0, 3)} ${d.getDate()}</span><b>${s ? s.dry + "/" + s.n : "–"}</b><small>${acc.length ? acc.map((a) => esc(a.type || "?")).join(", ") : s ? "no accidents" : "tap to enter"}</small></button>`; }).join("")}</div>
    <h3>Accidents</h3>
    ${list.length ? `${hours.length ? `<p class="small">Most often: ${hours.slice(0, 3).map(([h, n]) => `<b>${niceTime(String(h).padStart(2, "0") + ":00").replace(":00", "")}</b> hour (${n})`).join(", ")}</p>` : ""}
      <ul class="tasks">${shown.map((a) => `<li><b>${esc(niceDate(a.k))}</b> · ${esc(a.hour ? a.hour + " check" : niceTime(a.t) || "time not written")} · ${esc(a.type || "type not set")}</li>`).join("")}</ul>
      ${list.length > 5 ? `<button class="link" id="bath-all" type="button">${bathAll ? "Show fewer" : `Show all ${list.length}`}</button>` : ""}`
      : `<p class="muted small">No accidents logged.</p>`}
  </div>`;
}
function bathDay(client, k) {
  stopLive(); window.scrollTo({ top: 0 });
  const old = bathDays()[k] || {};
  const b = { checks: (old.checks || []).slice(0, 6), ctype: (old.ctype || []).slice(0, 6).map(accType), ctime: (old.ctime || []).slice(0, 6), acc: (old.acc || []).map((a) => ({ ...a, type: accType(a.type) })), note: old.note || "" };
  while (b.checks.length < 6) b.checks.push("");
  while (b.ctype.length < 6) b.ctype.push("");
  while (b.ctime.length < 6) b.ctime.push("");
  const nice = (() => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }); })();
  const back = () => renderIEP(client);
  const draw = () => {
    const s = bathScore(b);
    $("page").innerHTML = `<div class="blk-bar"><button class="link" id="bd-back" type="button">‹ Back</button><div><b>Bathroom log</b> <span class="muted small">${esc(nice)}</span></div></div>
    <div class="card"><h2>Hourly checks ${s ? `<span class="count">${s.dry}/${s.n} dry</span>` : ""}</h2>
      ${BATH_HOURS.map((h, i) => `<div class="bath-row"><span>${h}</span><div class="bath-pick">${BATH_MARKS.map(([v, l]) => `<button type="button" class="bp ${v}${b.checks[i] === v ? " on" : ""}" data-bc="${i}|${v}">${l}</button>`).join("")}</div></div>${b.checks[i] === "acc" ? `<div class="bath-type"><input type="time" data-cm="${i}" value="${esc(b.ctime[i])}" min="${String(9 + i).padStart(2, "0")}:00" max="${String(10 + i).padStart(2, "0")}:00" aria-label="Time of accident"><select data-ct="${i}" class="pr-pick${b.ctype[i] ? " set" : ""}" aria-label="Accident type"><option value="">Urine or BM?</option>${["Urine", "BM"].map((t) => `<option${b.ctype[i] === t ? " selected" : ""}>${t}</option>`).join("")}</select></div>` : ""}`).join("")}
      <p class="hint">Tap again to clear. Tapping Accident opens a box for the time and Urine or BM.</p></div>
    <div class="card"><h2>Accidents between checks</h2>
      ${b.acc.map((a, i) => `<div class="bath-acc"><input type="time" data-at="${i}" value="${esc(a.t || "")}" aria-label="Time"><select data-ay="${i}" aria-label="Type">${["Urine", "BM"].map((t) => `<option${a.type === t ? " selected" : ""}>${t}</option>`).join("")}</select><button class="link del" type="button" data-ax="${i}" aria-label="Remove">✕</button></div>`).join("") || `<p class="muted small">None.</p>`}
      <button class="btn" id="bd-add" type="button" style="margin-top:10px">+ Add accident</button>
      <p class="hint">Only for accidents written at the bottom of the sheet. If it's the same accident as one marked above, it's counted once.</p></div>
    <div class="card"><h2>Notes</h2><textarea id="bd-note" rows="3" placeholder="Anything else on the sheet">${esc(b.note)}</textarea></div>
    <button class="btn primary" id="bd-save" type="button">Save</button><div id="bd-msg" class="small" role="status"></div>`;
    const pull = () => { $("page").querySelectorAll("[data-at]").forEach((el) => (b.acc[+el.dataset.at].t = el.value)); $("page").querySelectorAll("[data-ay]").forEach((el) => (b.acc[+el.dataset.ay].type = el.value)); b.note = $("bd-note").value.trim(); $("page").querySelectorAll("[data-ct]").forEach((el) => (b.ctype[+el.dataset.ct] = el.value)); $("page").querySelectorAll("[data-cm]").forEach((el) => (b.ctime[+el.dataset.cm] = el.value)); };
    $("bd-back").onclick = back;
    $("page").querySelectorAll("[data-bc]").forEach((el) => (el.onclick = () => { pull(); const [i, v] = el.dataset.bc.split("|"); b.checks[+i] = b.checks[+i] === v ? "" : v; if (b.checks[+i] !== "acc") { b.ctype[+i] = ""; b.ctime[+i] = ""; } draw(); }));
    $("page").querySelectorAll("[data-ax]").forEach((el) => (el.onclick = () => { pull(); b.acc.splice(+el.dataset.ax, 1); draw(); }));
    $("bd-add").onclick = () => { pull(); b.acc.push({ t: "", type: "Urine" }); draw(); };
    $("bd-save").onclick = async () => {
      pull(); const btn = $("bd-save"); btn.disabled = true;
      const days = { ...bathDays() }, empty = !b.checks.some(Boolean) && !b.acc.length && !b.note;
      if (empty) delete days[k]; else days[k] = { checks: b.checks, ctype: b.ctype, ctime: b.ctime, acc: b.acc.filter((a) => a.t || a.type), note: b.note, by: me.user.email, at: Date.now() };
      try {
        await setDoc(doc(db, "clients", client.id, "iepdata", BATH_ID), { days });
        iepData[BATH_ID] = days;
        const g = bathGoal(), s = bathScore(days[k]);
        if (g) { const gd = { ...(iepData[g.id] || {}) }; if (s) gd[k] = s.dry + "/" + s.n; else delete gd[k]; await setDoc(doc(db, "clients", client.id, "iepdata", g.id), { days: gd }); iepData[g.id] = gd; }
        back();
      } catch (e) { btn.disabled = false; $("bd-msg").textContent = "Didn't save. Check your connection and try again."; $("bd-msg").className = "small error"; }
    };
  };
  draw();
}
async function renderIEP(client) {
  $("page").innerHTML = `<p class="muted">Loading…</p>`;
  try { const s = await getDoc(doc(db, "clients", client.id, "info", "iep")); iepInfo = s.exists() ? s.data() : null; }
  catch (e) { $("page").innerHTML = `<div class="card"><p class="error">Couldn't load the IEP. Check your connection.</p></div>`; return; }
  if (!iepInfo || !(iepInfo.goals || []).length) { $("page").innerHTML = `<div class="card"><p class="muted">No IEP goals yet.</p></div>`; return; }
  unsub = onSnapshot(collection(db, "clients", client.id, "iepdata"), (snap) => { iepData = {}; snap.docs.forEach((d) => (iepData[d.id] = d.data().days || {})); drawIEP(client); }, () => drawIEP(client));
}
function drawIEP(client) {
  const goals = iepInfo.goals || [], team = iepInfo.team || {};
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7) + 7 * iepWeek);
  const days = [0, 1, 2, 3, 4].map((o) => { const d = new Date(mon); d.setDate(d.getDate() + o); return d; });
  const mastered = goals.filter(goalMet).length;
  const mail = (g) => { const em = (g.roles || []).map((r) => team[r] && team[r].email).filter(Boolean); if (!em.length) return ""; const c = iepCur(g);
    const body = `Hi everyone,\n\nGood news: Ezriel met his checkpoint for ${g.label}${c && c.pct ? " (" + c.pct + "%" + (c.by ? " by " + niceDate(c.by) : "") + ")" : ""}, 4 of 5 days. Thank you for all your work with him!\n`;
    return `mailto:${em.join(",")}?subject=${encodeURIComponent("Ezriel met a goal: " + g.label)}&body=${encodeURIComponent(body)}`; };
  $("page").innerHTML = bathCardHTML(days) + `
    <div class="card"><h2>IEP goals</h2>
      <p class="hint">Type the school's number for each day, like 3/5 or 60. A day counts when it reaches the checkpoint. At 4 of 5 days, reduce prompting and keep going.</p>
      <div class="week-nav"><button class="day" data-iw="-1" aria-label="Previous week">‹</button><h2>Week of ${days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" })}</h2><button class="day" data-iw="1" aria-label="Next week">›</button></div></div>
    ${goals.map((g) => { if (taSteps(g)) return taCardHTML(g, days); const st = iepStat(g), c = iepCur(g), T = iepTarget(g), dd = iepData[g.id] || {};
      return `<div class="card iep-card">
        <div class="svc-top"><h2 style="font-size:1.05rem">${esc(g.label)}</h2><span class="who ${st.hits >= 4 ? "prog" : "you"}">${st.hits} of 5 days${st.hits >= 4 ? " · reduce prompting" : ""}</span></div>
        <p class="small" style="margin:0 0 6px">${esc(g.goal)}</p>
        ${c ? `<p class="small muted" style="margin:0 0 10px"><b>Now:</b> ${c.pct ? c.pct + "%" : ""} by ${esc(niceDate(c.by))}${c.cues ? " · " + esc(c.cues) : ""}${c.note ? " · " + esc(c.note) : ""}</p>` : ""}
        <div class="iep-days">${days.map((d) => { const k = dateKey(d), v = dd[k] || "", p = iepPct(v);
          return `<label><span>${DAYS[d.getDay()].slice(0, 3)} ${d.getDate()}</span><input data-iepv="${esc(g.id)}|${k}" value="${esc(v)}" inputmode="numeric" placeholder="–"><small class="${p == null ? "muted" : p >= T ? "ok" : "error"}">${v ? (p == null ? "?" : p + "%" + (p >= T ? " ✓" : "")) : ""}</small></label>`; }).join("")}</div>
        <details ${iepOpenG[g.id] ? "open" : ""} data-iepo="${esc(g.id)}"><summary class="small link">More about this goal</summary>
          <p class="small"><b>Area:</b> ${esc(g.area || "")} · <b>Measured as:</b> ${esc(g.measure || "")}</p>
          <p class="small"><b>Started at:</b> ${esc(g.baseline || "")}</p>
          <p class="small"><b>Who works on it:</b> ${esc(g.who || "")}</p>
          <ul class="tasks">${(g.steps || []).map((x) => `<li><b>${esc(niceDate(x.by))}</b>${x.pct ? " · " + x.pct + "%" : ""}${x.cues ? " · " + esc(x.cues) : ""}${x.note ? " · " + esc(x.note) : ""}</li>`).join("")}</ul>
        </details>
        ${st.star && mail(g) ? `<a class="btn" href="${mail(g)}" style="margin-top:10px;text-decoration:none">✉️ Thank the team</a>` : ""}
      </div>`; }).join("")}
    <div class="card"><h2>School team</h2>${Object.entries(team).map(([r, t]) => `<div class="staff-row"><div><b>${esc(t.name || "")}</b><div class="muted small">${esc(IEP_ROLES[r] || r)}</div></div><div class="small">${t.email ? `<a href="mailto:${esc(t.email)}">${esc(t.email)}</a>` : ""}</div></div>`).join("")}</div>`;
  $("page").querySelectorAll("[data-iw]").forEach((b) => (b.onclick = () => { iepWeek += +b.dataset.iw; drawIEP(client); }));
  $("page").querySelectorAll("[data-bday]").forEach((b) => (b.onclick = () => bathDay(client, b.dataset.bday)));
  if ($("bath-all")) $("bath-all").onclick = () => { bathAll = !bathAll; drawIEP(client); };
  $("page").querySelectorAll("[data-iepo]").forEach((el) => (el.ontoggle = () => (iepOpenG[el.dataset.iepo] = el.open)));
  $("page").querySelectorAll("[data-tac]").forEach((b) => (b.onclick = async () => {
    const [gid, p, k, i] = b.dataset.tac.split("|"), g = goals.find((x) => x.id === gid), id = TA_ID(g), n = taSteps(g).length;
    const all = { ...(iepData[id] || {}) }, day = { ...(all[k] || {}) }, a = (day[p] || []).slice(0, n); while (a.length < n) a.push("");
    a[+i] = { "": "i", i: "p", p: "" }[a[+i] || ""]; day[p] = a; day.by = me.user.email; day.at = Date.now();
    if (!(day.school || []).some(Boolean) && !(day.home || []).some(Boolean)) delete all[k]; else all[k] = day;
    iepData[id] = all; drawIEP(client);
    try { await setDoc(doc(db, "clients", client.id, "iepdata", id), { days: all }); } catch (e) { alert("Didn't save. Check your connection and try again."); }
  }));
  $("page").querySelectorAll("[data-iepv]").forEach((el) => (el.onchange = async () => {
    const [gid, k] = el.dataset.iepv.split("|"), v = el.value.trim();
    const days2 = { ...(iepData[gid] || {}) }; if (v) days2[k] = v; else delete days2[k];
    iepData[gid] = days2;
    try { await setDoc(doc(db, "clients", client.id, "iepdata", gid), { days: days2 }); } catch (e) { el.style.borderColor = "var(--error)"; }
  }));
}

// ---------- Staff hours check: 40 hrs/week, 8 hrs/day, never 7 days in a row ----------
function hoursCheck() {
  const mon = new Date(); mon.setHours(0, 0, 0, 0); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const per = {}; // name -> {week mins, byDay {dateKey: mins}}
  for (let i = 0; i < 7; i++) {
    const d = new Date(mon); d.setDate(d.getDate() + i);
    blocksFor(d).forEach((it) => {
      const c = coverOf(it); if (c.kind !== "staff" || !it.s) return;
      const s = mins(it.s), e = it.e === "24:00" ? 1440 : mins(it.e), m = e > s ? e - s : 1440 - s + e;
      const who = c.who; per[who] = per[who] || { total: 0, days: {} }; per[who].total += m; per[who].days[dateKey(d)] = (per[who].days[dateKey(d)] || 0) + m;
    });
  }
  const real = sched.staff.map((s) => s.name);
  const nameOf = (w) => real.find((n) => n.toLowerCase().includes(w.toLowerCase())) || w;
  const rows = Object.entries(per).filter(([w]) => !/school|program|staff$|ethos/i.test(w)).map(([w, v]) => {
    const maxDay = Math.max(...Object.values(v.days)), nDays = Object.keys(v.days).length, h = (m) => Math.round(m / 6) / 10;
    const warn = []; if (v.total > 2400) warn.push("over 40 hrs"); if (maxDay > 480) warn.push("a day over 8 hrs"); if (nDays >= 7) warn.push("all 7 days");
    return `<div class="block-row${warn.length ? " is-gap" : ""}"><div class="block-main"><b>${esc(nameOf(w))}</b><div class="muted small">${h(v.total)} hrs this week · longest day ${h(maxDay)} hrs · ${nDays} day${nDays > 1 ? "s" : ""}</div></div>${warn.length ? `<span class="who gap">${esc(warn.join(", "))}</span>` : `<span class="who staff">OK</span>`}</div>`;
  });
  return rows.length ? `<div class="card"><h2>Hours check</h2><p class="hint">This week, from the schedule. Limits: 40 hrs a week, 8 hrs a day, not all 7 days.</p>${rows.join("")}</div>` : "";
}

// ================= Staff · all kids (shared by every supervisor) =================
// One list of everyone who works with EdW, AW or EzW, their booked hours across all three kids,
// when they're open, and warnings for over 8 hrs a day, over 40 hrs a week, 7 days in a row,
// or two shifts at the same time. Everyone can see everyone; each supervisor changes only her own client's shifts.
const KID_IDS = ["EdW", "AW", "EzW"];
const KID_COLORS = { EdW: ["#dbe8fd", "#2b5ea8"], AW: ["#fde2d6", "#a24a1f"], EzW: ["#d4f0d8", "#2e7d3e"], new: ["#fff0b3", "#7a5a00"] };
const kidTag = (k) => `<span class="kid-tag" style="background:${KID_COLORS[k][0]};color:${KID_COLORS[k][1]}">${k === "new" ? "New" : k}</span>`;
const hrs = (m) => Math.round(m / 6) / 10;
const NOT_PEOPLE = /school|program|staff$|ethos|internship|no one/i;
const canEditKid = (kid) => me.admin || (!!supFor(kid) && me.supTab === supFor(kid).id);
let board = null, boardWk = 0, boardOpen = null, boardTry = null, boardClosed = new Set();

async function loadKid(id) {
  const [cur, sdp, top, staff] = await Promise.all([
    getDoc(doc(db, "clients", id, "schedule", "current")),
    getDoc(doc(db, "clients", id, "schedule", "sdp")),
    getDoc(doc(db, "clients", id)),
    getDocs(collection(db, "clients", id, "staff"))
  ]);
  const timeoff = await loadTimeOff(["clients", id, "timeoff"]);
  const fixEnd = (list) => list.map((it) => it.tasks && it.tasks.length ? { ...it, e: it.tasks.reduce((m, t) => (mins(t.e) > mins(m) ? t.e : m), it.e) } : it);
  return {
    id,
    current: fixEnd(cur.exists() ? cur.data().items || [] : []).map((it, i) => ({ ...it, _plan: "current", _i: i })),
    sdp: fixEnd(sdp.exists() ? sdp.data().items || [] : []).map((it, i) => ({ ...it, _plan: "sdp", _i: i })),
    switchDate: top.exists() ? top.data().switchDate || null : null,
    staff: staff.docs.map((d) => ({ id: d.id, ...d.data() })),
    timeoff
  };
}
async function loadBoard() {
  const kids = {}, missing = [];
  await Promise.all(KID_IDS.map(async (id) => { try { kids[id] = await loadKid(id); } catch (e) { missing.push(id); } }));
  board = { kids, missing: KID_IDS.filter((id) => missing.includes(id)) };
  return board;
}
function kidBlocks(k, date) {
  const plan = k.switchDate && dateKey(date) >= k.switchDate && k.sdp.length ? "sdp" : "current";
  const list = k[plan].length ? k[plan] : k.current.length ? k.current : k.sdp;
  return list.filter((it) => applies(it, date));
}
// Everyone, merged across the three kids' staff lists (Jai on AW's list = Jai on EdW's list)
function boardPeople(b) {
  const ppl = [];
  const find = (who) => ppl.find((p) => p.recs.some((r) => isStaff(r, who)));
  Object.values(b.kids).forEach((k) => k.staff.forEach((rec) => {
    if (!rec.name) return;
    const key = nickOf(rec).toLowerCase();
    let p = ppl.find((x) => x.key === key);
    if (!p) { p = { key, name: rec.name, recs: [], agencies: new Set(), kids: new Set(), contact: "" }; ppl.push(p); }
    p.recs.push(rec); if (rec.name.length > p.name.length) p.name = rec.name;
    (rec.agencies || []).forEach((a) => p.agencies.add(a)); p.kids.add(k.id); if (!p.contact && rec.contact) p.contact = rec.contact;
  }));
  // Names on a schedule that aren't on any staff list yet
  Object.values(b.kids).forEach((k) => [...k.current, ...k.sdp].forEach((it) => {
    const c = coverOf(it); if (c.kind !== "staff" || !c.who || NOT_PEOPLE.test(c.who)) return;
    const p = find(c.who); if (p) { p.kids.add(k.id); return; }
    ppl.push({ key: c.who.toLowerCase(), name: c.who, recs: [{ name: c.who }], agencies: new Set(), kids: new Set([k.id]), contact: "", noRec: true });
  }));
  return ppl.sort((a, b2) => a.name.localeCompare(b2.name));
}
function shiftsOn(b, p, date) {
  const out = [];
  Object.values(b.kids).forEach((k) => kidBlocks(k, date).forEach((it) => {
    const c = coverOf(it); if (c.kind !== "staff" || !it.s || !it.e || !p.recs.some((r) => isStaff(r, c.who))) return;
    const a = mins(it.s), e0 = it.e === "24:00" ? 1440 : mins(it.e), e = e0 > a ? e0 : e0 + 1440;
    out.push({ kid: k.id, it, a, b: e, m: e - a, svc: SVC_SHORT(c.svc || it.t), off: !!offFor(k.timeoff, c.who, date, it) });
  }));
  return out.sort((x, y) => x.a - y.a);
}
// One person's week (Mon–Sun), looking back 6 days to count days in a row.
// extra = a shift being tried out: {date: "YYYY-MM-DD", a, b}
function personWeek(b, p, ws, extra) {
  const days = [];
  for (let i = -6; i < 7; i++) {
    const d = new Date(ws); d.setDate(d.getDate() + i);
    const sh = shiftsOn(b, p, d);
    if (extra && extra.date === dateKey(d)) { sh.push({ kid: "new", it: null, a: extra.a, b: extra.b, m: extra.b - extra.a, svc: "Shift you're checking", off: false, isNew: true }); sh.sort((x, y) => x.a - y.a); }
    days.push({ d, i, sh, m: sh.filter((s) => !s.off).reduce((t, s) => t + s.m, 0) });
  }
  const week = days.filter((x) => x.i >= 0);
  const total = week.reduce((t, x) => t + x.m, 0);
  const warn = [];
  week.forEach((x) => {
    const dn = DAYS[x.d.getDay()].slice(0, 3);
    if (x.m > 480) warn.push(`Over 8 hrs on ${dn} (${hrs(x.m)})`);
    const on = x.sh.filter((s) => !s.off);
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) if (on[j].a < on[i].b) warn.push(`Two places at once on ${dn} (${on[i].kid === "new" ? "new shift" : on[i].kid} and ${on[j].kid === "new" ? "new shift" : on[j].kid})`);
  });
  if (total > 2400) warn.push(`Over 40 hrs this week (${hrs(total)})`);
  let run = 0, maxRun = 0;
  days.forEach((x) => { run = x.m > 0 ? run + 1 : 0; if (x.i >= 0) maxRun = Math.max(maxRun, run); });
  if (maxRun >= 7) warn.push("7 days in a row");
  return { week, total, warn };
}
// Open times between 7am and 10pm, in plain words
function openText(sh) {
  const on = sh.filter((s) => !s.off); if (!on.length) return "Open all day";
  const gaps = []; let t = 420;
  on.forEach((s) => { if (s.a > t) gaps.push([t, s.a]); t = Math.max(t, s.b); });
  if (t < 1320) gaps.push([t, 1320]);
  const hm = (m) => fmtHM(String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"));
  const txt = gaps.filter(([a, z]) => z - a >= 30).map(([a, z]) => a === 420 ? `before ${hm(z)}` : z === 1320 ? `after ${hm(a)}` : `${hm(a)}–${hm(z)}`);
  return txt.length ? "Open " + txt.join(", ") : "No open time";
}

// The all-kids week + "Check a shift first", for a list of people. Used on the Staffing tab and the Staff page.
function boardCards(ppl, title) {
  const b = board, ws = weekStart(boardWk);
  const fmt = (d) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const we = new Date(ws); we.setDate(we.getDate() + 6);
  const rows = ppl.map((p) => ({ p, w: personWeek(b, p, ws) }));
  const flagged = rows.filter((r) => r.w.warn.length).length;
  const tryP = boardTry && ppl.find((p) => p.key === boardTry.key);
  let tryHTML = "";
  if (boardTry && tryP) {
    const [y, mo, da] = boardTry.date.split("-").map(Number), td = new Date(y, mo - 1, da);
    const a = mins(boardTry.s), e0 = mins(boardTry.e), e = e0 > a ? e0 : e0 + 1440;
    const tws = new Date(td); tws.setDate(tws.getDate() - ((tws.getDay() + 6) % 7));
    const before = personWeek(b, tryP, tws), after = personWeek(b, tryP, tws, { date: boardTry.date, a, b: e });
    const day = after.week.find((x) => dateKey(x.d) === boardTry.date);
    const fresh = after.warn.filter((w) => !before.warn.includes(w));
    tryHTML = `<div class="sb-result ${after.warn.length ? "notice" : ""}">
      <b>${esc(nickOf(tryP.recs[0]))} on ${DAYS[td.getDay()]}, ${fmt(td)}</b>
      ${day.sh.map((s) => `<div class="sb-shift">${kidTag(s.kid)} ${fmtHM(s.isNew ? boardTry.s : s.it.s)}–${fmtHM(s.isNew ? boardTry.e : s.it.e)} <span class="muted small">${esc(s.svc)}${s.off ? " · off" : ""}</span></div>`).join("")}
      <p class="small" style="margin:8px 0 0">That day: <b>${hrs(day.m)} hrs</b> · That week: <b>${hrs(after.total)} hrs</b></p>
      ${after.warn.length ? `<p class="sb-warn">${esc(after.warn.join(" · "))}</p>${fresh.length ? "" : `<p class="small muted" style="margin:4px 0 0">These were already there before this shift.</p>`}` : `<p class="small ok" style="margin:6px 0 0"><b>Looks fine ✓</b> Under 8 hrs that day, under 40 that week, and a day off in the last 7.</p>`}
    </div>`;
  }
  // Each person gets a big section: every day of the week with the hours and which client they're with.
  // Tap the name to also see open times and contact.
  const personHTML = ({ p, w }) => {
    const open = !boardClosed.has(p.key); // each person's section opens and closes like a drop-down
    const days = w.week.map((x) => {
      const on = x.sh;
      return `<div class="sb-day${x.m > 480 ? " over" : ""}">
        <div class="sb-dname"><b>${DAYS[x.d.getDay()].slice(0, 3)}</b><span>${x.d.getMonth() + 1}/${x.d.getDate()}</span></div>
        <div class="sb-dshifts">${on.length ? on.map((s) => `<div class="sb-shift" style="background:${KID_COLORS[s.kid][0]};color:${KID_COLORS[s.kid][1]}">
            <b>${fmtHM(s.it.s)}–${fmtHM(s.it.e)}</b> <span>with ${s.kid} · ${esc(s.svc)}${s.off ? " · time off" : ""}</span>${canEditKid(s.kid) ? `<button class="link" type="button" data-bedit="${s.kid}|${s.it._plan}|${s.it._i}">Change</button>` : ""}</div>`).join("")
          : `<div class="muted small">Off</div>`}
          ${open && on.length ? `<div class="small muted">${esc(openText(on))}</div>` : ""}</div>
        <div class="sb-dhrs">${x.m ? hrs(x.m) + " hrs" : ""}</div></div>`;
    }).join("");
    return `<div class="sb-person${w.warn.length ? " warn" : ""}">
      <button class="sb-head" type="button" data-bopen="${esc(p.key)}" aria-expanded="${open}">
        <span class="sb-name"><b>${esc(p.name)}</b>${p.agencies.size ? `<span class="muted small"><br>through ${esc([...p.agencies].join(", "))}</span>` : ""}</span>
        <span class="sb-total">${hrs(w.total)} hrs this week<span class="chev">${open ? "▾" : "▸"}</span></span></button>
      ${w.warn.length ? `<div class="sb-warn">${esc(w.warn.join(" · "))}</div>` : ""}
      ${open ? `${p.contact ? `<div class="small"><a href="mailto:${esc(p.contact)}">${esc(p.contact)}</a></div>` : ""}${p.noRec ? `<p class="small muted">On a schedule, but not on a staff list yet.</p>` : ""}` : ""}
      ${open ? `<div class="sb-days">${days}</div>` : ""}</div>`;
  };
  const t = boardTry || {};
  return `
    <div class="card" id="sb-week">
      <div class="week-nav"><button class="day" data-bwk="-1" aria-label="Previous week">‹</button><h2>${esc(title)} · ${fmt(ws)} – ${fmt(we)}</h2><button class="day" data-bwk="1" aria-label="Next week">›</button></div>
      <p class="hint">${flagged ? `<b class="error">${flagged} ${flagged > 1 ? "people need" : "person needs"} a look.</b> ` : ""}Each person's hours across ${KID_IDS.map(kidTag).join("")}. Tap a name to open or close their week. Limits: 8 hrs a day, 40 a week, not 7 days in a row.</p>
      ${b.missing.length ? `<div class="notice small">You can't see ${esc(b.missing.join(" and "))} here yet. Adria is opening that up.</div>` : ""}
      ${rows.map(personHTML).join("") || `<p class="muted">No staff yet.</p>`}
    </div>
    <div class="card" id="sb-check">
      <h2>Check a shift first</h2>
      <p class="hint">Before you book someone, see if it would put them over, counting all the kids.</p>
      <form id="sb-form" class="edit-form sb-form">
        <label for="sb-p">Who</label><select id="sb-p">${ppl.map((p) => `<option value="${esc(p.key)}" ${t.key === p.key ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>
        <label for="sb-d">Day</label><input id="sb-d" type="date" required value="${esc(t.date || todayKey())}">
        <div class="add-row"><label class="due-label">From <input id="sb-s" type="time" required value="${esc(t.s || "09:00")}"></label><label class="due-label">To <input id="sb-e" type="time" required value="${esc(t.e || "13:00")}"></label></div>
        <button class="btn primary" type="submit">Check</button>
      </form>
      ${tryHTML}
    </div>`;
}
function wireBoard(redraw, editBack) {
  $("sb-form").onsubmit = (e) => {
    e.preventDefault();
    boardTry = { key: $("sb-p").value, date: $("sb-d").value, s: $("sb-s").value, e: $("sb-e").value };
    if (!boardTry.date || !boardTry.s || !boardTry.e) return;
    redraw(); $("sb-check").scrollIntoView();
  };
  $("page").querySelectorAll("[data-bwk]").forEach((x) => (x.onclick = () => { boardWk += +x.dataset.bwk; redraw(); $("sb-week").scrollIntoView(); }));
  $("page").querySelectorAll("[data-bopen]").forEach((x) => (x.onclick = () => { const k = x.dataset.bopen; if (boardClosed.has(k)) boardClosed.delete(k); else boardClosed.add(k); redraw(); const el = $("page").querySelector(`[data-bopen="${CSS.escape(k)}"]`); if (el) el.scrollIntoView({ block: "nearest" }); }));
  $("page").querySelectorAll("[data-bedit]").forEach((x) => (x.onclick = async () => {
    const [kid, pl, i] = x.dataset.bedit.split("|");
    const client = me.clients.find((c) => c.id === kid) || { id: kid, label: "Client: " + kid };
    await loadSchedule(client);
    edPlan = pl; edItem = +i; edReturn = editBack; scheduleEditor(client); window.scrollTo({ top: 0 });
  }));
}
async function crossKidWarnings(clientId, plan, nextItems, item) {
  const c = coverOf(item); if (c.kind !== "staff" || !c.who || NOT_PEOPLE.test(c.who)) return [];
  const b = await loadBoard();
  if (!b.kids[clientId]) return [];
  const after = { ...b, kids: { ...b.kids, [clientId]: { ...b.kids[clientId], [plan]: nextItems.map((it, i) => ({ ...it, _plan: plan, _i: i })) } } };
  const p = boardPeople(after).find((x) => x.recs.some((r) => isStaff(r, c.who))) || { recs: [{ name: c.who }] };
  const out = [];
  for (let w = 0; w < 5; w++) {
    const ws = weekStart(w), before = personWeek(b, p, ws).warn;
    personWeek(after, p, ws).warn.filter((x) => !before.includes(x)).forEach((x) => out.push(`Week of ${ws.getMonth() + 1}/${ws.getDate()}: ${x}`));
  }
  return out;
}

// =====================================================================
// Kitchen: family recipes, meal plan and shared grocery list
// Saved under clients/KIT so access works like a client (check "Kitchen" to share it)
// Tabs: Cook (Recipes, Queue, Freezer) · Plan · Shop
// =====================================================================
const COURSES = ["Breakfast", "Lunch", "Main", "Side", "Salad", "Soup", "Snack", "Dessert", "Sauce", "Drink"];
const KIT_TABS = [["cook", "Cook"], ["plan", "Plan"], ["shop", "Shop"]];
let kRecipes = null;           // all recipes, loaded once
let kSub = "recipes";          // Cook: recipes | queue | freezer
let kCourse = "all", kSearch = "";

// True duplicates Adria asked to delete (Dec 16, 2026): Zucchini Meatloaf copy, older Nilla banana pudding, double-batch Cracked Out Chicken Tater Tot Casserole
const KIT_REMOVED = ["p081", "p114", "p173", "p138", "p064", "p068", "p080", "p079", "p102", "p216", "p045", "p240", "p125", "p105", "p115", "p090", "p176", "p179", "p185", "p127", "p038", "p050", "p154", "p037", "p117", "p074", "p162", "p266", "p238", "p044", "p063", "p072", "p073", "p144", "p131", "p181", "p093", "p122", "p146", "p170", "p269", "p282", "p292", "p299", "p207", "p300", "p186", "p209", "p208", "p098", "p175", "p167", "p202", "p203", "p129", "p100", "p113", "p222", "p284", "p295", "p184", "p187", "p116", "p198", "p214", "p242", "p043", "p126", "p095", "p051", "p178", "p108", "p109", "p071", "p062", "p069", "p130", "p171", "p124", "p213", "p211", "p204", "p099", "p227"];
// New recipes Claude adds for Adria (added once if missing; to delete one later, put its id in KIT_REMOVED)
const KIT_ADD = [
  { id: "a001", title: "Naturalite Fried Fish", course: "Main", servings: 4, prep: 15, cook: 10,
    ingredients: ["4 white fish fillets (cod, pollock or similar), about 6 oz each", "1 tsp sea salt", "2 tsp seasoning blend (video used Genesis Blend; or garlic powder, onion powder, paprika and black pepper)",
      "1/2 cup unbleached all-purpose flour (video used Bob's Red Mill organic)", "2 eggs, beaten", "1 1/2 cups panko bread crumbs (check the label for plain salt)", "Oil for shallow frying, about 1/2 inch in the pan"],
    directions: "Pat the fish very dry with paper towels. Season both sides with sea salt and the seasoning blend.\nSet out three plates: flour, beaten egg, panko. Coat each fillet in flour, then egg, then press panko on all sides.\nHeat about 1/2 inch of oil in a cast iron skillet to 350°F.\nFry 3 to 4 minutes per side until deep golden and the fish flakes easily.\nDrain on a wire rack set over paper towels.\nFor Friday: serve on buns with tartar sauce and sliced cheddar.\nAmounts are estimates from watching the video (no sound); adjust to taste.",
    source: "TikTok @jabez_invests (Naturalite fish sandwich, fish part only)", photo: "", from: "Claude" },
  { id: "a002", title: "Dad's Calico Beans", course: "Main", servings: 8, prep: 10, cook: 40,
    ingredients: ["1 lb turkey bacon", "1 tbsp oil (turkey bacon doesn't leave much grease)", "1 lb ground venison", "1 onion, diced", "1 can pork-free baked beans, undrained",
      "1 can pinto beans, drained", "1 can great northern beans, drained (or kidney or lima beans)", "1/3 cup Swerve brown", "3/4 cup ketchup", "2 tbsp mustard", "2 tbsp vinegar (Dad's secret ingredient)", "1 tsp sea salt"],
    directions: "Fry the turkey bacon until crispy. Take it out, crumble it and set it aside.\nAdd the oil to the same pan. Brown the ground venison with the onion.\nStir in the baked beans with their sauce, then the drained pinto and great northern beans.\nStir in the Swerve brown, ketchup, mustard, vinegar and sea salt, then the crumbled bacon.\nSimmer on low, stirring now and then, about 30 minutes until thick (or bake in a covered dish at 350°F about 40 minutes).\nThe screenshot cut off after step 4, so the last steps are filled in; adjust if the video shows something different.",
    source: "TikTok The.Flavorful.Fork (Dad's Calico Beans), made Naturalite", photo: "", from: "Claude" },
  { id: "a003", title: "Creamy White Bean Soup", course: "Main", servings: 8, prep: 15, cook: 40,
    ingredients: ["1 tbsp olive oil", "1 lb ground venison", "1 tsp fennel seed and 1/2 tsp smoked paprika (gives the venison an Italian sausage taste)", "1 onion, diced", "2 carrots, diced", "2 celery stalks, diced",
      "1 tbsp Italian seasoning", "4 cloves garlic, minced", "2 tbsp tomato paste", "1/2 cup white wine (optional; or more broth)", "2 cans great northern or cannellini beans, drained",
      "4 cups chicken broth", "1 Parmesan rind (optional)", "1 bay leaf", "1/3 cup sun-dried tomatoes, chopped", "1/2 cup grated Parmesan, plus more for topping",
      "1 cup heavy cream", "4 cups fresh spinach (or other greens)", "Juice of 1/2 lemon", "Sea salt and black pepper to taste", "Red pepper flakes for topping (optional)"],
    directions: "Heat the oil in a big pot. Cook the onion, carrots and celery with the Italian seasoning until soft.\nAdd the ground venison with the fennel and smoked paprika. Brown it, breaking it up.\nStir in the garlic, then the tomato paste, and cook 1 minute.\nPour in the wine (or a splash of broth) and scrape up the bottom of the pot.\nAdd the beans, broth, Parmesan rind and bay leaf. Cover and simmer about 20 minutes.\nTake out the rind and bay leaf. Stir in the sun-dried tomatoes, grated Parmesan and cream.\nStir in the spinach until it wilts, then the lemon juice. Season with sea salt and pepper.\nTop with Parmesan and red pepper flakes if you like.\nAmounts are estimates from watching the video (no sound); adjust to taste.",
    source: "TikTok @score778 / Black Foodie Finder (white bean soup), made with ground venison", photo: "", from: "Claude" },
  { id: "a004", title: "Enchilada Tamale Pie", course: "Main", servings: 8, prep: 15, cook: 55,
    ingredients: ["Cornbread mix (instead of Jiffy, which has lard): 2/3 cup cornmeal, 1/2 cup unbleached all-purpose flour, 2 tbsp allulose, 1 tbsp baking powder, 1/2 tsp sea salt",
      "1 can (14.75 oz) cream-style corn (check the label for plain salt)", "1/2 cup sour cream", "1 egg", "4 tbsp butter, melted",
      "1 1/2 lbs ground bison", "Taco seasoning (instead of McCormick): 1 tbsp chili powder, 1 1/2 tsp cumin, 1 tsp paprika, 1/2 tsp garlic powder, 1/2 tsp onion powder, 1/2 tsp oregano, 1 tsp sea salt, 1/4 tsp black pepper",
      "1 large can (19 oz) mild red enchilada sauce (check the label for natural flavors and citric acid)", "2 cups shredded cheddar and Monterey Jack cheese",
      "For topping: sour cream and pico de gallo"],
    directions: "Heat the oven to 400°F and grease a 9x13 glass baking dish.\nIn a big bowl, stir together the cornmeal, flour, allulose, baking powder and sea salt. Add the cream-style corn, sour cream, egg and melted butter and mix well.\nSpread it in the dish and bake 30 to 35 minutes until golden.\nMeanwhile, brown the ground bison in a skillet and drain it. Stir in the taco seasoning and half the enchilada sauce. Cover and simmer 5 minutes.\nTake the cornbread out and turn the oven down to 350°F. Poke holes all over the cornbread with a fork.\nPour the rest of the enchilada sauce over the cornbread, then spread the meat on top and cover it with the cheese.\nBake uncovered at 350°F about 20 minutes until the cheese is melted and bubbly.\nCut into squares and top with sour cream and pico de gallo.\nAmounts are estimates from watching the video (no sound); adjust to taste.",
    source: "TikTok @low_kei__ (enchilada tamale pie), made Naturalite with ground bison", photo: "", from: "Claude" },
  { id: "a005", title: "Tortilla Triangle Pizza", course: "Main", servings: 8, prep: 20, cook: 25,
    ingredients: ["8 large (burrito-size) flour tortillas (check the label for plain salt)", "8 mozzarella string cheese sticks, each cut in half lengthwise", "1 lb ground venison",
      "1 onion, diced", "1 green bell pepper, diced", "2 cloves garlic, minced", "1 cup pizza or marinara sauce (check the label for natural flavors and citric acid)",
      "1 tsp Italian seasoning", "1/2 tsp sea salt", "2 cups shredded mozzarella", "1 egg, beaten (to brush the crust)", "Toothpicks"],
    directions: "Brown the ground venison with the onion and bell pepper. Stir in the garlic, pizza sauce, Italian seasoning and sea salt. Simmer about 5 minutes until thick.\nLay a tortilla flat. Set 3 string cheese halves in a triangle about 2 inches in from the edge.\nFold the edge of the tortilla over each cheese stick and roll it in, making a triangle crust. Pin each corner with a toothpick.\nSpoon about 1/2 cup of the meat into the middle and top with about 1/4 cup shredded mozzarella.\nBrush the crust with beaten egg.\nAir fry at 350°F about 8 to 10 minutes until golden and the cheese is bubbly (or bake at 400°F about 12 to 15 minutes). Do one or two at a time if the air fryer is small.\nTake out the toothpicks, let it sit a minute, then cut into wedges.\nAmounts and air fryer time are estimates from watching the video (no sound); adjust to taste.",
    source: "TikTok @meninadaroca42 (tortilla triangle pizza), made with ground venison", photo: "", from: "Claude" },
  { id: "a006", title: "Philly Cheesesteak Skillet", course: "Main", servings: 6, prep: 15, cook: 25,
    ingredients: ["1 1/2 lbs ground bison (instead of beef steak)", "1 onion, sliced (the post lists 1/2 cup scallions; green onions work too)", "1 cup red bell pepper, sliced", "1 cup green bell pepper, sliced",
      "1 cup orange or yellow bell pepper, sliced", "1 garlic clove, minced", "2 tsp ground ginger", "1 tbsp coconut aminos (instead of soy sauce)", "1 tbsp Worcestershire sauce (check the label)",
      "3 tsp sriracha (optional; leave out for no heat)", "3 tbsp ketchup (check the label for plain salt and natural flavors)", "1 1/2 cups shredded provolone cheese", "A little beef broth or water, if needed"],
    directions: "Use an oven-safe skillet. Brown the ground bison over high heat, breaking it into chunks. Take it out, cover and keep warm.\nAdd the onion and cook on high until lightly browned on the edges. Put it over the bison and keep warm. Add a splash of broth or water if the pan gets dry.\nAdd the peppers and cook on high until lightly browned on the edges. Put them over the onions and keep warm.\nHeat the oven to 400°F.\nAdd the garlic to the skillet and cook 30 seconds. Stir in the ginger, coconut aminos, Worcestershire, sriracha (if using) and ketchup. Simmer 5 minutes.\nStir the bison, onions and peppers back into the skillet and top with the provolone.\nBake 5 minutes, then broil 2 to 3 minutes until the cheese is melted and lightly browned.\nServe with hoagie toast.",
    source: "TikTok StacyWins (Philly cheesesteak skillet), made Naturalite with ground bison", photo: "", from: "Claude" },
  { id: "a007", title: "Cheeseburger Wraps", course: "Main", servings: 6, prep: 15, cook: 30,
    ingredients: ["2 lbs ground bison", "1 small onion, finely diced (for the meat)", "1 large onion, sliced (to caramelize)", "3 tbsp butter, divided",
      "1 tbsp Worcestershire sauce (check the label)", "2 tbsp tomato paste", "1 tsp garlic powder", "1 tsp paprika", "1 tsp sea salt and 1/2 tsp black pepper (instead of seasoned salt)",
      "1/4 cup dill pickles, finely diced", "6 large (burrito-size) flour tortillas (check the label for plain salt)", "2 cups shredded cheddar cheese",
      "Burger sauce: 1/2 cup mayo (avocado oil, check the label), 2 tbsp ketchup, 1 tbsp mustard, 2 tbsp dill pickle relish, 1 tsp pickle juice"],
    directions: "Cook the diced onion in a skillet until soft. Add the ground bison and brown it, breaking it up.\nStir in the Worcestershire, tomato paste, garlic powder, paprika, sea salt and pepper. Cook a few minutes, then stir in the diced pickles. Move the meat to a bowl.\nMelt 1 tbsp butter in the same skillet. Cook the sliced onion over medium-low, stirring now and then, about 15 minutes until soft and caramelized.\nStir together the burger sauce ingredients.\nLay out a tortilla. Spoon on some meat, then caramelized onions, a little sauce and a handful of cheddar. Fold in the sides and roll it up tight.\nMelt the rest of the butter in the skillet over medium heat. Set the wraps in seam side down and cook 2 to 3 minutes per side until golden and crisp.\nCut in half and serve with the rest of the sauce for dipping.\nAmounts are estimates from watching the video (no sound); adjust to taste.",
    source: "TikTok @hazaleajone (cheeseburger wraps), made Naturalite with ground bison", photo: "", from: "Claude" }
];
async function loadRecipes(force) {
  if (kRecipes && !force) return kRecipes;
  let snap = await getDocs(collection(db, "clients", KIT, "recipes"));
  if (me.admin) {
    const gone = snap.docs.filter((d) => KIT_REMOVED.includes(d.id)); for (const d of gone) await deleteDoc(d.ref || doc(db, "clients", KIT, "recipes", d.id)).catch(() => {});
    const missing = KIT_ADD.filter((r) => !KIT_REMOVED.includes(r.id) && !snap.docs.some((d) => d.id === r.id));
    for (const { id, ...r } of missing) await setDoc(doc(db, "clients", KIT, "recipes", id), { ...r, addedAt: serverTimestamp() }).catch(() => {});
    if (missing.length) snap = await getDocs(collection(db, "clients", KIT, "recipes"));
  }
  kRecipes = snap.docs.filter((d) => !KIT_REMOVED.includes(d.id)).map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  return kRecipes;
}

let kClockTimer = null;
function tickClock() {
  const el = $("k-clock"); if (!el) return;
  const now = new Date();
  el.textContent = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) + " · " + now.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  clearTimeout(kClockTimer); kClockTimer = setTimeout(tickClock, (60 - now.getSeconds()) * 1000);
}
function renderKitchen(tab, recipeId) {
  if (!KIT_TABS.some(([k]) => k === tab)) tab = "cook";
  // Kitchen layout: Cook / Plan / Shop at the very top, then today's date and time
  $("client").classList.add("kitchen");
  $("client-title").textContent = "Kitchen";
  $("back-home").hidden = false;
  $("back-home").textContent = me.staffName && !me.admin ? "‹ My shifts" : "‹ All clients";
  $("page-tabs").innerHTML = KIT_TABS.map(([k, l]) => `<a href="#/kitchen/${k}" class="tab" aria-current="${k === tab}">${l}</a>`).join("")
    + `<div class="k-clock" id="k-clock"></div>`;
  tickClock();
  show("client");
  if (tab === "cook") return recipeId ? kitchenRecipe(recipeId) : kitchenCook();
  if (tab === "plan") return kitchenPlan();
  return kitchenShop();
}

// ---------------- Shop: one shared grocery list (Dee checks off live) ----------------
// Saved in clients/KIT/shop/list: items (things typed in the Add box) and checked (key → true).
// Checks are kept by key, so they carry over when the date choice changes (step 2).
const SHOP_SECS = ["Produce", "Deli", "Meat & Seafood", "Dairy & Eggs", "Frozen", "Pantry", "Sauces & Condiments", "Spices & Baking", "Bread & Bakery"];
const SHOP_GUESS = [
  ["Frozen", /frozen|ice cream|tater tot/i],
  ["Pantry", /\bcan(ned|s)?\b|bread ?crumbs|panko|broth|stock\b|\bbeans?\b|\brice\b|pasta|noodle|macaroni|penne|spaghetti|orzo|couscous|farro|oats|chips|crackers|nuts|pistachio|almond|cashew|peanut butter|\boil\b|tomato paste|diced tomatoes|cream-style corn|cornbread mix|bouillon|olives/i],
  ["Bread & Bakery", /bread|\bbuns?\b|rolls?\b|tortilla|pita|bagel|hoagie|naan|biscuit|croissant|muffin|english muffin|bakery|donut/i],
  ["Spices & Baking", /powder|seasoning|dried|\bsage\b|spice|cumin|paprika|oregano|basil|thyme|rosemary|cinnamon|nutmeg|bay lea|fennel|ground (ginger|mustard|cloves|black pepper)|pepper flakes|black pepper|white pepper|sea salt|\bsalt\b|flour|cornmeal|cornstarch|baking|yeast|vanilla|allulose|swerve|sugar|monk fruit|cocoa|chocolate chips/i],
  ["Sauces & Condiments", /sauce|ketchup|mustard|mayo|vinegar|aminos|worcestershire|dressing|salsa|relish|sriracha|pesto|honey|syrup|pico de gallo/i],
  ["Deli", /\bdeli\b|sliced turkey|salami|pepperoni|hot dog|rotisserie|lunch meat/i],
  ["Meat & Seafood", /\bground\b|beef|steak|bison|venison|turkey|chicken|pork|sausage|bacon|fish|salmon|shrimp|catfish|cod|tilapia|tuna|meatball/i],
  ["Dairy & Eggs", /milk|cheese|ricotta|half.and.half|cheddar|mozzarella|parmesan|provolone|butter|cream|\beggs?\b|yogurt/i],
  ["Produce", /onion|garlic|potato|broccoli|spinach|lettuce|kale|tomato|pepper|carrot|celery|zucchini|squash|cucumber|lemon|lime|apple|avocado|cilantro|cabbage|asparagus|green beans|corn|berr|banana|grape|peach|pear|orange|mango|ginger|herb|mint|sprouts|cauliflower|salad|eggplant|turnip|radish|beet|leek|shallot/i]
];
const shopGuess = (name) => (SHOP_GUESS.find(([, re]) => re.test(name)) || ["Pantry"])[0];
// "Broccoli florets, 2 lbs" or "2 lbs broccoli florets" → { name, amt }
function shopSplit(text) {
  const t = text.trim().replace(/\s+/g, " ");
  const m1 = t.match(/^(.*\S)\s*,\s*(\d[\d\/.\s]*\s*[a-zA-Z]*\.?)$/);
  if (m1) return { name: m1[1], amt: m1[2].trim() };
  const m2 = t.match(/^(\d[\d\/.]*(?:\s+\d\/\d)?\s*(?:lbs?|oz|pounds?|cans?|jars?|bags?|boxes?|bunch(?:es)?|heads?|dozen|pkgs?|packages?|gallons?|bottles?)?\.?)\s+(.+)$/i);
  if (m2) return { name: m2[2], amt: m2[1].trim() };
  return { name: t, amt: "" };
}
const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
let kShop = { items: {}, checked: {}, over: {} };
// Date choices. Checks are kept by item, so they carry over when this changes.
const SHOP_RANGES = [["today", "Today"], ["tomorrow", "Tomorrow"], ["week", "This Week"], ["custom", "Custom"], ["bulk", "Bulk"]];
let kRange = "week", kFrom = "", kTo = "", kMeals = [], kMealsFor = "", kShowGone = false;
// Step 4: what each date choice shows. Bulk = pantry, freezer and meat for 3 months. Weekly = fresh things, with switches to add the rest back.
const SHOP_FRESH = ["Produce", "Deli", "Dairy & Eggs", "Bread & Bakery"];
const shopGroup = (l) => l.bulk ? "bulk" : SHOP_FRESH.includes(l.sec) ? "fresh" : l.sec === "Meat & Seafood" ? "meat" : l.sec === "Frozen" ? "freezer" : "pantry";
let kAdd = { pantry: false, freezer: false, meat: false }, kDouble = false;
// The Pantry / Freezer / Meat and Double switches live on the shared list (add, double), so everyone sees the same thing.
const saveSwitches = (up) => setDoc(shopRef(), up, { merge: true }).catch((e) => { const m = $("k-smsg"); if (m) saveErr(m, e); });
// Switches used to be kept on each device: the first device that had some turned on hands them to the shared list, once.
function oldSwitches() {
  try {
    const v = JSON.parse(localStorage.getItem("us-shop-switches") || "null"); localStorage.removeItem("us-shop-switches");
    const add = (v && v.add) || {};
    if (v && (v.double || Object.values(add).some(Boolean))) return { add: { pantry: !!add.pantry, freezer: !!add.freezer, meat: !!add.meat }, double: !!v.double };
  } catch (e) {}
  return null;
}
function shopShows(l) {
  const g = shopGroup(l);
  if (kRange === "bulk") return g !== "fresh";
  if (l.mine && !l.bulk) return true;            // things you typed in always show on weekly lists
  return g === "fresh" || (kAdd[g] === true);
}
const kAddDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
function rangeDays() {
  const t = new Date(); t.setHours(12, 0, 0, 0);
  if (kRange === "today") return [ymd(t)];
  if (kRange === "tomorrow") return [ymd(kAddDays(t, 1))];
  if (kRange === "week") return [...Array(7)].map((_, i) => ymd(kAddDays(t, i)));
  if (kRange === "custom") {
    if (!kFrom) kFrom = ymd(t); if (!kTo || kTo < kFrom) kTo = kFrom;
    const out = []; for (let d = new Date(kFrom + "T12:00:00"); ymd(d) <= kTo && out.length < 62; d = kAddDays(d, 1)) out.push(ymd(d));
    return out;
  }
  return [];
}
// The meals for the chosen dates: [{ when, title, rid, lines }]
async function loadShopMeals() {
  const sig = kRange + kFrom + kTo + ymd(new Date());
  if (sig === kMealsFor) return;
  try { await loadRecipes(); } catch (e) {}
  const out = [];
  const add = (when, it, date = "") => {
    if (it.kind === "note") return;
    if (it.kind === "ing") return out.push({ when, date, meal: it.meal, title: "Added to the plan", rid: "", lines: String(it.text || "").split(/\s*,\s*/) });
    const r = (kRecipes || []).find((x) => x.id === it.rid);
    out.push({ when, date, meal: it.meal, title: r ? r.title : it.title, rid: it.rid, photo: (r && r.photo) || "", lines: r ? r.ingredients || [] : [] });
  };
  if (kRange === "bulk") {
    const snap = await getDocs(collection(db, "clients", KIT, "menus"));
    snap.docs.map((d) => d.data()).filter((m) => /^Month \d/i.test(m.name || "")).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .forEach((m) => { for (let n = 1; n <= (m.days || 0); n++) ((m.items || {})[n] || []).forEach((it) => add(`${m.name} · Day ${n}`, it)); });
  } else {
    const days = rangeDays(), months = [...new Set(days.map((d) => d.slice(0, 7)))], plan = {};
    for (const mk of months) { const sn = await getDoc(doc(db, "clients", KIT, "plan", mk)); Object.assign(plan, (sn.exists() && sn.data().days) || {}); }
    days.forEach((d) => (plan[d] || []).forEach((it) => add(new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }), it, d)));
  }
  kMeals = out; kMealsFor = sig;
}
// ---- Turning a recipe's ingredient line into shopping lines (step 3 makes this smarter) ----
const SHOP_FRAC = (t) => t.trim().split(/\s+/).reduce((a, p) => a + (p.includes("/") ? Number(p.split("/")[0]) / Number(p.split("/")[1]) : Number(p)), 0);
const SHOP_UNIT = [[/^(lbs?|pounds?)$/i, "lb"], [/^(oz|ounces?)$/i, "oz"], [/^cups?$/i, "cup"], [/^(tbsp|tbs|tablespoons?)$/i, "tbsp"], [/^(tsp|teaspoons?)$/i, "tsp"],
  [/^cans?$/i, "can"], [/^jars?$/i, "jar"], [/^cloves?$/i, "clove"], [/^(bunch|bunches)$/i, "bunch"], [/^heads?$/i, "head"], [/^stalks?$/i, "stalk"], [/^bags?$/i, "bag"], [/^(pkgs?|packages?)$/i, "pkg"]];
function shopParse(raw) {
  let t = String(raw || "").replace(/\([^)]*\)/g, " ").replace(/\bto taste\b/ig, " ").replace(/\s+/g, " ").trim();
  if (!t || /^(for |optional)/i.test(t) && !/:/.test(t)) { if (!/:/.test(t)) return []; }
  // "Taco seasoning: 1 tbsp chili powder, 1 tsp cumin" → each part is its own line
  if (/:\s*\d/.test(t)) return t.slice(t.indexOf(":") + 1).split(/\s*,\s*/).flatMap(shopParse);
  if (/:/.test(t)) t = t.slice(t.indexOf(":") + 1).trim();
  // "1 tsp sea salt and 1/2 tsp black pepper" → two lines
  const both = t.split(/\s+and\s+(?=\d)/i); if (both.length > 1) return both.flatMap(shopParse);
  t = t.replace(/^juice of\s+/i, "");
  const m = t.match(/^((?:\d+\s+)?\d+\/\d+|\d+(?:\.\d+)?)\s*([a-zA-Z]+)?\.?\s+(.*)$/);
  let qty = 0, unit = "", name = t;
  if (m) {
    qty = SHOP_FRAC(m[1]); name = m[3];
    const u = SHOP_UNIT.find(([re]) => re.test(m[2] || ""));
    if (u) unit = u[1]; else if (m[2] && !/^(large|small|medium|whole)$/i.test(m[2])) name = m[2] + " " + name;
  }
  while (/^(med|medium|large|small|chopped|diced|minced|peeled|sliced|fresh|boneless|skinless|shredded)\.?,?\s+/i.test(name)) name = name.replace(/^\S+\s+/, "");
  name = name.split(",")[0].replace(/^of\s+/i, "").replace(/\s+(divided|plus more.*|or more.*)$/i, "").trim();
  if (!unit) { const u2 = name.match(/^(tbsp|tbs|tsp|cups?|lbs?|oz)\.?\s+(.*)$/i); if (u2) { unit = SHOP_UNIT.find(([re]) => re.test(u2[1]))[1]; name = u2[2]; } }
  while (/^(med|medium|large|small|chopped|diced|minced|peeled|sliced|fresh|boneless|skinless|shredded)\.?\s+/i.test(name)) name = name.replace(/^\S+\s+/, "");
  if (/^garlic( cloves?)?$/i.test(name)) { name = "Garlic"; if (unit === "" && qty) unit = "clove"; }
  if (!name || /^(water|ice)\b/i.test(name) || /^(cold|warm|hot) water$/i.test(name)) return [];
  if (/\bolives?\b/i.test(name) && !/\boil\b/i.test(name)) return []; // Adria always leaves out olives
  let key = name.toLowerCase();
  if (/\bsalt\b/.test(key) && !/salted|unsalted/.test(key)) { key = "sea salt"; name = "Sea salt"; qty = 0; unit = ""; }
  else if (/black pepper|^pepper$/.test(key)) { key = "black pepper"; name = "Black pepper"; qty = 0; unit = ""; }
  const ch = SHOP_CHART.find(([re]) => re.test(key));
  if (ch) key = (ch[1] || key).toLowerCase();
  key = key.replace(/(es|s)$/, "");
  return [{ name: cap(name), key, qty, unit, raw: String(raw) }];
}
const shopNum = (n) => { const w = Math.floor(n), f = n - w, fr = [[.25, "1/4"], [.33, "1/3"], [.5, "1/2"], [.67, "2/3"], [.75, "3/4"]].find(([v]) => Math.abs(f - v) < .05); return (w ? w + (fr ? " " : "") : "") + (fr ? fr[1] : (f > .05 ? (w ? "" : "") + n.toFixed(1).replace(/^0/, "") : (w ? "" : "0"))); };
const shopAmt = (byUnit) => Object.entries(byUnit).filter(([, q]) => q > 0).map(([u, q]) => shopNum(q) + (u ? " " + u + (q > 1 && !/s$|^oz$/.test(u) ? (u === "bunch" ? "es" : "s") : "") : "")).join(" + ");
// ---- Step 3: standard chart that turns recipe amounts into what you buy (by weight or count) ----
// [match, name on the list, unit you buy (singular, plural), how many of that unit per recipe unit]. "" = a plain count.
const SHOP_CHART = [
  [/frozen (peas|corn|mixed veg|vegetables|broccoli|spinach|green beans|stir.fry)/, null, ["bag (16 oz)", "bags (16 oz)"], { cup: 1 / 3, oz: 1 / 16, lb: 1, bag: 1, "": 1 }],
  [/turnip/, "Turnips", ["lb", "lbs"], { cup: 1 / 3, "": 1 / 3, lb: 1 }],
  [/eggplant/, "Eggplant", ["", ""], { cup: .25, "": 1, lb: 1 }],
  [/string cheese/, "String cheese sticks", ["", ""], { "": 1 }],
  [/green onion|scallion/, "Green onions", ["bunch", "bunches"], { cup: 1, tbsp: 1 / 16, "": 1 / 8, bunch: 1 }],
  [/sweet potato/, "Sweet potatoes", ["", ""], { cup: 1, "": 1, lb: 2 }],
  [/onion(?! powder)/, "Onions", ["", ""], { cup: 1, tbsp: 1 / 16, "": 1, lb: 2 }],
  [/bell pepper|^(red|green|yellow|orange) pepper(?!s?,? (flake|powder|sauce))/, "Bell peppers", ["", ""], { cup: 1, "": 1 }],
  [/carrot/, "Carrots", ["", ""], { cup: 2, "": 1, lb: 6 }],
  [/celery/, "Celery", ["stalk", "stalks"], { cup: 2, "": 1, stalk: 1, tbsp: 1 / 8 }],
  [/zucchini/, "Zucchini", ["", ""], { cup: .5, "": 1, lb: 3 }],
  [/yellow squash|summer squash/, "Yellow squash", ["", ""], { cup: .5, "": 1, lb: 3 }],
  [/^garlic$/, "Garlic", ["head", "heads"], { clove: .1, "": .1, tbsp: .3, tsp: .1, head: 1 }],
  [/(cherry|grape) tomato/, "Cherry tomatoes", ["pint", "pints"], { cup: .5, "": 1 / 20 }],
  [/^(roma |fresh |ripe )?tomato(es)?$/, "Tomatoes", ["", ""], { cup: 1, "": 1, lb: 3 }],
  [/^(russet |red |yukon gold |gold |baby |new )?potato/, "Potatoes", ["lb", "lbs"], { cup: 1 / 3, "": .5, lb: 1 }],
  [/broccoli/, "Broccoli florets", ["lb", "lbs"], { cup: .25, lb: 1, oz: 1 / 16, head: 1, "": 1 }],
  [/cauliflower/, "Cauliflower", ["head", "heads"], { cup: .25, head: 1, "": 1 }],
  [/spinach|kale/, null, ["oz", "oz"], { cup: 1, oz: 1, lb: 16, bag: 5 }],
  [/lettuce|romaine/, "Romaine lettuce", ["head", "heads"], { cup: 1 / 6, head: 1, "": 1 }],
  [/cabbage/, "Cabbage", ["head", "heads"], { cup: 1 / 8, "": 1, head: 1 }],
  [/asparagus/, "Asparagus", ["lb", "lbs"], { lb: 1, bunch: 1, oz: 1 / 16, "": 1 / 15 }],
  [/green bean|string bean/, "Green beans", ["lb", "lbs"], { cup: .25, lb: 1, oz: 1 / 16 }],
  [/lemon/, "Lemons", ["", ""], { tbsp: 1 / 3, tsp: 1 / 9, cup: 16 / 3, "": 1 }],
  [/lime/, "Limes", ["", ""], { tbsp: .5, tsp: 1 / 6, cup: 8, "": 1 }],
  [/avocado/, "Avocados", ["", ""], { cup: 1, "": 1 }],
  [/cucumber/, "Cucumbers", ["", ""], { cup: .5, "": 1 }],
  [/jalape/, "Jalapeños", ["", ""], { "": 1, tbsp: .5 }],
  [/cilantro/, "Cilantro", ["bunch", "bunches"], { cup: 1, tbsp: 1 / 16, "": 1, bunch: 1 }],
  [/^(fresh )?ginger( root)?$/, "Fresh ginger", ["oz", "oz"], { tbsp: .25, tsp: 1 / 12, "": 2, oz: 1 }],
  [/^(whole kernel )?corn( kernels)?$/, "Corn", ["can", "cans"], { cup: 1 / 1.75, oz: 1 / 15, can: 1, "": 1 }],
  [/cream.style corn/, "Cream-style corn", ["can", "cans"], { can: 1, "": 1, oz: 1 / 15, cup: 1 / 1.75 }],
  [/butter$/, "Butter", ["stick", "sticks"], { tbsp: 1 / 8, tsp: 1 / 24, cup: 2, "": 1, oz: .25, lb: 4 }],
  [/cream cheese/, "Cream cheese", ["oz", "oz"], { oz: 1, cup: 8, tbsp: .5 }],
  [/sour cream/, "Sour cream", ["oz", "oz"], { cup: 8, tbsp: .5, oz: 1 }],
  [/heavy (whipping )?cream|half.and.half|whipping cream/, null, ["pint", "pints"], { cup: .5, tbsp: 1 / 32, pint: 1 }],
  [/milk$/, null, ["quart", "quarts"], { cup: .25, tbsp: 1 / 64 }],
  [/cheddar|mozzarella|jack|provolone|parmesan|swiss|colby|cheese/, null, ["oz", "oz"], { cup: 4, oz: 1, lb: 16, tbsp: .25 }],
  [/^(large )?eggs?$/, "Eggs", ["", ""], { "": 1 }],
  [/broth|stock/, null, ["carton (32 oz)", "cartons (32 oz)"], { cup: .25, oz: 1 / 32, can: .5, "": .5 }],
  [/tomato paste/, "Tomato paste", ["can (6 oz)", "cans (6 oz)"], { tbsp: .1, can: 1, oz: 1 / 6, "": 1 }],
  [/tomato sauce|diced tomato|crushed tomato|stewed tomato|marinara|pizza sauce|enchilada sauce/, null, ["can (15 oz)", "cans (15 oz)"], { oz: 1 / 15, cup: 1 / 1.75, can: 1, "": 1 }],
  [/\bbeans?\b/, null, ["can", "cans"], { cup: 1 / 1.5, can: 1, "": 1, oz: 1 / 15 }],
  [/^(?!.*(olive|vinegar|wine)).*\brice\b/, null, ["lb", "lbs"], { cup: .45, lb: 1 }],
  [/pasta|noodle|macaroni|penne|spaghetti|orzo|ziti|rotini|fettuccine|egg noodles/, null, ["lb", "lbs"], { cup: .25, lb: 1, oz: 1 / 16, "": 1, box: 1 }],
  [/bread ?crumbs|panko/, null, ["oz", "oz"], { cup: 4, tbsp: .25 }],
  [/cornmeal/, "Cornmeal", ["lb", "lbs"], { cup: .33, tbsp: .02, lb: 1 }],
  [/flour(?! tortilla)/, null, ["lb", "lbs"], { cup: .28, tbsp: .0175, lb: 1 }],
  [/sugar|allulose|swerve/, null, ["lb", "lbs"], { cup: .44, tbsp: .0275, lb: 1 }]
];
const SHOP_STAPLE = /flour|sugar|allulose|swerve|cornmeal/i; // under 1/2 lb: just the name (you have a bag)
function shopRound(q, u) {
  if (u === "lb" || u === "lbs") return Math.ceil(q * 4 - 1e-6) / 4;
  if (u === "pint" || u === "quart" || u.includes("carton") || u.includes("can")) return Math.ceil(q * 2 - 1e-6) / 2 < 1 ? 1 : Math.ceil(q - 1e-6);
  return Math.max(1, Math.ceil(q - 1e-6));
}
// Things sold in kinds that matter at the store. The list adds them up together, so the kinds are kept beside the total:
// "4 bell peppers (red, yellow, orange and green)" → 1 red, 1 yellow, 1 orange, 1 green
const SHOP_KINDS = {
  "Bell peppers": /\b(red|yellow|orange|green)\b/gi, "Onions": /\b(red|yellow|white|sweet)\b/gi,
  "Potatoes": /\b(red|russet|yukon gold|gold|baby)\b/gi, "Cabbage": /\b(green|red|purple|napa)\b/gi, "Romaine lettuce": /\b(romaine|iceberg|butter|shredded)\b/gi
};
function shopKinds(name, src) {
  const re = SHOP_KINDS[name]; if (!re) return null;
  const [, , [one, many], per] = SHOP_CHART.find((c) => c[1] === name);
  const sum = {}; let total = 0, odd = false;
  src.forEach((x) => {
    const raw = String(x.raw).toLowerCase(), ks = [...new Set(raw.match(re) || [])];
    const q = x.qty && per[x.unit] != null ? x.qty * per[x.unit] : 0; if (x.qty && !q) odd = true;
    total += q;
    const either = ks.length > 1 && /\bor\b/.test(raw), names = either ? [ks.join(" or ")] : ks;
    names.forEach((k) => (sum[k] = (sum[k] || 0) + q / names.length));
  });
  const ks = Object.keys(sum); if (!ks.length) return null;
  const unit = (q) => shopNum(q) + (one ? " " + (q > 1 ? many : one) : "");
  let named = 0;
  const parts = ks.map((k) => { if (!sum[k]) return k; const q = shopRound(sum[k], one); named += q; return `${unit(q)} ${k}`; });
  const all = total ? Math.max(shopRound(total, one), named) : 0;
  if (all > named && named) parts.push(`${unit(all - named)} any kind`);
  return { text: parts.join(", "), amt: all && !odd ? unit(all) : "" };
}
// by = { unit: total } from the recipes → { name, amt }
function shopConvert(name, by) {
  const n = name.toLowerCase();
  const c = SHOP_CHART.find(([re]) => re.test(n));
  if (c) {
    const [, label, [one, many], per] = c;
    let q = 0, left = {};
    Object.entries(by).forEach(([u, v]) => { if (per[u] != null) q += v * per[u]; else left[u] = v; });
    if (left.lb || left.oz) { if (per.lb != null && left.lb) { q += left.lb * per.lb; delete left.lb; } if (per.oz != null && left.oz) { q += left.oz * per.oz; delete left.oz; } }
    const nm = label || cap(name);
    if (SHOP_STAPLE.test(n) && (one === "lb") && q < .5 && !Object.keys(left).length) return { name: nm, amt: "" };
    if (!q && !Object.keys(left).length) return { name: nm, amt: "" };
    const r = q ? shopRound(q, one) : 0;
    const main = r ? shopNum(r) + (one ? " " + (r > 1 ? many : one) : "") : "";
    return { name: nm, amt: [main, shopAmt(left)].filter(Boolean).join(" + ") };
  }
  // No chart: spoonfuls and pinches are just the name (a jar or bottle); oz and lb add up as lbs
  const b = { ...by }; delete b.tsp; delete b.tbsp; delete b.pinch;
  if (shopGuess(name) === "Spices & Baking") { delete b[""]; delete b.cup; }
  if (b.oz && b.lb) { b.lb += b.oz / 16; delete b.oz; }
  if (b.lb) b.lb = shopRound(b.lb, "lb");
  return { name: cap(name), amt: shopAmt(b) };
}
const shopSlug = (k) => k.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "item";
// Items from Daily Rhythm keep a fixed id ("dr-" + its name key), so sending again updates them instead of adding doubles.
// who: "Edward" or "Adria" shows as a small tag on the row; the family's own items have no tag (household).
async function takeDailyRhythm() {
  const raw = location.hash.split("?dr=")[1] || "";
  history.replaceState(null, "", "#/kitchen/shop");
  let list = [];
  try { const b = raw.replace(/-/g, "+").replace(/_/g, "/"); list = (JSON.parse(decodeURIComponent(escape(atob(b + "===".slice((b.length + 3) % 4))))).items || []); } catch (e) { alert("That list from Daily Rhythm didn't come through. Go back and tap Send again."); return route(); }
  list = list.filter((x) => x && x.k && x.n);
  if (!list.length) return route();
  const ed = list.filter((x) => x.w === "Edward").length;
  if (!confirm(`Add ${list.length} item${list.length === 1 ? "" : "s"} from Daily Rhythm to the family list?\n(${list.length - ed} Adria, ${ed} Edward)`)) return route();
  const items = {}, at = Date.now();
  list.forEach((x) => { items["dr-" + String(x.k).replace(/[^a-z0-9-]/gi, "")] = { name: cap(String(x.n)), amt: String(x.a || ""), sec: SHOP_SECS.includes(x.s) ? x.s : shopGuess(x.n), store: "", regular: false, bulk: false, who: x.w === "Edward" ? "Edward" : "Adria", by: "Daily Rhythm", at }; });
  try { await setDoc(shopRef(), { items }, { merge: true }); } catch (e) { alert("Couldn't add them" + (e && e.code ? " (" + e.code + ")" : "") + ". Tell Claude what this says."); }
  route();
}
let kStore = "";            // "" = General list, otherwise a specialty store's tab
const shopRef = () => doc(db, "clients", KIT, "shop", "list");
const shopKey = (id) => "x" + id;

function kitchenShop() {
  const page = $("page");
  kMealsFor = "";
  page.innerHTML = `<div id="k-shop"><p class="muted">Loading the list…</p></div>`;
  stopLive();
  unsub = onSnapshot(shopRef(), (snap) => {
    const d = snap.exists() ? snap.data() : {};
    kShop = { items: d.items || {}, checked: d.checked || {}, over: d.over || {} };
    kAdd = { pantry: false, freezer: false, meat: false, ...(d.add || {}) }; kDouble = !!d.double;
    if (!snap.metadata.fromCache) { const old = oldSwitches(); if (old && !d.add) saveSwitches(old); }
    drawShop();
  }, (e) => { $("k-shop").innerHTML = `<div class="card"><p class="error">Couldn't load the list${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; });
}
// Everything on the list right now (step 2 adds the recipe items from the plan)
function shopLines(withGone) {
  const merged = {};
  kMeals.forEach((ml) => ml.lines.forEach((raw) => shopParse(raw).forEach((p) => {
    const id = "r" + shopSlug(p.key);
    const g = merged[id] || (merged[id] = { id, key: id, name: p.name, by: {}, src: [], fromPlan: true });
    if (p.qty) g.by[p.unit] = (g.by[p.unit] || 0) + p.qty;
    // Each meal's share of an item has its own check, kept by item + day + recipe
    let key = `${id}_${shopSlug(String(ml.date || ml.when).toLowerCase())}_${shopSlug(String(ml.rid || ml.title).toLowerCase())}`, n = 2;
    while (g.src.some((x) => x.key === key)) key = key.replace(/(_n\d+)?$/, "_n" + n++);
    g.src.push({ key, when: ml.when, date: ml.date, photo: ml.photo, qty: p.qty, unit: p.unit, meal: ml.meal, title: ml.title, rid: ml.rid, raw: p.raw });
  })));
  const fromPlan = Object.values(merged).map((g) => {
    const o = kShop.over[g.id] || {};
    let cv = shopConvert(g.name, g.by);
    if (kRange === "bulk" && kDouble && (o.sec || shopGuess(cv.name)) === "Meat & Seafood") {
      const dbl = {}; Object.entries(g.by).forEach(([u, q]) => (dbl[u] = q * 2)); cv = shopConvert(g.name, dbl);
    }
    const kd = shopKinds(cv.name, g.src); if (kd && kd.amt) cv = { ...cv, amt: kd.amt };
    return { ...g, kinds: kd && o.amt == null ? kd.text : "", auto: cv.amt, amt: o.amt ?? cv.amt, name: o.name || cv.name, sec: o.sec || shopGuess(cv.name), store: o.store || "", bulk: !!o.bulk, gone: !!o.hide };
  });
  const regularsOk = kRange === "week" || kRange === "custom";
  const mine = Object.entries(kShop.items).map(([id, it]) => ({ ...it, id, key: shopKey(id), mine: true })).filter((l) => !l.regular || regularsOk);
  return fromPlan.concat(mine).filter((l) => withGone ? l.gone : !l.gone);
}
async function drawShop() {
  const box = $("k-shop"); if (!box) return;
  if (kMealsFor !== kRange + kFrom + kTo + ymd(new Date())) {
    box.innerHTML = shopBar() + `<p class="muted">Getting the meals…</p>`; wireBar();
    try { await loadShopMeals(); } catch (e) { box.innerHTML = shopBar() + `<div class="card"><p class="error">Couldn't load the meals${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; return wireBar(); }
  }
  const focused = document.activeElement && document.activeElement.id === "k-addin";
  const typed = focused ? document.activeElement.value : "";
  const all = shopLines();
  const stores = [...new Set(all.filter(shopShows).map((l) => l.store).filter(Boolean))].sort();
  if (kStore && !stores.includes(kStore)) kStore = "";
  const shown = all.filter(shopShows);
  const here = shown.filter((l) => (l.store || "") === kStore);
  const left = shown.filter((l) => !kShop.checked[l.key]).length;
  const row = (l) => {
    const on = !!kShop.checked[l.key];
    return `<div class="s-row${on ? " is-done" : ""}">
      <button type="button" class="s-check" data-chk="${esc(l.key)}" aria-pressed="${on}" aria-label="${on ? "Put back on the list" : "Check off"}: ${esc(l.name)}">${on ? "✓" : ""}</button>
      <button type="button" class="s-name" data-card="${esc(l.id)}"><span>${esc(l.name)}${l.amt ? `<span class="s-amt">, ${esc(l.amt)}</span>` : ""}${l.kinds ? `<span class="s-kinds">${esc(l.kinds)}</span>` : ""}</span>
        ${l.who ? `<span class="s-tag s-who-${l.who === "Edward" ? "ed" : "me"}">${esc(l.who)}</span>` : ""}${l.regular ? `<span class="s-star" aria-label="Regular">★</span>` : ""}${l.bulk ? `<span class="s-tag">Bulk</span>` : ""}</button>
      ${srcBtn(l)}
    </div>${l.src && l.src.length > 1 && kOpenItems.has(l.id) ? `<div class="s-subs">${l.src.map((x, i) => subRow(l, x, i, on)).join("")}</div>` : ""}`;
  };
  // End of the row: 📅 1 opens the card (which recipe, which day). A stack and a number opens each meal's share underneath.
  const srcBtn = (l) => !l.src ? "" : l.src.length === 1
    ? `<button type="button" class="s-src" data-card="${esc(l.id)}" aria-label="${esc(l.name)}: see the recipe and day">${CAL_ICON}<span>1</span></button>`
    : `<button type="button" class="s-src s-stack" data-stack="${esc(l.id)}" aria-expanded="${kOpenItems.has(l.id)}" aria-label="${esc(l.name)}: used in ${l.src.length} places">${STACK_ICON}<span>${l.src.length}</span><span class="s-arrow" aria-hidden="true">${kOpenItems.has(l.id) ? "▴" : "▾"}</span></button>`;
  const subRow = (l, x, i, allOn) => {
    const kd = shopKinds(l.name, [x]);
    const on = allOn || !!kShop.checked[x.key], amt = x.qty ? shopAmt({ [x.unit]: x.qty }) : "";
    return `<div class="s-row s-sub${on ? " is-done" : ""}">
      <button type="button" class="s-check" data-subchk="${esc(l.id)}|${i}" aria-pressed="${on}" aria-label="${on ? "Put back" : "Check off"}: ${esc(l.name)} for ${esc(x.title)}">${on ? "✓" : ""}</button>
      <span class="s-name"><span>${esc(l.name)}${amt ? `<span class="s-amt">, ${esc(amt)}</span>` : ""}${kd ? `<span class="s-kinds">${esc(kd.text)}</span>` : ""}<span class="muted small s-for">${esc(x.title)}</span></span></span>
      <button type="button" class="s-src" data-subcard="${esc(l.id)}|${i}" aria-label="See the recipe and day">${CAL_ICON}<span>1</span></button>
    </div>`;
  };
  const open = here.filter((l) => !kShop.checked[l.key]), done = here.filter((l) => kShop.checked[l.key]);
  const secs = SHOP_SECS.map((s) => {
    const ls = open.filter((l) => (SHOP_SECS.includes(l.sec) ? l.sec : "Pantry") === s).sort((a, b) => a.name.localeCompare(b.name));
    const dbl = kRange === "bulk" && s === "Meat & Seafood"
      ? `<label class="s-switch"><input type="checkbox" id="k-double"${kDouble ? " checked" : ""}> Double for 6 months</label>` : "";
    return ls.length ? `<section class="card s-sec"><h3>${s}${dbl}</h3>${ls.map(row).join("")}</section>` : "";
  }).join("");
  const gone = shopLines(true);
  box.innerHTML = shopBar() + `<div class="s-top"><b class="s-left">${left === 0 ? "All done 🎉" : `${left} item${left === 1 ? "" : "s"} left`}</b></div>
    ${stores.length ? `<div class="days s-stores"><button type="button" class="day" data-store="" aria-pressed="${kStore === ""}">General</button>${stores.map((s) => `<button type="button" class="day" data-store="${esc(s)}" aria-pressed="${kStore === s}">${esc(s)}</button>`).join("")}</div>` : ""}
    <form class="card s-add" id="k-addform">
      <input id="k-addin" placeholder="Add an item, like Onions, 3" autocomplete="off" aria-label="Add an item and amount">
      <button type="button" class="s-starbtn" id="k-addstar" aria-pressed="false" aria-label="Make it a regular">☆</button>
      <button class="btn primary small" type="submit">Add</button>
    </form>
    <div class="s-cols">${secs || (done.length ? "" : `<div class="card"><p class="muted">Nothing on the list yet. Add something above.</p></div>`)}</div>
    ${done.length ? `<section class="card s-sec s-bought"><h3>Purchased <span class="k-n">${done.length}</span></h3>${done.sort((a, b) => a.name.localeCompare(b.name)).map(row).join("")}</section>` : ""}
    ${Object.keys(kShop.checked).length ? `<button type="button" class="btn k-wide" id="k-putback">Put all back</button>` : ""}
    ${gone.length ? `<button type="button" class="link s-gonebtn" id="k-gone">${kShowGone ? "Hide" : "Show"} removed (${gone.length})</button>
      ${kShowGone ? `<div class="card s-sec">${gone.map((l) => `<div class="s-row"><span class="s-name">${esc(l.name)}</span><button type="button" class="btn small" data-unhide="${esc(l.id)}">Put back</button></div>`).join("")}</div>` : ""}` : ""}
    <div id="k-smsg" class="small" role="status" aria-live="polite"></div>`;
  wireBar();
  const msg = (e) => saveErr($("k-smsg"), e);
  box.querySelectorAll("[data-store]").forEach((b) => (b.onclick = () => { kStore = b.dataset.store; drawShop(); }));
  box.querySelectorAll("[data-chk]").forEach((b) => (b.onclick = () => {
    const k = b.dataset.chk, on = !!kShop.checked[k], l = all.find((x) => x.key === k);
    const up = { [k]: on ? deleteField() : true };
    ((l && l.src) || []).forEach((x) => { if (kShop.checked[x.key]) up[x.key] = deleteField(); });
    setDoc(shopRef(), { checked: up }, { merge: true }).catch(msg);
  }));
  // One meal's share: when the last one is checked, the whole item moves to Purchased
  box.querySelectorAll("[data-subchk]").forEach((b) => (b.onclick = () => {
    const [id, i] = b.dataset.subchk.split("|"), l = all.find((x) => x.id === id); if (!l) return;
    const whole = !!kShop.checked[l.key], me1 = l.src[+i].key, isOn = (x) => whole || !!kShop.checked[x.key], up = {};
    const next = l.src.filter((x) => (x.key === me1 ? !isOn(x) : isOn(x))).map((x) => x.key);
    const full = next.length === l.src.length;
    if (full) up[l.key] = true; else if (whole) up[l.key] = deleteField();
    l.src.forEach((x) => { if (!full && next.includes(x.key)) up[x.key] = true; else if (kShop.checked[x.key]) up[x.key] = deleteField(); });
    setDoc(shopRef(), { checked: up }, { merge: true }).catch(msg);
  }));
  box.querySelectorAll("[data-stack]").forEach((b) => (b.onclick = () => { const id = b.dataset.stack; kOpenItems.has(id) ? kOpenItems.delete(id) : kOpenItems.add(id); drawShop(); }));
  box.querySelectorAll("[data-subcard]").forEach((b) => (b.onclick = () => { const [id, i] = b.dataset.subcard.split("|"), l = all.find((x) => x.id === id); if (l) shopUseCard(l, l.src[+i]); }));
  box.querySelectorAll("[data-card]").forEach((b) => (b.onclick = () => shopCard(all.find((l) => l.id === b.dataset.card))));
  let star = false;
  const sb = $("k-addstar");
  sb.onclick = () => { star = !star; sb.setAttribute("aria-pressed", String(star)); sb.textContent = star ? "★" : "☆"; };
  const inp = $("k-addin");
  if (focused) { inp.value = typed; inp.focus(); }
  $("k-addform").onsubmit = (e) => {
    e.preventDefault();
    const v = inp.value.trim(); if (!v) return;
    const { name, amt } = shopSplit(v);
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const it = { name: cap(name), amt, sec: shopGuess(name), store: kStore, regular: star, bulk: false, by: me.email || "", at: Date.now() };
    inp.value = ""; inp.focus();
    setDoc(shopRef(), { items: { [id]: it } }, { merge: true }).catch(msg);
  };
  const gb = $("k-gone"); if (gb) gb.onclick = () => { kShowGone = !kShowGone; drawShop(); };
  box.querySelectorAll("[data-unhide]").forEach((b) => (b.onclick = () => updateDoc(shopRef(), { ["over." + b.dataset.unhide + ".hide"]: deleteField() }).catch(msg)));
  const pb = $("k-putback");
  if (pb) pb.onclick = () => { if (confirm("Put all items back on the list?")) updateDoc(shopRef(), { checked: {} }).catch(msg); };
}

function shopBar() {
  const days = rangeDays();
  const fmt = (d) => new Date(d + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const what = kRange === "bulk" ? "The full Month 1 to Month 3 menu" : days.length === 1 ? fmt(days[0]) : `${fmt(days[0])} to ${fmt(days[days.length - 1])}`;
  return `<div class="days s-ranges">${SHOP_RANGES.map(([k, l]) => `<button type="button" class="day" data-range="${k}" aria-pressed="${kRange === k}">${l}</button>`).join("")}</div>
    ${kRange === "custom" ? `<div class="card s-custom"><label>From <input type="date" id="k-from" value="${kFrom}"></label><label>To <input type="date" id="k-to" value="${kTo}"></label></div>` : ""}
    <p class="muted small s-what">${esc(what)}${kMealsFor ? ` · ${kMeals.length} meal${kMeals.length === 1 ? "" : "s"}` : ""}${kRange === "bulk" ? " · Pantry, Freezer and Meat" : " · Fresh things"}</p>
    ${kRange === "bulk" ? "" : `<div class="s-adds">${[["pantry", "Pantry"], ["freezer", "Freezer"], ["meat", "Meat"]].map(([k, l]) =>
      `<button type="button" class="s-addchip" data-addg="${k}" aria-pressed="${!!kAdd[k]}">${kAdd[k] ? "✓" : "＋"} ${l}</button>`).join("")}</div>`}`;
}
function wireBar() {
  document.querySelectorAll("[data-range]").forEach((b) => (b.onclick = () => { kRange = b.dataset.range; drawShop(); }));
  document.querySelectorAll("[data-addg]").forEach((b) => (b.onclick = () => { const k = b.dataset.addg; saveSwitches({ add: { [k]: !kAdd[k] } }); }));
  const dbl = $("k-double"); if (dbl) dbl.onchange = () => saveSwitches({ double: dbl.checked });
  const f = $("k-from"), t = $("k-to");
  if (f) f.onchange = () => { kFrom = f.value; drawShop(); };
  if (t) t.onchange = () => { kTo = t.value; drawShop(); };
}

const CAL_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/></svg>`;
const STACK_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 17l9 5 9-5"/></svg>`;
const kOpenItems = new Set();   // items opened to show each meal's share
// One meal on the card: picture, recipe (tap to open it), the day and which meal it's for
function useHTML(x) {
  const day = x.date ? new Date(x.date + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "long", day: "numeric", year: "numeric" }) : x.when;
  return `<${x.rid ? `a href="#/kitchen/cook/${esc(x.rid)}"` : "div"} class="s-use">
    ${x.photo ? `<img class="s-usepic" src="${esc(x.photo)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
    <span class="s-usetxt"><b>${esc(x.title)}${x.rid ? " ›" : ""}</b><span>${esc(day)}</span><span class="muted small">${esc(x.raw)}</span></span>
    ${x.meal ? `<span class="s-usemeal ${mealClass(x.meal)}">${esc(x.meal)}</span>` : ""}</${x.rid ? "a" : "div"}>`;
}
function shopUseCard(l, x) {
  const { sheet, close } = openSheet();
  sheet.innerHTML = `<div class="k-panel"><div class="k-phead"><h2>${esc(l.name)}</h2><button class="link" type="button" id="k-useclose">Close</button></div>
    <h3 class="s-planned">Planned on</h3><div class="s-uses">${useHTML(x)}</div></div>`;
  sheet.querySelector("#k-useclose").onclick = close;
  sheet.querySelectorAll(".s-use[href]").forEach((a) => (a.onclick = () => close()));
}
// Tap an item: which meals use it, edit it, change store or category, mark as bulk, or take it off
function shopCard(line) {
  if (!line) return;
  if (line.fromPlan) return shopPlanCard(line);
  const id = line.id, it = kShop.items[id]; if (!it) return;
  const ref = shopRef(), path = "items." + id;
  const { sheet, close } = openSheet();
  const stores = [...new Set(Object.values(kShop.items).map((x) => x.store).filter(Boolean))].sort();
  sheet.innerHTML = `<form class="k-panel k-form" id="k-scform">
      <div class="k-phead"><h2>${esc(it.name)}</h2><button class="link" type="button" id="k-scclose">Close</button></div>
      <p class="muted small">Added by hand${it.regular ? " · a regular (shows on This Week and Custom)" : " · one time"}</p>
      <label for="k-scname">Item</label><input id="k-scname" value="${esc(it.name)}" autocomplete="off">
      <label for="k-scamt">Amount</label><input id="k-scamt" value="${esc(it.amt || "")}" placeholder="2 lbs, 3, 1 bag" autocomplete="off">
      <label for="k-scsec">Category</label>
      <select id="k-scsec">${SHOP_SECS.map((s) => `<option${s === it.sec ? " selected" : ""}>${s}</option>`).join("")}</select>
      <label for="k-scstore">Store <span class="muted small">(leave empty for the general list)</span></label>
      <input id="k-scstore" value="${esc(it.store || "")}" list="k-stores" placeholder="General list" autocomplete="off">
      <datalist id="k-stores">${stores.map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <label class="s-tog"><input type="checkbox" id="k-screg"${it.regular ? " checked" : ""}> ★ Regular</label>
      <label class="s-tog"><input type="checkbox" id="k-scbulk"${it.bulk ? " checked" : ""}> Mark as bulk</label>
      <button class="btn primary" type="submit">Save</button>
      <div id="k-scmsg" class="small" role="status" aria-live="polite"></div>
      <button class="link del k-del" type="button" id="k-scdel">Remove from list</button>
    </form>`;
  sheet.querySelector("#k-scclose").onclick = close;
  sheet.querySelector("#k-scform").onsubmit = async (e) => {
    e.preventDefault();
    const name = sheet.querySelector("#k-scname").value.trim(); if (!name) return;
    const up = { ...it, name: cap(name), amt: sheet.querySelector("#k-scamt").value.trim(), sec: sheet.querySelector("#k-scsec").value,
      store: sheet.querySelector("#k-scstore").value.trim(), regular: sheet.querySelector("#k-screg").checked, bulk: sheet.querySelector("#k-scbulk").checked };
    try { await updateDoc(ref, { [path]: up }); close(); } catch (err) { saveErr(sheet.querySelector("#k-scmsg"), err); }
  };
  sheet.querySelector("#k-scdel").onclick = async () => {
    if (!confirm(`Take ${it.name} off the list?`)) return;
    try { await updateDoc(ref, { [path]: deleteField(), ["checked." + shopKey(id)]: deleteField() }); close(); } catch (err) { saveErr(sheet.querySelector("#k-scmsg"), err); }
  };
}
// Card for an item that comes from the meals: each recipe's own line, with a tap to open the recipe
function shopPlanCard(l) {
  const ref = shopRef(), o = kShop.over[l.id] || {};
  const { sheet, close } = openSheet();
  const stores = [...new Set(shopLines().map((x) => x.store).filter(Boolean))].sort();
  sheet.innerHTML = `<form class="k-panel k-form" id="k-spform">
      <div class="k-phead"><h2>${esc(l.name)}</h2><button class="link" type="button" id="k-spclose">Close</button></div>
      ${l.kinds ? `<p class="s-kinds">${esc(l.kinds)}</p>` : ""}
      <h3 class="s-planned">Planned on</h3><div class="s-uses">${l.src.map(useHTML).join("")}</div>
      <label for="k-spname">Item</label><input id="k-spname" value="${esc(l.name)}" autocomplete="off">
      <label for="k-spamt">Amount</label><input id="k-spamt" value="${esc(l.amt || "")}" placeholder="2 lbs, 3" autocomplete="off">
      <label for="k-spsec">Category</label>
      <select id="k-spsec">${SHOP_SECS.map((s) => `<option${s === l.sec ? " selected" : ""}>${s}</option>`).join("")}</select>
      <label for="k-spstore">Store <span class="muted small">(leave empty for the general list)</span></label>
      <input id="k-spstore" value="${esc(l.store || "")}" list="k-stores2" placeholder="General list" autocomplete="off">
      <datalist id="k-stores2">${stores.map((s) => `<option value="${esc(s)}">`).join("")}</datalist>
      <label class="s-tog"><input type="checkbox" id="k-spbulk"${l.bulk ? " checked" : ""}> Mark as bulk</label>
      <button class="btn primary" type="submit">Save</button>
      <div id="k-spmsg" class="small" role="status" aria-live="polite"></div>
      <button class="link del k-del" type="button" id="k-spdel">Remove from list</button>
    </form>`;
  sheet.querySelector("#k-spclose").onclick = close;
  sheet.querySelectorAll(".s-use[href]").forEach((a) => (a.onclick = () => close()));
  sheet.querySelector("#k-spform").onsubmit = async (e) => {
    e.preventDefault();
    const name = sheet.querySelector("#k-spname").value.trim(), amt = sheet.querySelector("#k-spamt").value.trim();
    const up = { ...o, sec: sheet.querySelector("#k-spsec").value, store: sheet.querySelector("#k-spstore").value.trim(), bulk: sheet.querySelector("#k-spbulk").checked };
    if (name && name !== l.name) up.name = cap(name);
    if (amt !== l.auto) up.amt = amt; else delete up.amt;
    try { await setDoc(ref, { over: { [l.id]: up } }, { merge: true }); close(); } catch (err) { saveErr(sheet.querySelector("#k-spmsg"), err); }
  };
  sheet.querySelector("#k-spdel").onclick = async () => {
    try { await setDoc(ref, { over: { [l.id]: { hide: true } } }, { merge: true }); close(); } catch (err) { saveErr(sheet.querySelector("#k-spmsg"), err); }
  };
}

async function kitchenCook() {
  const page = $("page");
  const subs = [["recipes", "Recipes"], ["queue", "Queue"], ["freezer", "Freezer"]];
  const subBar = `<div class="days k-subs">${subs.map(([k, l]) => `<button type="button" class="day" data-ksub="${k}" aria-pressed="${k === kSub}">${l}</button>`).join("")}</div>`;
  const wire = () => page.querySelectorAll("[data-ksub]").forEach((b) => (b.onclick = () => { kSub = b.dataset.ksub; kitchenCook(); }));
  if (kSub !== "recipes") {
    page.innerHTML = subBar + `<div class="card"><p class="muted">Coming next: ${kSub === "queue" ? "recipes you want to make soon" : "what's in the freezer"}.</p></div>`;
    return wire();
  }
  if (!kRecipes) page.innerHTML = subBar + `<p class="muted">Loading recipes…</p>`;
  let list;
  try { list = await loadRecipes(); }
  catch (e) { page.innerHTML = subBar + `<div class="card"><p class="error">Couldn't load recipes${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; return wire(); }
  if (!list.length) {
    page.innerHTML = subBar + `<div class="card"><h2>No recipes yet</h2>${me.admin
      ? `<p>Bring in your recipes from Plan to Eat. This only needs to happen once.</p><button id="k-import" class="btn primary" type="button">Bring in my Plan to Eat recipes</button><div id="k-msg" class="small" role="status" aria-live="polite"></div>`
      : `<p class="muted">Adria hasn't added recipes yet.</p>`}</div>`;
    wire();
    if (me.admin) $("k-import").onclick = importPlanToEat;
    return;
  }
  const counts = {}; list.forEach((r) => { const c = r.course || ""; counts[c] = (counts[c] || 0) + 1; });
  const chip = (k, l, n) => `<button type="button" class="tab k-chip" data-kc="${esc(k)}" aria-current="${kCourse === k}">${esc(l)} <span class="k-n">${n}</span></button>`;
  const chips = chip("all", "All", list.length) + COURSES.filter((c) => counts[c]).map((c) => chip(c, c, counts[c])).join("")
    + (counts[""] ? chip("none", "No course", counts[""]) : "");
  page.innerHTML = subBar + `<div class="card k-card">
      <button id="k-add" class="btn small k-add" type="button">＋ Add a recipe</button>
      <input id="k-search" type="search" placeholder="Search recipes or ingredients" value="${esc(kSearch)}" autocomplete="off">
      <div class="k-chips">${chips}</div>
      <div id="k-list"></div>
    </div>`;
  wire();
  const draw = () => {
    const q = kSearch.trim().toLowerCase();
    const shown = list.filter((r) => (kCourse === "all" || (kCourse === "none" ? !r.course : r.course === kCourse))
      && (!q || r.title.toLowerCase().includes(q) || (r.ingredients || []).some((i) => i.toLowerCase().includes(q))));
    $("k-list").innerHTML = `<p class="muted small">${shown.length} recipe${shown.length === 1 ? "" : "s"}</p>` + shown.map((r) =>
      `<a class="k-row" href="#/kitchen/cook/${esc(r.id)}"><span class="k-title">${esc(r.title)}</span><span class="k-course${r.course ? "" : " none"}">${esc(r.course || "No course")}</span></a>`).join("");
  };
  page.querySelectorAll("[data-kc]").forEach((b) => (b.onclick = () => {
    kCourse = b.dataset.kc;
    page.querySelectorAll("[data-kc]").forEach((x) => x.setAttribute("aria-current", String(x === b)));
    draw();
  }));
  $("k-search").oninput = (e) => { kSearch = e.target.value; draw(); };
  $("k-add").onclick = () => recipeEditor(null);
  draw();
}

async function kitchenRecipe(id) {
  const page = $("page");
  let r;
  try { r = (await loadRecipes()).find((x) => x.id === id); } catch (e) { r = null; }
  if (!r) { page.innerHTML = `<div class="card"><p class="muted">Couldn't find that recipe.</p><a href="#/kitchen/cook" class="link">‹ All recipes</a></div>`; return; }
  const meta = [r.course || "No course", r.servings ? `Serves ${r.servings}` : "", r.prep ? `Prep ${r.prep} min` : "", r.cook ? `Cook ${r.cook} min` : ""].filter(Boolean);
  let host = ""; try { host = r.source ? new URL(r.source).hostname.replace(/^www\./, "") : ""; } catch (e) {}
  page.innerHTML = `<div class="k-top"><a href="#/kitchen/cook" class="link k-back">‹ All recipes</a><button id="k-edit" class="btn small" type="button">Edit</button></div>
    <div class="card k-recipe">
      ${r.photo ? `<img class="k-photo" src="${esc(r.photo)}" alt="" loading="lazy" onerror="this.remove()">` : ""}
      <h2>${esc(r.title)}</h2>
      <p class="muted small">${meta.map(esc).join(" · ")}</p>
      <h3>Ingredients</h3>
      <ul class="k-ing">${(r.ingredients || []).map((i) => `<li>${esc(i)}</li>`).join("")}</ul>
      <h3>Directions</h3>
      <div class="k-dir">${r.directions ? esc(r.directions) : `<span class="muted">No directions saved.</span>`}</div>
      ${host ? `<p class="small"><a href="${esc(r.source)}" target="_blank" rel="noopener">From ${esc(host)}</a></p>` : ""}
    </div>`;
  $("k-edit").onclick = () => recipeEditor(r);
  window.scrollTo(0, 0);
}

// Edit any recipe (or add a new one when r is null)
function recipeEditor(r) {
  const isNew = !r; r = r || { title: "", course: "", servings: null, prep: null, cook: null, ingredients: [], directions: "", source: "", photo: "" };
  const page = $("page");
  const opt = (c) => `<option value="${esc(c)}"${(r.course || "") === c ? " selected" : ""}>${esc(c || "No course")}</option>`;
  page.innerHTML = `<div class="k-top"><a href="${isNew ? "#/kitchen/cook" : "#/kitchen/cook/" + esc(r.id)}" class="link k-back" id="k-cancel">‹ Cancel</a></div>
    <form class="card k-form" id="k-form">
      <h2>${isNew ? "New recipe" : "Edit recipe"}</h2>
      <label for="kf-title">Name</label><input id="kf-title" value="${esc(r.title)}" required autocomplete="off">
      <label for="kf-course">Course</label><select id="kf-course">${[""].concat(COURSES).map(opt).join("")}</select>
      <div class="k-nums">
        <div><label for="kf-serv">Serves</label><input id="kf-serv" type="number" min="0" inputmode="numeric" value="${r.servings ?? ""}"></div>
        <div><label for="kf-prep">Prep (min)</label><input id="kf-prep" type="number" min="0" inputmode="numeric" value="${r.prep ?? ""}"></div>
        <div><label for="kf-cook">Cook (min)</label><input id="kf-cook" type="number" min="0" inputmode="numeric" value="${r.cook ?? ""}"></div>
      </div>
      <label for="kf-ing">Ingredients (one per line)</label><textarea id="kf-ing" rows="10">${esc((r.ingredients || []).join("\n"))}</textarea>
      <label for="kf-dir">Directions</label><textarea id="kf-dir" rows="10">${esc(r.directions || "")}</textarea>
      <label for="kf-src">Where it's from (link or book)</label><input id="kf-src" value="${esc(r.source || "")}" autocomplete="off">
      <label for="kf-photo">Photo link</label><input id="kf-photo" value="${esc(r.photo || "")}" autocomplete="off">
      <button class="btn primary" type="submit">Save</button>
      <div id="kf-msg" class="small" role="status" aria-live="polite"></div>
      ${isNew ? "" : `<button id="kf-del" class="link del k-del" type="button">Delete this recipe</button>`}
    </form>`;
  window.scrollTo(0, 0);
  const n = (id) => { const v = parseInt($(id).value, 10); return v > 0 ? v : null; };
  $("k-form").onsubmit = async (e) => {
    e.preventDefault();
    const msg = $("kf-msg");
    const data = {
      title: $("kf-title").value.trim(), course: $("kf-course").value,
      servings: n("kf-serv"), prep: n("kf-prep"), cook: n("kf-cook"),
      ingredients: $("kf-ing").value.split("\n").map((x) => x.trim()).filter(Boolean),
      directions: $("kf-dir").value.trim(), source: $("kf-src").value.trim(), photo: $("kf-photo").value.trim(),
      updatedAt: serverTimestamp()
    };
    if (!data.title) { msg.textContent = "Give it a name first."; msg.className = "small error"; return; }
    try {
      const id = isNew ? "r" + Date.now().toString(36) : r.id;
      await setDoc(doc(db, "clients", KIT, "recipes", id), isNew ? { ...data, addedAt: serverTimestamp() } : data, { merge: true });
      const saved = { ...r, ...data, id };
      if (kRecipes) { kRecipes = kRecipes.filter((x) => x.id !== id).concat([saved]).sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })); }
      location.hash = "#/kitchen/cook/" + id;
      if (!isNew) kitchenRecipe(id);
    } catch (err) { msg.textContent = "Didn't save" + (err && err.code ? ` (${err.code})` : "") + ". Tell Claude what this says."; msg.className = "small error"; }
  };
  if (!isNew) $("kf-del").onclick = async () => {
    if (!confirm(`Delete "${r.title}"? This can't be undone.`)) return;
    try {
      await deleteDoc(doc(db, "clients", KIT, "recipes", r.id));
      if (kRecipes) kRecipes = kRecipes.filter((x) => x.id !== r.id);
      location.hash = "#/kitchen/cook";
    } catch (err) { $("kf-msg").textContent = "Didn't delete. Try again."; $("kf-msg").className = "small error"; }
  };
}

async function importPlanToEat() {
  const btn = $("k-import"), msg = $("k-msg");
  btn.disabled = true; msg.textContent = "Bringing them in…"; msg.className = "small";
  try {
    const have = await getDocs(collection(db, "clients", KIT, "recipes"));
    if (!have.empty) { msg.textContent = "They're already here."; kRecipes = null; return kitchenCook(); }
    const data = await (await fetch("kitchen/plantoeat-recipes.json?v=2", { cache: "no-store" })).json();
    const recs = data.recipes || [];
    await setDoc(doc(db, "clients", KIT), { label: "Kitchen", updatedAt: serverTimestamp() }, { merge: true });
    for (let i = 0; i < recs.length; i += 400) {
      const b = writeBatch(db);
      recs.slice(i, i + 400).forEach(({ id, ...r }) => b.set(doc(db, "clients", KIT, "recipes", id), { ...r, addedAt: serverTimestamp() }));
      await b.commit();
    }
    kRecipes = null;
    await kitchenCook();
  } catch (e) {
    btn.disabled = false;
    msg.textContent = "That didn't save" + (e && e.code ? ` (${e.code})` : "") + ". Tell Claude what this says.";
    msg.className = "small error";
  }
}


// ---------------- Kitchen · Plan: the month, one day per row (like Plan to Eat on the phone) ----------------
// Saved at clients/KIT/plan/YYYY-MM  →  { days: { "YYYY-MM-DD": [ { rid, title, meal } ] } }
const MEALS = ["Breakfast", "Lunch", "Dinner", "Snack"];
let kMonth = null;      // Date set to the 1st of the month being shown
let kPlan = {};         // days of the month being shown
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const monthKey = (d) => ymd(d).slice(0, 7);

async function kitchenPlan(jumpToday, jumpDay) {
  const now = new Date();
  if (!kMonth || jumpToday) kMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  try { await loadRecipes(); } catch (e) {}
  if (kPView === "menus") return kitchenMenus();
  if (kPView === "menu" && kMenuId) return kitchenMenu();
  kPView = "planner";
  const key = monthKey(kMonth);
  const page = $("page");
  const sameYear = kMonth.getFullYear() === now.getFullYear();
  page.innerHTML = viewSwitch() + `<div class="k-month">
      <div class="k-mnav"><button class="day" type="button" data-km="-1" aria-label="Previous month">‹</button>
        <button class="k-mname" type="button" id="k-mname" aria-expanded="false">${kMonth.toLocaleDateString(undefined, sameYear ? { month: "long" } : { month: "long", year: "numeric" })} <span class="k-caret" aria-hidden="true">⌄</span></button>
        <button class="day" type="button" data-km="1" aria-label="Next month">›</button></div>
      <button class="day" type="button" id="k-today">Today 📅</button>
    </div><div id="k-cal" hidden></div><div id="k-days"><p class="muted">Loading…</p></div>`;
  page.querySelectorAll("[data-km]").forEach((b) => (b.onclick = () => { kMonth = new Date(kMonth.getFullYear(), kMonth.getMonth() + Number(b.dataset.km), 1); kitchenPlan(); }));
  $("k-today").onclick = () => kitchenPlan(true);
  $("k-mname").onclick = () => toggleCal();
  wireSwitch();
  stopLive();
  let first = true;
  unsub = onSnapshot(doc(db, "clients", KIT, "plan", key), (snap) => {
    kPlan = (snap.exists() && snap.data().days) || {};
    drawDays();
    if (first) {
      first = false;
      const t = $("k-d-" + (jumpDay || ymd(now)));
      if (t) t.scrollIntoView({ block: "start" });
    }
  }, (e) => { $("k-days").innerHTML = `<div class="card"><p class="error">Couldn't load the plan${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; });
}

// The little calendar that drops down when you tap the month name (like Plan to Eat's ⌄)
let kCalMonth = null;
function toggleCal() {
  const box = $("k-cal"), btn = $("k-mname");
  if (!box.hidden) { box.hidden = true; btn.setAttribute("aria-expanded", "false"); return; }
  kCalMonth = new Date(kMonth);
  box.hidden = false; btn.setAttribute("aria-expanded", "true");
  drawCal();
}
async function drawCal() {
  const box = $("k-cal"); if (!box || box.hidden) return;
  const m = kCalMonth, y = m.getFullYear(), mo = m.getMonth();
  const today = ymd(new Date());
  // Which days already have meals (dots)
  let planned = {};
  if (monthKey(m) === monthKey(kMonth)) planned = kPlan;
  else { try { const s = await getDoc(doc(db, "clients", KIT, "plan", monthKey(m))); planned = (s.exists() && s.data().days) || {}; } catch (e) {} }
  if (kCalMonth !== m) return; // moved on while loading
  const startPad = new Date(y, mo, 1).getDay(), n = new Date(y, mo + 1, 0).getDate();
  const heads = ["S", "M", "T", "W", "T", "F", "S"].map((d) => `<span class="k-cwd">${d}</span>`).join("");
  let cells = "";
  for (let i = 0; i < startPad; i++) cells += `<span></span>`;
  for (let i = 1; i <= n; i++) {
    const k = ymd(new Date(y, mo, i));
    const its = planned[k] || [];
    const kinds = MEALS.filter((m) => its.some((it) => it.kind !== "note" && it.meal === m)).map(mealClass).concat(its.some((it) => it.kind === "note") ? ["m-note"] : []);
    cells += `<button type="button" class="k-cday${k === today ? " is-today" : ""}" data-jd="${k}">${i}${kinds.length ? `<span class="k-dots" aria-label="planned">${kinds.map((c) => `<i class="k-dot ${c}"></i>`).join("")}</span>` : ""}</button>`;
  }
  box.innerHTML = `<div class="card k-calcard">
      <div class="k-calhead"><button class="day" type="button" data-cm="-1" aria-label="Previous month">‹</button>
        <b>${m.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</b>
        <button class="day" type="button" data-cm="1" aria-label="Next month">›</button></div>
      <div class="k-calgrid">${heads}${cells}</div>
    </div>`;
  box.querySelectorAll("[data-cm]").forEach((b) => (b.onclick = () => { kCalMonth = new Date(y, mo + Number(b.dataset.cm), 1); drawCal(); }));
  box.querySelectorAll("[data-jd]").forEach((b) => (b.onclick = () => {
    const d = b.dataset.jd;
    kMonth = new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, 1);
    kitchenPlan(false, d);
  }));
}

// A "target" is one day's list of items — a calendar day or a menu's Day N — so the same pickers work for both
const dayLabel = (day) => new Date(day + "T12:00:00").toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const planT = (day) => ({
  key: day, label: dayLabel(day),
  get: () => kPlan[day] || [],
  put: async (items) => { await setDoc(doc(db, "clients", KIT, "plan", day.slice(0, 7)), { days: { [day]: items } }, { merge: true }); kPlan[day] = items; }
});
const mealClass = (m) => "m-" + String(m || "Dinner").toLowerCase();

// Rows for one day's items (recipes, notes, loose ingredients), sorted by meal
function itemRows(list, key) {
  return list.map((it, idx) => ({ ...it, idx })).sort((a, b) => MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal)).map((it) => {
    if (it.kind === "note") return `<button type="button" class="k-meal k-note" data-ed="${key}|${it.idx}"><span class="k-noimg">📝</span><span class="k-mtitle">${esc(it.text)}</span></button>`;
    if (it.kind === "ing") return `<button type="button" class="k-meal k-ingrow ${mealClass(it.meal)}" data-ed="${key}|${it.idx}"><span class="k-noimg">🥕</span><span class="k-mtitle">${esc(it.text)}</span><span class="k-mlabel">${esc(it.meal || "")}</span></button>`;
    const r = (kRecipes || []).find((x) => x.id === it.rid);
    const pic = r && r.photo ? `<img src="${esc(r.photo)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'k-noimg',textContent:'🍲'}))">` : `<span class="k-noimg">🍲</span>`;
    return `<a class="k-meal ${mealClass(it.meal)}" href="#/kitchen/cook/${esc(it.rid)}">${pic}<span class="k-mtitle">${esc(r ? r.title : it.title)}</span><span class="k-mlabel">${esc(it.meal)}</span></a>`;
  }).join("");
}
// Wire the ＋ buttons and note/ingredient rows inside a box; targetFor(key) gives the target
function wireDays(box, targetFor, menuItems) {
  box.querySelectorAll("[data-add]").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); plusMenu(b, targetFor(b.dataset.add), menuItems); }));
  box.querySelectorAll(".k-meal").forEach((a) => (a.oncontextmenu = (e) => e.preventDefault()));
  box.querySelectorAll("[data-ed]").forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.ed.split("|"); textSheet(targetFor(k), null, Number(i)); }));
}

function drawDays() {
  const today = ymd(new Date());
  const n = new Date(kMonth.getFullYear(), kMonth.getMonth() + 1, 0).getDate();
  let html = "";
  for (let i = 1; i <= n; i++) {
    const d = new Date(kMonth.getFullYear(), kMonth.getMonth(), i), k = ymd(d);
    html += `<div class="k-day${k === today ? " is-today" : ""}" id="k-d-${k}">
      <div class="k-date"><b>${i}</b><span>${d.toLocaleDateString(undefined, { weekday: "short" })}</span></div>
      <div class="k-meals">${itemRows(kPlan[k] || [], k)}</div>
      <button class="k-plus" type="button" data-add="${k}" aria-label="Add to ${esc(d.toDateString())}">＋</button>
    </div>`;
  }
  $("k-days").innerHTML = html;
  wireDays($("k-days"), planT);
}

// The small menu that opens from a day's ＋ (like Plan to Eat)
const PLUS_ITEMS = [["recipe", "Plan recipe"], ["ingredients", "Ingredients"], ["notes", "Plan notes"], ["menu", "Plan menu"], ["queue", "Plan from queue"], ["frozen", "Plan frozen meal"]];
const PLUS_READY = ["recipe", "notes", "ingredients", "menu"];
function plusMenu(btn, t, onlyItems) {
  const open = document.querySelector(".k-pop");
  if (open) { const same = open.dataset.day === t.key; open.remove(); if (same) return; }
  const pop = document.createElement("div");
  pop.className = "k-pop"; pop.dataset.day = t.key; pop.setAttribute("role", "menu");
  pop.innerHTML = PLUS_ITEMS.filter(([k]) => !onlyItems || onlyItems.includes(k)).map(([k, l]) => PLUS_READY.includes(k)
    ? `<button type="button" role="menuitem" data-pk="${k}">${l}</button>`
    : `<button type="button" role="menuitem" data-pk="${k}" disabled>${l}<span class="k-soon">soon</span></button>`).join("");
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  let top = r.bottom + window.scrollY + 4;
  if (r.bottom + h + 8 > window.innerHeight) top = r.top + window.scrollY - h - 4;
  pop.style.top = top + "px";
  pop.style.left = Math.max(8, r.right + window.scrollX - w) + "px";
  const close = () => { pop.remove(); document.removeEventListener("click", outside, true); window.removeEventListener("hashchange", close); };
  const outside = (e) => { if (!pop.contains(e.target) && e.target !== btn) close(); };
  setTimeout(() => document.addEventListener("click", outside, true), 0);
  window.addEventListener("hashchange", close);
  const on = (k, fn) => { const b = pop.querySelector(`[data-pk="${k}"]`); if (b) b.onclick = () => { close(); fn(); }; };
  on("recipe", () => planPicker(t));
  on("notes", () => textSheet(t, "note"));
  on("ingredients", () => textSheet(t, "ing"));
  on("menu", () => menuChooser(t.key));
}

// Open a bottom sheet; returns { sheet, close }
function openSheet() {
  const sheet = document.createElement("div");
  sheet.className = "k-sheet";
  document.body.appendChild(sheet); document.body.style.overflow = "hidden";
  const close = () => { sheet.remove(); document.body.style.overflow = ""; };
  sheet.addEventListener("click", (e) => { if (e.target === sheet) close(); });
  return { sheet, close };
}
const saveErr = (el, e) => { if (el) { el.textContent = "Didn't save" + (e && e.code ? ` (${e.code})` : "") + ". Tell Claude what this says."; el.className = "small error"; } };

// Add or edit a day's note or loose ingredients (kind: "note" | "ing"; idx = editing an existing one)
function textSheet(t, kind, idx) {
  const editing = Number.isInteger(idx);
  const it = editing ? t.get()[idx] : null;
  if (editing) { if (!it) return; kind = it.kind; }
  const isNote = kind === "note";
  let meal = (it && it.meal) || "Dinner";
  const { sheet, close } = openSheet();
  const title = (editing ? "Edit " : "Add ") + (isNote ? "note" : "ingredient" + (editing ? "" : "s"));
  sheet.innerHTML = `<form class="k-panel" id="k-tform">
      <div class="k-phead"><h2>${title}</h2><button class="link" type="button" id="k-tclose">Cancel</button></div>
      <p class="muted small">${esc(t.label)}</p>
      ${isNote ? "" : `<div class="days k-mealpick">${MEALS.map((m) => `<button class="day" type="button" data-meal="${m}" aria-pressed="${m === meal}">${m}</button>`).join("")}</div>`}
      <label for="k-ttext">${isNote ? "Note" : editing ? "Ingredient" : "Ingredients (one per line)"}</label>
      ${isNote || !editing ? `<textarea id="k-ttext" rows="${isNote ? 3 : 6}" placeholder="${isNote ? "Leftovers, eating out…" : "2 lb chicken thighs\n1 bag spinach"}">${esc(it ? it.text : "")}</textarea>`
        : `<input id="k-ttext" value="${esc(it.text)}" autocomplete="off">`}
      <button class="btn primary" type="submit">Save</button>
      <div id="k-tmsg" class="small" role="status" aria-live="polite"></div>
      ${editing ? `<button class="link del k-del" type="button" id="k-tdel">Remove</button>` : ""}
    </form>`;
  const box = sheet.querySelector("#k-ttext"); setTimeout(() => box.focus(), 50);
  sheet.querySelector("#k-tclose").onclick = close;
  sheet.querySelectorAll("[data-meal]").forEach((b) => (b.onclick = () => { meal = b.dataset.meal; sheet.querySelectorAll("[data-meal]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); }));
  const save = async (items) => { try { await t.put(items); close(); } catch (e) { saveErr(sheet.querySelector("#k-tmsg"), e); } };
  sheet.querySelector("#k-tform").onsubmit = (e) => {
    e.preventDefault();
    const val = box.value.trim();
    const cur = t.get().slice();
    if (!val) { if (editing) return save(cur.filter((_, i) => i !== idx)); return close(); }
    if (isNote) { const n = { kind: "note", text: val }; if (editing) cur[idx] = n; else cur.push(n); return save(cur); }
    if (editing) { cur[idx] = { kind: "ing", text: val, meal }; return save(cur); }
    val.split("\n").map((x) => x.trim()).filter(Boolean).forEach((x) => cur.push({ kind: "ing", text: x, meal }));
    save(cur);
  };
  if (editing) sheet.querySelector("#k-tdel").onclick = () => save(t.get().filter((_, i) => i !== idx));
}

// Pick recipes for a day, and change or remove what's already on it
function planPicker(t) {
  let meal = "Dinner", q = "";
  const { sheet, close } = openSheet();
  const save = async (items) => { try { await t.put(items); } catch (e) { saveErr(sheet.querySelector("#k-pmsg"), e); } };
  const draw = () => {
    const cur = t.get();
    const list = (kRecipes || []).filter((r) => !q || r.title.toLowerCase().includes(q.toLowerCase())).slice(0, 60);
    sheet.innerHTML = `<div class="k-panel">
      <div class="k-phead"><h2>${esc(t.label)}</h2><button class="link" type="button" id="k-pclose">Done</button></div>
      ${cur.some((it) => !it.kind) ? `<div class="k-onday">${cur.map((it, i) => it.kind ? "" : `<div class="k-onrow"><span>${esc(it.title)}</span>
          <select data-mi="${i}">${MEALS.map((m) => `<option${m === it.meal ? " selected" : ""}>${m}</option>`).join("")}</select>
          <button class="link del" type="button" data-rm="${i}">Remove</button></div>`).join("")}</div>` : ""}
      <div class="days k-mealpick">${MEALS.map((m) => `<button class="day" type="button" data-meal="${m}" aria-pressed="${m === meal}">${m}</button>`).join("")}</div>
      <input id="k-psearch" type="search" placeholder="Search recipes" value="${esc(q)}" autocomplete="off">
      <div class="k-plist">${list.map((r) => `<button type="button" class="k-prow" data-rid="${esc(r.id)}"><span>${esc(r.title)}</span><span class="k-course${r.course ? "" : " none"}">${esc(r.course || "No course")}</span></button>`).join("") || `<p class="muted small">No recipes match.</p>`}</div>
      <div id="k-pmsg" class="small" role="status"></div>
    </div>`;
    sheet.querySelector("#k-pclose").onclick = close;
    sheet.querySelectorAll("[data-meal]").forEach((b) => (b.onclick = () => { meal = b.dataset.meal; draw(); }));
    const s = sheet.querySelector("#k-psearch");
    s.oninput = (e) => { q = e.target.value; const pos = e.target.selectionStart; draw(); const n = sheet.querySelector("#k-psearch"); n.focus(); n.setSelectionRange(pos, pos); };
    sheet.querySelectorAll("[data-rid]").forEach((b) => (b.onclick = async () => {
      const r = kRecipes.find((x) => x.id === b.dataset.rid);
      await save(t.get().concat([{ rid: r.id, title: r.title, meal }])); draw();
    }));
    sheet.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => { await save(t.get().filter((_, i) => i !== Number(b.dataset.rm))); draw(); }));
    sheet.querySelectorAll("[data-mi]").forEach((sel) => (sel.onchange = async () => { await save(t.get().map((it, i) => i === Number(sel.dataset.mi) ? { ...it, meal: sel.value } : it)); draw(); }));
  };
  draw();
}

// ---------------- Kitchen · Menus: saved menus (Day 1, Day 2…) you can drop onto the plan ----------------
// Saved at clients/KIT/menus/{id} → { name, days, order, items: { "1": [ {rid,title,meal} | {kind,text,meal} ] } }
let kPView = "planner";     // planner | menus | menu
let kMenuId = null, kMenu = null, kMenus = [];
const viewSwitch = () => `<div class="days k-pview">${[["planner", "Meal Planner"], ["menus", "Menus"]].map(([k, l]) =>
  `<button type="button" class="day" data-pv="${k}" aria-pressed="${kPView === k || (k === "menus" && kPView === "menu")}">${l}</button>`).join("")}</div>`;
function wireSwitch() { document.querySelectorAll("[data-pv]").forEach((b) => (b.onclick = () => { kPView = b.dataset.pv; kitchenPlan(); })); }
const menuCount = (m) => Object.values(m.items || {}).flat().filter((it) => !it.kind).length;
function menuMeal(m) {
  const c = {}; Object.values(m.items || {}).flat().forEach((it) => { if (!it.kind) c[it.meal] = (c[it.meal] || 0) + 1; });
  return Object.keys(c).sort((a, b) => c[b] - c[a])[0] || "Dinner";
}

// Adria's saved menus from Plan to Eat (Dec 16, 2026). Filled in from her screenshots; the rest get filled as she sends them.
const MENU_SEED = [
  ["m01", "Breakfast menu", 7], ["m02", "Crockpot Lunches", 1],
  ["m03", "Month 1, Week 1", 7, { 1: [["p119", "Hearty Beef Stew"]], 2: [["p003", "Turkey Scallopine"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"], ["p066", "CAULIFLOWER “RICE”"]],
    3: [["p120", "Chicken Ratatouille with Penne"]], 4: [["p123", "Italian-Style Sausage with Rice"]], 5: [["p118", "Slow Cooker Jambalaya"]], 6: [["p017", "Bison/Venison Burgers"]], 7: [["p004", "Tamale Pie"]] }],
  ["m04", "Month 1, Week 2", 7, { 1: [["p036", "Sweet Asian Beef Stir-Fry"]], 2: [["p014", "Garlic Parmesan Roasted Asparagus"], ["p026", "Roasted Red Potatoes"], ["p001", "Honey-Dijon Turkey Cutlets"]],
    3: [["p031", "Chicken Noodle Casserole"]], 4: [["p267", "Turkey Sausage Stir-Fry"]], 5: [["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese, Frozen fish patties"]],
    6: [["p270", "Doritos Taco Salad"]], 7: [["p041", "Ole Fiesta Casserole"]] }],
  ["m05", "Month 1, Week 3", 7, { 1: [["p011", "Baked Sweet Potatoes"], ["p005", "Swiss Style Spinach"], ["p010", "Outback Steakhouse-Style Steak"]],
    2: [["p223", "Copycat KFC Green Beans Recipe"], ["p009", "All American Meat Loaf"], ["p018", "Rustic Garlic Mashed Potatoes"]],
    3: [["p159", "Classic Baked Macaroni and Cheese Recipe"], ["p101", "Southern Oven Fried Chicken"], ["p296", "Black Folks Soul Food Cabbage Recipe"]],
    4: [["ing", "Individualized Pizza’s"]], 5: [["p268", "Creamy Shrimp Alfredo Pasta"]], 6: [["p158", "Chili Con Carne"]], 7: [["p304", "Gyros"]] }],
  ["m06", "Month 1, Week 4", 7, { 1: [["p042", "Burger Heaven Casserole"]], 2: [["p264", "Family Size Turkey and Garden Vegetables"]], 3: [["p297", "Oven Baked Chicken and Peppers"]],
    4: [["p034", "Savory Sausage Stew"]], 5: [["ing", "Lemon Pepper Salmon"], ["p148", "Corn Cake"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]],
    6: [["p265", "Baked Ziti"]], 7: [["p032", "3 Bean Chili"]] }],
  ["m07", "Month 2, Week 1", 7, { 1: [["ing", "Peas"], ["ing", "Rice"], ["p035", "Smothered Steak & Onions"]],
    2: [["ing", "Steamed zucchini"], ["ing", "Bisquits"], ["p094", "CREAMY PESTO TURKEY"]], 3: [["p012", "Chicken Chowder"]], 4: [["p168", "Italian Sausage Soup With Orzo"]],
    5: [["ing", "String beans"], ["p156", "Hot Water Cornbread"], ["p022", "Air Fried Catfish Strips"]], 6: [["p298", "Homemade Hamburger Helper Recipe"]],
    7: [["ing", "Tacos (1 lb. Ground venison)"]] }],
  ["m08", "Month 2, Week 2", 7, { 1: [["p139", "Beef Bourguignon"], ["p018", "Rustic Garlic Mashed Potatoes"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]],
    2: [["p145", "Butter Turkey Curry"], ["ing", "Pasta"], ["p014", "Garlic Parmesan Roasted Asparagus"]], 3: [["p183", "Cracked Out Chicken Tater Tot Casserole"]],
    4: [["ing", "Rice"], ["ing", "Brussel Sprouts in cheese sauce"], ["p235", "No Peek Pork Chop Casserole"]], 5: [["p142", "Creamy Garlic Butter Tuscan Shrimp"]],
    6: [["p121", "Super Slow Sloppy Joes"]], 7: [["ing", "Homemade Burritos (1 lb. Ground Bison)"]] }],
  ["m09", "Month 2, Week 3", 7, { 1: [["p150", "Easy & Delicious Slow Cooker Shepherd's Pie"]],
    2: [["ing", "Brussel Sprouts"], ["p137", "Mongolian Glazed Meatballs"], ["p244", "Homemade Garlic Knots"]], 3: [["p239", "Southern-Style Chicken & Sausage"]],
    4: [["p154", "Spaghetti and Meatballs"]], 5: [["p263", "Shrimp Fried Rice"]], 6: [["p002", "Venison Nachos"]], 7: [["ing", "Chili cheese hotdogs"]] }],
  ["m10", "Month 2, Week 4", 7, { 1: [["p237", "Asian Beef Stew"], ["ing", "Jiffy Cornbread"]], 2: [["p289", "Chipotle-Style Power Bowl (Magnesium & Fiber Boosted)"]],
    3: [["p140", "Tuscan Chicken Mac And Cheese (ONE POT, STOVE TOP)"]], 4: [["p135", "Loaded Baked Potato Soup"]],
    5: [["ing", "Fried fish"], ["ing", "Hawaiian Roles"], ["p161", "Root Vegetable Fries"]], 6: [["p243", "Slow Cooker Tasty Mex Casserole"]],
    7: [["ing", "Pasta"], ["p014", "Garlic Parmesan Roasted Asparagus"], ["p046", "Szechuan Meat"]] }],
  ["m11", "Month 3, Week 1", 5], ["m12", "Month 3, Week 3", 5]
];
// [rid, title] is a recipe; ["ing", text] is a loose ingredient line. All Dinner unless a 3rd value says otherwise.
function seedItems(items) {
  const it = {};
  Object.entries(items || {}).forEach(([n, list]) => (it[n] = list.map(([a, b, meal = "Dinner"]) => a === "ing" ? { kind: "ing", text: b, meal } : { rid: a, title: b, meal })));
  return it;
}
async function seedMenus() {
  const b = writeBatch(db);
  MENU_SEED.forEach(([id, name, days, items], i) => b.set(doc(db, "clients", KIT, "menus", id), { name, days, order: i, items: seedItems(items), updatedAt: serverTimestamp() }));
  await b.commit();
}
// Fill a saved menu from MENU_SEED only while it's still completely empty (never overwrites her edits)
let menusFilled = false;
async function fillEmptyMenus(menus) {
  if (menusFilled) return; menusFilled = true;
  const b = writeBatch(db); let n = 0;
  MENU_SEED.forEach(([id, , , items]) => {
    const m = menus.find((x) => x.id === id);
    if (m && items && !Object.values(m.items || {}).some((l) => l && l.length)) { b.update(doc(db, "clients", KIT, "menus", id), { items: seedItems(items), updatedAt: serverTimestamp() }); n++; }
  });
  if (n) await b.commit();
}

// Menu fixes worked out with Adria (new dinner rules, start Feb 8, 2027). Each fix replaces that menu's days once (tracked by fixV).
const MENU_FIX = {
  m03: { v: 1, items: { 1: [["p119", "Hearty Beef Stew"], ["ing", "Serve over potatoes"]],
    2: [["p003", "Turkey Scallopine"], ["ing", "Farro (pearled)"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]],
    3: [["p120", "Chicken Ratatouille with Penne"]],
    4: [["p123", "Italian-Style Sausage with Rice"], ["ing", "No rice: the pinto beans are the starch"], ["p005", "Swiss Style Spinach"]],
    5: [["p118", "Slow Cooker Jambalaya"]], 6: [["p121", "Super Slow Sloppy Joes"], ["ing", "Use ground bison"]], 7: [["p004", "Tamale Pie"]] } },
  m04: { v: 1, items: { 1: [["p036", "Sweet Asian Beef Stir-Fry"], ["ing", "Serve over rice"]],
    2: [["p001", "Honey-Dijon Turkey Cutlets"], ["p026", "Roasted Red Potatoes"], ["p014", "Garlic Parmesan Roasted Asparagus"]],
    3: [["p031", "Chicken Noodle Casserole"]], 4: [["p047", "Marinated Pork Chops"], ["p011", "Baked Sweet Potatoes"], ["p013", "Steamed Brussels Sprouts"]],
    5: [["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese, Frozen fish patties"]], 6: [["p270", "Doritos Taco Salad"]], 7: [["p032", "3 Bean Chili"]] } },
  m07: { v: 2, items: { 1: [["p035", "Smothered Steak & Onions"], ["ing", "Rice"], ["ing", "Peas"]],
    2: [["p094", "CREAMY PESTO TURKEY"], ["ing", "Bisquits"]], 3: [["p103", "Gluten-Free Chicken Enchilada Casserole (with Turkey or Beef Option)"]],
    4: [["p092", "LEMON GARLIC PORK TENDERLOIN"], ["ing", "Pinto beans"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]],
    5: [["p022", "Air Fried Catfish Strips"], ["p025", "Baked Sweet Potato Fries"], ["ing", "String beans"]],
    6: [["p188", "Crock Pot Cheeseburger Soup"], ["ing", "Use potatoes instead of turnips"]], 7: [["p164", "Slow Cooker Lasagna"]] } },
  m09: { v: 1, items: { 1: [["p150", "Easy & Delicious Slow Cooker Shepherd's Pie"]],
    2: [["p137", "Mongolian Glazed Meatballs"], ["p244", "Homemade Garlic Knots"], ["ing", "Brussel Sprouts"]],
    3: [["p239", "Southern-Style Chicken & Sausage"], ["p011", "Baked Sweet Potatoes"]],
    4: [["p128", "Italian Sausage with Roasted Veggies"], ["ing", "White (cannellini) beans"]], 5: [["p263", "Shrimp Fried Rice"]],
    6: [["p298", "Homemade Hamburger Helper Recipe"]], 7: [["p002", "Venison Nachos"]] } },
  m10: { v: 2, items: { 1: [["p237", "Asian Beef Stew"], ["ing", "Serve over rice"]],
    2: [["p289", "Chipotle-Style Power Bowl (Magnesium & Fiber Boosted)"], ["ing", "Use roasted sweet potatoes instead of cauliflower rice"]],
    3: [["p140", "Tuscan Chicken Mac And Cheese (ONE POT, STOVE TOP)"]],
    4: [["p217", "My Dad’s BBQ Ribs"], ["ing", "Baked beans"], ["p223", "Copycat KFC Green Beans Recipe"]],
    5: [["ing", "Fried fish"], ["ing", "Jiffy Cornbread"], ["p161", "Root Vegetable Fries"]],
    6: [["p174", "Sloppy Joe Tater Tot Casserole"]], 7: [["p271", "Del Taco’s Macho Combo Burrito Recipe"]] } }
};
let menusFixed = false;
async function applyMenuFixes(menus) {
  if (menusFixed) return; menusFixed = true;
  const b = writeBatch(db); let n = 0;
  Object.entries(MENU_FIX).forEach(([id, f]) => {
    const m = menus.find((x) => x.id === id);
    if (m && (m.fixV || 0) < f.v) { b.update(doc(db, "clients", KIT, "menus", id), { items: seedItems(f.items), fixV: f.v, updatedAt: serverTimestamp() }); n++; }
  });
  if (n) await b.commit();
}

// Month 3 dinner menus (saved Dec 16, 2026). Fills only days that are still empty, so nothing she's entered gets overwritten.
// "still open" / "TBD" lines are ideas not decided yet. Weekend one-pots wait in their own menu until they're placed.
const WK_SAT = ["ing", "Bison one-pot: to place (see Month 3 Weekend one-pots)"];
const WK_SUN = ["ing", "Venison one-pot: to place (see Month 3 Weekend one-pots)"];
const MONTH3 = [
  ["m11", "Month 3, Week 1", 7, 10, { 1: [["p091", "GARLIC BUTTER-BASTED RIB-EYE"], ["ing", "Sweet potatoes"], ["ing", "Side veg: TBD (idea: roasted asparagus)"]],
    2: [["p189", "20-Minute, One-Pan Fajita Pasta"]], 3: [["ing", "Chicken: still open (idea: TikTok Chicken Cobbler)"]],
    4: [["ing", "Fried Pork Chops (recipe to add)"], ["p018", "Rustic Garlic Mashed Potatoes"], ["p013", "Steamed Brussels Sprouts"]],
    5: [["p241", "Seafood Gumbo"], ["ing", "Rice"]], 6: [WK_SAT], 7: [WK_SUN] }],
  ["m13", "Month 3, Week 2", 7, 10.5, { 1: [["p082", "BEEF AND BROCCOLI STIR-FRY"], ["ing", "Rice"]], 2: [["p294", "Turkey Broccoli Ranch Bake"], ["ing", "Potatoes"]],
    3: [["ing", "Chicken: still open (idea: Chicken Paprikash)"]], 4: [["ing", "Pork: still open (idea: Pulled BBQ Pork Sandwich with coleslaw)"]],
    5: [["p286", "Salmon Croquettes"], ["ing", "Grits"], ["ing", "Side veg: TBD (idea: collard greens)"]], 6: [WK_SAT], 7: [WK_SUN] }],
  ["m12", "Month 3, Week 3", 7, 11, { 1: [["p291", "Twice‑Baked Birria Potato"]], 2: [["p052", "Turkey Cordon Blue Casserole"], ["ing", "Rice"], ["ing", "Side veg: TBD (idea: honey-glazed carrots)"]],
    3: [["ing", "Chicken: still open (idea: Chicken Parmesan over polenta, roasted zucchini)"]], 4: [["ing", "Pork: still open (idea: Crockpot Toscana Soup with white beans)"]],
    5: [["p060", "Coconut Shrimp"], ["ing", "Sweet potatoes"], ["ing", "Side veg: TBD (idea: sugar snap peas)"]], 6: [WK_SAT], 7: [WK_SUN] }],
  ["m14", "Month 3, Week 4", 7, 11.5, { 1: [["p281", "Beef & Vegetable Pasta Bowl"]], 2: [["p049", "Turkey and Bacon Sausage Stir Fry"], ["ing", "Rice"]],
    3: [["ing", "Chicken: still open (idea: Jamaican Jerk Chicken, fried plantains, garlicky spinach)"]], 4: [["ing", "Pork: still open (idea: Red Beans with cornbread)"]],
    5: [["p070", "SESAME GINGER SALMON"], ["p026", "Roasted Red Potatoes"], ["ing", "Side veg: TBD (idea: bok choy)"]], 6: [WK_SAT], 7: [WK_SUN] }],
  ["m15", "Month 3 Weekend one-pots (to place)", 1, 12, { 1: [
    ["ing", "Set: Philly Cheesesteak Skillet (recipe to add)"], ["ing", "Set: American Goulash (recipe to add)"], ["ing", "Set: Unstuffed Cabbage Roll Skillet (recipe to add)"],
    ["ing", "Pick, waiting on OK: Greek Orzo Skillet"], ["ing", "Pick, waiting on OK: Picadillo"], ["ing", "Pick, waiting on OK: Mexican Street Corn Skillet"],
    ["ing", "Pick, waiting on OK: Cowboy Cornbread Skillet"], ["ing", "Pick, waiting on OK: Gnocchi Skillet (no mushrooms)"]] }]
];
// One-day menu changes (each runs once, tracked by dayFix_<key>). Only that day is replaced.
const DAY_FIX = {
  m04d5: { id: "m04", day: 5, items: [["p171", "Beer Battered Fish"], ["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese"]] },
  m10d2: { id: "m10", day: 2, items: [["ing", "Fried turkey cutlets (recipe to add)"], ["p011", "Baked Sweet Potatoes"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]] },
  m13d2: { id: "m13", day: 2, items: [["p294", "Turkey Broccoli Ranch Bake"], ["ing", "Potatoes (on the side)"]] },
  m14d2: { id: "m14", day: 2, items: [["p040", "Sausage & Peppers"], ["ing", "Rice"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]] },
  m11d3: { id: "m11", day: 3, items: [["p261", "TikTok Chicken Cobbler Recipe"]] },
  m13d3: { id: "m13", day: 3, items: [["p180", "Chicken Paprikash"], ["ing", "Egg noodles"]] },
  m12d3: { id: "m12", day: 3, items: [["p076", "JAMAICAN JERK CHICKEN"], ["ing", "Starch and side veg: TBD (idea: fried plantains, garlicky spinach)"]] },
  m14d3: { id: "m14", day: 3, items: [["p077", "CHICKEN PARMESAN"], ["ing", "Polenta"], ["ing", "Side veg: TBD (idea: roasted zucchini)"]] },
  m13d4: { id: "m13", day: 4, items: [["p212", "Pulled BBQ Pork Sandwich"], ["p247", "Baked Parmesan Zucchini Chips"]] },
  m12d4: { id: "m12", day: 4, items: [["p228", "Red Beans and Rice"]] },
  m12d2: { id: "m12", day: 2, items: [["p052", "Turkey Cordon Blue Casserole"], ["p182", "Garlic Parmesan Orzo"], ["ing", "Side veg: TBD (idea: honey-glazed carrots)"]] },
  m14d4: { id: "m14", day: 4, items: [["p019", "Crockpot Toscana Soup"]] },
  m14d5: { id: "m14", day: 5, items: [["p070", "SESAME GINGER SALMON"], ["p025", "Baked Sweet Potato Fries"], ["ing", "Side veg: TBD (idea: bok choy)"]] },
  m11d1: { id: "m11", day: 1, items: [["p091", "GARLIC BUTTER-BASTED RIB-EYE"], ["ing", "Sweet potatoes"], ["p014", "Garlic Parmesan Roasted Asparagus"]] },
  m12d2b: { id: "m12", day: 2, items: [["p052", "Turkey Cordon Blue Casserole"], ["p182", "Garlic Parmesan Orzo"], ["p008", "Roasted Broccoli (NuWave Oven Recipe)"]] },
  m12d5: { id: "m12", day: 5, items: [["p060", "Coconut Shrimp"], ["ing", "Sweet potatoes"], ["p223", "Copycat KFC Green Beans Recipe"]] },
  m14d3b: { id: "m14", day: 3, items: [["p077", "CHICKEN PARMESAN"], ["ing", "Polenta"], ["p015", "Zucchini Crisps"]] },
  m14d5b: { id: "m14", day: 5, items: [["p070", "SESAME GINGER SALMON"], ["p025", "Baked Sweet Potato Fries"], ["p013", "Steamed Brussels Sprouts"]] },
  m12d3b: { id: "m12", day: 3, items: [["p076", "JAMAICAN JERK CHICKEN"], ["p104", "Grilled Corn Recipe"], ["ing", "Corn on the cob"], ["p005", "Swiss Style Spinach"]] },
  m13d5: { id: "m13", day: 5, items: [["p286", "Salmon Croquettes"], ["ing", "Grits"]] },
  m13d7: { id: "m13", day: 7, items: [["p305", "15 Bean Smoked Turkey Soup with Collard Greens"], ["ing", "Use ground venison instead of the smoked turkey wings"]] },
  m12d6: { id: "m12", day: 6, items: [["ing", "Philly Cheesesteak Skillet (recipe to add), ground bison"], ["ing", "Hoagie toast"]] },
  m15d1: { id: "m15", day: 1, items: [["ing", "Placed: 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat)"],
    ["ing", "Still open: Wk 1 Sat + Sun, Wk 2 Sat, Wk 3 Sun, Wk 4 Sat + Sun"], ["ing", "Idea: Ole Fiesta Casserole (cornmeal, Wk 1 or 2 Sat)"],
    ["ing", "Still to add: Unstuffed Cabbage Roll Skillet (needs grits or beans)"]] },
  m11d6: { id: "m11", day: 6, items: [["p041", "Ole Fiesta Casserole"], ["ing", "Use ground bison"]] },
  m15d1b: { id: "m15", day: 1, items: [["ing", "Placed: Ole Fiesta Casserole (Wk 1 Sat), 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat)"],
    ["ing", "Still open: Wk 1 Sun, Wk 2 Sat, Wk 3 Sun, Wk 4 Sat + Sun"], ["ing", "Still to add: Unstuffed Cabbage Roll Skillet (needs grits or beans)"]] },
  m14d6: { id: "m14", day: 6, items: [["ing", "Cheeseburger Wraps (recipe to add), ground bison, flour tortillas"]] },
  m15d1c: { id: "m15", day: 1, items: [["ing", "Placed: Ole Fiesta Casserole (Wk 1 Sat), 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat), Cheeseburger Wraps (Wk 4 Sat)"],
    ["ing", "Still open: Wk 1 Sun, Wk 2 Sat, Wk 3 Sun, Wk 4 Sun"], ["ing", "Still to add: Unstuffed Cabbage Roll Skillet (needs grits or beans)"]] },
  m13d6: { id: "m13", day: 6, items: [["ing", "Enchilada Tamale Pie (recipe to add, from her TikTok video), ground bison"]] },
  m15d1d: { id: "m15", day: 1, items: [["ing", "Placed: Ole Fiesta Casserole (Wk 1 Sat), Enchilada Tamale Pie (Wk 2 Sat), 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat), Cheeseburger Wraps (Wk 4 Sat)"],
    ["ing", "Still open: Wk 1 Sun, Wk 3 Sun, Wk 4 Sun (venison; grits or beans)"], ["ing", "Still to add: Unstuffed Cabbage Roll Skillet (needs grits or beans)"]] },
  m11d7: { id: "m11", day: 7, items: [["ing", "Calico Beans (recipe to add: Dad's Calico Beans, The.Flavorful.Fork), ground venison; turkey bacon and pork-free baked beans"]] },
  m12d7: { id: "m12", day: 7, items: [["ing", "Unstuffed Cabbage Roll Skillet (recipe to add), ground venison, white beans instead of rice"]] },
  m14d7: { id: "m14", day: 7, items: [["ing", "Stuffed Pepper Skillet (recipe to add), ground venison, black beans instead of rice"]] },
  m15d1e: { id: "m15", day: 1, items: [["ing", "All 8 weekend one-pots placed. Recipes still to add: Philly Cheesesteak Skillet, Cheeseburger Wraps, Enchilada Tamale Pie, Calico Beans, Unstuffed Cabbage Roll Skillet, Stuffed Pepper Skillet"]] },
  m12d7b: { id: "m12", day: 7, items: [WK_SUN] },
  m14d7b: { id: "m14", day: 7, items: [WK_SUN] },
  m15d1f: { id: "m15", day: 1, items: [["ing", "Placed: Ole Fiesta (Wk 1 Sat), Calico Beans (Wk 1 Sun), Enchilada Tamale Pie (Wk 2 Sat), 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat), Cheeseburger Wraps (Wk 4 Sat)"],
    ["ing", "Still open: Wk 3 Sun, Wk 4 Sun (venison, beans; no grits on weekends)"], ["ing", "Idea: creamy white bean soup from her TikTok video"]] },
  // Dec 17, 2026 trade: tortilla pizza goes to Month 1 Wk 2 Sun; 3 Bean Chili moves to Month 3 Wk 4 Sun
  m04d7: { id: "m04", day: 7, items: [["ing", "Tortilla Triangle Pizza (recipe to add, from her TikTok video), ground venison, flour tortillas"]] },
  m04d5b: { id: "m04", day: 5, items: [["p171", "Beer Battered Fish"], ["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese"],
    ["ing", "SWAP NEEDED: Dee hates beer-battered fish. The new fried fish dinner must have no buns or bread (Sunday's pizza uses this week's bread)"]] },
  m14d7c: { id: "m14", day: 7, items: [["p032", "3 Bean Chili"], ["ing", "Use ground venison"]] },
  m12d7c: { id: "m12", day: 7, items: [["ing", "Creamy White Bean Soup (recipe to add, from her TikTok video), ground venison instead of sausage"]] },
  m04d5c: { id: "m04", day: 5, items: [["ing", "Naturalite Fried Fish (recipe to add: just the fish from her TikTok fish sandwich video, panko and flour coating)"], ["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese"]] },
  m04d5d: { id: "m04", day: 5, items: [["a001", "Naturalite Fried Fish"], ["ing", "Hamburger Buns, Tartar sauce, sliced cheddar cheese"]] },
  m11d7b: { id: "m11", day: 7, items: [["a002", "Dad's Calico Beans"]] },
  m12d7d: { id: "m12", day: 7, items: [["a003", "Creamy White Bean Soup"]] },
  m13d6b: { id: "m13", day: 6, items: [["a004", "Enchilada Tamale Pie"]] },
  m04d7b: { id: "m04", day: 7, items: [["a005", "Tortilla Triangle Pizza"]] },
  m12d6b: { id: "m12", day: 6, items: [["a006", "Philly Cheesesteak Skillet"], ["ing", "Hoagie toast"]] },
  m14d6b: { id: "m14", day: 6, items: [["a007", "Cheeseburger Wraps"]] },
  m15d1g: { id: "m15", day: 1, items: [["ing", "All 8 weekend one-pots placed: Ole Fiesta (Wk 1 Sat), Calico Beans (Wk 1 Sun), Enchilada Tamale Pie (Wk 2 Sat), 15 Bean Soup (Wk 2 Sun), Philly Cheesesteak Skillet (Wk 3 Sat), Creamy White Bean Soup (Wk 3 Sun), Cheeseburger Wraps (Wk 4 Sat), 3 Bean Chili (Wk 4 Sun, moved from Month 1 Wk 2)"],
    ["ing", "Recipes still to add: Philly Cheesesteak Skillet, Cheeseburger Wraps, Enchilada Tamale Pie, Calico Beans, Creamy White Bean Soup, Tortilla Triangle Pizza"]] }
};
let dayFixDone = false;
async function applyDayFixes(menus) {
  if (dayFixDone) return; dayFixDone = true;
  const b = writeBatch(db); let n = 0;
  Object.entries(DAY_FIX).forEach(([k, f]) => {
    const m = menus.find((x) => x.id === f.id);
    if (m && !m["dayFix_" + k]) { b.update(doc(db, "clients", KIT, "menus", f.id), { ["items." + f.day]: seedItems({ [f.day]: f.items })[f.day], ["dayFix_" + k]: true, updatedAt: serverTimestamp() }); n++; }
  });
  if (n) await b.commit();
}
let month3Done = false;
async function fillMonth3(menus) {
  if (month3Done) return; month3Done = true;
  const b = writeBatch(db); let n = 0;
  MONTH3.forEach(([id, name, days, order, items]) => {
    const m = menus.find((x) => x.id === id), seeded = seedItems(items);
    if (!m) { b.set(doc(db, "clients", KIT, "menus", id), { name, days, order, items: seeded, updatedAt: serverTimestamp() }); n++; return; }
    const upd = {};
    if ((m.days || 0) < days) upd.days = days;
    Object.entries(seeded).forEach(([d, list]) => { const cur = (m.items || {})[d]; if (!cur || !cur.length) upd["items." + d] = list; });
    if (Object.keys(upd).length) { upd.updatedAt = serverTimestamp(); b.update(doc(db, "clients", KIT, "menus", id), upd); n++; }
  });
  if (n) await b.commit();
}

function kitchenMenus() {
  const page = $("page");
  page.innerHTML = viewSwitch() + `<div id="k-mlist"><p class="muted">Loading…</p></div>
    <button id="k-newmenu" class="btn primary k-wide" type="button">＋ New Menu</button>`;
  wireSwitch();
  stopLive();
  let seeded = false;
  unsub = onSnapshot(collection(db, "clients", KIT, "menus"), async (snap) => {
    if (snap.empty && me.admin && !seeded) { seeded = true; try { await seedMenus(); } catch (e) { $("k-mlist").innerHTML = `<div class="card"><p class="error">Couldn't set up your menus${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; } return; }
    kMenus = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
    if (me.admin) fillEmptyMenus(kMenus).then(() => applyMenuFixes(kMenus)).then(() => fillMonth3(kMenus)).then(() => applyDayFixes(kMenus)).catch(() => {});
    $("k-mlist").innerHTML = kMenus.length ? `<div class="card k-menus">${kMenus.map((m) => `<button type="button" class="k-mrow" data-mid="${esc(m.id)}">
        <span><b>${esc(m.name)}</b><span class="muted small">${m.days} Day${m.days === 1 ? "" : "s"} <span class="k-badge ${mealClass(menuMeal(m))}">${menuCount(m)}</span></span></span>
        <span aria-hidden="true">›</span></button>`).join("")}</div>` : `<div class="card"><p class="muted">No saved menus yet.</p></div>`;
    $("k-mlist").querySelectorAll("[data-mid]").forEach((b) => (b.onclick = () => { kMenuId = b.dataset.mid; kPView = "menu"; kitchenPlan(); }));
  }, (e) => { $("k-mlist").innerHTML = `<div class="card"><p class="error">Couldn't load menus${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; });
  $("k-newmenu").onclick = async () => {
    const id = "m" + Date.now().toString(36);
    try {
      await setDoc(doc(db, "clients", KIT, "menus", id), { name: "New menu", days: 7, order: kMenus.length, items: {}, updatedAt: serverTimestamp() });
      kMenuId = id; kPView = "menu"; kitchenPlan();
    } catch (e) { alert("Didn't save. Tell Claude: " + (e.code || e.message)); }
  };
}

function kitchenMenu() {
  const page = $("page");
  const ref = doc(db, "clients", KIT, "menus", kMenuId);
  const menuT = (n) => ({
    key: String(n), label: (kMenu ? kMenu.name + " · " : "") + "Day " + n,
    get: () => ((kMenu && kMenu.items) || {})[n] || [],
    put: async (items) => { await updateDoc(ref, { ["items." + n]: items, updatedAt: serverTimestamp() }); kMenu.items = { ...(kMenu.items || {}), [n]: items }; }
  });
  page.innerHTML = viewSwitch() + `<div class="k-top"><button type="button" class="link k-back" id="k-mback">‹ Menus</button></div><div id="k-medit"><p class="muted">Loading…</p></div>`;
  wireSwitch();
  $("k-mback").onclick = () => { kPView = "menus"; kitchenPlan(); };
  stopLive();
  let firstDraw = true;
  unsub = onSnapshot(ref, (snap) => {
    if (!snap.exists()) { kPView = "menus"; return kitchenPlan(); }
    kMenu = { id: snap.id, ...snap.data() };
    const m = kMenu, box = $("k-medit");
    const focused = document.activeElement && document.activeElement.id === "k-mname-in";
    let days = "";
    for (let n = 1; n <= m.days; n++) days += `<div class="k-day"><div class="k-date"><b>${n}</b><span>Day</span></div>
        <div class="k-meals">${itemRows((m.items || {})[n] || [], String(n))}</div>
        <button class="k-plus" type="button" data-add="${n}" aria-label="Add to day ${n}">＋</button></div>`;
    if (firstDraw || !focused) box.innerHTML = `<div class="card k-mhead">
        <input id="k-mname-in" class="k-mname-in" value="${esc(m.name)}" aria-label="Menu name" autocomplete="off">
        <span class="k-badge ${mealClass(menuMeal(m))}">${menuCount(m)}</span>
        <div class="k-step"><button type="button" class="day" id="k-dminus" aria-label="One less day">−</button><span>${m.days} Day${m.days === 1 ? "" : "s"}</span><button type="button" class="day" id="k-dplus" aria-label="One more day">＋</button></div>
      </div>
      <div id="k-mdays">${days}</div>
      <button type="button" class="btn k-wide" id="k-addweek">＋ Add a Week</button>
      <button type="button" class="btn primary k-wide" id="k-planmenu">📅 Plan Menu</button>
      <button type="button" class="link del k-del" id="k-mdel">Delete this menu</button>
      <div id="k-mmsg" class="small" role="status" aria-live="polite"></div>`;
    else $("k-mdays").innerHTML = days;
    firstDraw = false;
    wireDays($("k-mdays"), menuT, ["recipe", "ingredients", "notes"]);
    const err = (e) => saveErr($("k-mmsg"), e);
    $("k-mname-in").onchange = (e) => { const v = e.target.value.trim(); if (v && v !== m.name) updateDoc(ref, { name: v, updatedAt: serverTimestamp() }).catch(err); };
    $("k-dplus").onclick = () => updateDoc(ref, { days: m.days + 1 }).catch(err);
    $("k-addweek").onclick = () => updateDoc(ref, { days: m.days + 7 }).catch(err);
    $("k-dminus").onclick = () => {
      if (m.days <= 1) return;
      const last = (m.items || {})[m.days] || [];
      if (last.length && !confirm(`Day ${m.days} has ${last.length} thing${last.length === 1 ? "" : "s"} on it. Remove that day?`)) return;
      const up = { days: m.days - 1 }; if (last.length) up["items." + m.days] = deleteField();
      updateDoc(ref, up).catch(err);
    };
    $("k-planmenu").onclick = () => planMenuSheet(m);
    $("k-mdel").onclick = async () => {
      if (!confirm(`Delete the menu "${m.name}"? This can't be undone. Meals already on your calendar stay.`)) return;
      try { stopLive(); await deleteDoc(ref); kPView = "menus"; kitchenPlan(); } catch (e) { err(e); }
    };
  }, (e) => { $("k-medit").innerHTML = `<div class="card"><p class="error">Couldn't load this menu${e && e.code ? " (" + esc(e.code) + ")" : ""}. Tell Claude what this says.</p></div>`; });
}

// Choose the first day, then drop the menu onto the calendar
function planMenuSheet(m, startDay) {
  const { sheet, close } = openSheet();
  sheet.innerHTML = `<form class="k-panel" id="k-pmform">
      <div class="k-phead"><h2>Plan "${esc(m.name)}"</h2><button class="link" type="button" id="k-pmclose">Cancel</button></div>
      <label for="k-pmdate">Day 1 starts on</label>
      <input id="k-pmdate" type="date" value="${startDay || ymd(new Date())}" required>
      <p class="muted small">${m.days} day${m.days === 1 ? "" : "s"}, ${menuCount(m)} recipe${menuCount(m) === 1 ? "" : "s"}. They're added to what's already planned; nothing gets replaced.</p>
      <button class="btn primary" type="submit">Plan it</button>
      <div id="k-pmmsg" class="small" role="status" aria-live="polite"></div>
    </form>`;
  sheet.querySelector("#k-pmclose").onclick = close;
  sheet.querySelector("#k-pmform").onsubmit = async (e) => {
    e.preventDefault();
    const start = sheet.querySelector("#k-pmdate").value; if (!start) return;
    const btn = sheet.querySelector("button[type=submit]"); btn.disabled = true;
    try { await planMenuAt(m, start); close(); kPView = "planner"; kMonth = new Date(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, 1); kitchenPlan(false, start); }
    catch (err) { btn.disabled = false; saveErr(sheet.querySelector("#k-pmmsg"), err); }
  };
}
async function planMenuAt(m, start) {
  const s = new Date(start + "T12:00:00"), byMonth = {};
  for (let n = 1; n <= m.days; n++) {
    const items = ((m.items || {})[n] || []); if (!items.length) continue;
    const d = new Date(s); d.setDate(s.getDate() + n - 1);
    const k = ymd(d); (byMonth[k.slice(0, 7)] = byMonth[k.slice(0, 7)] || {})[k] = items;
  }
  for (const [mk, days] of Object.entries(byMonth)) {
    const snap = await getDoc(doc(db, "clients", KIT, "plan", mk));
    const have = (snap.exists() && snap.data().days) || {};
    const out = {}; Object.entries(days).forEach(([k, items]) => (out[k] = (have[k] || []).concat(items)));
    await setDoc(doc(db, "clients", KIT, "plan", mk), { days: out }, { merge: true });
  }
}
// From a calendar day's ＋ → Plan menu: pick which menu
async function menuChooser(day) {
  const { sheet, close } = openSheet();
  sheet.innerHTML = `<div class="k-panel"><div class="k-phead"><h2>Plan a menu</h2><button class="link" type="button" id="k-mcclose">Cancel</button></div><p class="muted">Loading…</p></div>`;
  sheet.querySelector("#k-mcclose").onclick = close;
  let list = [];
  try { list = (await getDocs(collection(db, "clients", KIT, "menus"))).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name)); }
  catch (e) { sheet.querySelector(".k-panel p").textContent = "Couldn't load menus. Tell Claude: " + (e.code || e.message); return; }
  sheet.querySelector(".k-panel").innerHTML = `<div class="k-phead"><h2>Plan a menu</h2><button class="link" type="button" id="k-mcclose">Cancel</button></div>
    <p class="muted small">Day 1 goes on ${esc(dayLabel(day))}.</p>
    <div class="k-plist">${list.map((m) => `<button type="button" class="k-prow" data-mid="${esc(m.id)}"><span>${esc(m.name)}</span><span class="muted small">${m.days} Day${m.days === 1 ? "" : "s"} <span class="k-badge ${mealClass(menuMeal(m))}">${menuCount(m)}</span></span></button>`).join("") || `<p class="muted small">No saved menus yet. Make one under Menus.</p>`}</div>`;
  sheet.querySelector("#k-mcclose").onclick = close;
  sheet.querySelectorAll("[data-mid]").forEach((b) => (b.onclick = () => { close(); planMenuSheet(list.find((m) => m.id === b.dataset.mid), day); }));
}

// ---------------- Import (Adria only) ----------------
$("import-file").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (f) await importText(await f.text());
};
$("import-go").onclick = async () => {
  const t = $("import-text").value.trim();
  if (t && await importText(t)) $("import-text").value = "";
};
async function importText(text) {
  const out = $("import-msg");
  try {
    let data;
    try { data = JSON.parse(text.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")); }
    catch (e) { out.textContent = `That looks cut off (I got ${text.length.toLocaleString()} characters). Ask Claude to split it into smaller pieces.`; out.dataset.kind = "error"; return false; }
    if (data.kind !== "uniquely-soaring-import" || !/^[A-Za-z]+$/.test(data.client || "")) throw new Error("not ours");
    // Small fix: change one value inside a saved document, e.g. {"fix":{"doc":"info/plans-b","field":["plans","thu","by","5-10"],"value":...}}
    if (data.fix) {
      const f = data.fix;
      if (!/^[a-z]+\/[a-z-]+$/i.test(f.doc || "") || !Array.isArray(f.field) || !f.field.length) throw new Error("bad fix");
      await updateDoc(doc(db, "clients", data.client, ...f.doc.split("/")), new FieldPath(...f.field), f.value);
      out.textContent = "Fixed ✓"; out.dataset.kind = "ok";
      return true;
    }
    // Add blocks to a schedule without touching the others, e.g. {"add":{"plans":["current","sdp"],"items":[...]}}
    // A block already there (same days and times) is skipped.
    if (data.add) {
      const plansIn = (data.add.plans || []).filter((p) => ["current", "sdp"].includes(p));
      if (!plansIn.length || !Array.isArray(data.add.items) || !data.add.items.length) throw new Error("bad add");
      let n = 0;
      for (const pl of plansIn) {
        const ref = doc(db, "clients", data.client, "schedule", pl), snap = await getDoc(ref);
        const items = (snap.exists() && snap.data().items) || [];
        const fresh = data.add.items.filter((a) => !items.some((it) => it.s === a.s && it.e === a.e && (a.d || []).every((x) => (it.d || []).includes(x))));
        if (fresh.length) { await setDoc(ref, { items: items.concat(fresh) }, { merge: true }); n += fresh.length; }
      }
      out.textContent = n ? `Added ${n} block${n > 1 ? "s" : ""} ✓` : "Already there ✓"; out.dataset.kind = "ok";
      location.hash = "#/c/" + data.client + "/schedule"; route();
      return true;
    }
    const batch = writeBatch(db);
    const top = { label: data.label || "Client: " + data.client, updatedAt: serverTimestamp() };
    if (data.switchDate) top.switchDate = data.switchDate;
    batch.set(doc(db, "clients", data.client), top, { merge: true });
    (data.todos || []).forEach((t) => batch.set(doc(db, "clients", data.client, "todos", t.id), { text: t.text, status: t.status, due: t.due || null, doneAt: t.doneAt || null }));
    Object.entries(data.schedules || {}).forEach(([k, items]) => batch.set(doc(db, "clients", data.client, "schedule", k), { items }));
    (data.staff || []).forEach((s) => batch.set(doc(db, "clients", data.client, "staff", s.id), s));
    if (data.services) batch.set(doc(db, "clients", data.client, "info", "services"), { list: data.services });
    if (data.goals) batch.set(doc(db, "clients", data.client, "info", "goals"), data.goals);
    if (data.plans) batch.set(doc(db, "clients", data.client, "info", "plans-a"), data.plans);
    if (data.plans2) batch.set(doc(db, "clients", data.client, "info", "plans-b"), data.plans2);
    if (data.upcoming) batch.set(doc(db, "clients", data.client, "info", "upcoming"), { list: data.upcoming });
    if (data.iep) {
      // goals can come in more than one paste: new ones are added to what's already saved
      const cur = await getDoc(doc(db, "clients", data.client, "info", "iep"));
      const old = cur.exists() ? cur.data() : { goals: [], team: {} };
      const ids = new Set((data.iep.goals || []).map((g) => g.id));
      batch.set(doc(db, "clients", data.client, "info", "iep"), { team: { ...(old.team || {}), ...(data.iep.team || {}) }, goals: (old.goals || []).filter((g) => !ids.has(g.id)).concat(data.iep.goals || []) });
    }
    Object.entries(data.people || {}).forEach(([pid, v]) => batch.set(doc(db, "clients", data.client, "people", pid), v, { merge: true }));
    await batch.commit();
    const parts = [];
    if (data.todos) parts.push(data.todos.length + " to-dos");
    if (data.schedules) parts.push("schedule");
    if (data.staff) parts.push(data.staff.length + " staff");
    if (data.services) parts.push("services");
    if (data.goals) parts.push("goals");
    if (data.plans || data.plans2) parts.push("day program plans");
    if (data.iep) parts.push((data.iep.goals || []).length + " IEP goals");
    if (data.upcoming) parts.push("coming up");
    if (data.people) parts.push("schedule");
    out.textContent = `Imported ${top.label}: ${parts.join(", ")}. ✓`;
    out.dataset.kind = "ok";
    await loadAccess(me.user);
    if (!me.clients.some((c) => c.id === data.client)) me.clients.push({ id: data.client, label: top.label });
    location.hash = "#/c/" + data.client + "/" + (data.client === "SUP" ? (Object.keys(data.people || {})[0] || "") : data.todos ? "todo" : data.goals ? "goals" : data.iep ? "iep" : (data.plans || data.plans2 || data.upcoming) ? "schedule" : "staffing");
    route();
    return true;
  } catch (err) {
    out.textContent = "That didn't save" + (err && err.code ? ` (${err.code})` : "") + ". Tell Claude what this says.";
    out.dataset.kind = "error";
    return false;
  }
}

// ---------------- Copy for Claude (Adria only) ----------------
// Gathers everything saved for every client so Adria can paste it to Claude to check.
const plain = (v) => {
  if (v && typeof v.toDate === "function") return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
};
async function gatherForClaude() {
  const out = { kind: "uniquely-soaring-snapshot", takenAt: new Date().toISOString(), clients: {} };
  const ids = (await getDocs(collection(db, "clients"))).docs.map((d) => d.id);
  for (const id of ids) {
    const c = {};
    const top = await getDoc(doc(db, "clients", id)).catch(() => null);
    c.client = top && top.exists() ? plain(top.data()) : null;
    for (const sub of ["todos", "schedule", "staff", "info", "people"]) {
      const snap = await getDocs(collection(db, "clients", id, sub)).catch(() => null);
      if (snap && !snap.empty) c[sub] = Object.fromEntries(snap.docs.map((d) => [d.id, plain(d.data())]));
    }
    if (id === "SUP" && c.people) {
      for (const pid of Object.keys(c.people)) {
        const t = await getDocs(collection(db, "clients", "SUP", "people", pid, "todos")).catch(() => null);
        if (t && !t.empty) c.people[pid].todos = Object.fromEntries(t.docs.map((d) => [d.id, plain(d.data())]));
      }
    }
    for (const sub of ["sessions", "iepdata"]) {
      const snap = await getDocs(collection(db, "clients", id, sub)).catch(() => null);
      if (snap && !snap.empty) c[sub + "Count"] = snap.size;
    }
    out.clients[id] = c;
  }
  return JSON.stringify(out);
}
$("copy-claude").onclick = async () => {
  const msg = $("copy-msg"), box = $("copy-out");
  msg.textContent = "Gathering everything…"; msg.className = "small";
  box.hidden = true;
  const job = gatherForClaude();
  try {
    // Safari needs the copy to start right on the tap, so hand it the work in progress
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": job.then((t) => new Blob([t], { type: "text/plain" })) })]);
    msg.textContent = "Copied ✓ Now paste it in your chat with Claude."; msg.className = "small ok";
  } catch (e) {
    try {
      const t = await job;
      box.value = t; box.hidden = false; box.focus(); box.select();
      msg.textContent = "Tap in the box, Select All, then Copy, and paste it to Claude."; msg.className = "small";
    } catch (e2) { msg.textContent = "Couldn't gather it. Tell Claude what happened."; msg.className = "small error"; }
  }
};

// ---------------- Start ----------------
onAuthStateChanged(auth, async (user) => {
  stopLive();
  if (!user) { me = { user: null, admin: false, clients: [] }; show("signin"); return; }
  show("loading");
  await loadAccess(user);
  route();
  if (me.admin) adminSweep();
});
