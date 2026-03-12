import React from "react";
import { auth, db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { useState, useEffect } from "react";

const BASE_TABS = [
  { key: "draft",     label: "Draft"     },
  { key: "lineup",    label: "My Lineup" },
  { key: "season",    label: "Season"    },
  { key: "standings", label: "Standings" },
];

export function TopNav({ tab, setTab, disabled, leagueCode }) {
  const [isHost, setIsHost] = useState(false);
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    if (!uid || !leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `rooms/${code}/hostId`),    s => { if (s.val() === uid) setIsHost(true); });
    const u2 = onValue(ref(db, `leagues/${code}/ownerUid`),s => { if (s.val() === uid) setIsHost(true); });
    return () => { u1(); u2(); };
  }, [uid, leagueCode]);

  const tabs = isHost
    ? [...BASE_TABS, { key: "scores", label: "⚡ Scores" }]
    : BASE_TABS;

  return (
    <div className="tabs">
      {tabs.map(({ key, label }) => (
        <button
          key={key}
          className={`tab ${tab === key ? "active" : ""}`}
          onClick={() => setTab(key)}
          disabled={disabled}
          type="button"
        >
          {label}
        </button>
      ))}
    </div>
  );
}
