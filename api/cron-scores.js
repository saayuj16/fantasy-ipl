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
            source,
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

  for (const innings of scorecard?.scorecard || []) {
    // Batting
    for (const batter of innings?.batsman || []) {
      const k = ensure(batter?.name);
      if (!k) continue;
      stats[k].bat.runs  = batter.runs  ?? 0;
      stats[k].bat.balls = batter.balls ?? 0;
      stats[k].bat.fours = batter.fours ?? 0;
      stats[k].bat.sixes = batter.sixes ?? 0;
      const howOut = (batter.outdec || "").toLowerCase();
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
    for (const bowler of innings?.bowler || []) {
      const k = ensure(bowler?.name);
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

// Build { playerName → canonicalTeamCode } from scorecard innings.
// Batters belong to the batting team; bowlers belong to the bowling team.
// Used to route stats to the correct fantasy week without relying on player.team.
function extractPlayerTeams(scorecard) {
  const teams = {};
  for (const innings of scorecard?.scorecard || []) {
    const batTeam = normalizeTeamCode(
      innings?.batTeamDetails?.batTeamShortName ||
      innings?.batTeamDetails?.batTeamName || ""
    );
    const bowlTeam = normalizeTeamCode(
      innings?.bowlTeamDetails?.bowlTeamShortName ||
      innings?.bowlTeamDetails?.bowlTeamName || ""
    );
    if (batTeam) {
      for (const b of innings?.batsman || []) {
        if (b?.name) teams[b.name.trim()] = batTeam;
      }
    }
    if (bowlTeam) {
      for (const b of innings?.bowler || []) {
        if (b?.name) teams[b.name.trim()] = bowlTeam;
      }
    }
  }
  return teams;
}

// Known Cricbuzz spelling differences → our stored name
const CRICBUZZ_NAME_ALIASES = {
  // Vaibhav Sooryavanshi — Cricbuzz uses several romanisations
  "vaibhav suryavanshi":    "vaibhav sooryavanshi",
  "vaibhav suryvanshi":     "vaibhav sooryavanshi",
  "vaibhav soryavanshi":    "vaibhav sooryavanshi",
  "v suryavanshi":          "vaibhav sooryavanshi",
  "v sooryavanshi":         "vaibhav sooryavanshi",
  "varun chakravarthy":     "varun chakaravarthy",
};

// Normalise a last name to a canonical form to help fuzzy matching across
// alternate romanisations (e.g. "suryavanshi" / "sooryavanshi").
const LAST_NAME_ALIASES = {
  "suryavanshi":  "sooryavanshi",
  "suryvanshi":   "sooryavanshi",
  "soryavanshi":  "sooryavanshi",
  "chakaravarthy":"chakaravarthy",   // already canonical
  "chakravarthy": "chakaravarthy",
};
const normLast = (last) => LAST_NAME_ALIASES[last] || last;

// Fuzzy match API name → our player object
function matchPlayerName(apiName, players) {
  if (!apiName) return null;
  const raw = apiName.toLowerCase().trim();
  // Normalise through alias map so Cricbuzz spellings match our stored names
  const api = CRICBUZZ_NAME_ALIASES[raw] || raw;

  // Exact
  const exact = players.find(p => p.name.toLowerCase() === api);
  if (exact) return exact;

  // Last name (with normalisation for alternate romanisations)
  const apiLast = normLast(api.split(" ").pop());
  const byLast = players.filter(p => normLast(p.name.toLowerCase().split(" ").pop()) === apiLast);
  if (byLast.length === 1) return byLast[0];

  // Initial + last: "V Kohli" → first initial matches
  const parts = api.split(" ");
  if (parts.length >= 2) {
    const initial = parts[0].replace(/\./g, "");
    const last    = normLast(parts[parts.length - 1]);
    const match   = players.find(p => {
      const n = p.name.toLowerCase().split(" ");
      return n[0].startsWith(initial) && normLast(n[n.length - 1]) === last;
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
// Mirrors src/services/iplSchedule.js FANTASY_WEEKS (14 weeks, 1:1 with game rounds).
// Weeks 13 and 14 are fantasy semi-finals and final.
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
  { week: 12, start: ist("2026-05-11", 19, 30) }, // M55: PBKS vs DC (DC game 12)
  { week: 13, start: ist("2026-05-17", 15, 30) }, // M61: PBKS vs RCB (game 13, semi-finals)
  { week: 14, start: ist("2026-05-21", 19, 30) }, // M66: CSK vs GT  (game 14, final)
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
// homeWeek/awayWeek maps directly to game round (1:1, no capping).
const LEAGUE_WEEK_COUNT = 14;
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

// Cricbuzz can return full team names or alternate abbreviations in teamSName/teamName.
// Map every known variant → our canonical 2-4 letter code used in IPL_SCHEDULE.
const TEAM_ALIASES = {
  "DELHI CAPITALS":          "DC",
  "DEL":                     "DC",
  "ROYAL CHALLENGERS BENGALURU": "RCB",
  "ROYAL CHALLENGERS BANGALORE": "RCB",
  "BANGALORE":               "RCB",
  "BAN":                     "RCB",
  "MUMBAI INDIANS":          "MI",
  "KOLKATA KNIGHT RIDERS":   "KKR",
  "CHENNAI SUPER KINGS":     "CSK",
  "RAJASTHAN ROYALS":        "RR",
  "SUNRISERS HYDERABAD":     "SRH",
  "HYD":                     "SRH",
  "PUNJAB KINGS":            "PBKS",
  "PK":                      "PBKS",
  "PUN":                     "PBKS",
  "LUCKNOW SUPER GIANTS":    "LSG",
  "LKN":                     "LSG",
  "LUCKNOW":                 "LSG",
  "GUJARAT TITANS":          "GT",
  "GUJ":                     "GT",
  "GUJARAT":                 "GT",
};

function normalizeTeamCode(name) {
  const upper = (name || "").toUpperCase().trim();
  return TEAM_ALIASES[upper] || upper;
}

// Look up a fixture by team codes (try both home/away orderings).
function findFixture(t1, t2) {
  if (!t1 || !t2) return null;
  const s1 = normalizeTeamCode(t1);
  const s2 = normalizeTeamCode(t2);
  return IPL_SCHEDULE.find(f =>
    (f.home === s1 && f.away === s2) || (f.home === s2 && f.away === s1)
  ) || null;
}

// ── Core processing for one league ────────────────────────────
// matchesData: [{ stats: {apiName→stat}, homeTeam, awayTeam, homeWeek, awayWeek }, ...]
async function processLeague(db, leagueCode, matchesData, { force = false } = {}) {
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

  // Load which fixtures are already fully synced so we don't re-process them.
  // "recent" matches stay in the Cricbuzz API for days; without this guard they
  // overwrite stats on every cron run, reverting any manual corrections.
  const syncedSnap = await db.ref(`leagues/${code}/config/syncedMatches`).once("value");
  const syncedSet  = new Set(Object.keys(syncedSnap.val() || {}).map(Number));

  // Live matches are always re-processed (in-game updates); recently-completed
  // matches are skipped if already marked synced. force=true bypasses this (manual re-sync).
  const activeMatchesData = matchesData.filter(md =>
    force || md.source === "live" || !md.fixtureMatchNum || !syncedSet.has(md.fixtureMatchNum)
  );

  // Route each player's stats to their correct fantasy week based on their IPL team.
  // Priority: (1) team code from scorecard innings, (2) normalized player.team from roster.
  // Never fall back to getCurrentWeek() — that's time-dependent and causes week contamination
  // when a prior week's match is still in the Cricbuzz "recent" feed after the next week starts.
  const newStatsByWeek = {}; // week → { pid: stat }
  let totalApiNames = 0, totalMatched = 0;
  const unmatchedNames = [];
  for (const matchData of activeMatchesData) {
    for (const [apiName, stat] of Object.entries(matchData.stats)) {
      totalApiNames++;
      const player = matchPlayerName(apiName, allPlayers);
      if (!player) { unmatchedNames.push(apiName); continue; }
      totalMatched++;
      const pid = String(player.id);

      // Scorecard-derived team (from batTeamDetails/bowlTeamDetails in innings) is most reliable.
      // Fall back to the roster's player.team, normalized to a canonical code.
      const scorecardTeam = matchData.playerTeams?.[apiName];
      const playerTeamCode = scorecardTeam || normalizeTeamCode(player.team || "");

      let week;
      if (playerTeamCode === matchData.homeTeam)      week = matchData.homeWeek;
      else if (playerTeamCode === matchData.awayTeam) week = matchData.awayWeek;
      else if (matchData.homeWeek === matchData.awayWeek) week = matchData.homeWeek; // symmetric match, safe
      else {
        // Asymmetric match and team is unknown — skip rather than routing to the wrong week.
        unmatchedNames.push(`${apiName} (team unclear: ${playerTeamCode || "none"}, fixture: ${matchData.homeTeam} wk${matchData.homeWeek} vs ${matchData.awayTeam} wk${matchData.awayWeek})`);
        continue;
      }

      if (!newStatsByWeek[week]) newStatsByWeek[week] = {};
      newStatsByWeek[week][pid] = stat;
    }
  }

  // Always log unmatched names so we can diagnose missing players.
  if (unmatchedNames.length > 0) {
    const diagRef = db.ref(`leagues/${code}/activity`).push();
    await diagRef.set({
      type: "debug",
      text: `Unmatched names (${unmatchedNames.length}): ${unmatchedNames.slice(0, 15).join(" | ")}`,
      at: Date.now(),
    });
  }

  if (Object.keys(newStatsByWeek).length === 0) {
    const diagRef = db.ref(`leagues/${code}/activity`).push();
    await diagRef.set({
      type: "debug",
      text: `Score sync: ${totalApiNames} API names parsed, ${totalMatched} matched — no stats written.`,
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

  // Mark recently-completed matches as synced so the cron doesn't re-process
  // them on future runs. Live matches are intentionally left unmarked so they
  // keep getting updated until the innings ends and they move to "recent".
  for (const md of activeMatchesData) {
    if (md.source === "recent" && md.fixtureMatchNum) {
      updates[`leagues/${code}/config/syncedMatches/${md.fixtureMatchNum}`] = Date.now();
      if (md.cricbuzzId) {
        updates[`leagues/${code}/config/matchIds/${md.fixtureMatchNum}`] = String(md.cricbuzzId);
      }
    }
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
    // 1. Get matches to process — live matches, queued re-syncs, or a manually-specified match ID.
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

      // Also pick up any commissioner-queued re-sync requests from Firebase.
      // Format: leagues/{code}/config/resyncQueue/{fixtureNum} = cricbuzzId
      // We check all active leagues for queued re-syncs and add them to liveMatches.
      const resyncSnap = await db.ref("leagues").once("value");
      const allLeagues = resyncSnap.val() || {};
      for (const [lCode, league] of Object.entries(allLeagues)) {
        const queue = league?.config?.resyncQueue || {};
        for (const [fixtureNum, cricbuzzId] of Object.entries(queue)) {
          if (cricbuzzId) {
            liveMatches.push({ matchId: String(cricbuzzId), team1: "", team2: "", _resyncLeague: lCode, _resyncFixture: fixtureNum });
            log.push(`Queued re-sync: league ${lCode} match ${fixtureNum} (Cricbuzz ID ${cricbuzzId})`);
          }
        }
      }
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
        const playerTeams = extractPlayerTeams(sc);
        const fixture = findFixture(match.team1, match.team2);
        // Determine which team code is home vs away from the fixture lookup.
        let homeTeam, awayTeam, homeWeek, awayWeek;
        if (fixture) {
          // fixture.home/away are the canonical team codes; use them directly.
          homeTeam = fixture.home;
          awayTeam = fixture.away;
          homeWeek = fixture.homeGame;
          awayWeek = fixture.awayGame;
        } else {
          // Can't identify fixture — skip rather than routing to current week.
          // Routing unknown matches to getCurrentWeek() is the bug that causes
          // old "recent" matches to contaminate the current week's stats.
          log.push(`Skipped match ${match.matchId}: no fixture found for "${match.team1}" vs "${match.team2}"`);
          continue;
        }
        const fixtureMatchNum = IPL_SCHEDULE.indexOf(fixture) + 1;
        matchesData.push({ stats: parsed, playerTeams, homeTeam, awayTeam, homeWeek, awayWeek,
          cricbuzzId: match.matchId, fixtureMatchNum, source: match.source });
        log.push(`Parsed match ${match.matchId} M${fixtureMatchNum} (${homeTeam} wk${homeWeek} vs ${awayTeam} wk${awayWeek}): ${Object.keys(parsed).length} players`);
      } catch (e) {
        log.push(`Skipped match ${match.matchId}: ${e.message}`);
      }
    }

    // 3. Find all active season leagues in Firebase
    const leaguesSnap = await db.ref("leagues").once("value");
    const leagues = leaguesSnap.val() || {};
    const activeCodes = Object.keys(leagues).filter(k => leagues[k]?.phase === "season");
    log.push(`Processing ${activeCodes.length} active leagues`);

    // Clear any queued re-sync entries that were included in this run.
    for (const match of liveMatches) {
      if (match._resyncLeague && match._resyncFixture) {
        await db.ref(`leagues/${match._resyncLeague}/config/resyncQueue/${match._resyncFixture}`).remove();
        log.push(`Cleared resync queue: league ${match._resyncLeague} match ${match._resyncFixture}`);
      }
    }

    // 4. Process each league — scores + waivers
    const results = [];
    const isForced = !!manualMatchId || liveMatches.some(m => m._resyncLeague);
    for (const code of activeCodes) {
      try {
        const result = await processLeague(db, code, matchesData, { force: isForced });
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
    }

    return res.status(200).json({ ok: true, matchesFound: liveMatches.length, results, log });
  } catch (e) {
    console.error("Cron error:", e);
    return res.status(500).json({ error: e.message, log });
  }
};
