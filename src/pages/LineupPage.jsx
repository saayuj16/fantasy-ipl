// src/pages/LineupPage.jsx
// Weekly lineup setter — pick your Starting XI, Captain & Vice-Captain from your 15-player squad.
import React, { useEffect, useMemo, useState, useCallback } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, get, update } from "firebase/database";
import { IPL_TEAMS } from "../players";

const MAX_STARTERS = 11;

function getRoleColor(role) {
  const map = { BAT: "#93c5fd", BOWL: "#86efac", ALLROUND: "#fcd34d", WK: "#d8b4fe" };
  return map[role] || "#e8eaf0";
}

function PlayerRow({ player, isStarter, isCaptain, isViceCaptain, onToggle, onCaptain, onViceCaptain, disabled }) {
  const teamMeta = IPL_TEAMS[player.team] || {};

  return (
    <div
      className={`lineup-slot ${isStarter ? "starter" : ""} ${isCaptain ? "captain" : ""} ${isViceCaptain ? "vice-captain" : ""}`}
      style={{ userSelect: "none" }}
    >
      {/* Captain / VC badges */}
      <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
        <button
          className="mini"
          title="Set as Captain (2× points)"
          onClick={() => onCaptain(player.id)}
          style={{
            width: 24, height: 24, padding: 0,
            borderRadius: "50%",
            background: isCaptain ? "var(--gold)" : "var(--bg2)",
            color: isCaptain ? "#000" : "var(--text-muted)",
            border: `1px solid ${isCaptain ? "var(--gold)" : "var(--border)"}`,
            fontSize: 9, fontWeight: 900,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >C</button>
        <button
          className="mini"
          title="Set as Vice-Captain (1.5× points)"
          onClick={() => onViceCaptain(player.id)}
          style={{
            width: 24, height: 24, padding: 0,
            borderRadius: "50%",
            background: isViceCaptain ? "var(--blue)" : "var(--bg2)",
            color: isViceCaptain ? "#000" : "var(--text-muted)",
            border: `1px solid ${isViceCaptain ? "var(--blue)" : "var(--border)"}`,
            fontSize: 9, fontWeight: 900,
            display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >V</button>
      </div>

      {/* Player info */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontSize: 13, fontWeight: 600,
          color: isCaptain ? "var(--gold)" : isViceCaptain ? "var(--blue)" : "var(--text)",
          overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
        }}>
          {player.name}
          {isCaptain && <span className="pill" style={{ marginLeft: 6, fontSize: 9 }}>2×</span>}
          {isViceCaptain && <span className="pill blue" style={{ marginLeft: 6, fontSize: 9 }}>1.5×</span>}
        </div>
        <div style={{ display: "flex", gap: 5, marginTop: 3, alignItems: "center" }}>
          <span className={`role-chip role-${player.role}`}>{player.role}</span>
          <span className="team-chip" style={{ color: teamMeta.color || "var(--text-dim)" }}>
            {player.team}
          </span>
        </div>
      </div>

      {/* Starter toggle */}
      <button
        onClick={() => onToggle(player.id)}
        disabled={disabled && !isStarter}
        style={{
          padding: "5px 12px",
          fontSize: 11,
          fontWeight: 700,
          background: isStarter ? "rgba(74,222,128,0.12)" : "var(--bg2)",
          color: isStarter ? "var(--green)" : "var(--text-muted)",
          border: `1px solid ${isStarter ? "rgba(74,222,128,0.3)" : "var(--border)"}`,
          borderRadius: "var(--radius-sm)",
          flexShrink: 0,
        }}
      >
        {isStarter ? "Starting" : "Bench"}
      </button>
    </div>
  );
}

export function LineupPage({ leagueCode }) {
  const user = auth.currentUser;
  const uid = user?.uid;

  const [league, setLeague] = useState(null);
  const [room, setRoom] = useState(null);
  const [week, setWeek] = useState(1);
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");

  // Local lineup state
  const [starters, setStarters] = useState(new Set()); // set of player ids
  const [captainId, setCaptainId] = useState(null);
  const [vcId, setVcId] = useState(null);

  useEffect(() => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `leagues/${code}`), s => setLeague(s.val() || null));
    const u2 = onValue(ref(db, `rooms/${code}`), s => setRoom(s.val() || null));
    return () => { u1(); u2(); };
  }, [leagueCode]);

  useEffect(() => {
    if (league?.season?.week) setWeek(league.season.week);
  }, [league?.season?.week]);

  // Derive my team slot & roster from Firebase
  const mySlot = useMemo(() => {
    if (!uid || !room?.slots) return null;
    const entry = Object.entries(room.slots).find(([, v]) => v?.claimedBy === uid);
    return entry ? entry[0] : null;
  }, [uid, room?.slots]);

  const myRoster = useMemo(() => {
    if (!mySlot || !room) return [];
    const team = (room.teams || []).find(t => t.name === mySlot);
    if (!team?.squadIds?.length) return [];
    const playerMap = room.players || {};
    return team.squadIds.map(id => playerMap[String(id)]).filter(Boolean);
  }, [mySlot, room]);

  // Load saved lineup from Firebase on week change
  useEffect(() => {
    if (!leagueCode || !mySlot) return;
    const code = leagueCode.toUpperCase();
    const lineupRef = ref(db, `leagues/${code}/season/lineups/${week}/${mySlot}`);
    get(lineupRef).then(snap => {
      if (!snap.exists()) {
        // Default: first 11 as starters, no captain
        const defaultStarters = new Set(myRoster.slice(0, MAX_STARTERS).map(p => p.id));
        setStarters(defaultStarters);
        setCaptainId(null);
        setVcId(null);
        return;
      }
      const data = snap.val();
      setStarters(new Set(data.starters || []));
      setCaptainId(data.captainId || null);
      setVcId(data.vcId || null);
    });
  }, [leagueCode, mySlot, week, myRoster.length]); // eslint-disable-line

  const toggleStarter = useCallback((playerId) => {
    setStarters(prev => {
      const next = new Set(prev);
      if (next.has(playerId)) {
        next.delete(playerId);
        // If removed captain/vc, clear them
        if (captainId === playerId) setCaptainId(null);
        if (vcId === playerId) setVcId(null);
      } else {
        if (next.size >= MAX_STARTERS) return prev; // max starters reached
        next.add(playerId);
      }
      return next;
    });
    setSaveStatus("");
  }, [captainId, vcId]);

  const handleCaptain = useCallback((playerId) => {
    setCaptainId(prev => prev === playerId ? null : playerId);
    if (vcId === playerId) setVcId(null);
    setSaveStatus("");
  }, [vcId]);

  const handleVc = useCallback((playerId) => {
    setVcId(prev => prev === playerId ? null : playerId);
    if (captainId === playerId) setCaptainId(null);
    setSaveStatus("");
  }, [captainId]);

  const saveLineup = async () => {
    if (!leagueCode || !mySlot) return;
    if (starters.size !== MAX_STARTERS) {
      setSaveStatus(`Select exactly ${MAX_STARTERS} starters (${starters.size} selected).`);
      return;
    }
    if (!captainId) { setSaveStatus("Pick a Captain."); return; }
    if (!vcId) { setSaveStatus("Pick a Vice-Captain."); return; }

    setSaving(true);
    setSaveStatus("Saving...");
    const code = leagueCode.toUpperCase();
    try {
      await update(ref(db), {
        [`leagues/${code}/season/lineups/${week}/${mySlot}/starters`]: [...starters],
        [`leagues/${code}/season/lineups/${week}/${mySlot}/captainId`]: captainId,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/vcId`]: vcId,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/lockedAt`]: Date.now(),
        [`leagues/${code}/season/lineups/${week}/${mySlot}/locked`]: false,
      });
      setSaveStatus("✓ Lineup saved!");
    } catch (e) {
      setSaveStatus("Save failed: " + (e?.message || "unknown error"));
    } finally {
      setSaving(false);
    }
  };

  const startersList  = useMemo(() => myRoster.filter(p => starters.has(p.id)), [myRoster, starters]);
  const benchList     = useMemo(() => myRoster.filter(p => !starters.has(p.id)), [myRoster, starters]);
  const starterCount  = starters.size;
  const tooMany       = starterCount > MAX_STARTERS;

  if (!mySlot) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ color: "var(--text-dim)" }}>
          You haven't joined a team slot in the draft room yet.
        </div>
        <div style={{ marginTop: 8, fontSize: 13, color: "var(--text-muted)" }}>
          Go to the Draft tab, join a slot, and your squad will appear here.
        </div>
      </div>
    );
  }

  if (!myRoster.length) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ color: "var(--text-dim)" }}>
          No squad found yet. Complete the draft first.
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              My Lineup
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              {mySlot} · Week {week}
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span className="label">Week</span>
              <select value={week} onChange={e => setWeek(Number(e.target.value))}>
                {Array.from({ length: 12 }, (_, i) => i + 1).map(w => (
                  <option key={w} value={w}>Week {w}</option>
                ))}
              </select>
            </div>
            <button
              className="primary"
              onClick={saveLineup}
              disabled={saving || tooMany}
            >
              {saving ? "Saving…" : "Save Lineup"}
            </button>
          </div>
        </div>

        {/* Progress bar */}
        <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 12 }}>
            <span style={{ color: "var(--text-dim)" }}>
              Starters: <strong style={{ color: tooMany ? "var(--red)" : starterCount === MAX_STARTERS ? "var(--green)" : "var(--gold)" }}>
                {starterCount}
              </strong> / {MAX_STARTERS}
            </span>
            <span style={{ color: "var(--text-dim)" }}>
              {captainId ? <span style={{ color: "var(--gold)" }}>✓ C set</span> : <span style={{ color: "var(--red)" }}>No captain</span>}
              {" · "}
              {vcId ? <span style={{ color: "var(--blue)" }}>✓ VC set</span> : <span style={{ color: "var(--red)" }}>No vice-captain</span>}
            </span>
          </div>
          <div style={{ background: "var(--bg2)", borderRadius: 4, height: 6, overflow: "hidden" }}>
            <div style={{
              height: "100%",
              width: `${(starterCount / MAX_STARTERS) * 100}%`,
              background: tooMany ? "var(--red)" : starterCount === MAX_STARTERS ? "var(--green)" : "var(--gold)",
              borderRadius: 4,
              transition: "width 0.2s ease, background 0.2s ease",
            }} />
          </div>
        </div>

        {saveStatus && (
          <div style={{
            padding: "8px 16px",
            fontSize: 13,
            color: saveStatus.startsWith("✓") ? "var(--green)" : "var(--gold)",
          }}>
            {saveStatus}
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {/* Starters */}
        <div className="panel">
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              Starting XI
              <span className="pill" style={{ marginLeft: 8 }}>{starterCount}/{MAX_STARTERS}</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Click to bench</div>
          </div>
          <div>
            {startersList.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
                No starters selected yet
              </div>
            ) : (
              startersList.map(p => (
                <PlayerRow
                  key={p.id}
                  player={p}
                  isStarter={true}
                  isCaptain={captainId === p.id}
                  isViceCaptain={vcId === p.id}
                  onToggle={toggleStarter}
                  onCaptain={handleCaptain}
                  onViceCaptain={handleVc}
                  disabled={false}
                />
              ))
            )}
          </div>
        </div>

        {/* Bench */}
        <div className="panel">
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              Bench
              <span className="pill muted" style={{ marginLeft: 8 }}>{benchList.length}</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Click to start</div>
          </div>
          <div>
            {benchList.length === 0 ? (
              <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
                All players in starting XI
              </div>
            ) : (
              benchList.map(p => (
                <PlayerRow
                  key={p.id}
                  player={p}
                  isStarter={false}
                  isCaptain={captainId === p.id}
                  isViceCaptain={vcId === p.id}
                  onToggle={toggleStarter}
                  onCaptain={handleCaptain}
                  onViceCaptain={handleVc}
                  disabled={starterCount >= MAX_STARTERS}
                />
              ))
            )}
          </div>
        </div>
      </div>

      {/* Scoring legend */}
      <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <div style={{ display: "flex", gap: 20, flexWrap: "wrap", fontSize: 12, color: "var(--text-dim)" }}>
          <span><span className="captain-badge" style={{ display: "inline-flex", width: 18, height: 18, fontSize: 9 }}>C</span> Captain = 2× points</span>
          <span><span className="vc-badge" style={{ display: "inline-flex", width: 18, height: 18, fontSize: 9 }}>V</span> Vice-Captain = 1.5× points</span>
          <span>Only starters score · Bench = 0</span>
        </div>
      </div>
    </div>
  );
}
