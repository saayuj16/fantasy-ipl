// src/pages/ScoreEntryPage.jsx — host admin: auto-scoring via Vercel cron + manual fallback.
// Stats write to Firebase in real-time. Auto-scoring runs server-side every 30 min.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, get, update } from "firebase/database";
import { calcPlayerPoints } from "../services/scoring";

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

  const [league,  setLeague]  = useState(null);
  const [room,    setRoom]    = useState(null);
  const [week,    setWeek]    = useState(1);
  const [saving,  setSaving]  = useState(false);
  const [status,  setStatus]  = useState("");
  const [stats,   setStats]   = useState({});
  const [search,  setSearch]  = useState("");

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

  // Load existing stats for this week
  useEffect(() => {
    if (!leagueCode || !week) return;
    const code = leagueCode.toUpperCase();
    get(ref(db, `leagues/${code}/season/stats/${week}`)).then(snap => {
      setStats(snap.exists() ? snap.val() : {});
    });
  }, [leagueCode, week]);

  const allPlayers = useMemo(() => {
    if (!room) return [];
    const pm = room.players || {};
    const teams = room.teams || [];
    return teams.flatMap(t =>
      (t.squadIds || []).map(id => pm[String(id)]).filter(Boolean)
    );
  }, [room]);

  const filtered = useMemo(() => {
    if (!search.trim()) return allPlayers;
    const q = search.toLowerCase();
    return allPlayers.filter(p => p.name.toLowerCase().includes(q));
  }, [allPlayers, search]);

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

  const pushAllScores = useCallback(async (currentStats) => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const playerPoints = {};
    for (const [pid, stat] of Object.entries(currentStats)) {
      const normalized = {
        bat:  { runs: n(stat.bat?.runs), balls: n(stat.bat?.balls), fours: n(stat.bat?.fours), sixes: n(stat.bat?.sixes), out: !!stat.bat?.out },
        bowl: { overs: n(stat.bowl?.overs), runs: n(stat.bowl?.runs), wkts: n(stat.bowl?.wkts), maidens: n(stat.bowl?.maidens), dots: n(stat.bowl?.dots) },
        fld:  { catches: n(stat.fld?.catches), stumpings: n(stat.fld?.stumpings), runoutDirect: n(stat.fld?.runoutDirect), runoutAssist: n(stat.fld?.runoutAssist) },
      };
      playerPoints[pid] = calcPlayerPoints(normalized, DEFAULT_RULES);
    }

    const dbUpdates = {
      [`leagues/${code}/season/stats/${week}`]: currentStats,
      [`leagues/${code}/season/playerPoints/${week}`]: playerPoints,
    };

    // Recompute team totals from lineups
    const lineupsSnap = await get(ref(db, `leagues/${code}/season/lineups/${week}`));
    const lineups = lineupsSnap.val() || {};
    const teamTotals = {};
    for (const [teamName, ld] of Object.entries(lineups)) {
      const starters  = (ld?.starters || []).map(String);
      const captainId = ld?.captainId ? String(ld.captainId) : null;
      const vcId      = ld?.vcId      ? String(ld.vcId)      : null;
      let total = 0;
      for (const pid of starters) {
        const base = playerPoints[pid] || 0;
        const mult = pid === captainId ? 2 : pid === vcId ? 1.5 : 1;
        total += base * mult;
      }
      teamTotals[teamName] = Math.round(total);
    }
    dbUpdates[`leagues/${code}/season/teamPoints/${week}`] = teamTotals;

    // Write matchup scores
    const schedSnap = await get(ref(db, `leagues/${code}/season/schedule/${week}`));
    const schedWeek = schedSnap.val();
    if (schedWeek?.matchups) {
      dbUpdates[`leagues/${code}/season/schedule/${week}/matchups`] = schedWeek.matchups.map(m => ({
        ...m,
        homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
        awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
      }));
    }

    await update(ref(db), dbUpdates);
  }, [leagueCode, week]);

  // Debounced auto-save on every stat change
  const debouncedPush = useDebounce(pushAllScores, 800);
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

  return (
    <div>
      {/* ── Header ── */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Score Entry
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              Manual override · Auto-scoring runs every 30 min via cron
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span className="label">Week</span>
              <select value={week} onChange={e => setWeek(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(w => (
                  <option key={w} value={w}>Week {w}</option>
                ))}
              </select>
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

      {/* ── Auto-scoring status panel ── */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div style={{ fontWeight: 700, fontSize: 14 }}>
            ⚡ Auto-Scoring
          </div>
          <span className="pill green" style={{ fontSize: 9 }}>Fully Automatic</span>
        </div>
        <div style={{ padding: 14 }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "flex-start" }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, color: "var(--text-dim)", lineHeight: 1.7 }}>
                Scores are updated automatically every <strong style={{ color: "var(--text)" }}>30 minutes</strong> during
                IPL match hours via the Vercel cron function. No action required — just set your lineup before the week starts.
              </div>
              {league?.season?.lastAutoUpdate && (
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--green)" }}>
                  ✓ Last auto-update: {new Date(league.season.lastAutoUpdate).toLocaleString()}
                </div>
              )}
              {!league?.season?.lastAutoUpdate && (
                <div style={{ marginTop: 8, fontSize: 12, color: "var(--text-muted)" }}>
                  Auto-scoring will begin when IPL matches go live.
                </div>
              )}
            </div>
            <div style={{
              background: "var(--bg2)", border: "1px solid var(--border)",
              borderRadius: "var(--radius)", padding: "10px 14px", fontSize: 11,
              color: "var(--text-dim)", minWidth: 200,
            }}>
              <div style={{ fontWeight: 700, color: "var(--text)", marginBottom: 6, fontSize: 12 }}>Setup checklist</div>
              <div>✓ Vercel cron configured</div>
              <div style={{ color: process.env.REACT_APP_CRON_ACTIVE ? "var(--green)" : "var(--text-dim)" }}>
                {process.env.REACT_APP_RAPIDAPI_KEY ? "✓" : "○"} RAPIDAPI_KEY in Vercel env vars
              </div>
              <div>○ FIREBASE_SERVICE_ACCOUNT in Vercel env vars</div>
              <div>○ FIREBASE_DATABASE_URL in Vercel env vars</div>
              <div>○ CRON_SECRET in Vercel env vars</div>
            </div>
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
