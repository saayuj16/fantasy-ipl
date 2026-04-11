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

async function getLiveIPLMatches(log = []) {
  const matches = [];
  const seen = new Set();

  const addFromData = (data, source) => {
    const allSeries = [];
    for (const type of data?.typeMatches || []) {
      for (const series of type?.seriesMatches || []) {
        const name = series?.seriesAdWrapper?.seriesName || "";
        allSeries.push(name);
        // Accept any series with "ipl", "indian premier", or "tata" (sponsor prefix)
        const n = name.toLowerCase();
        if (!n.includes("ipl") && !n.includes("indian premier") && !n.includes("tata")) continue;
        for (const m of series?.seriesAdWrapper?.matches || []) {
          const info = m.matchInfo;
          const id = String(info?.matchId);
          if (seen.has(id)) continue;
          seen.add(id);
          matches.push({
            matchId: id,
            team1:   info?.team1?.teamSName || info?.team1?.teamName || "",
            team2:   info?.team2?.teamSName || info?.team2?.teamName || "",
          });
        }
      }
    }
    log.push(`[${source}] series: ${allSeries.slice(0, 8).join(" | ") || "none"}`);
  };

  // Check both live and recent — innings breaks move matches to recent
  const [liveData, recentData] = await Promise.allSettled([
    apiFetch("/matches/v1/live"),
    apiFetch("/matches/v1/recent"),
  ]);
  log.push(`live API: ${liveData.status}${liveData.reason ? " err=" + liveData.reason?.message : ""}`);
  log.push(`recent API: ${recentData.status}${recentData.reason ? " err=" + recentData.reason?.message : ""}`);
  if (liveData.status   === "fulfilled") addFromData(liveData.value, "live");
  if (recentData.status === "fulfilled") addFromData(recentData.value, "recent");

  return matches;
}

async function getScorecard(matchId) {
  return apiFetch(`/mcenter/v1/${matchId}/scard`);
}

// Parse scorecard → { playerName: statObject }
// stat.iplTeam is set from innings batTeamDetails/bowlTeamDetails when available,
// so week routing works even if room.players entries lack the team field.
function parseScorecardStats(scorecard) {
  const stats = {};

  const ensure = (name) => {
    if (!name?.trim()) return null;
    const k = name.trim();
    if (!stats[k]) stats[k] = {
      bat:  { runs: 0, balls: 0, fours: 0, sixes: 0, out: false },
      bowl: { overs: 0, runs: 0, wkts: 0, maidens: 0, dots: 0 },
      fld:  { catches: 0, stumpings: 0, runoutDirect: 0, runoutAssist: 0 },
      iplTeam: null,
    };
    return k;
  };

  const tag = (name, team) => {
    if (name && team && stats[name] && !stats[name].iplTeam) stats[name].iplTeam = team;
  };

  for (const innings of scorecard?.scorecard || []) {
    // Extract teams for this innings from Cricbuzz batTeamDetails / bowlTeamDetails
    const batTeam  = normaliseTeam(
      innings?.batTeamDetails?.batTeamShortName  ||
      innings?.batTeamDetails?.batTeamName       || ""
    ) || null;
    const bowlTeam = normaliseTeam(
      innings?.bowlTeamDetails?.bowlTeamShortName ||
      innings?.bowlTeamDetails?.bowlTeamName      || ""
    ) || null;

    // Batting
    for (const batter of innings?.batsman || []) {
      const k = ensure(batter?.name);
      if (!k) continue;
      tag(k, batTeam);
      stats[k].bat.runs  = batter.runs  ?? 0;
      stats[k].bat.balls = batter.balls ?? 0;
      stats[k].bat.fours = batter.fours ?? 0;
      stats[k].bat.sixes = batter.sixes ?? 0;
      const howOut = (batter.outdec || "").toLowerCase();
      stats[k].bat.out = !!howOut && !howOut.includes("not out") && !howOut.includes("batting");

      // Fielding credits go to the bowling team
      if (howOut.startsWith("c ") || howOut.startsWith("caught")) {
        const fielder = ensure(howOut.replace(/^c\s+/, "").replace(/\s+b\s+\S.*/, "").trim());
        if (fielder) { tag(fielder, bowlTeam); stats[fielder].fld.catches++; }
      }
      if (howOut.startsWith("st ")) {
        const fielder = ensure(howOut.replace(/^st\s+/, "").replace(/\s+b\s+\S.*/, "").trim());
        if (fielder) { tag(fielder, bowlTeam); stats[fielder].fld.stumpings++; }
      }
      if (howOut.includes("run out")) {
        const raw = howOut.replace(/run out\s*\(/, "").replace(/\).*/, "").trim();
        if (raw.includes("/")) {
          const [a, b] = raw.split("/").map(s => s.trim());
          const fa = ensure(a), fb = ensure(b);
          if (fa) { tag(fa, bowlTeam); stats[fa].fld.runoutDirect++; }
          if (fb) { tag(fb, bowlTeam); stats[fb].fld.runoutAssist++; }
        } else {
          const f = ensure(raw);
          if (f) { tag(f, bowlTeam); stats[f].fld.runoutDirect++; }
        }
      }
    }

    // Bowling
    for (const bowler of innings?.bowler || []) {
      const k = ensure(bowler?.name);
      if (!k) continue;
      tag(k, bowlTeam);
      stats[k].bowl.overs   = parseFloat(bowler.overs)   || 0;
      stats[k].bowl.runs    = bowler.runs    ?? 0;
      stats[k].bowl.wkts    = bowler.wickets ?? 0;
      stats[k].bowl.maidens = bowler.maidens ?? 0;
      stats[k].bowl.dots    = bowler.dots    ?? 0;
    }
  }
  return stats;
}

