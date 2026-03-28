// api/cron-scores.js
// Vercel Cron Function — runs every 30 min during IPL match hours.
// Polls Cricbuzz API, parses scorecards, computes fantasy points,
// writes everything to Firebase Realtime Database via Admin SDK.
// No user/host action required.

const admin = require("firebase-admin");

// ── Firebase Admin init (lazy singleton) ──────────────────────
let firebaseApp;
function getFirebase() {
  if (firebaseApp) return firebaseApp;
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  firebaseApp = admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    databaseURL: process.env.FIREBASE_DATABASE_URL,
  });
  return firebaseApp;
}
function getDb() {
  getFirebase();
  return admin.database();
}

// ── Scoring rules (mirrors src/services/scoring.js) ───────────
const RULES = {
  batting: {
    run: 1, fourBonus: 1, sixBonus: 2,
    duckPenalty: -2, duckPenaltyOnlyIfOut: true,
    milestones: [
      { minRuns: 100, points: 16 }, { minRuns: 75, points: 12 },
      { minRuns: 50,  points: 8  }, { minRuns: 30, points: 4  },
    ],
    strikeRate: { minBalls: 10, brackets: [
      { min: 170,              points: 6  },
      { min: 150, max: 169.99, points: 4  },
      { min: 130, max: 149.99, points: 2  },
      { min: 60,  max: 70.99,  points: -2 },
      {           max: 59.99,  points: -4 },
    ]},
  },
  bowling: {
    wicket: 25, maiden: 8, dotBall: 1,
    wicketMilestones: [
      { minWkts: 5, points: 16 }, { minWkts: 4, points: 12 },
      { minWkts: 3, points: 8  }, { minWkts: 2, points: 4  },
    ],
    economy: { minOvers: 2, brackets: [
      {           max: 4.99,  points: 6  },
      { min: 5,   max: 5.99,  points: 4  },
      { min: 6,   max: 7,     points: 2  },
      { min: 10,  max: 11,    points: -2 },
      { min: 11,              points: -4 },
    ]},
  },
  fielding: { catch: 8, stumping: 12, runoutDirect: 12, runoutAssist: 6 },
  caps: { minPoints: -10 },
};

function bracketPoints(value, brackets = []) {
  for (const b of brackets) {
    if (typeof b.min === "number" && value < b.min) continue;
    if (typeof b.max === "number" && value > b.max) continue;
    return b.points ?? 0;
  }
  return 0;
}

function calcPlayerPoints(stat) {
  if (!stat) return 0;
  let pts = 0;
  const bat  = RULES.batting;
  const bowl = RULES.bowling;
  const fld  = RULES.fielding;

  const runs  = stat.bat?.runs   ?? 0;
  const balls = stat.bat?.balls  ?? 0;
  const fours = stat.bat?.fours  ?? 0;
  const sixes = stat.bat?.sixes  ?? 0;
  const out   = !!stat.bat?.out;

  pts += runs * bat.run;
  pts += fours * bat.fourBonus;
  pts += sixes * bat.sixBonus;
  if (runs === 0 && out) pts += bat.duckPenalty;

  let batMilestone = 0;
  for (const m of bat.milestones) {
    if (runs >= m.minRuns) batMilestone = Math.max(batMilestone, m.points);
  }
  pts += batMilestone;

  if (balls >= bat.strikeRate.minBalls && balls > 0) {
    pts += bracketPoints((runs / balls) * 100, bat.strikeRate.brackets);
  }

  const overs   = stat.bowl?.overs   ?? 0;
  const rconceded = stat.bowl?.runs  ?? 0;
  const wkts    = stat.bowl?.wkts    ?? 0;
  const maidens = stat.bowl?.maidens ?? 0;
  const dots    = stat.bowl?.dots    ?? 0;

  pts += wkts * bowl.wicket;
  pts += maidens * bowl.maiden;
  pts += dots * bowl.dotBall;

  let bowlMilestone = 0;
  for (const m of bowl.wicketMilestones) {
    if (wkts >= m.minWkts) bowlMilestone = Math.max(bowlMilestone, m.points);
  }
  pts += bowlMilestone;

  if (overs >= bowl.economy.minOvers && overs > 0) {
    pts += bracketPoints(rconceded / overs, bowl.economy.brackets);
  }

  pts += (stat.fld?.catches      ?? 0) * fld.catch;
  pts += (stat.fld?.stumpings    ?? 0) * fld.stumping;
  pts += (stat.fld?.runoutDirect ?? 0) * fld.runoutDirect;
  pts += (stat.fld?.runoutAssist ?? 0) * fld.runoutAssist;

  return Math.max(RULES.caps.minPoints, Math.round(pts));
}

