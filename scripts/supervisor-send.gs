/**
 * Uniquely Soaring: "Send reply" from a supervisor's own Soaring Gmail
 * One copy lives in each supervisor's account (dlipscomb.soaring, ujourni.soaring).
 * Replies go out FROM that account, to everyone on the email, with 3weissburgs CC'd.
 *
 * One-time setup (signed in to the supervisor's Soaring Gmail):
 *   script.google.com > New project > paste this > Save
 *   Deploy > New deployment > Web app,  Execute as: Me   Who has access: Anyone
 *   Allow access, then copy the Web app link and give it to Adria.
 */

const FIREBASE_API_KEY = "AIzaSyDyDA5d9rxgxVWIWlTfUMJiy27IKVI3Bo0";
const KIDS_EMAIL = "3weissburgs@gmail.com";
const TEAM = ["adriaweissburg@gmail.com", "3weissburgs@gmail.com", "dlipscomb.soaring@gmail.com",
  "ujourni.soaring@gmail.com", "dlipsmic@gmail.com"];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const who = signedInEmail(req.idToken);
    const owner = String(Session.getEffectiveUser().getEmail()).toLowerCase();
    if (!who || who !== owner) return out({ ok: false, error: "Please sign in to Soaring with " + owner + ", then try sending." });
    const body = String(req.reply || "").trim();
    if (!body) return out({ ok: false, error: "The reply is empty." });
    if (/\[[^\]]*\]/.test(body)) return out({ ok: false, error: "Fill in the [blanks] first." });

    const msg = findMessage(req);
    if (!msg) return out({ ok: false, error: "Couldn't find that email in your Soaring Gmail." });
    const cc = (msg.getCc() || "").toLowerCase().indexOf(KIDS_EMAIL) === -1 &&
      (msg.getTo() || "").toLowerCase().indexOf(KIDS_EMAIL) === -1 ? KIDS_EMAIL : "";
    msg.replyAll(body, cc ? { cc: cc } : {});
    return out({ ok: true, to: msg.getFrom() });
  } catch (err) {
    return out({ ok: false, error: "Something went wrong: " + err });
  }
}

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
