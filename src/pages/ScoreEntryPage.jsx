// src/pages/ScoreEntryPage.jsx
// Admin panel: enter player stats per IPL match week, auto-compute fantasy points.
import React, { useEffect, useMemo, useState, useCallback } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, get, update } from "firebase/database";
import { calcPlayerPoints } from "../services/scoring";

// Default IPL fantasy scoring rules
const DEFAULT_RULES = {
  batting: {
    run: 1,
    fourBonus: 1,
    sixBonus: 2,
    duckPenalty: -2,
    duckPenaltyOnlyIfOut: true,
    milestones: [
      { minRuns: 100, points: 16 },
      { minRuns: 75,  points: 12 },
      { minRuns: 50,  points: 8  },
      { minRuns: 30,  points: 4  },
    ],
    strikeRate: {
      minBalls: 10,
      brackets: [
        { min: 170,         points: 6  },
        { min: 150, max: 169.99, points: 4  },
        { min: 130, max: 149.99, points: 2  },
        { min: 60,  max: 70.99,  points: -2 },
        {           max: 59.99,  points: -4 },
      ],
    },
  },
  bowling: {
    wicket: 25,
    maiden: 8,
    dotBall: 1,
    wicketMilestones: [
      { minWkts: 5, points: 16 },
      { minWkts: 4, points: 12 },
      { minWkts: 3, points: 8  },
      { minWkts: 2, points: 4  },
    ],
    economy: {
      minOvers: 2,
      brackets: [
        {           max: 4.99,  points: 6  },
        { min: 5,   max: 5.99,  points: 4  },
        { min: 6,   max: 7,     points: 2  },
        { min: 10,  max: 11,    points: -2 },
        { min: 11,              points: -4 },
      ],
    },
  },
  fielding: { catch: 8, stumping: 12, runoutDirect: 12, runoutAssist: 6 },
  caps: { minPoints: -10 },
};

const EMPTY_STAT = () => ({
  bat:  { runs: "", balls: "", fours: "", sixes: "", out: false },
  bowl: { overs: "", runs: "", wkts: "", maidens: "", dots: "" },
  fld:  { catches: "", stumpings: "", runoutDirect: "", runoutAssist: "" },
});

function StatInput({ value, onChange, width = 54, type = "number" }) {
  return (
    <input
      type={type}
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{
        width, textAlign: "center", padding: "5px 4px",
        fontSize: 12, background: "var(--bg2)",
        border: "1px solid var(--border)", color: "var(--text)",
        borderRadius: "var(--radius-sm)",
      }}
      min={0}
    />
  );
}

function n(v) { const x = parseFloat(v); return isNaN(x) ? 0 : x; }