// ── Cricbuzz API helpers ───────────────────────────────────────
const RAPIDAPI_KEY = process.env.RAPIDAPI_KEY;
const BASE = "https://cricbuzz-cricket.p.rapidapi.com";

async function apiFetch(path) {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      "x-rapidapi-key":  RAPIDAPI_KEY,
      "x-rapidapi-host": "cricbuzz-cricket.p.rapidapi.com",
    },
  });
  if (!res.ok) throw new Error(`Cricbuzz API ${res.status} on ${path}`);
  return res.json();
}

async function getLiveIPLMatches() {
  const data = await apiFetch("/matches/v1/live");
  const matches = [];
  for (const type of data?.typeMatches || []) {
    for (const series of type?.seriesMatches || []) {
      const name = series?.seriesAdWrapper?.seriesName || "";
      if (!name.toLowerCase().includes("ipl") && !name.toLowerCase().includes("indian premier")) continue;
      for (const m of series?.seriesAdWrapper?.matches || []) {
        matches.push({ matchId: m.matchInfo?.matchId, info: m.matchInfo });
      }
    }
  }
  return matches;
}

async function getScorecard(matchId) {
  return apiFetch(`/mcenter/v1/${matchId}/scard`);
}

// Parse scorecard → { playerName: statObject }
function parseScorecardStats(scorecard) {
  const stats = {};

  const ensure = (name) => {
    if (!name?.trim()) return null;
    const k = name.trim();
    if (!stats[k]) stats[k] = {
      bat:  { runs: 0, balls: 0, fours: 0, sixes: 0, out: false },
      bowl: { overs: 0, runs: 0, wkts: 0, maidens: 0, dots: 0 },
      fld:  { catches: 0, stumpings: 0, runoutDirect: 0, runoutAssist: 0 },
    };
    return k;
  };

  for (const innings of scorecard?.scoreCard || []) {
    // Batting
    for (const batter of Object.values(innings?.batTeamDetails?.batsmenData || {})) {
      const k = ensure(batter?.batName);
      if (!k) continue;
      stats[k].bat.runs  = batter.runs  ?? 0;
      stats[k].bat.balls = batter.balls ?? 0;
      stats[k].bat.fours = batter.fours ?? 0;
      stats[k].bat.sixes = batter.sixes ?? 0;
      const howOut = (batter.outDesc || "").toLowerCase();
      stats[k].bat.out = !!howOut && !howOut.includes("not out") && !howOut.includes("batting");

      // Fielding from dismissal
      if (howOut.startsWith("c ") || howOut.startsWith("caught")) {
        const fielder = ensure(howOut.replace(/^c\s+/, "").replace(/\s+b\s+\S.*/, "").trim());
        if (fielder) stats[fielder].fld.catches++;
      }
      if (howOut.startsWith("st ")) {
        const fielder = ensure(howOut.replace(/^st\s+/, "").replace(/\s+b\s+\S.*/, "").trim());
        if (fielder) stats[fielder].fld.stumpings++;
      }
      if (howOut.includes("run out")) {
        const raw = howOut.replace(/run out\s*\(/, "").replace(/\).*/, "").trim();
        if (raw.includes("/")) {
          const [a, b] = raw.split("/").map(s => s.trim());
          const fa = ensure(a), fb = ensure(b);
          if (fa) stats[fa].fld.runoutDirect++;
          if (fb) stats[fb].fld.runoutAssist++;
        } else {
          const f = ensure(raw);
          if (f) stats[f].fld.runoutDirect++;
        }
      }
    }

    // Bowling
    for (const bowler of Object.values(innings?.bowlTeamDetails?.bowlersData || {})) {
      const k = ensure(bowler?.bowlName);
      if (!k) continue;
      stats[k].bowl.overs   = parseFloat(bowler.overs)   || 0;
      stats[k].bowl.runs    = bowler.runs    ?? 0;
      stats[k].bowl.wkts    = bowler.wickets ?? 0;
      stats[k].bowl.maidens = bowler.maidens ?? 0;
      stats[k].bowl.dots    = bowler.dots    ?? 0;
    }
  }
  return stats;
}

