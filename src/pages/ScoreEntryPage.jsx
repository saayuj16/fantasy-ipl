// src/pages/ScoreEntryPage.jsx — host admin: live API pull + manual fallback.
// Stats write to Firebase in real-time as they're entered/updated.
// All users see live score updates via onValue subscriptions in SeasonPage.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, get, update } from "firebase/database";
import { calcPlayerPoints } from "../services/scoring";
import { LiveScorePoller, matchPlayerName, fetchScorecard, parseScorecardToStats, fetchAllIplMatches } from "../services/liveScores";
import { IPL_2026_MATCHES, gameRoundToFantasyWeek } from "../services/iplSchedule";
import { players as ALL_PLAYERS } from "../players";

// Static lookup: player id (string) → IPL team abbreviation e.g. "RCB"
// Built from players.js which is the authoritative source — never rely on
// room.players.team from Firebase, which may be missing or stale.
const PLAYER_IPL_TEAM = {};
ALL_PLAYERS.forEach(p => { PLAYER_IPL_TEAM[String(p.id)] = p.team || ""; });

const DEFAULT_RULES = {
  batting: {
    run: 1, fourBonus: 1, sixBonus: 2,
    duckPenalty: -2, duckPenaltyOnlyIfOut: true,
    milestones: [
      { minRuns: 100, points: 16 }, { minRuns: 75, points: 12 },
      { minRuns: 50,  points: 8  }, { minRuns: 30, points: 4  },
    ],
    strikeRate: { minBalls: 10, brackets: [
      { min: 170,                  points: 6  },
      { min: 150, max: 169.99,     points: 4  },
      { min: 130, max: 149.99,     points: 2  },
      { min: 60,  max: 70.99,      points: -2 },
      {           max: 59.99,      points: -4 },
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

const EMPTY_STAT = () => ({
  bat:  { runs: "", balls: "", fours: "", sixes: "", out: false },
  bowl: { overs: "", runs: "", wkts: "", maidens: "", dots: "" },
  fld:  { catches: "", stumpings: "", runoutDirect: "", runoutAssist: "" },
});

function n(v) { const x = parseFloat(v); return isNaN(x) ? 0 : x; }

function StatInput({ value, onChange, width = 52 }) {
  return (
    <input type="number" value={value} onChange={e => onChange(e.target.value)} min={0}
      style={{
        width, textAlign: "center", padding: "5px 4px", fontSize: 12,
        background: "var(--bg2)", border: "1px solid var(--border)",
        color: "var(--text)", borderRadius: "var(--radius-sm)",
      }} />
  );
}

// Debounce: save to Firebase 800ms after last keystroke
function useDebounce(fn, delay) {
  const timer = useRef(null);
  return useCallback((...args) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => fn(...args), delay);
  }, [fn, delay]); // eslint-disable-line
}

export function ScoreEntryPage({ leagueCode }) {
  const uid = auth.currentUser?.uid;

  const [league,       setLeague]       = useState(null);
  const [room,         setRoom]         = useState(null);
  const [week,         setWeek]         = useState(1);
  const [iplMatchNum,  setIplMatchNum]  = useState(""); // IPL fixture number (match-based entry)
  const [saving,       setSaving]       = useState(false);
  const [syncProgress, setSyncProgress] = useState(null); // { done, total, msg }
  const [status,       setStatus]       = useState("");
  const [stats,        setStats]        = useState({});
  const [search,       setSearch]       = useState("");

  // Live API state
  const [apiKey,       setApiKey]       = useState(localStorage.getItem("cricket_api_key") || "");
  const [apiKeyInput,  setApiKeyInput]  = useState("");
  const [liveMatches,  setLiveMatches]  = useState([]);
  const [selectedMatch,setSelectedMatch]= useState("");
  const [manualMatchId,setManualMatchId]= useState(""); // fallback: paste Cricbuzz match ID
  const [polling,      setPolling]      = useState(false);
  const [lastPoll,     setLastPoll]     = useState(null);
  const [pollError,    setPollError]    = useState("");
  const [apiStatus,    setApiStatus]    = useState(""); // "pulling" | "live" | "error"

  const pollerRef = useRef(null);

  useEffect(() => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `leagues/${code}`), s => setLeague(s.val() || null));
    const u2 = onValue(ref(db, `rooms/${code}`),   s => setRoom(s.val() || null));
    return () => { u1(); u2(); };
  }, [leagueCode]);

  useEffect(() => {
    if (league?.season?.week) setWeek(league.season.week);
  }, [league?.season?.week]);

  const isHost = useMemo(() => {
    if (!uid) return false;
    return room?.hostId === uid || league?.ownerUid === uid;
  }, [uid, room?.hostId, league?.ownerUid]);

  // Resolve the selected IPL fixture (when using match-based entry)
  const iplFixture = useMemo(
    () => IPL_2026_MATCHES.find(m => m.match === Number(iplMatchNum)) || null,
    [iplMatchNum]
  );

  // Load existing stats — in match mode, load each player only from their
  // correct target week.  For same-week matches this is a simple single load.
  // For cross-week matches (e.g. RR homeGame=4 / RCB awayGame=3) we must NOT
  // merge both week-buckets blindly: that would pull a player's Week 3 stats
  // into the editor for a Week 4 match, and the debounced save would then write
  // those Week 3 values into Week 4 — duplicating the score across both weeks.
  useEffect(() => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    if (iplFixture) {
      const homeWeek = gameRoundToFantasyWeek(iplFixture.homeGame);
      const awayWeek = gameRoundToFantasyWeek(iplFixture.awayGame);
      const weeks = [...new Set([homeWeek, awayWeek])];
      Promise.all(weeks.map(w => get(ref(db, `leagues/${code}/season/stats/${w}`)))).then(snaps => {
        const byWeek = {};
        weeks.forEach((w, i) => { byWeek[w] = snaps[i].val() || {}; });

        if (homeWeek === awayWeek) {
          // Same-week match — no cross-contamination risk, use the full bucket
          setStats(byWeek[homeWeek]);
        } else {
          // Cross-week match: include each player only from their correct week
          const merged = {};
          // Iterate over all known player IDs and pick from the correct week
          Object.entries(PLAYER_IPL_TEAM).forEach(([pid, team]) => {
            if (team === iplFixture.home && byWeek[homeWeek][pid]) {
              merged[pid] = byWeek[homeWeek][pid];
            } else if (team === iplFixture.away && byWeek[awayWeek][pid]) {
              merged[pid] = byWeek[awayWeek][pid];
            }
          });
          setStats(merged);
        }
      });
    } else {
      get(ref(db, `leagues/${code}/season/stats/${week}`)).then(snap => {
        setStats(snap.exists() ? snap.val() : {});
      });
    }
  }, [leagueCode, week, iplFixture]);

  const allPlayers = useMemo(() => {
    if (!room) return [];
    const pm = room.players || {};
    const teams = room.teams || [];
    return teams.flatMap(t =>
      (t.squadIds || []).map(id => pm[String(id)]).filter(Boolean)
    );
  }, [room]);

  const filtered = useMemo(() => {
    let list = allPlayers;
    // In match mode, only show players from the two IPL teams in the match.
    // Use PLAYER_IPL_TEAM (from players.js) — don't rely on p.team from Firebase
    // which may be absent in older rooms.
    if (iplFixture) {
      list = list.filter(p => {
        const t = PLAYER_IPL_TEAM[String(p.id)] || "";
        return t === iplFixture.home || t === iplFixture.away;
      });
    }
    if (!search.trim()) return list;
    const q = search.toLowerCase();
    return list.filter(p => p.name.toLowerCase().includes(q));
  }, [allPlayers, search, iplFixture]);

  const getStat  = (pid) => stats[String(pid)] || EMPTY_STAT();

  const updateStat = useCallback((pid, section, field, value) => {
    setStats(prev => ({
      ...prev,
      [String(pid)]: {
        ...(prev[String(pid)] || EMPTY_STAT()),
        [section]: { ...(prev[String(pid)]?.[section] || {}), [field]: value },
      },
    }));
    setStatus("");
  }, []);

  // ── Firebase push helpers ──────────────────────────────────────

  // fixtureOverride lets syncFullSeason pass a per-match fixture without
  // changing component state — falls back to the UI-selected iplFixture.
  const pushAllScores = useCallback(async (currentStats, fixtureOverride = null) => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const activeFixture = fixtureOverride ?? iplFixture;

    // Determine which fantasy week each player's stats belong to.
    const getTargetWeek = (pid) => {
      if (!activeFixture) return week;
      const iplTeam = PLAYER_IPL_TEAM[String(pid)] || "";
      if (iplTeam === activeFixture.home) return gameRoundToFantasyWeek(activeFixture.homeGame);
      if (iplTeam === activeFixture.away) return gameRoundToFantasyWeek(activeFixture.awayGame);
      return week;
    };

    // Group stats and points by target week
    const statsByWeek = {};
    const pointsByWeek = {};
    for (const [pid, stat] of Object.entries(currentStats)) {
      // Only process players from the two fixture IPL teams.
      if (activeFixture) {
        const iplTeam = PLAYER_IPL_TEAM[String(pid)] || "";
        if (iplTeam !== activeFixture.home && iplTeam !== activeFixture.away) continue;
      }
      const normalized = {
        bat:  { runs: n(stat.bat?.runs), balls: n(stat.bat?.balls), fours: n(stat.bat?.fours), sixes: n(stat.bat?.sixes), out: !!stat.bat?.out },
        bowl: { overs: n(stat.bowl?.overs), runs: n(stat.bowl?.runs), wkts: n(stat.bowl?.wkts), maidens: n(stat.bowl?.maidens), dots: n(stat.bowl?.dots) },
        fld:  { catches: n(stat.fld?.catches), stumpings: n(stat.fld?.stumpings), runoutDirect: n(stat.fld?.runoutDirect), runoutAssist: n(stat.fld?.runoutAssist) },
      };
      const pts = calcPlayerPoints(normalized, DEFAULT_RULES);
      const w = getTargetWeek(pid);
      if (!statsByWeek[w]) { statsByWeek[w] = {}; pointsByWeek[w] = {}; }
      statsByWeek[w][pid] = stat;
      pointsByWeek[w][pid] = pts;
    }

    const dbUpdates = {};
    for (const [w, wStats] of Object.entries(statsByWeek)) {
      // Merge into existing stats for this week (don't wipe other teams)
      const existingSnap = await get(ref(db, `leagues/${code}/season/stats/${w}`));
      const existing = existingSnap.val() || {};
      const merged = { ...existing, ...wStats };
      const mergedPoints = {};
      for (const [pid, stat] of Object.entries(merged)) {
        const nm = {
          bat:  { runs: n(stat.bat?.runs), balls: n(stat.bat?.balls), fours: n(stat.bat?.fours), sixes: n(stat.bat?.sixes), out: !!stat.bat?.out },
          bowl: { overs: n(stat.bowl?.overs), runs: n(stat.bowl?.runs), wkts: n(stat.bowl?.wkts), maidens: n(stat.bowl?.maidens), dots: n(stat.bowl?.dots) },
          fld:  { catches: n(stat.fld?.catches), stumpings: n(stat.fld?.stumpings), runoutDirect: n(stat.fld?.runoutDirect), runoutAssist: n(stat.fld?.runoutAssist) },
        };
        mergedPoints[pid] = calcPlayerPoints(nm, DEFAULT_RULES);
      }
      dbUpdates[`leagues/${code}/season/stats/${w}`] = merged;
      dbUpdates[`leagues/${code}/season/playerPoints/${w}`] = mergedPoints;

      // Recompute team totals for this week from lineups
      const lineupsSnap = await get(ref(db, `leagues/${code}/season/lineups/${w}`));
      const lineups = lineupsSnap.val() || {};
      const teamTotals = {};
      for (const [teamName, ld] of Object.entries(lineups)) {
        const starters  = (ld?.starters || []).map(String);
        const captainId = ld?.captainId ? String(ld.captainId) : null;
        const vcId      = ld?.vcId      ? String(ld.vcId)      : null;
        let total = 0;
        for (const pid of starters) {
          const base = mergedPoints[pid] || 0;
          const mult = pid === captainId ? 2 : pid === vcId ? 1.5 : 1;
          total += base * mult;
        }
        teamTotals[teamName] = Math.round(total);
      }
      dbUpdates[`leagues/${code}/season/teamPoints/${w}`] = teamTotals;

      // Write matchup scores for this week
      const schedSnap = await get(ref(db, `leagues/${code}/season/schedule/${w}`));
      const schedWeek = schedSnap.val();
      if (schedWeek?.matchups) {
        dbUpdates[`leagues/${code}/season/schedule/${w}/matchups`] = schedWeek.matchups.map(m => ({
          ...m,
          homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
          awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
        }));
      }
    }

    await update(ref(db), dbUpdates);
    setLastPoll(new Date());
  }, [leagueCode, week, iplFixture]);

  // Debounced auto-save on every stat change
  const debouncedPush = useDebounce(pushAllScores, 800);

  // Trigger debounced save whenever stats change
  const statsRef = useRef(stats);
  statsRef.current = stats;
  useEffect(() => {
    if (Object.keys(stats).length === 0) return;
    debouncedPush(stats);
  }, [stats]); // eslint-disable-line

  // ── Manual save button ─────────────────────────────────────────
  const saveAllScores = async () => {
    setSaving(true);
    setStatus("Saving…");
    try {
      await pushAllScores(stats);
      setStatus(`✓ Saved! ${Object.keys(stats).length} players.`);
    } catch (e) {
      setStatus("Save failed: " + (e?.message || "unknown"));
    } finally {
      setSaving(false);
    }
  };

  // ── Live API ───────────────────────────────────────────────────
  const saveApiKey = () => {
    const k = apiKeyInput.trim();
    localStorage.setItem("cricket_api_key", k);
    setApiKey(k);
    setApiKeyInput("");
    setStatus("API key saved.");
  };

  // Inject API key into env simulation
  useEffect(() => {
    if (apiKey) window.__CRICKET_API_KEY__ = apiKey;
  }, [apiKey]);

  const startPolling = () => {
    if (!selectedMatch) { setStatus("Select a match first."); return; }
    if (pollerRef.current) pollerRef.current.stop();

    setPolling(true);
    setApiStatus("pulling");
    setPollError("");

    const poller = new LiveScorePoller({
      onMatchList: (matches) => setLiveMatches(matches),
      onStats: (apiStats) => {
        // Match API player names to our roster
        const updatedStats = { ...statsRef.current };
        let matched = 0;
        for (const [apiName, stat] of Object.entries(apiStats)) {
          const player = matchPlayerName(apiName, allPlayers);
          if (!player) continue;
          matched++;
          updatedStats[String(player.id)] = {
            bat:  { runs: stat.bat.runs, balls: stat.bat.balls, fours: stat.bat.fours, sixes: stat.bat.sixes, out: stat.bat.out },
            bowl: { overs: stat.bowl.overs, runs: stat.bowl.runs, wkts: stat.bowl.wkts, maidens: stat.bowl.maidens, dots: stat.bowl.dots },
            fld:  { catches: stat.fld.catches, stumpings: stat.fld.stumpings, runoutDirect: stat.fld.runoutDirect, runoutAssist: stat.fld.runoutAssist },
          };
        }
        setStats(updatedStats);
        setApiStatus("live");
        setStatus(`✓ API: ${matched} players matched from live scorecard.`);
        setPollError("");
      },
      onError: (err) => {
        setApiStatus("error");
        setPollError(err?.message || "API error");
      },
    });

    // Override fetch to use stored key
    poller._apiKey = apiKey;
    poller.setMatch(selectedMatch);
    poller.start();
    pollerRef.current = poller;
  };

  const stopPolling = () => {
    pollerRef.current?.stop();
    setPolling(false);
    setApiStatus("");
  };

  // One-time fetch for completed (or live) matches — no polling needed
  const fetchOnce = useCallback(async () => {
    const mid = selectedMatch || manualMatchId.trim();
    if (!mid) { setStatus("Select a match or enter a Cricbuzz match ID first."); return; }
    // Fixture is required: without it, auto-save would write all players to the
    // currently selected manual week instead of each team's correct week.
    if (!iplMatchNum) {
      setStatus("⚠ Select the IPL Match number (top-left dropdown) first — required to route each team's stats to the correct fantasy week.");
      return;
    }
    setApiStatus("pulling");
    setPollError("");
    try {
      const sc = await fetchScorecard(mid);
      const apiStats = parseScorecardToStats(sc);
      const updatedStats = { ...statsRef.current };
      let matched = 0;
      for (const [apiName, stat] of Object.entries(apiStats)) {
        const player = matchPlayerName(apiName, allPlayers);
        if (!player) continue;
        matched++;
        updatedStats[String(player.id)] = {
          bat:  { runs: stat.bat.runs, balls: stat.bat.balls, fours: stat.bat.fours, sixes: stat.bat.sixes, out: stat.bat.out },
          bowl: { overs: stat.bowl.overs, runs: stat.bowl.runs, wkts: stat.bowl.wkts, maidens: stat.bowl.maidens, dots: stat.bowl.dots },
          fld:  { catches: stat.fld.catches, stumpings: stat.fld.stumpings, runoutDirect: stat.fld.runoutDirect, runoutAssist: stat.fld.runoutAssist },
        };
      }
      setStats(updatedStats);
      setApiStatus("live");
      setLastPoll(new Date());
      const rawCount = Object.keys(apiStats).length;
      if (rawCount === 0) {
        setStatus("⚠ Scorecard returned no player data. The match may not have started, or the API response format is unrecognised.");
      } else {
        setStatus(`✓ Fetched: ${matched}/${rawCount} players matched from scorecard.${matched === 0 ? " Check browser console for unmatched names." : ""}`);
        // Log unmatched names to help debug
        if (matched < rawCount) {
          const unmatched = Object.keys(apiStats).filter(n => !matchPlayerName(n, allPlayers));
          console.info("Unmatched scorecard names:", unmatched);
        }
      }
    } catch (e) {
      setApiStatus("error");
      setPollError(e?.message || "API error");
    }
  }, [selectedMatch, manualMatchId, allPlayers, iplMatchNum]);

  // ── Full-season sync ───────────────────────────────────────────
  // Directly fetches live + recent IPL matches from Cricbuzz (no series
  // endpoint needed).  For an ongoing tournament Cricbuzz returns every
  // match in the current series from both endpoints combined.
  const syncFullSeason = useCallback(async () => {
    if (!leagueCode) return;
    setSyncProgress({ done: 0, total: 0, msg: "Fetching IPL match list from Cricbuzz…" });

    try {
      const allMatches = await fetchAllIplMatches();

      const completed = allMatches.filter(m => {
        const state  = (m.state  || "").toLowerCase();
        const status = (m.status || "").toLowerCase();
        return m.matchState === "recent" ||
               state === "complete" ||
               status.includes("won") || status.includes("tied") || status.includes("no result");
      });

      if (!completed.length) {
        setSyncProgress({ done: 0, total: 0, msg: "⚠ No completed IPL matches returned by the API. The Cricbuzz recent-matches endpoint may not include this season's history — try fetching individual matches via the match ID input above." });
        return;
      }

      setSyncProgress({ done: 0, total: completed.length, msg: `Found ${completed.length} completed matches. Starting sync…` });

      // Track used fixture indices so teams-that-met-twice get the right match
      const usedFixtureIndices = new Set();
      let synced = 0, skipped = 0, errors = 0;

      for (let i = 0; i < completed.length; i++) {
        const m = completed[i];
        const t1 = m.team1?.teamSName || "";
        const t2 = m.team2?.teamSName || "";

        // Match to our IPL_2026_MATCHES schedule by team pair (chronological order)
        const fixtureIdx = IPL_2026_MATCHES.findIndex((f, idx) =>
          !usedFixtureIndices.has(idx) &&
          ((f.home === t1 && f.away === t2) || (f.home === t2 && f.away === t1))
        );

        setSyncProgress({ done: i, total: completed.length,
          msg: `[${i + 1}/${completed.length}] ${t1} vs ${t2}${fixtureIdx >= 0 ? ` → M${IPL_2026_MATCHES[fixtureIdx].match}` : " (no fixture — skipping)"}` });

        if (fixtureIdx < 0) { skipped++; continue; }

        usedFixtureIndices.add(fixtureIdx);
        const fixture = IPL_2026_MATCHES[fixtureIdx];

        try {
          const sc       = await fetchScorecard(m.matchId);
          const apiStats = parseScorecardToStats(sc);

          // Build player-id-keyed stat map using name matching
          const matchStats = {};
          for (const [apiName, stat] of Object.entries(apiStats)) {
            const player = matchPlayerName(apiName, allPlayers);
            if (!player) continue;
            matchStats[String(player.id)] = {
              bat:  { runs: stat.bat.runs,  balls: stat.bat.balls,  fours: stat.bat.fours,  sixes: stat.bat.sixes,  out: stat.bat.out  },
              bowl: { overs: stat.bowl.overs, runs: stat.bowl.runs, wkts: stat.bowl.wkts, maidens: stat.bowl.maidens, dots: stat.bowl.dots },
              fld:  { catches: stat.fld.catches, stumpings: stat.fld.stumpings, runoutDirect: stat.fld.runoutDirect, runoutAssist: stat.fld.runoutAssist },
            };
          }

          await pushAllScores(matchStats, fixture);
          synced++;
        } catch (e) {
          errors++;
          console.warn(`Sync error M${fixture.match} (${t1} vs ${t2}):`, e.message);
        }

        // Brief pause to avoid rate-limiting (RapidAPI basic plan ~5 req/s)
        await new Promise(r => setTimeout(r, 700));
      }

      setSyncProgress({ done: completed.length, total: completed.length,
        msg: `✓ Sync complete — ${synced} matches synced, ${skipped} skipped (no fixture), ${errors} errors.` });
      setLastPoll(new Date());
    } catch (e) {
      setSyncProgress(p => ({ ...(p || {}), msg: `✗ Sync failed: ${e.message}` }));
    }
  }, [leagueCode, allPlayers, pushAllScores]);

  useEffect(() => () => pollerRef.current?.stop(), []);

  // Fetch match list on mount if key is set
  useEffect(() => {
    if (!apiKey || !isHost) return;
    const poller = new LiveScorePoller({
      onMatchList: setLiveMatches,
      onError: () => {},
    });
    poller.start();
    pollerRef.current = poller;
    return () => poller.stop();
  }, [apiKey, isHost]); // eslint-disable-line

  // Auto-detect IPL fixture when a Cricbuzz match is selected from the dropdown.
  // Only fires when iplMatchNum is currently empty to avoid overriding manual selections.
  useEffect(() => {
    if (!selectedMatch || !liveMatches.length || iplMatchNum) return;
    const m = liveMatches.find(lm => String(lm.matchId) === String(selectedMatch));
    if (!m) return;
    const t1 = m.team1?.teamSName || "";
    const t2 = m.team2?.teamSName || "";
    const fixture = IPL_2026_MATCHES.find(f =>
      (f.home === t1 && f.away === t2) || (f.home === t2 && f.away === t1)
    );
    if (fixture) setIplMatchNum(String(fixture.match));
  }, [selectedMatch, liveMatches]); // eslint-disable-line

  const computePoints = (pid) => {
    const stat = stats[String(pid)];
    if (!stat) return null;
    const nm = {
      bat:  { runs: n(stat.bat?.runs), balls: n(stat.bat?.balls), fours: n(stat.bat?.fours), sixes: n(stat.bat?.sixes), out: !!stat.bat?.out },
      bowl: { overs: n(stat.bowl?.overs), runs: n(stat.bowl?.runs), wkts: n(stat.bowl?.wkts), maidens: n(stat.bowl?.maidens), dots: n(stat.bowl?.dots) },
      fld:  { catches: n(stat.fld?.catches), stumpings: n(stat.fld?.stumpings), runoutDirect: n(stat.fld?.runoutDirect), runoutAssist: n(stat.fld?.runoutAssist) },
    };
    return calcPlayerPoints(nm, DEFAULT_RULES);
  };

  if (!isHost) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>Score Entry</div>
        <div style={{ color: "var(--text-dim)" }}>Only the league host can enter scores.</div>
      </div>
    );
  }

  const hasKey = !!apiKey;

  return (
    <div>
      {/* ── Header ── */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Score Entry
              {apiStatus === "live" && (
                <span style={{ marginLeft: 10, fontSize: 11, color: "var(--green)", fontFamily: "sans-serif", fontWeight: 700 }}>
                  ● LIVE
                </span>
              )}
              {apiStatus === "pulling" && (
                <span style={{ marginLeft: 10, fontSize: 11, color: "var(--gold)", fontFamily: "sans-serif" }}>
                  ● Connecting…
                </span>
              )}
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              {lastPoll ? `Last updated ${lastPoll.toLocaleTimeString()}` : "Host admin · Stats auto-save as you type"}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <span className="label">IPL Match</span>
                <select value={iplMatchNum} onChange={e => { setIplMatchNum(e.target.value); setStats({}); setStatus(""); }}>
                  <option value="">— manual week —</option>
                  {IPL_2026_MATCHES.map(m => (
                    <option key={m.match} value={m.match}>
                      M{m.match}: {m.home} (G{m.homeGame}) vs {m.away} (G{m.awayGame}) · {m.date}
                    </option>
                  ))}
                </select>
              </div>
              {!iplMatchNum && (
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span className="label">Week</span>
                  <select value={week} onChange={e => setWeek(Number(e.target.value))}>
                    {Array.from({ length: 12 }, (_, i) => i + 1).map(w => (
                      <option key={w} value={w}>Week {w}</option>
                    ))}
                  </select>
                </div>
              )}
              {iplFixture && (() => {
                const hw = gameRoundToFantasyWeek(iplFixture.homeGame);
                const aw = gameRoundToFantasyWeek(iplFixture.awayGame);
                const isCrossWeek = hw !== aw;
                return (
                  <div style={{
                    fontSize: 12, padding: "4px 10px", borderRadius: "var(--radius-sm)",
                    background: isCrossWeek ? "rgba(245,166,35,0.12)" : "rgba(245,166,35,0.08)",
                    border: isCrossWeek ? "1px solid rgba(245,166,35,0.4)" : "1px solid rgba(245,166,35,0.2)",
                    color: "var(--text-dim)",
                  }}>
                    {isCrossWeek && <span style={{ fontWeight: 700, color: "var(--gold)", marginRight: 6 }}>Cross-week match:</span>}
                    <span>{iplFixture.home} → <strong style={{ color: "var(--gold)" }}>Wk {hw}</strong></span>
                    <span style={{ margin: "0 6px", opacity: 0.4 }}>·</span>
                    <span>{iplFixture.away} → <strong style={{ color: "var(--gold)" }}>Wk {aw}</strong></span>
                  </div>
                );
              })()}
            </div>
            <button className="primary" onClick={saveAllScores} disabled={saving}>
              {saving ? "Saving…" : "Save Now"}
            </button>
          </div>
        </div>
        {status && (
          <div style={{ padding: "8px 16px", fontSize: 13, borderTop: "1px solid var(--border)",
            color: status.startsWith("✓") ? "var(--green)" : "var(--gold)" }}>
            {status}
          </div>
        )}
      </div>

      {/* ── Live API Panel ── */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            🔴 Live Score API
          </div>
          {hasKey && (
            <button className="mini danger" onClick={() => { localStorage.removeItem("cricket_api_key"); setApiKey(""); }} type="button">
              Remove Key
            </button>
          )}
        </div>

        <div style={{ padding: 14 }}>
          {!hasKey ? (
            /* API key setup */
            <div>
              <div style={{ fontSize: 13, color: "var(--text-dim)", marginBottom: 12, lineHeight: 1.6 }}>
                Connect to the <strong style={{ color: "var(--text)" }}>Cricbuzz Cricket API</strong> via RapidAPI to pull live scorecards automatically.
                Stats will sync every 30 seconds during active matches.
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input
                  className="search-box"
                  value={apiKeyInput}
                  onChange={e => setApiKeyInput(e.target.value)}
                  placeholder="Paste your RapidAPI key…"
                  type="password"
                  style={{ flex: 1, minWidth: 200 }}
                />
                <button className="primary" onClick={saveApiKey} disabled={!apiKeyInput.trim()} type="button">
                  Save Key
                </button>
              </div>
              <div style={{ marginTop: 10, fontSize: 11, color: "var(--text-muted)" }}>
                Get a free key at rapidapi.com → search "Cricbuzz Cricket API" → subscribe to Basic plan.
                The key is stored only in your browser's localStorage.
              </div>
            </div>
          ) : (
            /* Match selector + controls */
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Match selector */}
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <select
                  value={selectedMatch}
                  onChange={e => { setSelectedMatch(e.target.value); setManualMatchId(""); }}
                  style={{ flex: 1, minWidth: 200 }}
                >
                  <option value="">— Select IPL match (live or recent) —</option>
                  {liveMatches.filter(m => m.matchState === "live").length > 0 && (
                    <optgroup label="🔴 Live">
                      {liveMatches.filter(m => m.matchState === "live").map(m => (
                        <option key={m.matchId} value={m.matchId}>
                          {m.team1?.teamSName} vs {m.team2?.teamSName}
                          {m.status ? ` · ${m.status}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {liveMatches.filter(m => m.matchState === "recent").length > 0 && (
                    <optgroup label="✓ Recently Completed">
                      {liveMatches.filter(m => m.matchState === "recent").map(m => (
                        <option key={m.matchId} value={m.matchId}>
                          {m.team1?.teamSName} vs {m.team2?.teamSName}
                          {m.status ? ` · ${m.status}` : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {liveMatches.length === 0 && (
                    <option disabled value="">Loading matches…</option>
                  )}
                </select>

                {/* Fetch once — works for completed and live matches */}
                <button
                  className="primary"
                  onClick={fetchOnce}
                  disabled={(!selectedMatch && !manualMatchId.trim()) || !iplMatchNum}
                  title={!iplMatchNum ? "Select an IPL Match (top of page) first" : ""}
                  type="button"
                >
                  ⬇ Fetch Scorecard
                </button>

                {/* Continuous poll — only useful for currently live matches */}
                {!polling ? (
                  <button
                    className="secondary"
                    onClick={startPolling}
                    disabled={!selectedMatch}
                    type="button"
                    title="Poll every 30s — use during live matches only"
                  >
                    ▶ Live Poll
                  </button>
                ) : (
                  <button className="danger" onClick={stopPolling} type="button">
                    ■ Stop
                  </button>
                )}
              </div>

              {/* Fallback: paste Cricbuzz match ID for older matches not in the dropdown */}
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input
                  className="search-box"
                  value={manualMatchId}
                  onChange={e => { setManualMatchId(e.target.value); setSelectedMatch(""); }}
                  placeholder="Or paste Cricbuzz match ID for older matches…"
                  style={{ flex: 1, minWidth: 200 }}
                />
                <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                  (from cricbuzz.com URL)
                </span>
              </div>

              {/* Warn when a Cricbuzz match is selected but IPL fixture is not yet linked */}
              {(selectedMatch || manualMatchId.trim()) && !iplMatchNum && (
                <div style={{ fontSize: 12, color: "var(--gold)", padding: "8px 12px",
                  background: "rgba(245,166,35,0.08)", borderRadius: "var(--radius-sm)",
                  border: "1px solid rgba(245,166,35,0.2)" }}>
                  ⚠ Select the <strong>IPL Match</strong> in the top-left dropdown first.
                  This tells the system which fantasy week each team's stats belong to
                  (important for cross-week matches where the two teams play in different weeks).
                </div>
              )}

              {pollError && (
                <div style={{ fontSize: 12, color: "var(--red)", padding: "8px 12px",
                  background: "rgba(248,113,113,0.08)", borderRadius: "var(--radius-sm)",
                  border: "1px solid rgba(248,113,113,0.2)" }}>
                  ⚠ API error: {pollError}
                  <span style={{ marginLeft: 8, color: "var(--text-dim)" }}>— manual entry still works below</span>
                </div>
              )}

              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                ✓ API key set · Select IPL Match above first, then "Fetch Scorecard" · "Live Poll" updates every 30s during active matches
              </div>
            </div>
          )}

          {/* ── Full-season sync — always visible ── */}
          <div style={{ borderTop: "1px solid var(--border)", paddingTop: 12, marginTop: hasKey ? 12 : 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 700 }}>Sync Full Season</div>
                <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 2 }}>
                  {hasKey
                    ? "Fetches scorecards for every completed IPL match this season and writes them to the correct fantasy weeks automatically."
                    : "Save your RapidAPI key above to enable full-season sync."}
                </div>
              </div>
              <button
                className="primary"
                onClick={syncFullSeason}
                disabled={!hasKey || !liveMatches.length || syncProgress?.msg?.startsWith("[")}
                type="button"
                style={{ whiteSpace: "nowrap" }}
              >
                ⟳ Sync Full Season
              </button>
            </div>

            {syncProgress && (
              <div>
                {syncProgress.total > 0 && (
                  <div style={{ height: 4, background: "var(--border2)", borderRadius: 2, marginBottom: 6, overflow: "hidden" }}>
                    <div style={{
                      height: "100%", borderRadius: 2,
                      background: syncProgress.msg?.startsWith("✓") ? "var(--green)" : "var(--gold)",
                      width: `${Math.round((syncProgress.done / syncProgress.total) * 100)}%`,
                      transition: "width 0.3s",
                    }} />
                  </div>
                )}
                <div style={{
                  fontSize: 12, padding: "6px 10px", borderRadius: "var(--radius-sm)",
                  background: syncProgress.msg?.startsWith("✓") ? "rgba(74,222,128,0.08)"
                             : syncProgress.msg?.startsWith("✗") || syncProgress.msg?.startsWith("⚠") ? "rgba(248,113,113,0.08)"
                             : "rgba(245,166,35,0.08)",
                  color: syncProgress.msg?.startsWith("✓") ? "var(--green)"
                       : syncProgress.msg?.startsWith("✗") || syncProgress.msg?.startsWith("⚠") ? "var(--red)"
                       : "var(--gold)",
                  border: "1px solid",
                  borderColor: syncProgress.msg?.startsWith("✓") ? "rgba(74,222,128,0.2)"
                             : syncProgress.msg?.startsWith("✗") || syncProgress.msg?.startsWith("⚠") ? "rgba(248,113,113,0.2)"
                             : "rgba(245,166,35,0.2)",
                }}>
                  {syncProgress.total > 0 && `${syncProgress.done}/${syncProgress.total} · `}
                  {syncProgress.msg}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Manual stats table ── */}
      <div style={{ marginBottom: 8 }}>
        <input className="search-box" placeholder="Search player…" value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      {/* Column headers */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "170px 48px 48px 40px 40px 36px 48px 48px 48px 40px 48px 64px",
        gap: 5, padding: "6px 14px",
        fontSize: 9, fontWeight: 700, letterSpacing: "0.08em",
        color: "var(--text-muted)", textTransform: "uppercase",
        borderBottom: "2px solid var(--border2)",
      }}>
        <span>Player</span>
        <span style={{ textAlign: "center" }}>Runs</span>
        <span style={{ textAlign: "center" }}>Balls</span>
        <span style={{ textAlign: "center" }}>4s</span>
        <span style={{ textAlign: "center" }}>6s</span>
        <span style={{ textAlign: "center" }}>Out</span>
        <span style={{ textAlign: "center" }}>Ovrs</span>
        <span style={{ textAlign: "center" }}>RC</span>
        <span style={{ textAlign: "center" }}>Wkt</span>
        <span style={{ textAlign: "center" }}>Mdn</span>
        <span style={{ textAlign: "center" }}>Ct/St</span>
        <span style={{ textAlign: "right" }}>PTS</span>
      </div>

      <div className="panel">
        {filtered.map(player => {
          const stat = getStat(player.id);
          const pts  = computePoints(player.id);
          const hasData = Object.values(stats[String(player.id)] || {}).some(
            sec => Object.values(sec || {}).some(v => v !== "" && v !== false && v !== 0)
          );
          const fromApi = polling && hasData;

          // For cross-week matches, show which week this player saves to
          const playerIplTeam = PLAYER_IPL_TEAM[String(player.id)] || "";
          const playerWeek = iplFixture
            ? (playerIplTeam === iplFixture.home
                ? gameRoundToFantasyWeek(iplFixture.homeGame)
                : gameRoundToFantasyWeek(iplFixture.awayGame))
            : week;
          const isCrossWeekMatch = iplFixture &&
            gameRoundToFantasyWeek(iplFixture.homeGame) !== gameRoundToFantasyWeek(iplFixture.awayGame);

          return (
            <div key={player.id} style={{
              display: "grid",
              gridTemplateColumns: "170px 48px 48px 40px 40px 36px 48px 48px 48px 40px 48px 64px",
              gap: 5, padding: "6px 14px",
              borderBottom: "1px solid var(--border)",
              alignItems: "center",
              background: fromApi ? "rgba(74,222,128,0.03)" : hasData ? "rgba(245,166,35,0.03)" : "transparent",
            }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {player.name}
                  {fromApi && <span style={{ marginLeft: 5, fontSize: 8, color: "var(--green)", fontWeight: 700 }}>LIVE</span>}
                  {isCrossWeekMatch && (
                    <span style={{ marginLeft: 5, fontSize: 8, color: "var(--gold)", fontWeight: 700,
                      background: "rgba(245,166,35,0.12)", padding: "1px 4px", borderRadius: 3 }}>
                      W{playerWeek}
                    </span>
                  )}
                </div>
                <span className={`role-chip role-${player.role}`}>{player.role}</span>
              </div>

              <StatInput value={stat.bat.runs}    onChange={v => updateStat(player.id, "bat",  "runs",    v)} />
              <StatInput value={stat.bat.balls}   onChange={v => updateStat(player.id, "bat",  "balls",   v)} />
              <StatInput value={stat.bat.fours}   onChange={v => updateStat(player.id, "bat",  "fours",   v)} width={40} />
              <StatInput value={stat.bat.sixes}   onChange={v => updateStat(player.id, "bat",  "sixes",   v)} width={40} />

              <div style={{ textAlign: "center" }}>
                <input type="checkbox" checked={!!stat.bat.out}
                  onChange={e => updateStat(player.id, "bat", "out", e.target.checked)}
                  style={{ width: 15, height: 15, accentColor: "var(--gold)", cursor: "pointer" }} />
              </div>

              <StatInput value={stat.bowl.overs}   onChange={v => updateStat(player.id, "bowl", "overs",   v)} />
              <StatInput value={stat.bowl.runs}    onChange={v => updateStat(player.id, "bowl", "runs",    v)} />
              <StatInput value={stat.bowl.wkts}    onChange={v => updateStat(player.id, "bowl", "wkts",    v)} width={48} />
              <StatInput value={stat.bowl.maidens} onChange={v => updateStat(player.id, "bowl", "maidens", v)} width={40} />

              <StatInput
                value={n(stat.fld.catches) + n(stat.fld.stumpings) || ""}
                onChange={v => updateStat(player.id, "fld", "catches", v)}
                width={48}
              />

              <div style={{
                textAlign: "right", fontWeight: 700, fontSize: 15,
                fontFamily: "'Playfair Display', Georgia, serif",
                color: pts === null ? "var(--text-muted)"
                     : pts >= 60   ? "var(--gold)"
                     : pts >= 30   ? "var(--green)"
                     : pts < 0     ? "var(--red)" : "var(--text)",
              }}>
                {pts === null ? "—" : pts}
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && (
          <div style={{ padding: 24, textAlign: "center", color: "var(--text-dim)" }}>
            No players found. Complete the draft first.
          </div>
        )}
      </div>

      {/* Scoring reference */}
      <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 12, fontSize: 11, color: "var(--text-dim)" }}>
          <div><div style={{ fontWeight: 700, color: "#93c5fd", marginBottom: 4 }}>BATTING</div>
            Run: +1 · 4: +1 · 6: +2<br />30+: +4 · 50+: +8 · 75+: +12 · 100+: +16<br />Duck (out): −2</div>
          <div><div style={{ fontWeight: 700, color: "#86efac", marginBottom: 4 }}>BOWLING</div>
            Wicket: +25 · Maiden: +8<br />Dot: +1 · 2W: +4 · 3W: +8 · 4W: +12 · 5W: +16</div>
          <div><div style={{ fontWeight: 700, color: "#d8b4fe", marginBottom: 4 }}>FIELDING</div>
            Catch: +8 · Stumping: +12<br />Direct run-out: +12 · Assist: +6</div>
        </div>
      </div>
    </div>
  );
}
