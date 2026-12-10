/**
 * Uniquely Soaring: "Send reply" button
 * Lives in the 3weissburgs@gmail.com account, so replies send FROM 3weissburgs.
 *
 * The website sends: who is signed in (their sign-in pass), which child, the email's
 * subject and sender, and the reply text. This script checks the person is allowed,
 * finds the email in 3weissburgs, and sends the reply in that same conversation
 * (reply-all, so anyone Cc'd stays on it).
 *
 * One-time setup (in 3weissburgs): Deploy > New deployment > Web app,
 *   Execute as: Me (3weissburgs)   Who has access: Anyone
 * then copy the web app link and give it to Claude.
 */

const FIREBASE_API_KEY = "AIzaSyDyDA5d9rxgxVWIWlTfUMJiy27IKVI3Bo0";

// Who may send, and for which child. "*" = any child.
const ALLOWED = {
  "adriaweissburg@gmail.com": "*",
  "dlipscomb.soaring@gmail.com": "EzW",
  "ujourni.soaring@gmail.com": "AW"
};
const TEAM = ["adriaweissburg@gmail.com", "3weissburgs@gmail.com", "dlipscomb.soaring@gmail.com",
  "ujourni.soaring@gmail.com", "dlipsmic@gmail.com"];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const who = signedInEmail(req.idToken);
    if (!who) return out({ ok: false, error: "Please sign in again, then try sending." });
    const may = ALLOWED[who];
    if (!may || (may !== "*" && may !== req.child)) return out({ ok: false, error: "You can't send replies for this child." });
    const body = String(req.reply || "").trim();
    if (!body) return out({ ok: false, error: "The reply is empty." });
    if (/\[[^\]]*\]/.test(body)) return out({ ok: false, error: "Fill in the [blanks] first." });

    const msg = findMessage(req);
    if (!msg) return out({ ok: false, error: "Couldn't find that email in the kids' inbox." });
    msg.replyAll(body);
    return out({ ok: true, to: msg.getFrom() });
  } catch (err) {
    return out({ ok: false, error: "Something went wrong: " + err });
  }
}

// Checks the website's sign-in pass with Google and returns that person's email.
function signedInEmail(idToken) {
  if (!idToken) return null;
  const res = UrlFetchApp.fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + FIREBASE_API_KEY, {
    method: "post", contentType: "application/json",
    payload: JSON.stringify({ idToken: idToken }), muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) return null;
  const u = (JSON.parse(res.getContentText()).users || [])[0];
  return u && u.email ? String(u.email).toLowerCase() : null;
}

// The newest message in the conversation from someone outside the team (the one to answer).
function findMessage(req) {
  let threads = [];
  if (req.msgId) threads = GmailApp.search("rfc822msgid:" + req.msgId);
  if (!threads.length && req.subject) {
    const subj = String(req.subject).replace(/"/g, "").replace(/^(re|fwd?):\s*/i, "");
    threads = GmailApp.search('subject:"' + subj + '" newer_than:60d', 0, 10);
  }
  const fromName = String(req.from || "").toLowerCase();
  let best = null;
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      const f = m.getFrom().toLowerCase();
      if (TEAM.some(function (a) { return f.indexOf(a) !== -1; })) return;
      if (fromName && f.indexOf(fromName) === -1 && threads.length > 1) return;
      if (!best || m.getDate() > best.getDate()) best = m;
    });
  });
  return best;
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- New kids' emails written by Claude ----------
// Claude can only send from Adria's own Gmail. So for a NEW email about the kids, Claude
// emails 3weissburgs a note with subject "US-SEND" and a body that is base64 of
// {"to": [...], "cc": [...], "subject": "...", "body": "..."}.
// Every 5 minutes this checks for those notes, makes sure each one truly came from
// adriaweissburg@gmail.com (Google's signature check, so nobody can fake it), sends the
// email FROM 3weissburgs, then throws the note away.
//
// One-time setup: pick "setupSender" in the drop-down, tap Run, then Allow.

const NOTE_FROM = "adriaweissburg@gmail.com";

function setupSender() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "sendQueued") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("sendQueued").timeBased().everyMinutes(5).create();
  sendQueued();
  Logger.log("All set. Checking for emails to send every 5 minutes.");
}

function sendQueued() {
  const threads = GmailApp.search('from:' + NOTE_FROM + ' subject:"US-SEND" newer_than:3d', 0, 20);
  threads.forEach(function (th) {
    th.getMessages().forEach(function (m) {
      if (m.isInTrash() || !/^US-SEND\b/.test(m.getSubject())) return;
      if (!reallyFromAdria(m)) { Logger.log("Skipped a US-SEND note that didn't pass the check."); m.moveToTrash(); return; }
      let d;
      try {
        const raw = m.getPlainBody().replace(/[^A-Za-z0-9+/=]/g, "");
        d = JSON.parse(Utilities.newBlob(Utilities.base64Decode(raw)).getDataAsString("UTF-8"));
      } catch (e) { Logger.log("Couldn't read a US-SEND note: " + e); m.moveToTrash(); return; }
      const to = [].concat(d.to || []).join(",");
      const body = String(d.body || "").trim();
      if (!to || !body || !d.subject) { Logger.log("US-SEND note missing to, subject or body."); m.moveToTrash(); return; }
      const opts = {};
      const cc = [].concat(d.cc || []).join(",");
      if (cc) opts.cc = cc;
      GmailApp.sendEmail(to, String(d.subject), body, opts);
      Logger.log("Sent \"" + d.subject + "\" to " + to);
      m.moveToTrash();
    });
  });
}

// Google stamps every email with whether it really came from the address it says.
function reallyFromAdria(m) {
  if (m.getFrom().toLowerCase().indexOf(NOTE_FROM) === -1) return false;
  const head = m.getRawContent().split(/\r?\n\r?\n/)[0].replace(/\s+/g, " ").toLowerCase();
  return head.indexOf("dkim=pass header.i=@gmail.com") !== -1 &&
    head.indexOf("smtp.mailfrom=" + NOTE_FROM) !== -1;
}
