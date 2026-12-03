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
  "dlipscomb.soaring@gmail.com": "EzW"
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
