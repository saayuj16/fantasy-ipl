// src/pages/DraftRecapPage.jsx
// Shows full draft recap once the season has started.
import React, { useMemo, useState } from "react";
import { IPL_TEAMS } from "../players";

const ROLE_ORDER = ["WK", "BAT", "ALLROUND", "BOWL"];

export function DraftRecapPage({ leagueCode, room, league }) {
  const [viewMode, setViewMode] = useState("board"); // "board" | "team"
  const [selectedTeam, setSelectedTeam] = useState(null);

  const picks = useMemo(() => {
    const arr = [...(room?.picks || [])];
    arr.sort((a, b) => (a.overall ?? 0) - (b.overall ?? 0));
    return arr;
  }, [room?.picks]);

  const teams = useMemo(() => room?.teams || [], [room?.teams]);
  const playerMap = useMemo(() => room?.players || {}, [room?.players]);
  const slots = useMemo(() => room?.slots || {}, [room?.slots]);

  const slotLabel = (slotId) => {
    const n = slots[slotId]?.name;
    return (typeof n === "string" && n.trim()) ? n.trim() : slotId;
  };

  const teamRosters = useMemo(() => {
    return teams.map(t => ({
      name: t.name,
      label: slotLabel(t.name),
      players: (t.squadIds || []).map(id => playerMap[String(id)]).filter(Boolean),
    }));
  }, [teams, playerMap, slots]); // eslint-disable-line

  const activeTeam = selectedTeam ?? teams[0]?.name;

  // Draft board: rounds x teams
  const teamCount = teams.length || 1;
  const rounds = useMemo(() => {
    const map = {};
    for (const pk of picks) {
      if (!map[pk.round]) map[pk.round] = {};
      map[pk.round][pk.team] = pk;
    }
    return map;
  }, [picks]);

  const roundNums = Object.keys(rounds).map(Number).sort((a, b) => a - b);

  return (
    <div>
      {/* Header */}
      <div className="panel" style={{ marginBottom: 12, padding: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Draft Recap
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              {picks.length} picks · {teamCount} teams · {roundNums.length} rounds
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className={viewMode === "board" ? "primary" : ""}
              onClick={() => setViewMode("board")}
            >Draft Board</button>
            <button
              className={viewMode === "team" ? "primary" : ""}
              onClick={() => setViewMode("team")}
            >By Team</button>
          </div>
        </div>
      </div>

      {picks.length === 0 && (
        <div className="panel" style={{ padding: 24, textAlign: "center", color: "var(--text-dim)" }}>
          No picks recorded yet.
        </div>
      )}

      {/* ── DRAFT BOARD VIEW ── */}
      {viewMode === "board" && picks.length > 0 && (
        <div className="panel" style={{ overflowX: "auto" }}>
          <table style={{ minWidth: teamCount * 120 + 60 }}>
            <thead>
              <tr>
                <th style={{ width: 50 }}>Rnd</th>
                {teams.map(t => (
                  <th key={t.name} style={{ textAlign: "center", minWidth: 120 }}>
                    {slotLabel(t.name)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {roundNums.map(rnd => (
                <tr key={rnd}>
                  <td style={{ textAlign: "center", color: "var(--text-dim)", fontWeight: 700 }}>{rnd}</td>
                  {teams.map(t => {
                    const pk = rounds[rnd]?.[t.name];
                    const pl = pk ? playerMap[String(pk.playerId)] : null;
                    const teamColor = pl ? (IPL_TEAMS[pl.team]?.color || "var(--text-dim)") : null;
                    return (
                      <td key={t.name} style={{ padding: "7px 10px", textAlign: "center" }}>
                        {pl ? (
                          <div>
                            <div style={{
                              fontSize: 12, fontWeight: 600,
                              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              maxWidth: 110,
                            }}>{pl.name}</div>
                            <div style={{ display: "flex", gap: 4, justifyContent: "center", marginTop: 3 }}>
                              <span className={`role-chip role-${pl.role}`}>{pl.role}</span>
                              <span className="team-chip" style={{ color: teamColor }}>{pl.team}</span>
                            </div>
                            {pk.auto && <span style={{ fontSize: 9, color: "var(--text-muted)" }}>AUTO</span>}
                          </div>
                        ) : (
                          <span style={{ color: "var(--border2)", fontSize: 11 }}>—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── BY TEAM VIEW ── */}
      {viewMode === "team" && (
        <div style={{ display: "grid", gridTemplateColumns: "200px 1fr", gap: 12 }}>
          {/* Team list */}
          <div className="panel" style={{ padding: 0, alignSelf: "start" }}>
            {teamRosters.map(t => (
              <button
                key={t.name}
                onClick={() => setSelectedTeam(t.name)}
                style={{
                  width: "100%", textAlign: "left", padding: "11px 14px",
                  background: activeTeam === t.name ? "rgba(245,166,35,0.1)" : "transparent",
                  border: "none",
                  borderBottom: "1px solid var(--border)",
                  borderLeft: activeTeam === t.name ? "3px solid var(--gold)" : "3px solid transparent",
                  color: activeTeam === t.name ? "var(--gold)" : "var(--text)",
                  fontWeight: activeTeam === t.name ? 700 : 500,
                  fontSize: 13,
                  cursor: "pointer",
                  borderRadius: 0,
                }}
              >
                {t.label}
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                  {t.players.length} players
                </div>
              </button>
            ))}
          </div>

          {/* Roster */}
          <div className="panel">
            {(() => {
              const t = teamRosters.find(x => x.name === activeTeam);
              if (!t) return null;
              const grouped = {};
              for (const role of ROLE_ORDER) grouped[role] = [];
              for (const p of t.players) {
                if (!grouped[p.role]) grouped[p.role] = [];
                grouped[p.role].push(p);
              }
              return (
                <>
                  <div className="panel-head">
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{t.label}</div>
                    <div style={{ fontSize: 12, color: "var(--text-dim)" }}>{t.players.length} players</div>
                  </div>
                  {ROLE_ORDER.map(role => {
                    const ps = grouped[role] || [];
                    if (!ps.length) return null;
                    return (
                      <div key={role}>
                        <div style={{
                          padding: "6px 14px", fontSize: 10, fontWeight: 700,
                          letterSpacing: "0.1em", color: "var(--text-muted)",
                          background: "var(--bg2)", borderBottom: "1px solid var(--border)",
                          textTransform: "uppercase",
                        }}>
                          {role} ({ps.length})
                        </div>
                        {ps.map(p => {
                          const pickInfo = picks.find(pk => String(pk.playerId) === String(p.id));
                          const teamColor = IPL_TEAMS[p.team]?.color || "var(--text-dim)";
                          return (
                            <div key={p.id} style={{
                              padding: "9px 14px", borderBottom: "1px solid var(--border)",
                              display: "flex", alignItems: "center", gap: 10,
                            }}>
                              {pickInfo && (
                                <div style={{
                                  width: 28, height: 28, borderRadius: "50%", flexShrink: 0,
                                  background: "var(--bg2)", border: "1px solid var(--border)",
                                  display: "flex", alignItems: "center", justifyContent: "center",
                                  fontSize: 10, fontWeight: 700, color: "var(--text-dim)",
                                }}>
                                  {pickInfo.overall}
                                </div>
                              )}
                              <div style={{ flex: 1 }}>
                                <div style={{ fontWeight: 600, fontSize: 13 }}>{p.name}</div>
                                <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                                  <span className={`role-chip role-${p.role}`}>{p.role}</span>
                                  <span className="team-chip" style={{ color: teamColor }}>{p.team}</span>
                                </div>
                              </div>
                              {pickInfo?.auto && (
                                <span style={{ fontSize: 9, color: "var(--text-muted)", letterSpacing: "0.06em" }}>AUTO</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
