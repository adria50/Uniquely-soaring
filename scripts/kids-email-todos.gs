/**
 * Uniquely Soaring: kids' emails -> To-do tab
 * Runs on Google (Adria's Gmail), every 5 minutes. No Claude needed.
 *
 * Every new kids' email (anything delivered to 3weissburgs) becomes ONE to-do
 * per email conversation, on that child's To-do tab:
 *   sent to Uriayah (ujourni.soaring) -> AW
 *   sent to Dee (dlipscomb.soaring)   -> EzW
 *   everyone else                     -> EdW (Adria's)
 * Ads and social emails are skipped. Emails from Adria or the supervisors
 * themselves don't start a to-do.
 *
 * One-time setup: run "setup" once and tap Allow.
 */

const PROJECT = "uniquely-soaring";
const KIDS_INBOX = "3weissburgs@gmail.com";
const SUPERVISORS = {
  "ujourni.soaring@gmail.com": "AW",
  "dlipscomb.soaring@gmail.com": "EzW",
  "dlipsmic@gmail.com": "EzW"          // Dee's other address
};
const NO_SUPERVISOR_CHILD = "EdW";
const TEAM = ["adriaweissburg@gmail.com", KIDS_INBOX].concat(Object.keys(SUPERVISORS));

// Run this once. It starts the 5-minute timer and does a first check.
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("checkKidsEmail").timeBased().everyMinutes(5).create();
  checkKidsEmail();
  Logger.log("All set. Checking every 5 minutes.");
}

function checkKidsEmail() {
  const q = "deliveredto:" + KIDS_INBOX + " newer_than:1d -category:promotions -category:social";
  const threads = GmailApp.search(q, 0, 50);
  const seen = PropertiesService.getScriptProperties();
  threads.forEach(function (th) {
    const id = th.getId();
    if (seen.getProperty("t_" + id)) return; // already added
    const msgs = th.getMessages();
    // newest message NOT from Adria or a supervisor
    let m = null;
    for (let i = msgs.length - 1; i >= 0; i--) { if (!isTeam(msgs[i].getFrom())) { m = msgs[i]; break; } }
    if (!m) return;
    const child = whichChild(msgs);
    const ok = addTodo(child, id, m, th);
    if (ok) seen.setProperty("t_" + id, child);
  });
  cleanupSeen(seen);
  processFillNotes();
  oneTimeCleanup();
}

function whichChild(msgs) {
  const all = msgs.map(function (m) { return (m.getTo() + "," + m.getCc() + "," + m.getFrom()).toLowerCase(); }).join(",");
  for (const addr in SUPERVISORS) { if (all.indexOf(addr) !== -1) return SUPERVISORS[addr]; }
  return NO_SUPERVISOR_CHILD;
}

function isTeam(from) {
  const f = String(from).toLowerCase();
  return TEAM.some(function (a) { return f.indexOf(a) !== -1; });
}

function senderName(from) {
  const m = String(from).match(/^\s*"?([^"<]+?)"?\s*</);
  return m ? m[1].trim() : String(from).replace(/[<>]/g, "").trim();
}

