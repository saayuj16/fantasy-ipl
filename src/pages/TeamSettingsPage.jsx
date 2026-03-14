// src/pages/TeamSettingsPage.jsx
// Team customization: name, color accent, emoji icon.
import React, { useEffect, useMemo, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue, update } from "firebase/database";

const PRESET_COLORS = [
  "#f5a623","#4ade80","#60a5fa","#f87171","#c084fc",
  "#fb923c","#34d399","#38bdf8","#f472b6","#a3e635",
  "#facc15","#e879f9","#2dd4bf","#f43f5e","#818cf8",
];

const PRESET_EMOJIS = [
  "🏏","⚡","🔥","🦁","🐯","🦅","⚔️","🛡️","👑","💎",
  "🚀","🌟","🎯","💪","🏆","🌊","🌪️","☄️","🐉","🦊",
];

export function TeamSettingsPage({ leagueCode }) {
  const uid = auth.currentUser?.uid;

  const [room,   setRoom]   = useState(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  // Local edits
  const [teamName,  setTeamName]  = useState("");
  const [teamColor, setTeamColor] = useState("#f5a623");
  const [teamEmoji, setTeamEmoji] = useState("🏏");
  const [teamAbbr,  setTeamAbbr]  = useState("");

  useEffect(() => {
    if (!leagueCode) return;
    const code = leagueCode.toUpperCase();
    const unsub = onValue(ref(db, `rooms/${code}`), s => setRoom(s.val() || null));
    return () => unsub();
  }, [leagueCode]);

  // My slot
  const mySlot = useMemo(() => {
    if (!uid || !room?.slots) return null;
    const entry = Object.entries(room.slots).find(([, v]) => v?.claimedBy === uid);
    return entry ? entry[0] : null;
  }, [uid, room?.slots]);

  // My current customization
  const myCustom = useMemo(() => {
    if (!mySlot || !room) return null;
    return room.teamCustom?.[mySlot] || null;
  }, [mySlot, room]);

  // Initialize form from saved data
  useEffect(() => {
    if (!myCustom && !mySlot) return;
    setTeamName(myCustom?.name  || mySlot || "");
    setTeamColor(myCustom?.color || "#f5a623");
    setTeamEmoji(myCustom?.emoji || "🏏");
    setTeamAbbr(myCustom?.abbr   || (mySlot ? mySlot.replace("Team ", "T") : ""));
  }, [myCustom, mySlot]);

  const saveCustom = async () => {
    if (!mySlot || !leagueCode) return;
    setSaving(true);
    setStatus("Saving…");
    const code = leagueCode.toUpperCase();
    const name = teamName.trim() || mySlot;
    const abbr = teamAbbr.trim().toUpperCase().slice(0, 4) || name.slice(0, 3).toUpperCase();
    try {
      const updates = {
        [`rooms/${code}/teamCustom/${mySlot}/name`]:  name,
        [`rooms/${code}/teamCustom/${mySlot}/color`]: teamColor,
        [`rooms/${code}/teamCustom/${mySlot}/emoji`]: teamEmoji,
        [`rooms/${code}/teamCustom/${mySlot}/abbr`]:  abbr,
        // Also update the slot display name
        [`rooms/${code}/slots/${mySlot}/name`]: name,
      };
      await update(ref(db), updates);
      setStatus("✓ Team updated!");
    } catch (e) {
      setStatus("Save failed: " + e.message);
    } finally {
      setSaving(false);
    }
  };

  // All teams + their customizations (for preview)
  const allTeamCustom = room?.teamCustom || {};
  const allSlots = Object.keys(room?.slots || {});

  if (!mySlot) {
    return (
      <div className="panel" style={{ padding: 24, textAlign: "center" }}>
        <div style={{ color: "var(--text-dim)" }}>Join the draft room first to customize your team.</div>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 12 }}>
      {/* Editor */}
      <div className="panel">
        <div className="panel-head">
          <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
            My Team
          </div>
          <div style={{ fontSize: 13, color: "var(--text-dim)" }}>Slot: {mySlot}</div>
        </div>

        <div style={{ padding: 20 }}>
          {/* Live preview */}
          <div style={{
            display: "flex", alignItems: "center", gap: 14, padding: 16,
            background: `linear-gradient(135deg, ${teamColor}22 0%, transparent 100%)`,
            borderRadius: "var(--radius)", border: `1px solid ${teamColor}44`,
            marginBottom: 24,
          }}>
            <div style={{
              width: 52, height: 52, borderRadius: "50%", flexShrink: 0,
              background: `${teamColor}33`, border: `2px solid ${teamColor}`,
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 26,
            }}>
              {teamEmoji}
            </div>
            <div>
              <div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 20, fontWeight: 900, color: teamColor }}>
                {teamName || mySlot}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-dim)", marginTop: 2 }}>
                <span style={{
                  background: `${teamColor}22`, color: teamColor, padding: "1px 6px",
                  borderRadius: 4, fontSize: 10, fontWeight: 800, letterSpacing: "0.06em",
                }}>
                  {teamAbbr || "TAG"}
                </span>
              </div>
            </div>
          </div>

          {/* Team name */}
          <div style={{ marginBottom: 18 }}>
            <label className="label" style={{ display: "block", marginBottom: 8 }}>Team Name</label>
            <input
              className="search-box"
              value={teamName}
              onChange={e => { setTeamName(e.target.value); setStatus(""); }}
              placeholder={mySlot}
              maxLength={30}
            />
          </div>

          {/* Abbreviation */}
          <div style={{ marginBottom: 18 }}>
            <label className="label" style={{ display: "block", marginBottom: 8 }}>Abbreviation (3–4 letters)</label>
            <input
              className="search-box"
              value={teamAbbr}
              onChange={e => { setTeamAbbr(e.target.value.toUpperCase().slice(0, 4)); setStatus(""); }}
              placeholder="e.g. SKY"
              maxLength={4}
              style={{ width: 100 }}
            />
          </div>

          {/* Color */}
          <div style={{ marginBottom: 18 }}>
            <label className="label" style={{ display: "block", marginBottom: 10 }}>Team Color</label>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              {PRESET_COLORS.map(c => (
                <div key={c} onClick={() => { setTeamColor(c); setStatus(""); }} style={{
                  width: 28, height: 28, borderRadius: "50%", background: c, cursor: "pointer",
                  border: teamColor === c ? `3px solid #fff` : "2px solid transparent",
                  boxShadow: teamColor === c ? `0 0 0 2px ${c}` : "none",
                  transition: "all 0.1s",
                }} />
              ))}
              <input type="color" value={teamColor} onChange={e => { setTeamColor(e.target.value); setStatus(""); }}
                style={{ width: 32, height: 32, border: "none", padding: 0, background: "transparent", cursor: "pointer" }}
                title="Custom color" />
            </div>
          </div>

          {/* Emoji */}
          <div style={{ marginBottom: 24 }}>
            <label className="label" style={{ display: "block", marginBottom: 10 }}>Team Icon</label>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {PRESET_EMOJIS.map(e => (
                <div key={e} onClick={() => { setTeamEmoji(e); setStatus(""); }} style={{
                  width: 38, height: 38, borderRadius: "var(--radius-sm)", cursor: "pointer",
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20,
                  background: teamEmoji === e ? "rgba(245,166,35,0.15)" : "var(--bg2)",
                  border: teamEmoji === e ? "1px solid var(--gold)" : "1px solid var(--border)",
                  transition: "all 0.1s",
                }}>
                  {e}
                </div>
              ))}
            </div>
          </div>

          <button className="primary" onClick={saveCustom} disabled={saving} style={{ width: "100%" }}>
            {saving ? "Saving…" : "Save Team"}
          </button>
          {status && (
            <div style={{ marginTop: 10, fontSize: 13, color: status.startsWith("✓") ? "var(--green)" : "var(--red)" }}>
              {status}
            </div>
          )}
        </div>
      </div>

      {/* All teams preview */}
      <div className="panel" style={{ alignSelf: "start" }}>
        <div className="panel-head">
          <div style={{ fontWeight: 700, fontSize: 14 }}>All Teams</div>
          <span className="pill muted">{allSlots.length}</span>
        </div>
        {allSlots.length === 0 ? (
          <div style={{ padding: 16, color: "var(--text-muted)", fontSize: 13 }}>
            No teams have joined yet.
          </div>
        ) : (
          allSlots.map(slot => {
            const custom = allTeamCustom[slot];
            const color = custom?.color || "var(--text-dim)";
            const emoji = custom?.emoji || "🏏";
            const name  = custom?.name  || room?.slots?.[slot]?.name || slot;
            const abbr  = custom?.abbr  || slot.replace("Team ", "T");
            const isMe  = slot === mySlot;
            return (
              <div key={slot} style={{
                padding: "11px 14px", borderBottom: "1px solid var(--border)",
                display: "flex", alignItems: "center", gap: 10,
                background: isMe ? "rgba(245,166,35,0.04)" : "transparent",
              }}>
                <div style={{
                  width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
                  background: `${color}22`, border: `1.5px solid ${color}55`,
                  display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18,
                }}>
                  {emoji}
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: isMe ? "var(--gold)" : "var(--text)" }}>
                    {name}
                    {isMe && <span style={{ marginLeft: 6, fontSize: 10, color: "var(--gold)" }}>← you</span>}
                  </div>
                  <div style={{ fontSize: 10, marginTop: 2 }}>
                    <span style={{
                      background: `${color}22`, color, padding: "1px 5px",
                      borderRadius: 3, fontWeight: 800, letterSpacing: "0.06em", fontSize: 9,
                    }}>
                      {abbr}
                    </span>
                    <span style={{ marginLeft: 6, color: "var(--text-muted)" }}>
                      {room?.slots?.[slot]?.name || ""}
                    </span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
