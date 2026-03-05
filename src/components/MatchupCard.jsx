// src/components/MatchupCard.jsx
import React from "react";

export function MatchupCard({ matchup }) {
  const a = matchup?.home ?? "TBD";
  const b = matchup?.away ?? "TBD";
  const ptsA = typeof matchup?.homePoints === "number" ? matchup.homePoints : null;
  const ptsB = typeof matchup?.awayPoints === "number" ? matchup.awayPoints : null;

  return (
    <div className="panel" style={{ padding: 12, display: "flex", justifyContent: "space-between", gap: 10 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontWeight: 700 }}>{a}</div>
        <div style={{ opacity: 0.8 }}>vs</div>
        <div style={{ fontWeight: 700 }}>{b}</div>
      </div>

      <div style={{ textAlign: "right", minWidth: 80 }}>
        <div style={{ fontWeight: 700 }}>{ptsA === null ? "—" : ptsA}</div>
        <div style={{ opacity: 0.6 }}>pts</div>
        <div style={{ fontWeight: 700 }}>{ptsB === null ? "—" : ptsB}</div>
      </div>
    </div>
  );
}
