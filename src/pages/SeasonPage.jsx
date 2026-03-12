// src/pages/SeasonPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { subscribeLeague, getWeekSchedule } from "../services/leagueApi";
import { WeekPicker } from "../components/WeekPicker";
import { MatchupCard } from "../components/MatchupCard";

export function SeasonPage({ leagueCode }) {
  const [league, setLeague] = useState(null);
  const [week,   setWeek]   = useState(1);

  useEffect(() => {
    return subscribeLeague(db, leagueCode, setLeague);
  }, [leagueCode]);

  useEffect(() => {
    if (league?.season?.week) setWeek(league.season.week);
  }, [league?.season?.week]);

  const scheduleWeek = useMemo(() => getWeekSchedule(league, week), [league, week]);

  const matchups = useMemo(() => {
    const ms = scheduleWeek?.matchups || [];
    return ms.map(m => ({
      home:       m.home       ?? m.homeTeam ?? "TBD",
      away:       m.away       ?? m.awayTeam ?? "TBD",
      homePoints: m.homePoints ?? null,
      awayPoints: m.awayPoints ?? null,
    }));
  }, [scheduleWeek]);

  const typeLabel = useMemo(() => {
    if (!scheduleWeek) return null;
    if (scheduleWeek.type === "semifinals") return "Playoffs · Semifinals";
    if (scheduleWeek.type === "final")      return "Playoffs · Grand Final";
    return "Regular Season";
  }, [scheduleWeek]);

  // Team points for this week
  const teamPoints = league?.season?.teamPoints?.[String(week)] || {};
  const sortedTeams = Object.entries(teamPoints)
    .sort((a, b) => b[1] - a[1]);

  return (
    <div>
      {/* Header */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Season
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              League: {leagueCode}
              {typeLabel && (
                <span className="pill muted" style={{ marginLeft: 8 }}>{typeLabel}</span>
              )}
            </div>
          </div>
          <WeekPicker week={week} setWeek={setWeek} min={1} max={14} />
        </div>
      </div>

      {!scheduleWeek ? (
        <div className="panel" style={{ padding: 24, textAlign: "center" }}>
          <div style={{ color: "var(--text-dim)", marginBottom: 8 }}>
            No schedule for this week yet.
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
            The host needs to finalize the draft to generate the season schedule.
          </div>
        </div>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {matchups.length === 0 ? (
            <div className="panel" style={{ padding: 20, textAlign: "center", color: "var(--text-dim)" }}>
              No matchups this week.
            </div>
          ) : (
            matchups.map((m, i) => (
              <MatchupCard key={`${m.home}-${m.away}-${i}`} matchup={m} />
            ))
          )}
        </div>
      )}

      {/* Weekly scores leaderboard */}
      {sortedTeams.length > 0 && (
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>Week {week} · Points Leaderboard</div>
          </div>
          <div>
            {sortedTeams.map(([team, pts], i) => (
              <div key={team} style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "10px 16px",
                borderBottom: i < sortedTeams.length - 1 ? "1px solid var(--border)" : "none",
              }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div className={`rank-badge rank-${i + 1}`}>{i + 1}</div>
                  <span style={{ fontWeight: 600 }}>{team}</span>
                </div>
                <div style={{
                  fontFamily: "'Playfair Display', Georgia, serif",
                  fontSize: 20,
                  fontWeight: 700,
                  color: i === 0 ? "var(--gold)" : "var(--text)",
                }}>
                  {pts}
                  <span style={{ fontSize: 11, color: "var(--text-dim)", marginLeft: 4 }}>pts</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
