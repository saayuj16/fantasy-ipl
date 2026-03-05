// src/App.js
import React, { useMemo, useState } from "react";
import "./fantasy-ipl.css";
import { DraftPage } from "./pages/DraftPage";
import { SeasonPage } from "./pages/SeasonPage";
import { StandingsPage } from "./pages/StandingsPage";
import { TopNav } from "./components/TopNav";

export default function App() {
  const [leagueCode, setLeagueCode] = useState("");
  const [activeCode, setActiveCode] = useState("");
  const [tab, setTab] = useState("draft"); // "draft" | "season" | "standings"

  const normalizedCode = useMemo(() => activeCode.trim().toUpperCase(), [activeCode]);

  return (
    <div className="app">
      <div className="top">
        <div className="title">Fantasy IPL</div>

        <div className="join">
          <input
            value={leagueCode}
            onChange={(e) => setLeagueCode(e.target.value)}
            placeholder="Enter league code"
            className="code"
          />
          <button
            className="primary"
            onClick={() => setActiveCode(leagueCode)}
            disabled={!leagueCode.trim()}
          >
            Open League
          </button>
          {normalizedCode ? <span className="muted">League: {normalizedCode}</span> : null}
        </div>
      </div>

      <TopNav
        tab={tab}
        setTab={setTab}
        disabled={!normalizedCode}
      />

      {!normalizedCode ? (
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Open a league to continue</div>
          <div style={{ opacity: 0.8, lineHeight: 1.5 }}>
            Enter your league code above. Once opened, you can switch between Draft, Season, and Standings.
          </div>
        </div>
      ) : tab === "draft" ? (
        <DraftPage leagueCode={normalizedCode} />
      ) : tab === "season" ? (
        <SeasonPage leagueCode={normalizedCode} />
      ) : (
        <StandingsPage leagueCode={normalizedCode} />
      )}
    </div>
  );
}