// Known Cricbuzz spelling differences → our stored name
const CRICBUZZ_NAME_ALIASES = {
  "varun chakravarthy":    "varun chakaravarthy",
};

// Fuzzy match API name → our player object
function matchPlayerName(apiName, players) {
  if (!apiName) return null;
  // Strip Impact Player tag "(IP)" that Cricbuzz appends to substitutes
  const raw = apiName.toLowerCase().trim().replace(/\s*\(ip\)\s*$/i, "");
  // Normalise through alias map so Cricbuzz spellings match our stored names
  const api = CRICBUZZ_NAME_ALIASES[raw] || raw;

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

// ── IPL 2026 schedule: per-team week routing ──────────────────
// Each entry: which fantasy week each team's stats belong to for that fixture.
// homeWeek/awayWeek = min(homeGame/awayGame, 12) to cap at week 12.
const LEAGUE_WEEK_COUNT = 12;
const IPL_SCHEDULE = [
  { home:"RCB",  away:"SRH",  homeGame:1,  awayGame:1  },
  { home:"MI",   away:"KKR",  homeGame:1,  awayGame:1  },
  { home:"RR",   away:"CSK",  homeGame:1,  awayGame:1  },
  { home:"PBKS", away:"GT",   homeGame:1,  awayGame:1  },
  { home:"LSG",  away:"DC",   homeGame:1,  awayGame:1  },
  { home:"KKR",  away:"SRH",  homeGame:2,  awayGame:2  },
  { home:"CSK",  away:"PBKS", homeGame:2,  awayGame:2  },
  { home:"DC",   away:"MI",   homeGame:2,  awayGame:2  },
  { home:"GT",   away:"RR",   homeGame:2,  awayGame:2  },
  { home:"SRH",  away:"LSG",  homeGame:3,  awayGame:2  },
  { home:"RCB",  away:"CSK",  homeGame:2,  awayGame:3  },
  { home:"KKR",  away:"PBKS", homeGame:3,  awayGame:3  },
  { home:"RR",   away:"MI",   homeGame:3,  awayGame:3  },
  { home:"DC",   away:"GT",   homeGame:3,  awayGame:3  },
  { home:"KKR",  away:"LSG",  homeGame:4,  awayGame:3  },
  { home:"RR",   away:"RCB",  homeGame:4,  awayGame:3  },
  { home:"PBKS", away:"SRH",  homeGame:4,  awayGame:4  },
  { home:"CSK",  away:"DC",   homeGame:4,  awayGame:4  },
  { home:"LSG",  away:"GT",   homeGame:4,  awayGame:4  },
  { home:"MI",   away:"RCB",  homeGame:4,  awayGame:4  },
  { home:"SRH",  away:"RR",   homeGame:5,  awayGame:5  },
  { home:"CSK",  away:"KKR",  homeGame:5,  awayGame:5  },
  { home:"RCB",  away:"LSG",  homeGame:5,  awayGame:5  },
  { home:"MI",   away:"PBKS", homeGame:5,  awayGame:5  },
  { home:"GT",   away:"KKR",  homeGame:5,  awayGame:6  },
  { home:"RCB",  away:"DC",   homeGame:6,  awayGame:5  },
  { home:"SRH",  away:"CSK",  homeGame:6,  awayGame:6  },
  { home:"KKR",  away:"RR",   homeGame:7,  awayGame:6  },
  { home:"PBKS", away:"LSG",  homeGame:6,  awayGame:6  },
  { home:"GT",   away:"MI",   homeGame:6,  awayGame:6  },
  { home:"SRH",  away:"DC",   homeGame:7,  awayGame:6  },
  { home:"LSG",  away:"RR",   homeGame:7,  awayGame:7  },
  { home:"MI",   away:"CSK",  homeGame:7,  awayGame:7  },
  { home:"RCB",  away:"GT",   homeGame:7,  awayGame:7  },
  { home:"DC",   away:"PBKS", homeGame:7,  awayGame:7  },
  { home:"RR",   away:"SRH",  homeGame:8,  awayGame:8  },
  { home:"GT",   away:"CSK",  homeGame:8,  awayGame:8  },
  { home:"LSG",  away:"KKR",  homeGame:8,  awayGame:8  },
  { home:"DC",   away:"RCB",  homeGame:8,  awayGame:8  },
  { home:"PBKS", away:"RR",   homeGame:8,  awayGame:9  },
  { home:"MI",   away:"SRH",  homeGame:8,  awayGame:9  },
  { home:"GT",   away:"RCB",  homeGame:9,  awayGame:9  },
  { home:"RR",   away:"DC",   homeGame:10, awayGame:9  },
  { home:"CSK",  away:"MI",   homeGame:9,  awayGame:9  },
  { home:"SRH",  away:"KKR",  homeGame:10, awayGame:9  },
  { home:"GT",   away:"PBKS", homeGame:10, awayGame:9  },
  { home:"MI",   away:"LSG",  homeGame:10, awayGame:9  },
  { home:"DC",   away:"CSK",  homeGame:10, awayGame:10 },
  { home:"SRH",  away:"PBKS", homeGame:11, awayGame:10 },
  { home:"LSG",  away:"RCB",  homeGame:10, awayGame:10 },
  { home:"DC",   away:"KKR",  homeGame:11, awayGame:10 },
  { home:"RR",   away:"GT",   homeGame:11, awayGame:11 },
  { home:"CSK",  away:"LSG",  homeGame:11, awayGame:11 },
  { home:"RCB",  away:"MI",   homeGame:11, awayGame:11 },
  { home:"PBKS", away:"DC",   homeGame:11, awayGame:12 },
  { home:"GT",   away:"SRH",  homeGame:12, awayGame:12 },
  { home:"RCB",  away:"KKR",  homeGame:12, awayGame:11 },
  { home:"PBKS", away:"MI",   homeGame:12, awayGame:12 },
  { home:"LSG",  away:"CSK",  homeGame:12, awayGame:12 },
  { home:"KKR",  away:"GT",   homeGame:12, awayGame:13 },
  { home:"PBKS", away:"RCB",  homeGame:13, awayGame:13 },
  { home:"DC",   away:"RR",   homeGame:13, awayGame:12 },
  { home:"CSK",  away:"SRH",  homeGame:13, awayGame:13 },
  { home:"RR",   away:"LSG",  homeGame:13, awayGame:13 },
  { home:"KKR",  away:"MI",   homeGame:13, awayGame:13 },
  { home:"CSK",  away:"GT",   homeGame:14, awayGame:14 },
  { home:"SRH",  away:"RCB",  homeGame:14, awayGame:14 },
  { home:"LSG",  away:"PBKS", homeGame:14, awayGame:14 },
  { home:"MI",   away:"RR",   homeGame:14, awayGame:14 },
  { home:"KKR",  away:"DC",   homeGame:14, awayGame:14 },
];

// Player IDs are assigned in contiguous team blocks matching src/players.js.
// Used as a fallback when room.players entries lack the team field.
function teamFromPlayerId(id) {
  const n = Number(id);
  if (n >=   1 && n <=  25) return "CSK";
  if (n >=  26 && n <=  50) return "DC";
  if (n >=  51 && n <=  75) return "GT";
  if (n >=  76 && n <=  99) return "KKR";
  if (n >= 100 && n <= 124) return "LSG";
  if (n >= 125 && n <= 149) return "MI";
  if (n >= 150 && n <= 174) return "PBKS";
  if (n >= 175 && n <= 199) return "RR";
  if (n >= 200 && n <= 224) return "RCB";
  if (n >= 225 && n <= 249) return "SRH";
  return null;
}

// Normalise team names from Cricbuzz (full names or variants) → our short codes.
const TEAM_NAME_MAP = {
  "rajasthan royals":         "RR",
  "royal challengers bengaluru": "RCB",
  "royal challengers bangalore": "RCB",
  "mumbai indians":           "MI",
  "chennai super kings":      "CSK",
  "kolkata knight riders":    "KKR",
  "delhi capitals":           "DC",
  "gujarat titans":           "GT",
  "lucknow super giants":     "LSG",
  "punjab kings":             "PBKS",
  "sunrisers hyderabad":      "SRH",
};
function normaliseTeam(raw) {
  if (!raw) return "";
  const s = raw.trim().toUpperCase();
  return TEAM_NAME_MAP[raw.trim().toLowerCase()] || s;
}

// Look up a fixture by team codes (try both home/away orderings).
function findFixture(t1, t2) {
  if (!t1 || !t2) return null;
  const s1 = normaliseTeam(t1);
  const s2 = normaliseTeam(t2);
  return IPL_SCHEDULE.find(f =>
    (f.home === s1 && f.away === s2) || (f.home === s2 && f.away === s1)
  ) || null;
}

// ── Core processing for one league ────────────────────────────
// matchesData: [{ stats: {apiName→stat}, homeTeam, awayTeam, homeWeek, awayWeek }, ...]
async function processLeague(db, leagueCode, matchesData) {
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

  const playerMap  = room.players || {};
  const allPlayers = Object.values(playerMap);

  // Route each player's stats to their correct fantasy week based on their IPL team.
  // Falls back to getCurrentWeek() if the player's team isn't matched.
  const newStatsByWeek = {}; // week → { pid: stat }
  let totalApiNames = 0, totalMatched = 0;
  const unmatchedNames = [];
  for (const matchData of matchesData) {
    for (const [apiName, stat] of Object.entries(matchData.stats)) {
      totalApiNames++;
      const player = matchPlayerName(apiName, allPlayers);
      if (!player) { unmatchedNames.push(apiName); continue; }
      totalMatched++;
      const pid = String(player.id);
      // Fall back to ID-range lookup when room.players entry lacks team field
      const playerTeam = player.team || teamFromPlayerId(player.id) || stat.iplTeam;
      let week;
      if (playerTeam === matchData.homeTeam)      week = matchData.homeWeek;
      else if (playerTeam === matchData.awayTeam) week = matchData.awayWeek;
      else { unmatchedNames.push(`[team?] ${apiName}(${playerTeam})`); continue; }
      if (!newStatsByWeek[week]) newStatsByWeek[week] = {};
      newStatsByWeek[week][pid] = stat;
    }
  }

  if (Object.keys(newStatsByWeek).length === 0) {
    // Write a diagnostic entry so we can see what's failing in the activity feed
    const diagRef = db.ref(`leagues/${code}/activity`).push();
    await diagRef.set({
      type: "debug",
      text: `Score sync: ${totalApiNames} API names parsed, ${totalMatched} matched. Unmatched: ${unmatchedNames.slice(0, 10).join(", ") || "none"}`,
      at: Date.now(),
    });
    return;
  }

  const currentWeek = getCurrentWeek();
  const updates = {
    [`leagues/${code}/season/lastAutoUpdate`]: Date.now(),
    [`leagues/${code}/season/week`]:           currentWeek,
  };
  let totalPlayersScored = 0;

  for (const [weekStr, newStats] of Object.entries(newStatsByWeek)) {
    const week = Number(weekStr);

    // Merge with existing stats so previous matches in the same week aren't wiped.
    const existingSnap = await db.ref(`leagues/${code}/season/stats/${week}`).once("value");
    const mergedStats  = { ...(existingSnap.val() || {}), ...newStats };

    // Recompute points for every player in the merged set.
    const mergedPoints = {};
    for (const [pid, stat] of Object.entries(mergedStats)) {
      mergedPoints[pid] = calcPlayerPoints(stat);
    }

    // Recompute team totals from merged points + this week's lineups.
    const lineupsSnap = await db.ref(`leagues/${code}/season/lineups/${week}`).once("value");
    const lineups     = lineupsSnap.val() || {};
    const teamTotals  = {};
    for (const [teamName, lineup] of Object.entries(lineups)) {
      const starters  = (lineup?.starters || []).map(String);
      const captainId = lineup?.captainId ? String(lineup.captainId) : null;
      const vcId      = lineup?.vcId      ? String(lineup.vcId)      : null;
      let total = 0;
      for (const pid of starters) {
        const base = mergedPoints[pid] || 0;
        const mult = pid === captainId ? 2 : pid === vcId ? 1.5 : 1;
        total += base * mult;
      }
      teamTotals[teamName] = Math.round(total);
    }

    updates[`leagues/${code}/season/stats/${week}`]        = mergedStats;
    updates[`leagues/${code}/season/playerPoints/${week}`] = mergedPoints;
    updates[`leagues/${code}/season/teamPoints/${week}`]   = teamTotals;

    // Update matchup scores for this week.
    const schedSnap = await db.ref(`leagues/${code}/season/schedule/${week}`).once("value");
    const schedWeek = schedSnap.val();
    if (schedWeek?.matchups) {
      updates[`leagues/${code}/season/schedule/${week}/matchups`] = schedWeek.matchups.map(m => ({
        ...m,
        homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
        awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
      }));
    }

    totalPlayersScored += Object.keys(newStats).length;
  }

  await db.ref().update(updates);

  const weeks = Object.keys(newStatsByWeek).join(", ");
  const actRef = db.ref(`leagues/${code}/activity`).push();
  await actRef.set({
    type: "score",
    text: `Auto-scores updated for Week(s) ${weeks} · ${totalPlayersScored} players scored`,
    at: Date.now(),
  });

  return {
    leagueCode: code,
    weeks: Object.keys(newStatsByWeek).map(Number),
    playersScored: totalPlayersScored,
  };
}

// ── Lineup deadline email notification (once per week, ~24h before lock) ──
async function maybeNotifyLineupDeadline(db, leagueCode) {
  const code = leagueCode.toUpperCase();
  const lgSnap = await db.ref(`leagues/${code}/season`).once("value");
  const season = lgSnap.val();
  if (!season) return;

  const weekStartTime = season.weekStartTime;
  const week = season.week;
  if (!weekStartTime || !week) return;

  const now = Date.now();
  const msUntilLock = weekStartTime - now;
  const WINDOW_MS = 24 * 60 * 60 * 1000; // 24h

  // Only send if within the 24h window before lock (but not after lock)
  if (msUntilLock <= 0 || msUntilLock > WINDOW_MS) return;

  // Only send once per week — check the stored flag
  if (season.lineupDeadlineNotifiedWeek === week) return;

  // Mark as sent before firing so concurrent runs don't double-send
  await db.ref(`leagues/${code}/season/lineupDeadlineNotifiedWeek`).set(week);

  const appUrl = process.env.VERCEL_APP_URL || "https://your-app.vercel.app";
  await fetch(`${appUrl}/api/notify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "lineup_deadline", leagueCode: code, week, weekStartTime }),
  });
}

// ── Server-side auto-lineup (once per week, after deadline passes) ──
// For teams that have no starters set for the current week, carry forward
// from the previous week (validating roster membership) or auto-fill greedily.
async function maybeAutoSetLineups(db, leagueCode) {
  const code = leagueCode.toUpperCase();
  const [lgSnap, roomSnap] = await Promise.all([
    db.ref(`leagues/${code}/season`).once("value"),
    db.ref(`rooms/${code}`).once("value"),
  ]);
  const season = lgSnap.val();
  const room   = roomSnap.val();
  if (!season || !room) return;

  const weekStartTime = season.weekStartTime;
  const week = season.week;
  if (!weekStartTime || !week) return;

  const now = Date.now();
  // Only run after the deadline has passed
  if (now < weekStartTime) return;
  // Only run once per week — check guard flag
  if (season.lineupAutoSetWeek === week) return;

  // Mark as run first to prevent double-run from concurrent cron calls
  await db.ref(`leagues/${code}/season/lineupAutoSetWeek`).set(week);

  const playerMap = room.players || {};
  const teams     = room.teams   || [];

  const [curLineupsSnap, prevLineupsSnap] = await Promise.all([
    db.ref(`leagues/${code}/season/lineups/${week}`).once("value"),
    week > 1 ? db.ref(`leagues/${code}/season/lineups/${week - 1}`).once("value") : Promise.resolve(null),
  ]);
  const curLineups  = curLineupsSnap.val()  || {};
  const prevLineups = prevLineupsSnap?.val() || {};

  const SLOT_DEFS = [
    { id: "wk1",   eligible: ["WK"]                                  },
    { id: "bat1",  eligible: ["BAT", "WK"]                           },
    { id: "bat2",  eligible: ["BAT", "WK"]                           },
    { id: "bat3",  eligible: ["BAT", "WK"]                           },
    { id: "bowl1", eligible: ["BOWL"]                                 },
    { id: "bowl2", eligible: ["BOWL"]                                 },
    { id: "bowl3", eligible: ["BOWL"]                                 },
    { id: "ar1",   eligible: ["ALR", "ALLROUND"]                      },
    { id: "ar2",   eligible: ["ALR", "ALLROUND"]                      },
    { id: "flex1", eligible: ["BAT","BOWL","ALR","ALLROUND","WK"]     },
    { id: "flex2", eligible: ["BAT","BOWL","ALR","ALLROUND","WK"]     },
  ];

  const normRole = r => (!r ? "" : r === "ALLROUND" ? "ALR" : r);
  const canFill  = (player, slotDef) => {
    const role = normRole(player.role);
    return slotDef.eligible.includes(role) || slotDef.eligible.includes(player.role);
  };

  const autoFill = (roster) => {
    const assign = {};
    const used   = new Set();
    for (const slotDef of SLOT_DEFS) {
      const c = roster.find(p => !used.has(String(p.id)) && canFill(p, slotDef));
      if (c) { assign[slotDef.id] = String(c.id); used.add(String(c.id)); }
    }
    const starters = Object.values(assign);
    const batAlr   = roster.filter(p => starters.includes(String(p.id)) && ["BAT","ALR","ALLROUND"].includes(p.role));
    const capId    = batAlr[0]?.id != null ? String(batAlr[0].id) : (starters[0] ?? null);
    const vcIdVal  = batAlr[1]?.id != null ? String(batAlr[1].id) : (starters[1] ?? null);
    return { slotAssignments: assign, starters, captainId: capId, vcId: vcIdVal };
  };

  const dbUpdates   = {};
  const autoSetTeams = [];

  for (const team of teams) {
    const slotName   = team.name;
    const existing   = curLineups[slotName];
    const hasStarters = (existing?.starters || []).length > 0;
    if (hasStarters) continue; // already has a lineup — leave it alone

    const rosterIds = new Set((team.squadIds || []).map(String));
    const roster    = [...rosterIds].map(id => playerMap[id]).filter(Boolean);
    if (roster.length === 0) continue;

    // 1. Try carry-forward from previous week
    let lineupToSet = null;
    const prev          = prevLineups[slotName];
    const prevHasSlots  = prev?.slotAssignments && Object.keys(prev.slotAssignments).length > 0;
    if (prevHasSlots) {
      const validSlots = {};
      Object.entries(prev.slotAssignments).forEach(([sid, pid]) => {
        if (rosterIds.has(String(pid))) validSlots[sid] = String(pid);
      });
      const starters = Object.values(validSlots).filter(Boolean);
      if (starters.length > 0) {
        const capId   = rosterIds.has(String(prev.captainId)) ? String(prev.captainId) : null;
        const vcIdVal = rosterIds.has(String(prev.vcId))      ? String(prev.vcId)      : null;
        lineupToSet = { slotAssignments: validSlots, starters, captainId: capId, vcId: vcIdVal, carriedFrom: week - 1 };
      }
    }

    // 2. Fall back to greedy auto-fill
    if (!lineupToSet) {
      const filled = autoFill(roster);
      lineupToSet  = { ...filled, autoFilled: true };
    }

    const base = `leagues/${code}/season/lineups/${week}/${slotName}`;
    dbUpdates[`${base}/slotAssignments`] = lineupToSet.slotAssignments;
    dbUpdates[`${base}/starters`]        = lineupToSet.starters;
    dbUpdates[`${base}/captainId`]       = lineupToSet.captainId || null;
    dbUpdates[`${base}/vcId`]            = lineupToSet.vcId      || null;
    if (lineupToSet.carriedFrom != null) dbUpdates[`${base}/carriedFrom`] = lineupToSet.carriedFrom;
    if (lineupToSet.autoFilled)          dbUpdates[`${base}/autoFilled`]  = true;
    autoSetTeams.push(slotName);
  }

  if (!autoSetTeams.length) return;

  await db.ref().update(dbUpdates);

  // After writing the new lineups, recalculate teamPoints for the full week so
  // the matchup scores reflect the just-set starters (not the stale 0 from when
  // scores were last synced before any lineup existed).
  const [pointsSnap, allLineupsSnap, schedSnap] = await Promise.all([
    db.ref(`leagues/${code}/season/playerPoints/${week}`).once("value"),
    db.ref(`leagues/${code}/season/lineups/${week}`).once("value"),
    db.ref(`leagues/${code}/season/schedule/${week}`).once("value"),
  ]);
  const playerPoints = pointsSnap.val() || {};
  const allLineups   = allLineupsSnap.val() || {};
  const schedWeek    = schedSnap.val();

  const teamTotals = {};
  for (const [teamName, lineup] of Object.entries(allLineups)) {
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

  const scoreUpdates = {
    [`leagues/${code}/season/teamPoints/${week}`]: teamTotals,
  };
  if (schedWeek?.matchups) {
    scoreUpdates[`leagues/${code}/season/schedule/${week}/matchups`] = schedWeek.matchups.map(m => ({
      ...m,
      homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
      awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
    }));
  }
  await db.ref().update(scoreUpdates);

  await db.ref(`leagues/${code}/activity`).push().set({
    type:  "lineup",
    text:  `Auto-lineup set for Week ${week}: ${autoSetTeams.join(", ")}`,
    at:    Date.now(),
  });
}

// ── Recalculate teamPoints for current week on every cron pass ─
// Ensures matchup scores stay accurate even when a lineup is set *after*
// the last score sync (e.g. auto-lineup fires between score syncs).
async function maybeRecalcTeamPoints(db, leagueCode) {
  const code = leagueCode.toUpperCase();
  const seasonSnap = await db.ref(`leagues/${code}/season`).once("value");
  const season = seasonSnap.val();
  if (!season) return;
  const week = season.week;
  if (!week) return;

  const [pointsSnap, lineupsSnap, schedSnap] = await Promise.all([
    db.ref(`leagues/${code}/season/playerPoints/${week}`).once("value"),
    db.ref(`leagues/${code}/season/lineups/${week}`).once("value"),
    db.ref(`leagues/${code}/season/schedule/${week}`).once("value"),
  ]);
  const playerPoints = pointsSnap.val();
  const lineups      = lineupsSnap.val();
  const schedWeek    = schedSnap.val();
  if (!playerPoints || !lineups) return; // no scores yet, nothing to do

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

  const updates = {
    [`leagues/${code}/season/teamPoints/${week}`]: teamTotals,
  };
  if (schedWeek?.matchups) {
    updates[`leagues/${code}/season/schedule/${week}/matchups`] = schedWeek.matchups.map(m => ({
      ...m,
      homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
      awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
    }));
  }
  await db.ref().update(updates);
}

// ── Auto-process waiver claims for one league ─────────────────
async function processWaivers(db, leagueCode) {
  const code = leagueCode.toUpperCase();
  const [lgSnap, roomSnap] = await Promise.all([
    db.ref(`leagues/${code}`).once("value"),
    db.ref(`rooms/${code}`).once("value"),
  ]);
  const league = lgSnap.val();
  const room   = roomSnap.val();
  if (!league || !room) return null;

  const rawClaims = league?.season?.waiverClaims || {};
  const pending = Object.entries(rawClaims)
    .filter(([, c]) => c.status === "pending")
    .map(([id, c]) => ({ id, ...c }));
  if (!pending.length) return null;

  // Priority order: worst record first, then by waiverOrder number
  const schedule    = league?.season?.schedule || {};
  const currentWeek = Number(league?.season?.week || 1);
  const waiverOrder = league?.season?.waiverOrder || {};
  const recordMap   = {};
  Object.keys(schedule).map(Number).filter(w => w < currentWeek).forEach(wk => {
    (schedule[String(wk)]?.matchups || []).forEach(m => {
      const hp = Number(m.homePoints), ap = Number(m.awayPoints);
      if (!Number.isFinite(hp) || !Number.isFinite(ap)) return;
      [m.home, m.away].forEach(t => { if (t && !recordMap[t]) recordMap[t] = { wins: 0, losses: 0 }; });
      if (hp > ap) { recordMap[m.home].wins++; recordMap[m.away].losses++; }
      else if (ap > hp) { recordMap[m.away].wins++; recordMap[m.home].losses++; }
    });
  });
  const allTeams = (room.teams || []).map(t => t.name);
  allTeams.forEach(t => { if (!recordMap[t]) recordMap[t] = { wins: 0, losses: 0 }; });
  const priority = allTeams.slice().sort((a, b) => {
    const wa = recordMap[a]?.wins ?? 0, wb = recordMap[b]?.wins ?? 0;
    if (wa !== wb) return wa - wb; // fewer wins = higher priority
    return (waiverOrder[a] ?? 999) - (waiverOrder[b] ?? 999);
  });

  pending.sort((a, b) => {
    const pa = priority.indexOf(a.teamName), pb = priority.indexOf(b.teamName);
    return pa !== pb ? pa - pb : a.submittedAt - b.submittedAt;
  });

  const playerMap        = room.players || {};
  const teams            = room.teams   || [];
  const addedThisRun     = new Set();
  const teamClaimedThisRun = new Set();
  const dbUpdates        = {};
  const results          = [];

  for (const claim of pending) {
    const { id, teamName, addPlayerId, dropPlayerId } = claim;
    const team = teams.find(t => t.name === teamName);
    if (!team) { dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_no_team"; continue; }

    const squad    = [...(team.squadIds || [])].map(String);
    const addIdStr = String(addPlayerId);
    const addPlayer = playerMap[addIdStr];

    if (addedThisRun.has(addIdStr))       { dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_claimed"; continue; }
    if (teamClaimedThisRun.has(teamName)) { dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_one_per_window"; continue; }
    if (teams.some(t => (t.squadIds || []).map(String).includes(addIdStr))) {
      dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_owned"; continue;
    }

    const dropIdStr = dropPlayerId ? String(dropPlayerId) : null;
    if (squad.length >= 15 && !dropIdStr) { dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_squad_full"; continue; }
    if (dropIdStr && !squad.includes(dropIdStr)) { dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`] = "rejected_bad_drop"; continue; }

    // Execute claim
    const newSquad = squad.filter(i => i !== dropIdStr);
    newSquad.push(addIdStr);
    const teamIdx = teams.findIndex(t => t.name === teamName);
    dbUpdates[`rooms/${code}/teams/${teamIdx}/squadIds`] = newSquad.map(Number);
    if (addPlayer) dbUpdates[`rooms/${code}/players/${addIdStr}`] = { ...addPlayer, drafted: true, owner: teamName, acquiredWeek: currentWeek };
    dbUpdates[`leagues/${code}/season/waiverClaims/${id}/status`]      = "approved";
    dbUpdates[`leagues/${code}/season/waiverClaims/${id}/processedAt`] = Date.now();

    addedThisRun.add(addIdStr);
    teamClaimedThisRun.add(teamName);
    results.push({ teamName, add: addPlayer?.name, drop: dropIdStr });
    // Update team object in memory so subsequent claims see the new squad
    team.squadIds = newSquad.map(Number);
  }

  // Rotate priority: successful claimers go to the back
  let idx = 0;
  const newOrder = {};
  for (const t of priority) { if (!teamClaimedThisRun.has(t)) newOrder[t] = idx++; }
  for (const t of priority) { if (teamClaimedThisRun.has(t))  newOrder[t] = idx++; }
  dbUpdates[`leagues/${code}/season/waiverOrder`]         = newOrder;
  dbUpdates[`leagues/${code}/season/lastWaiverProcessed`] = Date.now();

  await db.ref().update(dbUpdates);

  if (results.length) {
    await db.ref(`leagues/${code}/activity`).push().set({
      type: "waiver",
      text: `Waivers processed: ${results.map(r => `${r.teamName} +${r.add}`).join(", ")}`,
      at: Date.now(),
    });
  }

  return results.length ? results : null;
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
    // 1. Get matches to process — live matches, or a manually-specified match ID.
    const manualMatchId = req.query?.matchId || req.body?.matchId;
    let liveMatches;
    if (manualMatchId) {
      // Manual override: treat the given ID as a match with unknown teams (fixture lookup will handle it)
      const t1 = req.query?.team1 || req.body?.team1 || "";
      const t2 = req.query?.team2 || req.body?.team2 || "";
      liveMatches = [{ matchId: String(manualMatchId), team1: t1, team2: t2 }];
      log.push(`Manual match ID override: ${manualMatchId}`);
    } else {
      liveMatches = await getLiveIPLMatches(log);
      log.push(`Found ${liveMatches.length} live IPL matches`);
    }

    if (liveMatches.length === 0) {
      return res.status(200).json({ ok: true, message: "No live IPL matches", log });
    }

    // 2. Fetch scorecards; determine per-team fantasy week for each match.
    const matchesData = [];
    for (const match of liveMatches) {
      try {
        const sc     = await getScorecard(match.matchId);
        // Log top-level keys and first innings structure so we can debug field names
        const topKeys = Object.keys(sc || {});
        const firstInnings = (sc?.scoreCard || sc?.scorecard || sc?.Scorecard || [])[0];
        const inningsKeys = firstInnings ? Object.keys(firstInnings) : [];
        const firstBat = Array.isArray(firstInnings?.batsman) ? firstInnings.batsman[0] : Object.values(firstInnings?.batsman || {})[0];
        const firstBowl = Array.isArray(firstInnings?.bowler) ? firstInnings.bowler[0] : Object.values(firstInnings?.bowler || {})[0];
        log.push(`Match ${match.matchId} scorecard keys: [${topKeys.join(", ")}] | innings[0] keys: [${inningsKeys.join(", ")}] | batsman[0] keys: [${firstBat ? Object.keys(firstBat).join(", ") : "none"}] | bowler[0] keys: [${firstBowl ? Object.keys(firstBowl).join(", ") : "none"}]`);
        const parsed = parseScorecardStats(sc);
        const fixture = findFixture(match.team1, match.team2);
        if (!fixture) {
          log.push(`WARNING: no fixture found for ${normaliseTeam(match.team1)} vs ${normaliseTeam(match.team2)} (match ${match.matchId}) — skipped`);
          continue;
        }
        const homeTeam = fixture.home;
        const awayTeam = fixture.away;
        const homeWeek = Math.min(fixture.homeGame, LEAGUE_WEEK_COUNT);
        const awayWeek = Math.min(fixture.awayGame, LEAGUE_WEEK_COUNT);
        matchesData.push({ stats: parsed, homeTeam, awayTeam, homeWeek, awayWeek });
        log.push(`Parsed match ${match.matchId} (${homeTeam} wk${homeWeek} vs ${awayTeam} wk${awayWeek}): ${Object.keys(parsed).length} players`);
      } catch (e) {
        log.push(`Skipped match ${match.matchId}: ${e.message}`);
      }
    }

    // 3. Find all active season leagues in Firebase
    const leaguesSnap = await db.ref("leagues").once("value");
    const leagues = leaguesSnap.val() || {};
    const activeCodes = Object.keys(leagues).filter(k => leagues[k]?.phase === "season");
    log.push(`Processing ${activeCodes.length} active leagues`);

    // 4. Process each league — scores + waivers
    const results = [];
    for (const code of activeCodes) {
      try {
        const result = await processLeague(db, code, matchesData);
        if (result) results.push(result);
      } catch (e) {
        log.push(`League ${code} score failed: ${e.message}`);
      }
      try {
        const waiverResult = await processWaivers(db, code);
        if (waiverResult) log.push(`League ${code} waivers: ${waiverResult.length} approved`);
      } catch (e) {
        log.push(`League ${code} waivers failed: ${e.message}`);
      }
      try {
        await maybeNotifyLineupDeadline(db, code);
      } catch (e) {
        log.push(`League ${code} lineup deadline notify failed: ${e.message}`);
      }
      try {
        await maybeAutoSetLineups(db, code);
      } catch (e) {
        log.push(`League ${code} auto-lineup failed: ${e.message}`);
      }
      try {
        await maybeRecalcTeamPoints(db, code);
      } catch (e) {
        log.push(`League ${code} teamPoints recalc failed: ${e.message}`);
      }
    }

    return res.status(200).json({ ok: true, matchesFound: liveMatches.length, results, log });
  } catch (e) {
    console.error("Cron error:", e);
    return res.status(500).json({ error: e.message, log });
  }
};
