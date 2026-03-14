// src/pages/LineupPage.jsx
// Weekly lineup: 1 WK + 3 BAT + 3 BOWL + 2 ALLROUND + 2 FLEX
// WK can fill BAT slots. BAT cannot fill WK slots.
// Lineup locks once weekStartTime passes.
import React, { useEffect, useMemo, useState, useCallback } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, get, update } from "firebase/database";
import { IPL_TEAMS } from "../players";

function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

// Slot definitions: slotId, label, eligibleRoles
const SLOT_DEFINITIONS = [
  { id: "wk1",   label: "WK",     eligible: ["WK"]                      },
  { id: "bat1",  label: "BAT 1",  eligible: ["BAT", "WK"]               },
  { id: "bat2",  label: "BAT 2",  eligible: ["BAT", "WK"]               },
  { id: "bat3",  label: "BAT 3",  eligible: ["BAT", "WK"]               },
  { id: "bowl1", label: "BOWL 1", eligible: ["BOWL"]                     },
  { id: "bowl2", label: "BOWL 2", eligible: ["BOWL"]                     },
  { id: "bowl3", label: "BOWL 3", eligible: ["BOWL"]                     },
  { id: "ar1",   label: "AR 1",   eligible: ["ALLROUND"]                 },
  { id: "ar2",   label: "AR 2",   eligible: ["ALLROUND"]                 },
  { id: "flex1", label: "FLEX 1", eligible: ["BAT","BOWL","ALLROUND","WK"] },
  { id: "flex2", label: "FLEX 2", eligible: ["BAT","BOWL","ALLROUND","WK"] },
];

const SLOT_LABELS = {
  wk1:   { short: "WK",   color: "var(--purple)" },
  bat1:  { short: "BAT",  color: "var(--blue)"   },
  bat2:  { short: "BAT",  color: "var(--blue)"   },
  bat3:  { short: "BAT",  color: "var(--blue)"   },
  bowl1: { short: "BOWL", color: "var(--green)"  },
  bowl2: { short: "BOWL", color: "var(--green)"  },
  bowl3: { short: "BOWL", color: "var(--green)"  },
  ar1:   { short: "AR",   color: "var(--gold)"   },
  ar2:   { short: "AR",   color: "var(--gold)"   },
  flex1: { short: "FLEX", color: "var(--text-dim)" },
  flex2: { short: "FLEX", color: "var(--text-dim)" },
};

function canFillSlot(player, slotDef) {
  return slotDef.eligible.includes(player.role);
}

// Returns slot errors: array of slot ids that are empty or have wrong role
function validateLineup(slotAssignments, playerMap) {
  const errors = [];
  for (const slotDef of SLOT_DEFINITIONS) {
    const pid = slotAssignments[slotDef.id];
    if (!pid) { errors.push(slotDef.id); continue; }
    const player = playerMap[String(pid)];
    if (!player || !canFillSlot(player, slotDef)) errors.push(slotDef.id);
  }
  return errors;
}

