import React, { useEffect, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue } from "firebase/database";

const getBaseTabs = (isDraftOver) => [
  { key: "draft",     label: isDraftOver ? "Draft Recap" : "Draft" },
  { key: "matchup",   label: "Matchup"    },
  { key: "lineup",    label: "My Lineup"  },
  { key: "myteam",    label: "My Team"    },
  { key: "players",   label: "Players"    },
  { key: "waiver",    label: "Waivers"    },
  { key: "trades",    label: "Trades"     },
  { key: "season",    label: "Season"     },
  { key: "standings", label: "Standings"  },
  { key: "playoffs",  label: "Playoffs"   },
  { key: "summary",   label: "Summary"    },
];

export function TopNav({ tab, setTab, disabled, leagueCode, isDraftOver }) {
  const [isHost,         setIsHost]         = useState(false);
  const [incomingTrades, setIncomingTrades] = useState(0);
  const uid = auth.currentUser?.uid;

  useEffect(() => {
    if (!uid || !leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `rooms/${code}/hostId`),     s => { if (s.val() === uid) setIsHost(true); });
    const u2 = onValue(ref(db, `leagues/${code}/ownerUid`), s => { if (s.val() === uid) setIsHost(true); });
    // Watch for incoming trade count
    const u3 = onValue(ref(db, `rooms/${code}/slots`), snap => {
      const slots = snap.val() || {};
      const mySlotEntry = Object.entries(slots).find(([, v]) => v?.claimedBy === uid);
      const mySlot = mySlotEntry?.[0];
      if (!mySlot) return;
      onValue(ref(db, `leagues/${code}/season/trades`), tradesSnap => {
        const trades = tradesSnap.val() || {};
        const count  = Object.values(trades).filter(t => t.toTeam === mySlot && t.status === "pending").length;
        setIncomingTrades(count);
      });
    });
    return () => { u1(); u2(); u3(); };
  }, [uid, leagueCode]);

  const tabs = isHost
    ? [...getBaseTabs(isDraftOver), { key: "scores", label: "⚡ Scores" }]
    : getBaseTabs(isDraftOver);

  return (
    <div className="tabs">
      {tabs.map(({ key, label }) => (
        <button
          key={key}
          className={`tab ${tab === key ? "active" : ""}`}
          onClick={() => setTab(key)}
          disabled={disabled}
          type="button"
          style={{ whiteSpace: "nowrap", position: "relative" }}
        >
          {label}
          {key === "trades" && incomingTrades > 0 && (
            <span style={{
              position: "absolute", top: 2, right: 2,
              width: 14, height: 14, borderRadius: "50%",
              background: "var(--red)", color: "#fff",
              fontSize: 8, fontWeight: 900,
              display: "flex", alignItems: "center", justifyContent: "center",
            }}>{incomingTrades}</span>
          )}
        </button>
      ))}
    </div>
  );
}
