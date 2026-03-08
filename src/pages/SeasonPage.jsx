import React, { useEffect, useMemo, useState } from "react";
import { ref, onValue } from "firebase/database";
import { db } from "../firebase";
import { players as allPlayers } from "../players";
import { subscribeLeague, getWeekSchedule } from "../services/leagueApi";
import { WeekPicker } from "../components/WeekPicker";
import { MatchupCard } from "../components/MatchupCard";

const EMPTY_ARR = [];

function seededWeekScore(playerId, week) {
  const seed = Number(playerId || 0) * 37 + Number(week || 0) * 101;
  const base = 18 + (seed % 42);
  return Number((base + ((seed % 7) - 3) * 0.7).toFixed(1));
}

function roleSlot(role, idx) {
  if (role === "WK") return idx === 0 ? "WK" : "BAT";
  if (role === "BAT") return idx < 3 ? "BAT" : "FLEX";
  if (role === "ALLROUND") return "AR";
  if (role === "BOWL") return idx < 3 ? "BOWL" : "FLEX";
  return "BENCH";
}

export function SeasonPage({ leagueCode }) {
  const [league, setLeague] = useState(null);
  const [room, setRoom] = useState(null);
  const [week, setWeek] = useState(1);
  const [selectedTeam, setSelectedTeam] = useState("");

  const playersById = useMemo(() => {
    const map = new Map();
    allPlayers.forEach((p) => map.set(String(p.id), p));
    return map;
  }, []);

  useEffect(() => subscribeLeague(db, leagueCode, setLeague), [leagueCode]);

  useEffect(() => {
    const code = (leagueCode || "").trim().toUpperCase();
    if (!code) {
      setRoom(null);
      return;
    }
    const unsub = onValue(ref(db, `rooms/${code}`), (snap) => setRoom(snap.val() || null));
    return () => unsub();
  }, [leagueCode]);

  const scheduleWeek = useMemo(() => getWeekSchedule(league, week), [league, week]);

  const matchups = useMemo(() => {
    const ms = scheduleWeek?.matchups || [];
    return ms.map((m) => ({
      home: m.home ?? m.homeTeam ?? m.homeName ?? "TBD",
      away: m.away ?? m.awayTeam ?? m.awayName ?? "TBD",
      homePoints: m.homePoints,
      awayPoints: m.awayPoints
    }));
  }, [scheduleWeek]);

  const header = useMemo(() => {
    if (!scheduleWeek) return "No schedule found for this week yet.";
    if (scheduleWeek.type === "semifinals") return "Playoffs: Semifinals";
    if (scheduleWeek.type === "final") return "Playoffs: Final";
    return "Regular Season";
  }, [scheduleWeek]);

  const teams = useMemo(() => room?.teams || EMPTY_ARR, [room?.teams]);

  useEffect(() => {
    if (!teams.length) {
      setSelectedTeam("");
      return;
    }
    if (!teams.some((t) => t.name === selectedTeam)) {
      setSelectedTeam(teams[0]?.name || "");
    }
  }, [teams, selectedTeam]);

  const selectedTeamData = useMemo(
    () => teams.find((t) => t.name === selectedTeam) || null,
    [teams, selectedTeam]
  );

  const lineupRows = useMemo(() => {
    const ids = selectedTeamData?.squadIds || [];
    const pl = ids
      .map((id) => ({ id, ...(playersById.get(String(id)) || { name: `Player ${id}`, role: "BAT" }) }))
      .filter(Boolean);

    const starters = pl.slice(0, 11).map((p, idx) => ({
      slot: roleSlot(p.role, idx),
      name: p.name,
      role: p.role,
      weekPoints: seededWeekScore(p.id, week),
      seasonPoints: seededWeekScore(p.id, week) * Math.max(week, 1)
    }));

    const bench = pl.slice(11).map((p) => ({
      slot: "Bench",
      name: p.name,
      role: p.role,
      weekPoints: seededWeekScore(p.id, week) * 0.65,
      seasonPoints: seededWeekScore(p.id, week) * Math.max(week, 1) * 0.72
    }));

    return [...starters, ...bench];
  }, [playersById, selectedTeamData, week]);

  const starterTotal = lineupRows
    .filter((r) => r.slot !== "Bench")
    .reduce((acc, r) => acc + Number(r.weekPoints || 0), 0)
    .toFixed(2);

  return (
    <div>
      <div className="panel" style={{ padding: 16 }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Season</div>
        <div style={{ opacity: 0.75 }}>League: {leagueCode}</div>

        <WeekPicker week={week} setWeek={setWeek} min={1} max={14} />

        <div style={{ fontWeight: 700, marginTop: 6 }}>{header}</div>
        {!scheduleWeek ? (
          <div style={{ opacity: 0.8, marginTop: 8 }}>
            Your schedule gets created automatically when the host finalizes the draft.
          </div>
        ) : null}
      </div>

      <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
        {matchups.length === 0 ? (
          <div className="panel" style={{ padding: 16, opacity: 0.8 }}>
            No matchups for this week.
          </div>
        ) : (
          matchups.map((m, idx) => <MatchupCard key={`${m.home}-${m.away}-${idx}`} matchup={m} />)
        )}
      </div>

      <div className="panel" style={{ padding: 16, marginTop: 12 }}>
        <div className="espn-lineup-head">
          <div style={{ fontWeight: 800, fontSize: 18 }}>Lineup Center</div>
          <div className="muted">Week {week} • ESPN style roster view</div>
        </div>

        <div className="espn-team-tabs" style={{ marginTop: 10 }}>
          {teams.length === 0 ? (
            <span className="muted">Draft team rosters will appear after teams join the room.</span>
          ) : (
            teams.map((team) => (
              <button
                key={team.name}
                type="button"
                className={`mini ${selectedTeam === team.name ? "active-pill" : ""}`}
                onClick={() => setSelectedTeam(team.name)}
              >
                {team.name}
              </button>
            ))
          )}
        </div>

        {selectedTeamData ? (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="espn-lineup-table">
              <thead>
                <tr>
                  <th>Slot</th>
                  <th>Player</th>
                  <th>Role</th>
                  <th>Action</th>
                  <th>Week {week}</th>
                  <th>Season</th>
                </tr>
              </thead>
              <tbody>
                {lineupRows.map((row, idx) => (
                  <tr key={`${row.name}-${idx}`}>
                    <td>{row.slot}</td>
                    <td>{row.name}</td>
                    <td>{row.role}</td>
                    <td>
                      <button type="button" className="mini">
                        Move
                      </button>
                    </td>
                    <td>{Number(row.weekPoints).toFixed(1)}</td>
                    <td>{Number(row.seasonPoints).toFixed(1)}</td>
                  </tr>
                ))}
                <tr className="totals-row">
                  <td colSpan="4">Starter Total</td>
                  <td>{starterTotal}</td>
                  <td>—</td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
