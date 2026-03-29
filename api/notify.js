// api/notify.js
// Serverless endpoint for sending email notifications via Resend.
// Called client-side after trade proposals, and by the cron for lineup deadlines.
//
// POST /api/notify
// Body: { type: "trade_offer" | "lineup_deadline", leagueCode, ...typeSpecificData }

const admin = require("firebase-admin");

let firebaseApp;
function getFirebase() {
  if (firebaseApp) return firebaseApp;
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  firebaseApp = admin.initializeApp({ credential: admin.credential.cert(serviceAccount), databaseURL: process.env.FIREBASE_DATABASE_URL }, "notify");
  return firebaseApp;
}
function getDb()   { getFirebase(); return admin.database(admin.app("notify")); }
function getAuth() { getFirebase(); return admin.auth(admin.app("notify")); }

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const FROM_EMAIL     = process.env.RESEND_FROM || "Fantasy IPL <notifications@fantasybyjay.com>";
const APP_URL        = process.env.VERCEL_APP_URL || "https://your-app.vercel.app";

async function sendEmail({ to, subject, html }) {
  if (!RESEND_API_KEY) throw new Error("RESEND_API_KEY not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM_EMAIL, to, subject, html }),
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Resend error ${res.status}: ${err}`);
  }
  return res.json();
}

// Look up a user's email from their UID via Firebase Auth
async function getEmailForUid(uid) {
  try {
    const user = await getAuth().getUser(uid);
    return user.email || null;
  } catch {
    return null;
  }
}

// Get email for the team occupying a slot
async function getEmailForSlot(room, slotId) {
  const uid = room?.slots?.[slotId]?.claimedBy;
  if (!uid) return null;
  return getEmailForUid(uid);
}

// ── Handler ────────────────────────────────────────────────────
module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const { type, leagueCode } = req.body || {};
  if (!type || !leagueCode) return res.status(400).json({ error: "Missing type or leagueCode" });

  const code = leagueCode.toUpperCase();
  const db   = getDb();

  try {
    if (type === "trade_offer") {
      // data: { fromTeam, toTeam, offeredNames[], requestedNames[], message, tradeId }
      const { fromTeam, toTeam, offeredNames, requestedNames, message } = req.body;

      const roomSnap = await db.ref(`rooms/${code}`).once("value");
      const room = roomSnap.val();
      if (!room) return res.status(404).json({ error: "Room not found" });

      const toEmail   = await getEmailForSlot(room, toTeam);
      const fromName  = room?.teamCustom?.[fromTeam]?.name || room?.slots?.[fromTeam]?.name || fromTeam;
      const toName    = room?.teamCustom?.[toTeam]?.name   || room?.slots?.[toTeam]?.name   || toTeam;

      if (!toEmail) return res.status(200).json({ ok: true, skipped: "no email for recipient" });

      await sendEmail({
        to: toEmail,
        subject: `Trade offer from ${fromName} — Fantasy IPL`,
        html: `
          <div style="font-family:sans-serif;max-width:480px;margin:0 auto">
            <h2 style="color:#f5a623">📨 New Trade Offer</h2>
            <p><strong>${fromName}</strong> has sent you a trade offer in your Fantasy IPL league.</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0">
              <tr>
                <td style="padding:8px;background:#1a1a1a;color:#aaa;font-size:12px">You receive</td>
                <td style="padding:8px;background:#1a1a1a;color:#aaa;font-size:12px">You send</td>
              </tr>
              <tr>
                <td style="padding:12px;border:1px solid #333;font-weight:bold">${(offeredNames || []).join(", ") || "—"}</td>
                <td style="padding:12px;border:1px solid #333;font-weight:bold">${(requestedNames || []).join(", ") || "—"}</td>
              </tr>
            </table>
            ${message ? `<p style="color:#aaa;font-style:italic">"${message}"</p>` : ""}
            <a href="${APP_URL}" style="display:inline-block;margin-top:16px;padding:10px 20px;background:#f5a623;color:#000;text-decoration:none;border-radius:6px;font-weight:bold">
              View Trade →
            </a>
          </div>
        `,
      });

      return res.status(200).json({ ok: true, sent: toEmail });
    }

    if (type === "lineup_deadline") {
      // Sent by the cron ~24h before week start. data: { week, weekStartTime }
      const { week, weekStartTime } = req.body;

      const roomSnap = await db.ref(`rooms/${code}`).once("value");
      const room = roomSnap.val();
      if (!room) return res.status(404).json({ ok: true, skipped: "no room" });

      const deadline = new Date(weekStartTime).toLocaleString("en-GB", {
        weekday: "short", day: "numeric", month: "short",
        hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
      }) + " IST";

      const slots = Object.keys(room.slots || {});
      const sent  = [];
      for (const slotId of slots) {
        const email    = await getEmailForSlot(room, slotId);
        if (!email) continue;
        const teamName = room?.teamCustom?.[slotId]?.name || room?.slots?.[slotId]?.name || slotId;
        await sendEmail({
          to: email,
          subject: `⏰ Lineup deadline — Week ${week} locks soon`,
          html: `
            <div style="font-family:sans-serif;max-width:480px;margin:0 auto">
              <h2 style="color:#f5a623">⏰ Set Your Lineup</h2>
              <p>Hey <strong>${teamName}</strong> — your Week ${week} lineup locks at:</p>
              <p style="font-size:20px;font-weight:bold;color:#f5a623">${deadline}</p>
              <p>Make sure your starters are set before the first match begins.</p>
              <a href="${APP_URL}" style="display:inline-block;margin-top:16px;padding:10px 20px;background:#f5a623;color:#000;text-decoration:none;border-radius:6px;font-weight:bold">
                Set Lineup →
              </a>
            </div>
          `,
        });
        sent.push(email);
      }

      return res.status(200).json({ ok: true, sent });
    }

    return res.status(400).json({ error: `Unknown type: ${type}` });

  } catch (e) {
    console.error("Notify error:", e);
    return res.status(500).json({ error: e.message });
  }
};