// Writes clients/{child}/todos/gm-{threadId}. Never overwrites: if it's already there, it's left alone.
function addTodo(child, threadId, m, th) {
  const subject = th.getFirstMessageSubject() || "(no subject)";
  const from = senderName(m.getFrom());
  const url = "https://firestore.googleapis.com/v1/projects/" + PROJECT +
    "/databases/(default)/documents/clients/" + child + "/todos?documentId=gm-" + threadId;
  const body = { fields: {
    text: { stringValue: subject },
    status: { stringValue: "todo" },
    due: { nullValue: null },
    doneAt: { nullValue: null },
    filled: { booleanValue: false },
    createdBy: { stringValue: "email script" },
    createdAt: { timestampValue: new Date().toISOString() },
    email: { mapValue: { fields: {
      from: { stringValue: from },
      subject: { stringValue: subject },
      threadId: { stringValue: threadId },
      date: { timestampValue: m.getDate().toISOString() },
      link: { stringValue: "https://mail.google.com/mail/u/0/#all/" + threadId }
    } } }
  } };
  const res = UrlFetchApp.fetch(url, {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 200 || code === 409) return true; // added, or was already there
  Logger.log("Couldn't add " + threadId + " (" + code + "): " + res.getContentText().slice(0, 300));
  return false;
}

// Forget threads older than 3 days (the search only looks back 1 day anyway)
function cleanupSeen(seen) {
  const all = seen.getProperties();
  const keys = Object.keys(all);
  if (keys.length < 400) return;
  keys.slice(0, keys.length - 300).forEach(function (k) { seen.deleteProperty(k); });
}

// ---------- Fixing a to-do that landed on the wrong child ----------
// Copies clients/{fromChild}/todos/{todoId} to clients/{toChild}/todos/{todoId}, then removes the old one.
function moveTodo(fromChild, toChild, todoId) {
  const base = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents/clients/";
  const auth = { Authorization: "Bearer " + ScriptApp.getOAuthToken() };
  const got = UrlFetchApp.fetch(base + fromChild + "/todos/" + todoId, { headers: auth, muteHttpExceptions: true });
  if (got.getResponseCode() !== 200) { Logger.log("Not found on " + fromChild + ": " + todoId); return; }
  const fields = JSON.parse(got.getContentText()).fields;
  const put = UrlFetchApp.fetch(base + toChild + "/todos?documentId=" + todoId, {
    method: "post", contentType: "application/json", headers: auth,
    payload: JSON.stringify({ fields: fields }), muteHttpExceptions: true
  });
  if (put.getResponseCode() !== 200 && put.getResponseCode() !== 409) {
    Logger.log("Couldn't add to " + toChild + " (" + put.getResponseCode() + "): " + put.getContentText().slice(0, 300));
    return;
  }
  UrlFetchApp.fetch(base + fromChild + "/todos/" + todoId, { method: "delete", headers: auth, muteHttpExceptions: true });
  PropertiesService.getScriptProperties().setProperty("t_" + todoId.replace(/^gm-/, ""), toChild);
  Logger.log("Moved " + todoId + " from " + fromChild + " to " + toChild);
}

// One-time cleanup, runs by itself once: Ezriel's weekly summary (Dec 4) landed on Edward's tab.
// It's an update only, so it goes to Ezriel's tab already marked done.
function oneTimeCleanup() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty("cleanup_dec4")) return;
  moveTodo("EdW", "EzW", "gm-1a24365b4fb317fc");
  const url = "https://firestore.googleapis.com/v1/projects/" + PROJECT +
    "/databases/(default)/documents/clients/EzW/todos/gm-1a24365b4fb317fc?currentDocument.exists=true" +
    "&updateMask.fieldPaths=status&updateMask.fieldPaths=doneAt";
  UrlFetchApp.fetch(url, {
    method: "patch", contentType: "application/json",
    headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
    payload: JSON.stringify({ fields: { status: { stringValue: "done" }, doneAt: { integerValue: String(Date.now()) } } }),
    muteHttpExceptions: true
  });
  props.setProperty("cleanup_dec4", "1");
}

// ---------- Claude's fill-ins ----------
// Claude leaves a draft in Gmail with subject "US-FILL <child> <todoId>" and a body that is
// base64 of {"ask": "...", "due": "YYYY-MM-DD", "reply": "..."}. This copies it onto the
// to-do and deletes the draft. If the to-do isn't on the site yet, the draft waits for next time.
function processFillNotes() {
  GmailApp.getDrafts().forEach(function (d) {
    const msg = d.getMessage();
    const m = String(msg.getSubject()).match(/^US-FILL\s+(EdW|AW|EzW)\s+(gm-[A-Za-z0-9]+)/);
    if (!m) return;
    let data;
    try {
      const raw = msg.getPlainBody().replace(/[^A-Za-z0-9+/=]/g, "");
      data = JSON.parse(Utilities.newBlob(Utilities.base64Decode(raw)).getDataAsString("UTF-8"));
    } catch (e) { Logger.log("Bad fill note " + m[2] + ": " + e); return; }
    const fields = {
      ask: { stringValue: String(data.ask || "") },
      reply: { stringValue: String(data.reply || "") },
      filled: { booleanValue: true }
    };
    const mask = ["ask", "reply", "filled"];
    if (/^\d{4}-\d{2}-\d{2}$/.test(data.due || "")) { fields.due = { stringValue: data.due }; mask.push("due"); }
    // "No reply needed" emails are just updates: mark them done so they leave the To-do list (still under Done).
    if (/^\s*no reply needed/i.test(String(data.ask || ""))) {
      fields.status = { stringValue: "done" };
      fields.doneAt = { integerValue: String(Date.now()) };
      mask.push("status", "doneAt");
    }
    // Use the tab the script actually put it on, in case the note guessed a different child.
    const child = PropertiesService.getScriptProperties().getProperty("t_" + m[2].replace(/^gm-/, "")) || m[1];
    const url = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents/clients/" +
      child + "/todos/" + m[2] + "?currentDocument.exists=true&" + mask.map(function (f) { return "updateMask.fieldPaths=" + f; }).join("&");
    const res = UrlFetchApp.fetch(url, {
      method: "patch", contentType: "application/json",
      headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      payload: JSON.stringify({ fields: fields }), muteHttpExceptions: true
    });
    if (res.getResponseCode() === 200) d.deleteDraft();
    else Logger.log("Fill note waiting " + m[2] + " (" + res.getResponseCode() + ")");
  });
}