// Fuzzy match API name → our player object
function matchPlayerName(apiName, players) {
  if (!apiName) return null;
  const api = apiName.toLowerCase().trim();

  // Exact
  const exact = players.find(p => p.name.toLowerCase() === api);
  if (exact) return exact;

  // Last name
  const apiLast = api.split(" ").pop();
  const byLast = players.filter(p => p.name.toLowerCase().split(" ").pop() === apiLast);
  if (byLast.length === 1) return byLast[0];

  // Initial + last: "V Kohli" → first initial matches
  const parts = api.split(" ");
  if (parts.length >= 2) {
    const initial = parts[0].replace(/\./g, "");
    const last    = parts[parts.length - 1];
    const match   = players.find(p => {
      const n = p.name.toLowerCase().split(" ");
      return n[0].startsWith(initial) && n[n.length - 1] === last;
    });
    if (match) return match;
  }
  return null;
}

// ── Determine current fantasy week ────────────────────────────
// Matches src/services/iplSchedule.js week boundaries
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
function ist(dateStr, h = 19, m = 30) {
  const [y, mo, d] = dateStr.split("-").map(Number);
  return Date.UTC(y, mo - 1, d, h - 5, m - 30);
}
// Game-round-based weeks: week N starts when the first team plays their N-th match.
// Mirrors src/services/iplSchedule.js FANTASY_WEEKS (12 weeks, rounds 12-14 → wk 12).
const FANTASY_WEEKS = [
  { week: 1,  start: ist("2026-03-28", 19, 30) }, // M1:  RCB vs SRH
  { week: 2,  start: ist("2026-04-02", 19, 30) }, // M6:  KKR vs SRH (game 2)
  { week: 3,  start: ist("2026-04-05", 15, 30) }, // M10: SRH vs LSG (game 3)
  { week: 4,  start: ist("2026-04-09", 19, 30) }, // M15: KKR vs LSG (game 4)
  { week: 5,  start: ist("2026-04-13", 19, 30) }, // M21: SRH vs RR  (game 5)
  { week: 6,  start: ist("2026-04-17", 19, 30) }, // M25: GT vs KKR  (KKR game 6)
  { week: 7,  start: ist("2026-04-19", 15, 30) }, // M28: KKR vs RR  (KKR game 7)
  { week: 8,  start: ist("2026-04-25", 19, 30) }, // M36: RR vs SRH  (game 8)
  { week: 9,  start: ist("2026-04-28", 19, 30) }, // M40: PBKS vs RR (RR game 9)
  { week: 10, start: ist("2026-05-01", 19, 30) }, // M43: RR vs DC   (RR game 10)
  { week: 11, start: ist("2026-05-06", 19, 30) }, // M49: SRH vs PBKS (game 11)
  { week: 12, start: ist("2026-05-11", 19, 30) }, // M55: PBKS vs DC (DC game 12+)
];
function getCurrentWeek(now = Date.now()) {
  let w = 1;
  for (const fw of FANTASY_WEEKS) {
    if (now >= fw.start) w = fw.week;
    else break;
  }
  return w;
}

