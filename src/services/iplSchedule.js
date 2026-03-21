// src/services/iplSchedule.js
// IPL 2026 official match dates (first 20 confirmed by BCCI, March 28 – April 12).
// Week boundaries: a fantasy week starts when the first match involving any
// participating team begins.  All times are IST (UTC+5:30), stored as UTC ms.

// IST offset helper
const ist = (dateStr, hour = 19, min = 30) => {
  // dateStr: "YYYY-MM-DD", default 7:30 PM IST evening slot
  const [y, m, d] = dateStr.split("-").map(Number);
  // IST = UTC+5:30, so UTC = IST - 5:30
  return Date.UTC(y, m - 1, d, hour - 5, min - 30);
};

// IPL 2026 confirmed fixtures (first 20 matches).
// homeGame / awayGame = which game number this is for each team this season.
// These are used to route player stats to the correct fantasy week (week N =
// each player's N-th IPL game, regardless of calendar date).
export const IPL_2026_MATCHES = [
  { match: 1,  date: "2026-03-28", home: "RCB",  away: "SRH",  time: ist("2026-03-28", 19, 30), homeGame: 1, awayGame: 1 },
  { match: 2,  date: "2026-03-29", home: "MI",   away: "KKR",  time: ist("2026-03-29", 19, 30), homeGame: 1, awayGame: 1 },
  { match: 3,  date: "2026-03-30", home: "RR",   away: "CSK",  time: ist("2026-03-30", 19, 30), homeGame: 1, awayGame: 1 },
  { match: 4,  date: "2026-03-31", home: "PBKS", away: "GT",   time: ist("2026-03-31", 19, 30), homeGame: 1, awayGame: 1 },
  { match: 5,  date: "2026-04-01", home: "LSG",  away: "DC",   time: ist("2026-04-01", 19, 30), homeGame: 1, awayGame: 1 },
  { match: 6,  date: "2026-04-02", home: "KKR",  away: "RR",   time: ist("2026-04-02", 19, 30), homeGame: 2, awayGame: 2 },
  { match: 7,  date: "2026-04-03", home: "SRH",  away: "PBKS", time: ist("2026-04-03", 19, 30), homeGame: 2, awayGame: 2 },
  // Double-header April 4
  { match: 8,  date: "2026-04-04", home: "DC",   away: "MI",   time: ist("2026-04-04", 15, 30), homeGame: 2, awayGame: 2 },
  { match: 9,  date: "2026-04-04", home: "GT",   away: "RR",   time: ist("2026-04-04", 19, 30), homeGame: 2, awayGame: 3 },
  { match: 10, date: "2026-04-05", home: "CSK",  away: "LSG",  time: ist("2026-04-05", 19, 30), homeGame: 2, awayGame: 2 },
  { match: 11, date: "2026-04-06", home: "RCB",  away: "MI",   time: ist("2026-04-06", 19, 30), homeGame: 2, awayGame: 3 },
  { match: 12, date: "2026-04-06", home: "KKR",  away: "DC",   time: ist("2026-04-06", 15, 30), homeGame: 3, awayGame: 3 },
  { match: 13, date: "2026-04-07", home: "RR",   away: "SRH",  time: ist("2026-04-07", 19, 30), homeGame: 4, awayGame: 3 },
  { match: 14, date: "2026-04-08", home: "PBKS", away: "LSG",  time: ist("2026-04-08", 19, 30), homeGame: 3, awayGame: 3 },
  { match: 15, date: "2026-04-09", home: "GT",   away: "CSK",  time: ist("2026-04-09", 19, 30), homeGame: 3, awayGame: 3 },
  { match: 16, date: "2026-04-10", home: "MI",   away: "SRH",  time: ist("2026-04-10", 19, 30), homeGame: 4, awayGame: 4 },
  // Double-header April 11
  { match: 17, date: "2026-04-11", home: "DC",   away: "RR",   time: ist("2026-04-11", 15, 30), homeGame: 4, awayGame: 5 },
  { match: 18, date: "2026-04-11", home: "LSG",  away: "KKR",  time: ist("2026-04-11", 19, 30), homeGame: 4, awayGame: 4 },
  // Double-header April 12
  { match: 19, date: "2026-04-12", home: "CSK",  away: "PBKS", time: ist("2026-04-12", 15, 30), homeGame: 4, awayGame: 4 },
  { match: 20, date: "2026-04-12", home: "RCB",  away: "GT",   time: ist("2026-04-12", 19, 30), homeGame: 3, awayGame: 4 },
];

// Fantasy weeks: a week = 7-day window starting when its first game kicks off.
// Week 1: Mar 28 – Apr 3 (matches 1-7)
// Week 2: Apr 4 – Apr 10 (matches 8-16)
// Week 3: Apr 11 – Apr 17 (matches 17-20 + unannounced games)
// Weeks 4-12: spaced weekly from Apr 18 onwards (estimated until full schedule released)
export const FANTASY_WEEKS = [
  { week: 1,  startTime: ist("2026-03-28", 19, 30), label: "Wk 1 · Mar 28 – Apr 3" },
  { week: 2,  startTime: ist("2026-04-04", 15, 30), label: "Wk 2 · Apr 4 – Apr 10" },
  { week: 3,  startTime: ist("2026-04-11", 15, 30), label: "Wk 3 · Apr 11 – Apr 17" },
  { week: 4,  startTime: ist("2026-04-18", 19, 30), label: "Wk 4 · Apr 18 – Apr 24" },
  { week: 5,  startTime: ist("2026-04-25", 19, 30), label: "Wk 5 · Apr 25 – May 1"  },
  { week: 6,  startTime: ist("2026-05-02", 19, 30), label: "Wk 6 · May 2 – May 8"   },
  { week: 7,  startTime: ist("2026-05-09", 19, 30), label: "Wk 7 · May 9 – May 15"  },
  { week: 8,  startTime: ist("2026-05-16", 19, 30), label: "Wk 8 · May 16 – May 22" },
  { week: 9,  startTime: ist("2026-05-23", 19, 30), label: "Wk 9 · May 23 – May 29" },
  { week: 10, startTime: ist("2026-05-30", 19, 30), label: "Wk 10 · May 30 – Jun 5" },
  { week: 11, startTime: ist("2026-06-06", 19, 30), label: "Wk 11 · Jun 6 – Jun 12" },
  { week: 12, startTime: ist("2026-06-13", 19, 30), label: "Wk 12 · Jun 13 – Jun 19" },
];

// Get the current fantasy week based on real time
export function getCurrentFantasyWeek(now = Date.now()) {
  let current = 1;
  for (const w of FANTASY_WEEKS) {
    if (now >= w.startTime) current = w.week;
    else break;
  }
  return current;
}

// Get all IPL matches happening in a given fantasy week
export function getMatchesForWeek(weekNum) {
  const week = FANTASY_WEEKS.find(w => w.week === weekNum);
  const nextWeek = FANTASY_WEEKS.find(w => w.week === weekNum + 1);
  if (!week) return [];
  return IPL_2026_MATCHES.filter(m =>
    m.time >= week.startTime && (!nextWeek || m.time < nextWeek.startTime)
  );
}

// Returns ms until the next week starts (for countdown)
export function msUntilNextWeek(now = Date.now()) {
  const next = FANTASY_WEEKS.find(w => w.startTime > now);
  return next ? next.startTime - now : null;
}

export function weekLabel(weekNum) {
  return FANTASY_WEEKS.find(w => w.week === weekNum)?.label || `Week ${weekNum}`;
}
