// api/sync.js
// One-shot score sync triggered by a verified league owner from the UI.
// Authenticates via Firebase ID token, checks league ownership, then
// calls the cron-scores handler internally using CRON_SECRET.
// The secret never leaves the server.

const admin = require("firebase-admin");

let firebaseApp;
function getFirebase() {
  if (firebaseApp) return firebaseApp;
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  firebaseApp = admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.FIREBASE_DATABASE_URL,
  }, "sync");
  return firebaseApp;
}
function getDb() {
  getFirebase();
  return admin.app("sync").database();
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const idToken = req.headers["x-firebase-token"] || req.body?.idToken;
  if (!idToken) return res.status(401).json({ error: "Missing Firebase ID token" });

  try {
    getFirebase();
    const decoded = await admin.app("sync").auth().verifyIdToken(idToken);
    const uid = decoded.uid;

    // Confirm this user owns at least one league (league-owner gate)
    const db = getDb();
    const leaguesSnap = await db.ref("leagues").once("value");
    const leagues = leaguesSnap.val() || {};
    const isOwner = Object.values(leagues).some(lg => lg.ownerUid === uid);
    if (!isOwner) return res.status(403).json({ error: "Not a league owner" });

    // Forward to the cron endpoint using the server-side CRON_SECRET.
    const base = process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000";

    const cronRes = await fetch(`${base}/api/cron-scores`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${process.env.CRON_SECRET}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });

    const data = await cronRes.json();
    return res.status(cronRes.status).json(data);
  } catch (e) {
    if (e.code?.startsWith("auth/")) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }
    console.error("sync error:", e);
    return res.status(500).json({ error: e.message });
  }
};