export function ScoreEntryPage({ leagueCode }) {
  const user = auth.currentUser;
  const uid  = user?.uid;

  const [league, setLeague] = useState(null);
  const [room,   setRoom]   = useState(null);
  const [week,   setWeek]   = useState(1);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");
  const [stats,  setStats]  = useState({});   // { playerId: statObj }
  const [search, setSearch] = useState("");
  const [expandedTeam, setExpandedTeam] = useState(null);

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

  // Check if current user is host
  const isHost = useMemo(() => {
    if (!uid) return false;
    if (room?.hostId === uid) return true;
    if (league?.ownerUid === uid) return true;
    return false;
  }, [uid, room?.hostId, league?.ownerUid]);

  // Load existing stats for this week from Firebase
  useEffect(() => {
    if (!leagueCode || !week) return;
    const code = leagueCode.toUpperCase();
    get(ref(db, `leagues/${code}/season/stats/${week}`)).then(snap => {
      if (snap.exists()) {
        setStats(snap.val());
      } else {
        setStats({});
      }
    });
  }, [leagueCode, week]);

  // All drafted players grouped by fantasy team
  const teamRosters = useMemo(() => {
    if (!room) return [];
    const playerMap = room.players || {};
    const teams = room.teams || [];
    return teams
      .filter(t => (t.squadIds || []).length > 0)
      .map(t => ({
        name: t.name,
        players: (t.squadIds || [])
          .map(id => playerMap[String(id)])
          .filter(Boolean),
      }));
  }, [room]);

  const allPlayers = useMemo(() =>
    teamRosters.flatMap(t => t.players),
    [teamRosters]
  );

  const filteredPlayers = useMemo(() => {
    if (!search.trim()) return allPlayers;
    const q = search.toLowerCase();
    return allPlayers.filter(p => p.name.toLowerCase().includes(q));
  }, [allPlayers, search]);

  const getStat = (playerId) => stats[String(playerId)] || EMPTY_STAT();

  const updateStat = useCallback((playerId, section, field, value) => {
    setStats(prev => {
      const cur = prev[String(playerId)] || EMPTY_STAT();
      return {
        ...prev,
        [String(playerId)]: {
          ...cur,
          [section]: { ...cur[section], [field]: value },
        },
      };
    });
    setStatus("");
  }, []);

  const computePoints = useCallback((playerId) => {
    const stat = stats[String(playerId)];
    if (!stat) return null;
    const normalized = {
      bat: {
        runs:   n(stat.bat?.runs),
        balls:  n(stat.bat?.balls),
        fours:  n(stat.bat?.fours),
        sixes:  n(stat.bat?.sixes),
        out:    !!stat.bat?.out,
      },
      bowl: {
        overs:   n(stat.bowl?.overs),
        runs:    n(stat.bowl?.runs),
        wkts:    n(stat.bowl?.wkts),
        maidens: n(stat.bowl?.maidens),
        dots:    n(stat.bowl?.dots),
      },
      fld: {
        catches:      n(stat.fld?.catches),
        stumpings:    n(stat.fld?.stumpings),
        runoutDirect: n(stat.fld?.runoutDirect),
        runoutAssist: n(stat.fld?.runoutAssist),
      },
    };
    return calcPlayerPoints(normalized, DEFAULT_RULES);
  }, [stats]);

  const saveAllScores = async () => {
    if (!leagueCode) return;
    setSaving(true);
    setStatus("Saving scores…");
    const code = leagueCode.toUpperCase();
    try {
      // Build updates: raw stats + computed points
      const updatesObj = {};
      updatesObj[`leagues/${code}/season/stats/${week}`] = stats;

      // Compute fantasy points per player
      const playerPoints = {};
      for (const pid of Object.keys(stats)) {
        const pts = computePoints(pid);
        if (pts !== null) playerPoints[String(pid)] = pts;
      }
      updatesObj[`leagues/${code}/season/playerPoints/${week}`] = playerPoints;

      // Compute team totals from lineups
      const lineupsSnap = await get(ref(db, `leagues/${code}/season/lineups/${week}`));
      const lineups = lineupsSnap.val() || {};
      const teamTotals = {};
      for (const [teamName, lineupData] of Object.entries(lineups)) {
        const starters = lineupData?.starters || [];
        const captainId = lineupData?.captainId ? String(lineupData.captainId) : null;
        const vcId = lineupData?.vcId ? String(lineupData.vcId) : null;
        let total = 0;
        for (const pid of starters) {
          const base = playerPoints[String(pid)] || 0;
          const mult = String(pid) === captainId ? 2 : String(pid) === vcId ? 1.5 : 1;
          total += base * mult;
        }
        teamTotals[teamName] = Math.round(total);
      }
      updatesObj[`leagues/${code}/season/teamPoints/${week}`] = teamTotals;

      // Write matchup results into the schedule
      const schedSnap = await get(ref(db, `leagues/${code}/season/schedule/${week}`));
      const schedWeek = schedSnap.val();
      if (schedWeek?.matchups) {
        const updatedMatchups = schedWeek.matchups.map(m => ({
          ...m,
          homePoints: teamTotals[m.home] ?? m.homePoints ?? null,
          awayPoints: teamTotals[m.away] ?? m.awayPoints ?? null,
        }));
        updatesObj[`leagues/${code}/season/schedule/${week}/matchups`] = updatedMatchups;
      }

      await update(ref(db), updatesObj);
      setStatus(`✓ Scores saved! ${Object.keys(playerPoints).length} players scored.`);
    } catch (e) {
      setStatus("Save failed: " + (e?.message || "unknown"));
    } finally {
      setSaving(false);
    }
  };

  if (!isHost) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>Score Entry</div>
        <div style={{ color: "var(--text-dim)" }}>
          Only the league host can enter scores.
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Score Entry
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              Host admin · Enter player stats to compute fantasy points
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="label">Week</span>
              <select value={week} onChange={e => setWeek(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(w => (
                  <option key={w} value={w}>Week {w}</option>
                ))}
              </select>
            </div>
            <button className="primary" onClick={saveAllScores} disabled={saving}>
              {saving ? "Saving…" : "Save All Scores"}
            </button>
          </div>
        </div>
        {status && (
          <div style={{
            padding: "8px 16px", fontSize: 13,
            color: status.startsWith("✓") ? "var(--green)" : "var(--gold)",
            borderTop: "1px solid var(--border)",
          }}>
            {status}
          </div>
        )}
      </div>

      {/* Search */}
      <div style={{ marginBottom: 10 }}>
        <input
          className="search-box"
          placeholder="Search player name…"
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      {/* Column header */}
      <div style={{
        display: "grid",
        gridTemplateColumns: "180px 50px 50px 50px 50px 50px 50px 50px 50px 50px 50px 70px",
        gap: 6, padding: "6px 14px",
        fontSize: 9, fontWeight: 700, letterSpacing: "0.08em",
        color: "var(--text-muted)", textTransform: "uppercase",
        borderBottom: "1px solid var(--border)",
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

      {/* Player rows */}
      <div className="panel">
        {(search ? filteredPlayers : allPlayers).map((player) => {
          const stat = getStat(player.id);
          const pts  = computePoints(player.id);
          const hasData = Object.values(stats[String(player.id)] || {}).some(
            section => Object.values(section || {}).some(v => v !== "" && v !== false && v !== 0)
          );

          return (
            <div
              key={player.id}
              style={{
                display: "grid",
                gridTemplateColumns: "180px 50px 50px 50px 50px 50px 50px 50px 50px 50px 50px 70px",
                gap: 6,
                padding: "7px 14px",
                borderBottom: "1px solid var(--border)",
                alignItems: "center",
                background: hasData ? "rgba(245,166,35,0.03)" : "transparent",
              }}
            >
              {/* Player */}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {player.name}
                </div>
                <div style={{ display: "flex", gap: 4, marginTop: 2 }}>
                  <span className={`role-chip role-${player.role}`}>{player.role}</span>
                </div>
              </div>

              {/* Batting */}
              <StatInput value={stat.bat.runs}   onChange={v => updateStat(player.id, "bat", "runs",  v)} />
              <StatInput value={stat.bat.balls}  onChange={v => updateStat(player.id, "bat", "balls", v)} />
              <StatInput value={stat.bat.fours}  onChange={v => updateStat(player.id, "bat", "fours", v)} />
              <StatInput value={stat.bat.sixes}  onChange={v => updateStat(player.id, "bat", "sixes", v)} />

              {/* Out */}
              <div style={{ textAlign: "center" }}>
                <input
                  type="checkbox"
                  checked={!!stat.bat.out}
                  onChange={e => updateStat(player.id, "bat", "out", e.target.checked)}
                  style={{ width: 16, height: 16, accentColor: "var(--gold)", cursor: "pointer" }}
                />
              </div>

              {/* Bowling */}
              <StatInput value={stat.bowl.overs}   onChange={v => updateStat(player.id, "bowl", "overs",   v)} />
              <StatInput value={stat.bowl.runs}    onChange={v => updateStat(player.id, "bowl", "runs",    v)} />
              <StatInput value={stat.bowl.wkts}    onChange={v => updateStat(player.id, "bowl", "wkts",    v)} />
              <StatInput value={stat.bowl.maidens} onChange={v => updateStat(player.id, "bowl", "maidens", v)} />

              {/* Catches/Stumpings (combined for brevity) */}
              <StatInput
                value={n(stat.fld.catches) + n(stat.fld.stumpings) || ""}
                onChange={v => updateStat(player.id, "fld", "catches", v)}
              />

              {/* Points */}
              <div style={{
                textAlign: "right",
                fontWeight: 700,
                fontSize: 14,
                fontFamily: "'Playfair Display', Georgia, serif",
                color: pts === null ? "var(--text-muted)" :
                       pts >= 60   ? "var(--gold)"  :
                       pts >= 30   ? "var(--green)" :
                       pts < 0     ? "var(--red)"   : "var(--text)",
              }}>
                {pts === null ? "—" : pts}
              </div>
            </div>
          );
        })}

        {allPlayers.length === 0 && (
          <div style={{ padding: 24, textAlign: "center", color: "var(--text-dim)" }}>
            No players found. Complete the draft first.
          </div>
        )}
      </div>

      {/* Scoring rules reference */}
      <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 10, color: "var(--text-dim)", letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Scoring Reference
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, fontSize: 11, color: "var(--text-dim)" }}>
          <div>
            <div style={{ fontWeight: 700, color: "#93c5fd", marginBottom: 4 }}>BATTING</div>
            Run: +1 · 4: +1 · 6: +2<br />
            30+ runs: +4 · 50+: +8<br />
            75+: +12 · 100+: +16<br />
            Duck (out): −2
          </div>
          <div>
            <div style={{ fontWeight: 700, color: "#86efac", marginBottom: 4 }}>BOWLING</div>
            Wicket: +25 · Maiden: +8<br />
            Dot: +1 · 2W: +4 · 3W: +8<br />
            4W: +12 · 5W: +16
          </div>
          <div>
            <div style={{ fontWeight: 700, color: "#d8b4fe", marginBottom: 4 }}>FIELDING</div>
            Catch: +8 · Stumping: +12<br />
            Direct run-out: +12<br />
            Assist run-out: +6
          </div>
        </div>
      </div>
    </div>
  );
}
