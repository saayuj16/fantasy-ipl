// src/pages/DraftPage.jsx
import React, { useEffect, useMemo, useState } from "react";
import { db } from "../firebase";
import { subscribeLeague } from "../services/leagueApi";

/**
 * This is a light wrapper page.
 * It shows the league + draft status and is a safe place to move your full draft UI later.
 */
export function DraftPage({ leagueCode }) {
  const [league, setLeague] = useState(null);

  useEffect(() => {
    return subscribeLeague(db, leagueCode, setLeague);
  }, [leagueCode]);

  const phase = useMemo(() => league?.draft?.phase || league?.phase || "unknown", [league]);

  return (
    <div className="panel" style={{ padding: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
        <div>
          <div style={{ fontWeight: 800, fontSize: 18 }}>Draft</div>
          <div style={{ opacity: 0.75 }}>League: {leagueCode}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontWeight: 700 }}>Status</div>
          <div style={{ opacity: 0.85 }}>{phase}</div>
        </div>
      </div>

      <div style={{ marginTop: 12, opacity: 0.85, lineHeight: 1.5 }}>
        This page is the new home for your full draft UI. Your existing draft code can be moved here next
        (so App.js stays small).
      </div>

      <div style={{ marginTop: 12, fontSize: 13, opacity: 0.75 }}>
        Tip: Once your season schedule is generated, switch to the Season tab.
      </div>
    </div>
  );
}
