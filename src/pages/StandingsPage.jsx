// src/pages/StandingsPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { subscribeLeague } from "../services/leagueApi";

export function StandingsPage({ leagueCode }) {
  const [league, setLeague] = useState(null);

  useEffect(() => {
    return subscribeLeague(db, leagueCode, setLeague);
  }, [leagueCode]);

  const standings = useMemo(() => league?.season?.standings || null, [league]);

  const rows = useMemo(() => {
    if (!standings) return [];
    return Object.entries(standings).map(([team, s]) => ({
      team,
      wins: s.wins || 0,
      losses: s.losses || 0,
      pf: s.pf || 0,
      pa: s.pa || 0
    })).sort((a, b) => (b.wins - a.wins) || (b.pf - a.pf));
  }, [standings]);

  return (
    <div className="panel" style={{ padding: 16 }}>
      <div style={{ fontWeight: 800, fontSize: 18 }}>Standings</div>
      <div style={{ opacity: 0.75 }}>League: {leagueCode}</div>

      {!standings ? (
        <div style={{ marginTop: 12, opacity: 0.85, lineHeight: 1.5 }}>
          Standings will appear once you compute weekly matchup results (scoring engine).
          This page is ready for that next step.
        </div>
      ) : (
        <table style={{ width: "100%", marginTop: 12, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ textAlign: "left", opacity: 0.8 }}>
              <th style={{ padding: "8px 6px" }}>Team</th>
              <th style={{ padding: "8px 6px" }}>W</th>
              <th style={{ padding: "8px 6px" }}>L</th>
              <th style={{ padding: "8px 6px" }}>PF</th>
              <th style={{ padding: "8px 6px" }}>PA</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.team} style={{ borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                <td style={{ padding: "8px 6px", fontWeight: 700 }}>{r.team}</td>
                <td style={{ padding: "8px 6px" }}>{r.wins}</td>
                <td style={{ padding: "8px 6px" }}>{r.losses}</td>
                <td style={{ padding: "8px 6px" }}>{r.pf}</td>
                <td style={{ padding: "8px 6px" }}>{r.pa}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