// ── Core processing for one league ────────────────────────────
async function processLeague(db, leagueCode, apiStats) {
  const code = leagueCode.toUpperCase();

  // Read league + room
  const [lgSnap, roomSnap] = await Promise.all([
    db.ref(`leagues/${code}`).once("value"),
    db.ref(`rooms/${code}`).once("value"),
  ]);
  if (!lgSnap.exists() || !roomSnap.exists()) return;
  const league = lgSnap.val();
  const room   = roomSnap.val();
  if (league.phase !== "season") return; // skip leagues still drafting

  const week      = getCurrentWeek();
  const playerMap = room.players || {};
  const allPlayers = Object.values(playerMap);

  // Build stats object keyed by player id
  const playerStats = {};
  for (const [apiName, stat] of Object.entries(apiStats)) {
    const player = matchPlayerName(apiName, allPlayers);
    if (!player) continue;
    playerStats[String(player.id)] = stat;
  }

  // Compute per-player fantasy points
  const playerPoints = {};
  for (const [pid, stat] of Object.entries(playerStats)) {
    playerPoints[pid] = calcPlayerPoints(stat);
  }

  // Read lineups for this week
  const lineupsSnap = await db.ref(`leagues/${code}/season/lineups/${week}`).once("value");
  const lineups = lineupsSnap.val() || {};

  // Compute team totals
  const teamTotals = {};
  for (const [teamName, lineup] of Object.entries(lineups)) {
    const starters  = (lineup?.starters || []).map(String);
    const captainId = lineup?.captainId ? String(lineup.captainId) : null;
    const vcId      = lineup?.vcId      ? String(lineup.vcId)      : null;
    let total = 0;
    for (const pid of starters) {
      const base = playerPoints[pid] || 0;
      const mult = pid === captainId ? 2 : pid === vcId ? 1.5 : 1;
      total += base * mult;
    }
    teamTotals[teamName] = Math.round(total);
  }

  // Read schedule to update matchup scores
  const schedSnap = await db.ref(`leagues/${code}/season/schedule/${week}`).once("value");
  const schedWeek = schedSnap.val();
  const updates = {
    [`leagues/${code}/season/stats/${week}`]:        playerStats,
    [`leagues/${code}/season/playerPoints/${week}`]: playerPoints,
    [`leagues/${code}/season/teamPoints/${week}`]:   teamTotals,
    [`leagues/${code}/season/lastAutoUpdate`]:        Date.now(),
    [`leagues/${code}/season/week`]:                  week,
  };

  if (schedWeek?.matchups) {
    updates[`leagues/${code}/season/schedule/${week}/matchups`] = schedWeek.matchups.map(m => ({
      ...m,
      homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
      awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
    }));
  }

  await db.ref().update(updates);

  // Log activity
  const actRef = db.ref(`leagues/${code}/activity`).push();
  await actRef.set({
    type: "score",
    text: `Auto-scores updated for Week ${week} · ${Object.keys(playerPoints).length} players scored`,
    at: Date.now(),
  });

  return { leagueCode: code, week, playersScored: Object.keys(playerPoints).length, teamTotals };
}

// ── Main handler ──────────────────────────────────────────────
module.exports = async function handler(req, res) {
  // Verify cron secret so only Vercel can call this
  const authHeader = req.headers["authorization"];
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (!RAPIDAPI_KEY) {
    return res.status(500).json({ error: "RAPIDAPI_KEY not set" });
  }

  const db = getDb();
  const log = [];

  try {
    // 1. Get live IPL matches
    const liveMatches = await getLiveIPLMatches();
    log.push(`Found ${liveMatches.length} live IPL matches`);

    if (liveMatches.length === 0) {
      return res.status(200).json({ ok: true, message: "No live IPL matches", log });
    }

    // 2. Fetch and merge scorecards from all live matches
    const mergedApiStats = {};
    for (const match of liveMatches) {
      try {
        const sc = await getScorecard(match.matchId);
        const parsed = parseScorecardStats(sc);
        Object.assign(mergedApiStats, parsed);
        log.push(`Parsed match ${match.matchId}: ${Object.keys(parsed).length} players`);
      } catch (e) {
        log.push(`Skipped match ${match.matchId}: ${e.message}`);
      }
    }

    // 3. Find all active season leagues in Firebase
    const leaguesSnap = await db.ref("leagues").once("value");
    const leagues = leaguesSnap.val() || {};
    const activeCodes = Object.keys(leagues).filter(k => leagues[k]?.phase === "season");
    log.push(`Processing ${activeCodes.length} active leagues`);

    // 4. Process each league
    const results = [];
    for (const code of activeCodes) {
      try {
        const result = await processLeague(db, code, mergedApiStats);
        if (result) results.push(result);
      } catch (e) {
        log.push(`League ${code} failed: ${e.message}`);
      }
    }

    return res.status(200).json({ ok: true, matchesFound: liveMatches.length, results, log });
  } catch (e) {
    console.error("Cron error:", e);
    return res.status(500).json({ error: e.message, log });
  }
};