function SlotRow({ slotDef, assignedPlayer, onAssign, onClear, isCaptain, isVC, onCaptain, onVC, eligibleBench, locked = false }) {
  const [open, setOpen] = useState(false);
  const slotMeta = SLOT_LABELS[slotDef.id];
  const isEmpty = !assignedPlayer;

  return (
    <div style={{ borderBottom: "1px solid var(--border)" }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 10, padding: "9px 14px",
        background: isEmpty ? "rgba(248,113,113,0.04)" : isCaptain ? "rgba(245,166,35,0.08)" : isVC ? "rgba(96,165,250,0.06)" : "transparent",
      }}>
        {/* Slot type badge */}
        <div style={{
          width: 42, fontSize: 9, fontWeight: 800, textAlign: "center",
          padding: "2px 0", borderRadius: 4, flexShrink: 0,
          background: isEmpty ? "rgba(248,113,113,0.15)" : "rgba(255,255,255,0.05)",
          color: isEmpty ? "var(--red)" : slotMeta.color,
          letterSpacing: "0.06em",
        }}>
          {slotMeta.short}
        </div>

        {/* Player or empty state */}
        {assignedPlayer ? (
          <>
            {/* C / VC buttons */}
            <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
              <button onClick={() => onCaptain(assignedPlayer.id)} style={{
                width: 20, height: 20, padding: 0, borderRadius: "50%", fontSize: 8, fontWeight: 900,
                background: isCaptain ? "var(--gold)" : "var(--bg2)",
                color: isCaptain ? "#000" : "var(--text-muted)",
                border: `1px solid ${isCaptain ? "var(--gold)" : "var(--border)"}`,
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>C</button>
              <button onClick={() => onVC(assignedPlayer.id)} style={{
                width: 20, height: 20, padding: 0, borderRadius: "50%", fontSize: 8, fontWeight: 900,
                background: isVC ? "var(--blue)" : "var(--bg2)",
                color: isVC ? "#000" : "var(--text-muted)",
                border: `1px solid ${isVC ? "var(--blue)" : "var(--border)"}`,
                display: "flex", alignItems: "center", justifyContent: "center",
              }}>V</button>
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{
                fontSize: 13, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                color: isCaptain ? "var(--gold)" : isVC ? "var(--blue)" : "var(--text)",
              }}>
                {assignedPlayer.name}
                {isCaptain && <span className="pill" style={{ marginLeft: 5, fontSize: 8 }}>2×</span>}
                {isVC && <span className="pill blue" style={{ marginLeft: 5, fontSize: 8 }}>1.5×</span>}
              </div>
              <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                <span className={`role-chip role-${assignedPlayer.role}`}>{assignedPlayer.role}</span>
                <span className="team-chip" style={{ color: IPL_TEAMS[assignedPlayer.team]?.color || "var(--text-dim)" }}>
                  {assignedPlayer.team}
                </span>
              </div>
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button className="mini" onClick={() => setOpen(v => !v)} style={{ fontSize: 11 }} disabled={locked}>
                {open ? "▲" : "Swap"}
              </button>
              <button className="mini" onClick={() => onClear(slotDef.id)} style={{ fontSize: 11, color: "var(--red)" }} disabled={locked}>
                ✕
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{ flex: 1, fontSize: 12, color: "var(--text-muted)", fontStyle: "italic" }}>
              Empty — select a player
            </div>
            <button className="mini" onClick={() => setOpen(v => !v)} style={{ fontSize: 11, color: "var(--gold)" }} disabled={locked}>
              {open ? "▲ Close" : "＋ Pick"}
            </button>
          </>
        )}
      </div>

      {/* Dropdown picker */}
      {open && (
        <div style={{
          background: "var(--bg2)", borderTop: "1px solid var(--border)",
          maxHeight: 200, overflowY: "auto",
        }}>
          {eligibleBench.length === 0 ? (
            <div style={{ padding: "10px 14px", fontSize: 12, color: "var(--text-muted)" }}>
              No eligible bench players available
            </div>
          ) : (
            eligibleBench.map(p => (
              <div
                key={p.id}
                onClick={() => { onAssign(slotDef.id, p.id); setOpen(false); }}
                style={{
                  padding: "8px 14px", cursor: "pointer", display: "flex",
                  alignItems: "center", gap: 8,
                  borderBottom: "1px solid var(--border)",
                  transition: "background 0.1s",
                }}
                onMouseEnter={e => e.currentTarget.style.background = "rgba(255,255,255,0.04)"}
                onMouseLeave={e => e.currentTarget.style.background = "transparent"}
              >
                <span className={`role-chip role-${p.role}`}>{p.role}</span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{p.name}</span>
                <span className="team-chip" style={{ marginLeft: "auto", color: IPL_TEAMS[p.team]?.color }}>
                  {p.team}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function LineupPage({ leagueCode }) {
  const user = auth.currentUser;
  const uid  = user?.uid;
  const now  = useNow(15000); // refresh every 15s for lock countdown

  const [league,     setLeague]     = useState(null);
  const [room,       setRoom]       = useState(null);
  const [week,       setWeek]       = useState(1);
  const [saving,     setSaving]     = useState(false);
  const [saveStatus, setSaveStatus] = useState("");

  // slotAssignments: { slotId -> playerId }
  const [slotAssignments, setSlotAssignments] = useState({});
  const [captainId,       setCaptainId]       = useState(null);
  const [vcId,            setVcId]            = useState(null);

  const weekStartTime = league?.season?.weekStartTime ?? null;
  const isLocked      = weekStartTime ? now >= weekStartTime : false;
  const lockMinsLeft  = weekStartTime && !isLocked
    ? Math.ceil((weekStartTime - now) / 60000)
    : null;

  useEffect(() => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const u1 = onValue(ref(db, `leagues/${code}`), s => setLeague(s.val() || null));
    const u2 = onValue(ref(db, `rooms/${code}`),   s => setRoom(s.val() || null));
    return () => { u1(); u2(); };
  }, [leagueCode]);

  useEffect(() => {
    if (league?.season?.week) setWeek(league.season.week);
  }, [league?.season?.week]);

  const mySlot = useMemo(() => {
    if (!uid || !room?.slots) return null;
    const entry = Object.entries(room.slots).find(([, v]) => v?.claimedBy === uid);
    return entry ? entry[0] : null;
  }, [uid, room?.slots]);

  const myRoster = useMemo(() => {
    if (!mySlot || !room) return [];
    const team = (room.teams || []).find(t => t.name === mySlot);
    if (!team?.squadIds?.length) return [];
    const pm = room.players || {};
    return team.squadIds.map(id => pm[String(id)]).filter(Boolean);
  }, [mySlot, room]);

  const playerMap = useMemo(() => {
    const m = {};
    myRoster.forEach(p => { m[String(p.id)] = p; });
    return m;
  }, [myRoster]);

  // Load saved lineup
  useEffect(() => {
    if (!leagueCode || !mySlot || !myRoster.length) return;
    const code = leagueCode.toUpperCase();
    get(ref(db, `leagues/${code}/season/lineups/${week}/${mySlot}`)).then(snap => {
      if (snap.exists()) {
        const data = snap.val();
        setSlotAssignments(data.slotAssignments || {});
        setCaptainId(data.captainId || null);
        setVcId(data.vcId || null);
      } else {
        // Auto-fill: greedily assign players to slots
        const autoAssign = {};
        const used = new Set();
        for (const slotDef of SLOT_DEFINITIONS) {
          const candidate = myRoster.find(p => !used.has(p.id) && canFillSlot(p, slotDef));
          if (candidate) { autoAssign[slotDef.id] = candidate.id; used.add(candidate.id); }
        }
        setSlotAssignments(autoAssign);
        setCaptainId(null);
        setVcId(null);
      }
    });
  }, [leagueCode, mySlot, week, myRoster.length]); // eslint-disable-line

  // Players currently in a slot
  const assignedIds = useMemo(() => new Set(Object.values(slotAssignments).filter(Boolean)), [slotAssignments]);

  // Bench = roster players not assigned to any slot
  const bench = useMemo(() => myRoster.filter(p => !assignedIds.has(p.id)), [myRoster, assignedIds]);

  const assignPlayer = useCallback((slotId, playerId) => {
    setSlotAssignments(prev => {
      const next = { ...prev };
      // If player is already in another slot, swap them out first
      const existingSlot = Object.entries(next).find(([, v]) => v === playerId)?.[0];
      if (existingSlot) delete next[existingSlot];
      // If the target slot already has someone, move them to bench (just remove)
      next[slotId] = playerId;
      return next;
    });
    setSaveStatus("");
  }, []);

  const clearSlot = useCallback((slotId) => {
    setSlotAssignments(prev => {
      const next = { ...prev };
      const pid = next[slotId];
      delete next[slotId];
      if (captainId === pid) setCaptainId(null);
      if (vcId === pid) setVcId(null);
      return next;
    });
    setSaveStatus("");
  }, [captainId, vcId]);

  const handleCaptain = useCallback((playerId) => {
    setCaptainId(prev => prev === playerId ? null : playerId);
    if (vcId === playerId) setVcId(null);
    setSaveStatus("");
  }, [vcId]);

  const handleVC = useCallback((playerId) => {
    setVcId(prev => prev === playerId ? null : playerId);
    if (captainId === playerId) setCaptainId(null);
    setSaveStatus("");
  }, [captainId]);

  const slotErrors = useMemo(() => validateLineup(slotAssignments, playerMap), [slotAssignments, playerMap]);
  const filledCount = SLOT_DEFINITIONS.filter(s => slotAssignments[s.id]).length;
  const isValid = slotErrors.length === 0 && captainId && vcId;

  const saveLineup = async () => {
    if (!leagueCode || !mySlot) return;
    if (isLocked) { setSaveStatus("Lineup is locked — week has started."); return; }
    if (slotErrors.length > 0) { setSaveStatus(`Fill all ${slotErrors.length} empty/invalid slots.`); return; }
    if (!captainId) { setSaveStatus("Pick a Captain (C)."); return; }
    if (!vcId)      { setSaveStatus("Pick a Vice-Captain (V)."); return; }
    setSaving(true);
    setSaveStatus("Saving…");
    const code = leagueCode.toUpperCase();
    // Starters = all assigned player ids (for backwards compat with scoring)
    const starters = Object.values(slotAssignments).filter(Boolean);
    try {
      await update(ref(db), {
        [`leagues/${code}/season/lineups/${week}/${mySlot}/slotAssignments`]: slotAssignments,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/starters`]: starters,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/captainId`]: captainId,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/vcId`]: vcId,
        [`leagues/${code}/season/lineups/${week}/${mySlot}/lockedAt`]: Date.now(),
      });
      setSaveStatus("✓ Lineup saved!");
    } catch (e) {
      setSaveStatus("Save failed: " + (e?.message || "unknown"));
    } finally {
      setSaving(false);
    }
  };

  if (!mySlot) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ color: "var(--text-dim)" }}>You haven't joined a team slot in the draft room yet.</div>
        <div style={{ marginTop: 8, fontSize: 13, color: "var(--text-muted)" }}>Go to the Draft tab, join a slot, and your squad will appear here.</div>
      </div>
    );
  }
  if (!myRoster.length) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ color: "var(--text-dim)" }}>No squad yet. Complete the draft first.</div>
      </div>
    );
  }

  return (
    <div>
      {/* Lock banner */}
      {isLocked && (
        <div style={{
          background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)",
          borderRadius: "var(--radius)", padding: "10px 16px", marginBottom: 12,
          display: "flex", alignItems: "center", gap: 10, fontSize: 13,
        }}>
          <span style={{ fontSize: 18 }}>🔒</span>
          <div>
            <strong style={{ color: "var(--red)" }}>Lineup Locked</strong>
            <span style={{ color: "var(--text-dim)", marginLeft: 8 }}>
              The week has started — no more changes allowed.
            </span>
          </div>
        </div>
      )}
      {!isLocked && lockMinsLeft !== null && lockMinsLeft <= 60 && (
        <div style={{
          background: "rgba(245,166,35,0.08)", border: "1px solid rgba(245,166,35,0.25)",
          borderRadius: "var(--radius)", padding: "10px 16px", marginBottom: 12,
          fontSize: 13, color: "var(--gold)",
        }}>
          ⏱ Lineup locks in {lockMinsLeft < 60 ? `${lockMinsLeft}m` : `${Math.ceil(lockMinsLeft/60)}h`} — save before the week starts!
        </div>
      )}

      {/* Header */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              My Lineup
              {isLocked && <span style={{ marginLeft: 10, fontSize: 12, color: "var(--red)", fontFamily: "sans-serif" }}>🔒 Locked</span>}
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>{mySlot} · Week {week}</div>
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
            <button className="primary" onClick={saveLineup} disabled={saving || isLocked}>
              {saving ? "Saving…" : isLocked ? "🔒 Locked" : "Save Lineup"}
            </button>
          </div>
        </div>

        {/* Slot fill progress */}
        <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6, fontSize: 12 }}>
            <span style={{ color: "var(--text-dim)" }}>
              Slots filled: <strong style={{ color: filledCount === 11 ? "var(--green)" : "var(--gold)" }}>{filledCount}</strong> / 11
              {slotErrors.length > 0 && <span style={{ color: "var(--red)", marginLeft: 8 }}>{slotErrors.length} invalid</span>}
            </span>
            <span>
              {captainId ? <span style={{ color: "var(--gold)" }}>✓ C</span> : <span style={{ color: "var(--red)" }}>No C</span>}
              {" · "}
              {vcId ? <span style={{ color: "var(--blue)" }}>✓ VC</span> : <span style={{ color: "var(--red)" }}>No VC</span>}
            </span>
          </div>
          <div style={{ background: "var(--bg2)", borderRadius: 4, height: 5, overflow: "hidden" }}>
            <div style={{
              height: "100%", borderRadius: 4,
              width: `${(filledCount / 11) * 100}%`,
              background: isLocked ? "var(--red)" : filledCount === 11 && isValid ? "var(--green)" : "var(--gold)",
              transition: "width 0.2s, background 0.2s",
            }} />
          </div>
        </div>
        {saveStatus && (
          <div style={{ padding: "8px 16px", fontSize: 13, color: saveStatus.startsWith("✓") ? "var(--green)" : "var(--gold)" }}>
            {saveStatus}
          </div>
        )}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        {/* Starting XI slots */}
        <div className="panel">
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>Starting XI</div>
            <div style={{ fontSize: 11, color: isLocked ? "var(--red)" : "var(--text-dim)" }}>
              {isLocked ? "🔒 Locked" : "Tap Swap / Pick to change"}
            </div>
          </div>
          {SLOT_DEFINITIONS.map(slotDef => {
            const pid = slotAssignments[slotDef.id];
            const player = pid ? playerMap[String(pid)] : null;
            const eligibleBench = bench.filter(p => canFillSlot(p, slotDef));
            return (
              <SlotRow
                key={slotDef.id}
                slotDef={slotDef}
                assignedPlayer={player}
                onAssign={assignPlayer}
                onClear={clearSlot}
                isCaptain={captainId === pid}
                isVC={vcId === pid}
                onCaptain={handleCaptain}
                onVC={handleVC}
                eligibleBench={eligibleBench}
                locked={isLocked}
              />
            );
          })}
        </div>

        {/* Bench */}
        <div className="panel">
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              Bench
              <span className="pill muted" style={{ marginLeft: 8 }}>{bench.length}</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>Scores 0 pts</div>
          </div>
          {bench.length === 0 ? (
            <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
              All players in Starting XI
            </div>
          ) : (
            bench.map(p => (
              <div key={p.id} style={{
                padding: "9px 14px", borderBottom: "1px solid var(--border)",
                display: "flex", alignItems: "center", gap: 10, opacity: 0.6,
              }}>
                <span className={`role-chip role-${p.role}`}>{p.role}</span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{p.name}</div>
                  <span className="team-chip" style={{ color: IPL_TEAMS[p.team]?.color }}>{p.team}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Rules reference */}
      <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 11, color: "var(--text-dim)" }}>
          <span style={{ color: "var(--purple)", fontWeight: 700 }}>WK</span> — WK slot only
          <span style={{ color: "var(--blue)", fontWeight: 700 }}>BAT</span> — BAT or WK
          <span style={{ color: "var(--green)", fontWeight: 700 }}>BOWL</span> — BOWL only
          <span style={{ color: "var(--gold)", fontWeight: 700 }}>AR</span> — ALLROUND only
          <span style={{ fontWeight: 700 }}>FLEX</span> — Any role
          <span style={{ marginLeft: "auto" }}>C = 2× pts · VC = 1.5× pts</span>
        </div>
      </div>
    </div>
  );
}
