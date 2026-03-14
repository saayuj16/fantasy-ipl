// src/pages/MatchupPage.jsx
// Live side-by-side matchup view: your players vs opponent's players with running totals.
import React, { useEffect, useMemo, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { IPL_TEAMS } from "../players";
import { WeekPicker } from "../components/WeekPicker";

function PlayerScoreRow({ player, pts, isCaptain, isVC, isStarter, multiplier }) {
  if (!player) return null;
  const effectivePts = pts !== null ? Math.round(pts * multiplier) : null;
  const teamColor = IPL_TEAMS[player.team]?.color || "var(--text-dim)";

  return (
    <div style={{
      display: "flex", alignItems: "center", gap: 10, padding: "8px 14px",
      borderBottom: "1px solid var(--border)",
      background: isCaptain ? "rgba(245,166,35,0.06)" : isVC ? "rgba(96,165,250,0.04)" : "transparent",
      opacity: isStarter ? 1 : 0.45,
    }}>
      {/* C/VC badge */}
      <div style={{ width: 20, flexShrink: 0 }}>
        {isCaptain && (
          <div style={{ width: 18, height: 18, borderRadius: "50%", background: "var(--gold)",
            color: "#000", fontSize: 8, fontWeight: 900,
            display: "flex", alignItems: "center", justifyContent: "center" }}>C</div>
        )}
        {isVC && (
          <div style={{ width: 18, height: 18, borderRadius: "50%", background: "var(--blue)",
            color: "#000", fontSize: 8, fontWeight: 900,
            display: "flex", alignItems: "center", justifyContent: "center" }}>V</div>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {player.name}
          {!isStarter && <span style={{ marginLeft: 6, fontSize: 9, color: "var(--text-muted)" }}>BENCH</span>}
        </div>
        <div style={{ display: "flex", gap: 4, marginTop: 2 }}>
          <span className={`role-chip role-${player.role}`}>{player.role}</span>
          <span className="team-chip" style={{ color: teamColor }}>{player.team}</span>
          {multiplier > 1 && (
            <span style={{ fontSize: 9, color: "var(--gold)", fontWeight: 700 }}>{multiplier}×</span>
          )}
        </div>
      </div>

      <div style={{
        fontFamily: "'Playfair Display', Georgia, serif",
        fontSize: 18, fontWeight: 700, minWidth: 36, textAlign: "right",
        color: effectivePts === null ? "var(--text-muted)"
             : effectivePts >= 60    ? "var(--gold)"
             : effectivePts >= 30    ? "var(--green)"
             : effectivePts < 0      ? "var(--red)" : "var(--text)",
      }}>
        {effectivePts !== null ? effectivePts : "—"}
      </div>
    </div>
  );
}

function TeamColumn({ teamName, lineup, playerMap, playerPoints, isMe }) {
  const starters   = useMemo(() => new Set((lineup?.starters || []).map(String)), [lineup]);
  const captainId  = lineup?.captainId ? String(lineup.captainId) : null;
  const vcId       = lineup?.vcId      ? String(lineup.vcId)      : null;

  const orderedPlayers = useMemo(() => {
    const all = Object.values(playerMap).filter(p => {
      const pid = String(p.id);
      return (lineup?.starters || []).map(String).includes(pid) ||
             Object.keys(lineup?.slotAssignments || {}).map(v => String(v)).includes(pid);
    });
    // Bench = others on the team's squad
    return all;
  }, [playerMap, lineup]);

  // Total = sum of starter pts with C/VC multipliers
  const total = useMemo(() => {
    let t = 0;
    for (const p of orderedPlayers) {
      const pid = String(p.id);
      if (!starters.has(pid)) continue;
      const pts  = playerPoints?.[pid] ?? 0;
      const mult = pid === captainId ? 2 : pid === vcId ? 1.5 : 1;
      t += pts * mult;
    }
    return Math.round(t);
  }, [orderedPlayers, starters, captainId, vcId, playerPoints]);

  const starterPlayers = orderedPlayers.filter(p => starters.has(String(p.id)));
  const benchPlayers   = orderedPlayers.filter(p => !starters.has(String(p.id)));

  return (
    <div className="panel" style={{
      border: isMe ? "1px solid rgba(245,166,35,0.3)" : "1px solid var(--border)",
      boxShadow: isMe ? "0 0 0 1px var(--gold-glow)" : "none",
    }}>
      {/* Header */}
      <div style={{
        padding: "12px 14px", borderBottom: "1px solid var(--border)",
        background: isMe ? "rgba(245,166,35,0.05)" : "transparent",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              {teamName}
              {isMe && <span className="pill" style={{ marginLeft: 6, fontSize: 8 }}>You</span>}
            </div>
            {!lineup && (
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>No lineup set</div>
            )}
          </div>
          <div style={{
            fontFamily: "'Playfair Display', Georgia, serif",
            fontSize: 32, fontWeight: 900,
            color: total > 0 ? "var(--gold)" : "var(--text-muted)",
          }}>
            {total || "—"}
          </div>
        </div>
      </div>

      {/* Starter rows */}
      {starterPlayers.length > 0 ? (
        <>
          <div style={{ padding: "4px 14px", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em",
            color: "var(--text-muted)", textTransform: "uppercase", background: "var(--bg2)",
            borderBottom: "1px solid var(--border)" }}>
            Starting XI
          </div>
          {starterPlayers.map(p => (
            <PlayerScoreRow
              key={p.id}
              player={p}
              pts={playerPoints?.[String(p.id)] ?? null}
              isCaptain={String(p.id) === captainId}
              isVC={String(p.id) === vcId}
              isStarter={true}
              multiplier={String(p.id) === captainId ? 2 : String(p.id) === vcId ? 1.5 : 1}
            />
          ))}
        </>
      ) : (
        <div style={{ padding: 16, textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
          Lineup not set for this week
        </div>
      )}

      {/* Bench */}
      {benchPlayers.length > 0 && (
        <>
          <div style={{ padding: "4px 14px", fontSize: 9, fontWeight: 700, letterSpacing: "0.08em",
            color: "var(--text-muted)", textTransform: "uppercase", background: "var(--bg2)",
            borderBottom: "1px solid var(--border)" }}>
            Bench
          </div>
          {benchPlayers.map(p => (
            <PlayerScoreRow
              key={p.id}
              player={p}
              pts={playerPoints?.[String(p.id)] ?? null}
              isCaptain={false} isVC={false} isStarter={false} multiplier={1}
            />
          ))}
        </>
      )}
    </div>
  );
}

export function MatchupPage({ leagueCode }) {
  const uid = auth.currentUser?.uid;

  const [league,  setLeague]  = useState(null);
  const [room,    setRoom]    = useState(null);
  const [week,    setWeek]    = useState(1);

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

  const playerMap = useMemo(() => room?.players || {}, [room]);

  // My slot
  const mySlot = useMemo(() => {
    if (!uid || !room?.slots) return null;
    const entry = Object.entries(room.slots).find(([, v]) => v?.claimedBy === uid);
    return entry ? entry[0] : null;
  }, [uid, room?.slots]);

  // My matchup this week
  const myMatchup = useMemo(() => {
    const schedule = league?.season?.schedule || {};
    const weekData = schedule[String(week)];
    if (!weekData?.matchups || !mySlot) return null;
    return weekData.matchups.find(m => m.home === mySlot || m.away === mySlot) || null;
  }, [league, week, mySlot]);

  const opponent = myMatchup
    ? (myMatchup.home === mySlot ? myMatchup.away : myMatchup.home)
    : null;

  // All matchups this week
  const allMatchups = useMemo(() => {
    const schedule = league?.season?.schedule || {};
    return schedule[String(week)]?.matchups || [];
  }, [league, week]);

  const lineups      = useMemo(() => league?.season?.lineups?.[String(week)] || {}, [league, week]);
  const playerPoints = useMemo(() => league?.season?.playerPoints?.[String(week)] || {}, [league, week]);

  const weekStartTime = league?.season?.weekStartTime;
  const isLive = weekStartTime && Date.now() >= weekStartTime;

  return (
    <div>
      {/* Header */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-head">
          <div>
            <div style={{ fontWeight: 800, fontSize: 18, fontFamily: "'Playfair Display', Georgia, serif" }}>
              Matchup
              {isLive && <span style={{ marginLeft: 10, fontSize: 11, color: "var(--green)", fontFamily: "sans-serif", fontWeight: 700 }}>● LIVE</span>}
            </div>
            <div style={{ color: "var(--text-dim)", fontSize: 13, marginTop: 2 }}>
              {mySlot ? `${mySlot} vs ${opponent || "TBD"}` : "Select a slot to view matchup"}
            </div>
          </div>
          <WeekPicker week={week} setWeek={setWeek} min={1} max={14} />
        </div>
      </div>

      {/* My matchup */}
      {myMatchup && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
            <TeamColumn
              teamName={mySlot}
              lineup={lineups[mySlot]}
              playerMap={playerMap}
              playerPoints={playerPoints}
              isMe={true}
            />
            <TeamColumn
              teamName={opponent}
              lineup={lineups[opponent]}
              playerMap={playerMap}
              playerPoints={playerPoints}
              isMe={false}
            />
          </div>

          {/* Score banner */}
          <div style={{
            background: "var(--bg3)", border: "1px solid var(--border)",
            borderRadius: "var(--radius)", padding: "14px 20px", marginBottom: 16,
            display: "flex", justifyContent: "center", alignItems: "center", gap: 24,
          }}>
            {[mySlot, opponent].map((team, i) => {
              if (!team) return null;
              const lineup = lineups[team];
              const starters = new Set((lineup?.starters || []).map(String));
              const captainId = lineup?.captainId ? String(lineup.captainId) : null;
              const vcId = lineup?.vcId ? String(lineup.vcId) : null;
              let total = 0;
              for (const [pid, pts] of Object.entries(playerPoints)) {
                if (!starters.has(pid)) continue;
                total += pts * (pid === captainId ? 2 : pid === vcId ? 1.5 : 1);
              }
              total = Math.round(total);
              const isWinning = i === 0 || total > 0;
              return (
                <React.Fragment key={team}>
                  {i === 1 && <div style={{ color: "var(--text-muted)", fontSize: 14, fontWeight: 700 }}>VS</div>}
                  <div style={{ textAlign: i === 1 ? "right" : "left" }}>
                    <div style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 2 }}>{team}</div>
                    <div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 36, fontWeight: 900,
                      color: "var(--gold)" }}>
                      {total || "0"}
                    </div>
                  </div>
                </React.Fragment>
              );
            })}
          </div>
        </>
      )}

      {/* All matchups this week */}
      {allMatchups.length > 0 && (
        <div className="panel">
          <div className="panel-head">
            <div style={{ fontWeight: 700, fontSize: 14 }}>All Week {week} Matchups</div>
          </div>
          {allMatchups.map((m, i) => {
            const hPts = league?.season?.teamPoints?.[String(week)]?.[m.home] || 0;
            const aPts = league?.season?.teamPoints?.[String(week)]?.[m.away] || 0;
            const isMyMatch = m.home === mySlot || m.away === mySlot;
            return (
              <div key={i} style={{
                padding: "12px 16px", borderBottom: i < allMatchups.length - 1 ? "1px solid var(--border)" : "none",
                display: "grid", gridTemplateColumns: "1fr auto 1fr",
                gap: 12, alignItems: "center",
                background: isMyMatch ? "rgba(245,166,35,0.04)" : "transparent",
              }}>
                <div style={{ fontWeight: m.home === mySlot ? 700 : 500, fontSize: 13,
                  color: hPts > aPts ? "var(--gold)" : "var(--text)" }}>
                  {m.home}
                  {m.home === mySlot && <span className="pill" style={{ marginLeft: 5, fontSize: 8 }}>you</span>}
                </div>
                <div style={{ textAlign: "center" }}>
                  {hPts || aPts ? (
                    <div style={{ fontFamily: "'Playfair Display', Georgia, serif", fontSize: 20, fontWeight: 700 }}>
                      <span style={{ color: hPts > aPts ? "var(--gold)" : "var(--text-dim)" }}>{hPts}</span>
                      <span style={{ color: "var(--text-muted)", margin: "0 6px" }}>–</span>
                      <span style={{ color: aPts > hPts ? "var(--gold)" : "var(--text-dim)" }}>{aPts}</span>
                    </div>
                  ) : (
                    <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 700, letterSpacing: "0.08em" }}>VS</span>
                  )}
                </div>
                <div style={{ textAlign: "right", fontWeight: m.away === mySlot ? 700 : 500, fontSize: 13,
                  color: aPts > hPts ? "var(--gold)" : "var(--text)" }}>
                  {m.away === mySlot && <span className="pill" style={{ marginRight: 5, fontSize: 8 }}>you</span>}
                  {m.away}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!mySlot && (
        <div className="panel" style={{ padding: 24, textAlign: "center", color: "var(--text-dim)" }}>
          Join a team slot in the Draft tab to see your matchup here.
        </div>
      )}
    </div>
  );
}
