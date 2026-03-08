// src/pages/StandingsPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { onValue, ref } from "firebase/database";

const EMPTY_OBJ = {};

function computeRowsFromSchedule(league) {
  const schedule = league?.season?.schedule || EMPTY_OBJ;
  const standingsMap = new Map();

  const ensureTeam = (team) => {
    if (!team) return null;
    if (!standingsMap.has(team)) {
      standingsMap.set(team, {
        team,
        wins: 0,
        losses: 0,
        ties: 0,
        pf: 0,
        pa: 0,
        played: 0,
        streakType: "",
        streak: 0
      });
    }
    return standingsMap.get(team);
  };

  const applyResult = (home, away, homePoints, awayPoints) => {
    const a = ensureTeam(home);
    const b = ensureTeam(away);
    if (!a || !b) return;

    const hp = Number(homePoints);
    const ap = Number(awayPoints);
    if (!Number.isFinite(hp) || !Number.isFinite(ap)) return;

    a.played += 1;
    b.played += 1;
    a.pf += hp;
    a.pa += ap;
    b.pf += ap;
    b.pa += hp;

    if (hp > ap) {
      a.wins += 1;
      b.losses += 1;
      a.streak = a.streakType === "W" ? a.streak + 1 : 1;
      a.streakType = "W";
      b.streak = b.streakType === "L" ? b.streak + 1 : 1;
      b.streakType = "L";
    } else if (ap > hp) {
      b.wins += 1;
      a.losses += 1;
      b.streak = b.streakType === "W" ? b.streak + 1 : 1;
      b.streakType = "W";
      a.streak = a.streakType === "L" ? a.streak + 1 : 1;
      a.streakType = "L";
    } else {
      a.ties += 1;
      b.ties += 1;
      a.streak = a.streakType === "T" ? a.streak + 1 : 1;
      b.streak = b.streakType === "T" ? b.streak + 1 : 1;
      a.streakType = "T";
      b.streakType = "T";
    }
  };

  Object.keys(schedule)
    .map(Number)
    .sort((x, y) => x - y)
    .forEach((weekNum) => {
      const wk = schedule[String(weekNum)];
      const matchups = wk?.matchups || [];
      matchups.forEach((m) => {
        const home = m.home ?? null;
        const away = m.away ?? null;
        if (!home || !away) return; // skip seed placeholders
        applyResult(home, away, m.homePoints, m.awayPoints);
      });
    });

  return Array.from(standingsMap.values())
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.ties !== a.ties) return b.ties - a.ties;
      if (b.pf !== a.pf) return b.pf - a.pf;
      return a.pa - b.pa;
    })
    .map((r, idx) => ({ ...r, rank: idx + 1 }));
}

function computeRowsWithStoredStandings(league) {
  const raw = league?.season?.standings || null;
  if (!raw || typeof raw !== "object") return [];

  return Object.entries(raw)
    .map(([team, s]) => ({
      team,
      wins: Number(s.wins || s.w || 0),
      losses: Number(s.losses || s.l || 0),
      ties: Number(s.ties || s.t || 0),
      pf: Number(s.pf || 0),
      pa: Number(s.pa || 0),
      played: Number(s.played || 0),
      streakType: s.streakType || "",
      streak: Number(s.streak || 0)
    }))
    .sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins;
      if (b.ties !== a.ties) return b.ties - a.ties;
      if (b.pf !== a.pf) return b.pf - a.pf;
      return a.pa - b.pa;
    })
    .map((r, idx) => ({ ...r, rank: idx + 1 }));
}

export function StandingsPage({ leagueCode }) {
  const [league, setLeague] = useState(null);

  useEffect(() => {
    const code = (leagueCode || "").trim().toUpperCase();
    if (!code) {
      setLeague(null);
      return;
    }
    const r = ref(db, `leagues/${code}`);
    const unsub = onValue(r, (snap) => setLeague(snap.val() || null));
    return () => unsub();
  }, [leagueCode]);

  const rows = useMemo(() => {
    const stored = computeRowsWithStoredStandings(league);
    if (stored.length) return stored;
    return computeRowsFromSchedule(league);
  }, [league]);

  const playoffTeams = Number(league?.season?.config?.playoffTeams || 4);

  return (
    <div className="panel" style={{ padding: 16 }}>
      <div style={{ fontWeight: 800, fontSize: 18 }}>Standings</div>
      <div style={{ opacity: 0.75 }}>League: {leagueCode}</div>

      {rows.length === 0 ? (
        <div style={{ marginTop: 12, opacity: 0.85, lineHeight: 1.5 }}>
          No completed matchup results yet. Once weekly matchup scores are written into the schedule
          (`homePoints` / `awayPoints`) or season standings are stored, rankings will appear here.
        </div>
      ) : (
        <div style={{ marginTop: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", opacity: 0.8, borderBottom: "1px solid rgba(255,255,255,0.12)" }}>
                <th style={{ padding: "8px 6px" }}>Rank</th>
                <th style={{ padding: "8px 6px" }}>Team</th>
                <th style={{ padding: "8px 6px" }}>W</th>
                <th style={{ padding: "8px 6px" }}>L</th>
                <th style={{ padding: "8px 6px" }}>T</th>
                <th style={{ padding: "8px 6px" }}>PF</th>
                <th style={{ padding: "8px 6px" }}>PA</th>
                <th style={{ padding: "8px 6px" }}>Streak</th>
                <th style={{ padding: "8px 6px" }}>Playoffs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const inPlayoffs = r.rank <= playoffTeams;
                const streakText = r.streakType ? `${r.streakType}${r.streak}` : "—";
                return (
                  <tr key={r.team} style={{ borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                    <td style={{ padding: "8px 6px", fontWeight: 700 }}>{r.rank}</td>
                    <td style={{ padding: "8px 6px", fontWeight: 700 }}>{r.team}</td>
                    <td style={{ padding: "8px 6px" }}>{r.wins}</td>
                    <td style={{ padding: "8px 6px" }}>{r.losses}</td>
                    <td style={{ padding: "8px 6px" }}>{r.ties}</td>
                    <td style={{ padding: "8px 6px" }}>{r.pf}</td>
                    <td style={{ padding: "8px 6px" }}>{r.pa}</td>
                    <td style={{ padding: "8px 6px" }}>{streakText}</td>
                    <td style={{ padding: "8px 6px" }}>{inPlayoffs ? "Yes" : "No"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ marginTop: 14, opacity: 0.75, fontSize: 13, lineHeight: 1.5 }}>
        Sort order: Wins, then ties, then Points For, then Points Against.
      </div>
    </div>
  );
}
