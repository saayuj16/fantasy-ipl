// src/pages/SeasonPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { subscribeLeague, getWeekSchedule } from "../services/leagueApi";
import { WeekPicker } from "../components/WeekPicker";
import { MatchupCard } from "../components/MatchupCard";

export function SeasonPage({ leagueCode }) {
  const [league, setLeague] = useState(null);
  const [week, setWeek] = useState(1);

  useEffect(() => {
    return subscribeLeague(db, leagueCode, setLeague);
  }, [leagueCode]);

  const scheduleWeek = useMemo(() => getWeekSchedule(league, week), [league, week]);

  const matchups = useMemo(() => {
    const ms = scheduleWeek?.matchups || [];
    // normalize to {home, away} shape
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
    </div>
  );
}
