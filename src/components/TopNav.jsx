import React, { useEffect, useRef, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue } from "firebase/database";

// Primary tabs — always visible
const getPrimaryTabs = (isDraftOver) => [
  { key: "draft",     label: isDraftOver ? "Recap"    : "Draft"    },
  { key: "matchup",   label: "Matchup"   },
  { key: "lineup",    label: "Lineup"    },
  { key: "season",    label: "Season"    },
  { key: "standings", label: "Standings" },
];

// Secondary tabs — hidden behind "More"
const getSecondaryTabs = () => [
  { key: "myteam",   label: "My Team"  },
  { key: "players",  label: "Players"  },
  { key: "waiver",   label: "Waivers"  },
  { key: "trades",   label: "Trades"   },
  { key: "playoffs", label: "Playoffs" },
  { key: "summary",  label: "Summary"  },
];

export function TopNav({ tab, setTab, disabled, leagueCode, isDraftOver }) {
  const [isHost,         setIsHost]         = useState(false);
  const [incomingTrades, setIncomingTrades] = useState(0);
  const [moreOpen,       setMoreOpen]       = useState(false);
  const moreRef = useRef(null);
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    if (!uid || !leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `rooms/${code}/hostId`),     s => { if (s.val() === uid) setIsHost(true); });
    const u2 = onValue(ref(db, `leagues/${code}/ownerUid`), s => { if (s.val() === uid) setIsHost(true); });
    const u3 = onValue(ref(db, `rooms/${code}/slots`), snap => {
      const slots = snap.val() || {};
      const myEntry = Object.entries(slots).find(([, v]) => v?.claimedBy === uid);
      const mySlot = myEntry?.[0];
      if (!mySlot) return;
      onValue(ref(db, `leagues/${code}/season/trades`), tradesSnap => {
        const trades = tradesSnap.val() || {};
        const count = Object.values(trades).filter(t => t.toTeam === mySlot && t.status === "pending").length;
        setIncomingTrades(count);
      });
    });
    return () => { u1(); u2(); u3(); };
  }, [uid, leagueCode]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handler = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false); };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const primaryTabs   = getPrimaryTabs(isDraftOver);
  const secondaryTabs = [
    ...getSecondaryTabs(),
    ...(isHost ? [{ key: "scores", label: "⚡ Scores" }] : []),
  ];

  const activeInSecondary = secondaryTabs.find(t => t.key === tab);

  const handleTabClick = (key) => {
    setTab(key);
    setMoreOpen(false);
  };

  return (
    <div className="tabs" style={{ position: "relative" }}>
      {/* Primary tabs */}
      {primaryTabs.map(({ key, label }) => (
        <button
          key={key}
          className={`tab ${tab === key ? "active" : ""}`}
          onClick={() => handleTabClick(key)}
          disabled={disabled}
          type="button"
          style={{ whiteSpace: "nowrap" }}
        >
          {label}
        </button>
      ))}

      {/* More dropdown */}
      <div ref={moreRef} style={{ position: "relative", flexShrink: 0 }}>
        <button
          className={`tab ${activeInSecondary ? "active" : ""}`}
          onClick={() => setMoreOpen(v => !v)}
          disabled={disabled}
          type="button"
          style={{ whiteSpace: "nowrap", position: "relative" }}
        >
          {activeInSecondary ? activeInSecondary.label : "More"}
          {" "}▾
          {incomingTrades > 0 && (
            <span style={{
              position: "absolute", top: 2, right: 2,
              width: 14, height: 14, borderRadius: "50%",
              background: "var(--red)", color: "#fff",
              fontSize: 8, fontWeight: 900,
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>{incomingTrades}</span>
          )}
        </button>

        {moreOpen && (
          <div style={{
            position: "absolute", top: "calc(100% + 4px)", right: 0,
            background: "var(--bg3)", border: "1px solid var(--border2)",
            borderRadius: "var(--radius)", zIndex: 200,
            minWidth: 160, overflow: "hidden",
            boxShadow: "var(--shadow-lg)",
          }}>
            {secondaryTabs.map(({ key, label }) => (
              <button
                key={key}
                onClick={() => handleTabClick(key)}
                type="button"
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between",
                  width: "100%", padding: "10px 14px",
                  background: tab === key ? "rgba(245,166,35,0.1)" : "transparent",
                  color: tab === key ? "var(--gold)" : "var(--text)",
                  border: "none", borderBottom: "1px solid var(--border)",
                  fontFamily: "'DM Sans', sans-serif", fontSize: 13, fontWeight: tab === key ? 700 : 500,
                  cursor: "pointer", textAlign: "left", borderRadius: 0,
                }}
                onMouseEnter={e => { if (tab !== key) e.currentTarget.style.background = "rgba(255,255,255,0.04)"; }}
                onMouseLeave={e => { e.currentTarget.style.background = tab === key ? "rgba(245,166,35,0.1)" : "transparent"; }}
              >
                {label}
                {key === "trades" && incomingTrades > 0 && (
                  <span style={{
                    width: 18, height: 18, borderRadius: "50%",
                    background: "var(--red)", color: "#fff",
                    fontSize: 9, fontWeight: 900,
                    display: "flex", alignItems: "center", justifyContent: "center",
                  }}>{incomingTrades}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
