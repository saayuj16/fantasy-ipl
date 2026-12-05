// src/pages/MatchupPage.jsx
// ESPN-style matchup: scoreboard strip of the week's games, a score header,
// and a head-to-head table with one row per lineup slot.
import React, { useEffect, useMemo, useState } from "react";
import { auth, db } from "../firebase";
import { ref, onValue } from "firebase/database";
import { WeekPicker } from "../components/WeekPicker";
import { TeamLogo } from "../components/TeamLogo";
import { SLOT_DEFINITIONS } from "../services/lineupSlots";

const ROLE_ORDER = { WK: 0, BAT: 1, ALR: 2, ALLROUND: 2, BOWL: 3 };
const byRole = (a, b) => (ROLE_ORDER[a.role] ?? 4) - (ROLE_ORDER[b.role] ?? 4);
const SLOT_SHORT = { wk: "WK", bat: "BAT", bowl: "BOWL", ar: "AR", flex: "FLEX" };
const slotShort = (slotId) => SLOT_SHORT[slotId.replace(/\d+$/, "")] || slotId.toUpperCase();

const multiplierFor = (pid, lineup) =>
  pid === String(lineup?.captainId) ? 2 : pid === String(lineup?.vcId) ? 1.5 : 1;

// Total for one team: starters only, captain ×2, vice-captain ×1.5.
function teamTotal(lineup, playerPoints) {
  let t = 0;
  for (const pid of (lineup?.starters || []).map(String)) {
    t += (playerPoints?.[pid] ?? 0) * multiplierFor(pid, lineup);
  }
  return Math.round(t);
}

// Starters as slot rows (in lineup-slot order when slotAssignments exist),
// plus bench players. Players picked up after this week are left out.
function buildRoster(lineup, squadIds, playerMap, week) {
  const starters = new Set((lineup?.starters || []).map(String));
  const assigned = lineup?.slotAssignments || {};
  const hasSlots = Object.keys(assigned).length > 0;

  let slots;
  if (hasSlots) {
    slots = SLOT_DEFINITIONS.map((d) => ({
      key: d.id, label: slotShort(d.id),
      player: assigned[d.id] ? playerMap[String(assigned[d.id])] || null : null,
    }));
  } else {
    slots = [...starters].map((id) => playerMap[id]).filter(Boolean).sort(byRole)
      .map((p, i) => ({ key: `s${i}`, label: p.role === "ALLROUND" ? "AR" : p.role === "ALR" ? "AR" : p.role, player: p }));
  }

  const inSlots = new Set([...starters, ...Object.values(assigned).map(String)]);
  const bench = (squadIds || []).map(String)
    .filter((id) => !inSlots.has(id))
    .map((id) => playerMap[id])
    .filter((p) => p && (!p.acquiredWeek || p.acquiredWeek <= week))
    .sort(byRole);

  return { slots, bench };
}

function PlayerCell({ player, lineup, side }) {
  if (!player) return <div className={`h2h-player ${side} empty`}>Empty</div>;
  const pid = String(player.id);
  const isC = pid === String(lineup?.captainId);
  const isVC = pid === String(lineup?.vcId);
  return (
    <div className={`h2h-player ${side}`}>
      <div className="h2h-name">
        <span className="h2h-name-text">{player.name}</span>
        {isC && <span className="h2h-cap c" title="Captain, ×2">C</span>}
        {isVC && <span className="h2h-cap vc" title="Vice-captain, ×1.5">VC</span>}
      </div>
      <div className="h2h-meta">{player.team} · {player.role === "ALLROUND" ? "ALR" : player.role}</div>
    </div>
  );
}

function PointsCell({ player, lineup, playerPoints, side }) {
  if (!player) return <div className={`h2h-pts ${side} muted`}>—</div>;
  const pid = String(player.id);
  const raw = playerPoints?.[pid];
  if (raw === undefined || raw === null) return <div className={`h2h-pts ${side} muted`}>—</div>;
  const pts = Math.round(raw * multiplierFor(pid, lineup));
  return <div className={`h2h-pts ${side}${pts < 0 ? " neg" : ""}`}>{pts}</div>;
}

function H2HRow({ label, left, right, leftLineup, rightLineup, playerPoints, bench }) {
  return (
    <div className={`h2h-row${bench ? " bench" : ""}`}>
      <PlayerCell player={left} lineup={leftLineup} side="l" />
      <PointsCell player={left} lineup={leftLineup} playerPoints={playerPoints} side="l" />
      <div className="h2h-slot">{label}</div>
      <PointsCell player={right} lineup={rightLineup} playerPoints={playerPoints} side="r" />
      <PlayerCell player={right} lineup={rightLineup} side="r" />
    </div>
  );
}

function ScoreSide({ team, total, leading, side, isMe, onEditLineup }) {
  return (
    <div className={`mu-side ${side}`}>
      <TeamLogo imgUrl={team.imgUrl} emoji={team.emoji} name={team.displayName} color={team.color} size={48} />
      <div className="mu-side-info">
        <div className="mu-team-name">{team.displayName}</div>
        <div className="mu-team-meta">
          {team.record}{team.manager ? ` · ${team.manager}` : ""}
        </div>
        {isMe && onEditLineup && (
          <button type="button" className="link-btn" onClick={onEditLineup}>Set lineup</button>
        )}
      </div>
      <div className={`mu-score${leading ? " leading" : ""}`}>{total}</div>
    </div>
  );
}

export function MatchupPage({ leagueCode, onEditLineup }) {
  const uid = auth.currentUser?.uid;

  const [league,          setLeague]          = useState(null);
  const [room,            setRoom]            = useState(null);
  const [week,            setWeek]            = useState(1);
  const [selectedMatchup, setSelectedMatchup] = useState(null);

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

  const playerMap    = useMemo(() => room?.players || {}, [room]);
  const schedule     = league?.season?.schedule;
  const currentWeek  = Number(league?.season?.week || 1);
  const allMatchups  = useMemo(() => schedule?.[String(week)]?.matchups || [], [schedule, week]);
  const lineups      = useMemo(() => league?.season?.lineups?.[String(week)] || {}, [league, week]);
  const playerPoints = useMemo(() => league?.season?.playerPoints?.[String(week)] || {}, [league, week]);
  const isLive = week === currentWeek && league?.season?.weekStartTime && Date.now() >= league.season.weekStartTime;
  const isFinal = week < currentWeek;

  const squadBySlot = useMemo(() => {
    const map = {};
    (room?.teams || []).forEach(t => { map[t.name] = t.squadIds || []; });
    return map;
  }, [room]);

  // W–L(–T) from completed weeks' final scores, same source as Standings.
  const records = useMemo(() => {
    const rec = {};
    if (!schedule) return rec;
    Object.keys(schedule).map(Number).filter(w => w < currentWeek).forEach(w => {
      (schedule[String(w)]?.matchups || []).forEach(m => {
        const h = Number(m.homePoints), a = Number(m.awayPoints);
        if (!Number.isFinite(h) || !Number.isFinite(a)) return;
        for (const s of [m.home, m.away]) rec[s] = rec[s] || { w: 0, l: 0, t: 0 };
        if (h > a) { rec[m.home].w++; rec[m.away].l++; }
        else if (a > h) { rec[m.away].w++; rec[m.home].l++; }
        else { rec[m.home].t++; rec[m.away].t++; }
      });
    });
    return rec;
  }, [schedule, currentWeek]);

  const getTeam = (slotId) => {
    const custom = room?.teamCustom?.[slotId] || {};
    const r = records[slotId] || { w: 0, l: 0, t: 0 };
    return {
      displayName: custom.name || room?.slots?.[slotId]?.name || slotId,
      color:       custom.color || null,
      emoji:       custom.emoji || "🏏",
      imgUrl:      custom.imgUrl || "",
      manager:     room?.slots?.[slotId]?.ownerName || "",
      record:      `${r.w}–${r.l}${r.t ? `–${r.t}` : ""}`,
    };
  };

  const mySlot = useMemo(() => {
    if (!uid) return null;
    if (room?.slots) {
      const entry = Object.entries(room.slots).find(([, v]) => v?.claimedBy === uid);
      if (entry) return entry[0];
    }
    const owners = league?.season?.ownersByTeam || {};
    const entry = Object.entries(owners).find(([, v]) => v === uid);
    return entry ? entry[0] : null;
  }, [uid, room?.slots, league?.season?.ownersByTeam]);

  const myMatchup = useMemo(() => {
    if (!mySlot) return null;
    return allMatchups.find(m => m.home === mySlot || m.away === mySlot) || null;
  }, [allMatchups, mySlot]);

  // Default to my matchup (or the first one) whenever the week changes.
  useEffect(() => {
    setSelectedMatchup(myMatchup || allMatchups[0] || null);
  }, [myMatchup, allMatchups]);

  const home = selectedMatchup?.home || null;
  const away = selectedMatchup?.away || null;
  const homeRoster = useMemo(() => home ? buildRoster(lineups[home], squadBySlot[home], playerMap, week) : null, [home, lineups, squadBySlot, playerMap, week]);
  const awayRoster = useMemo(() => away ? buildRoster(lineups[away], squadBySlot[away], playerMap, week) : null, [away, lineups, squadBySlot, playerMap, week]);
  const homeTotal = teamTotal(lineups[home], playerPoints);
  const awayTotal = teamTotal(lineups[away], playerPoints);
  const hasPoints = Object.keys(playerPoints).length > 0;

  const weekStatus = isFinal ? "Final" : isLive ? "Live" : "Upcoming";

  if (!mySlot && !schedule) {
    return (
      <div className="panel empty-state">
        <div className="empty-state-title">No team found</div>
        <div className="empty-state-sub">Join a slot in the <strong>Draft</strong> tab to get a team.</div>
      </div>
    );
  }

  if (!schedule) {
    return (
      <div className="panel empty-state">
        <div className="empty-state-title">Season not started yet</div>
        <div className="empty-state-sub">
          The schedule is generated once all {room?.settings?.teamCount || "—"} teams finish the draft.
        </div>
      </div>
    );
  }

  const rows = homeRoster && awayRoster
    ? Array.from({ length: Math.max(homeRoster.slots.length, awayRoster.slots.length) }, (_, i) => ({
        key: homeRoster.slots[i]?.key || awayRoster.slots[i]?.key || i,
        label: homeRoster.slots[i]?.label || awayRoster.slots[i]?.label,
        left: homeRoster.slots[i]?.player || null,
        right: awayRoster.slots[i]?.player || null,
      }))
    : [];
  const benchRows = homeRoster && awayRoster
    ? Array.from({ length: Math.max(homeRoster.bench.length, awayRoster.bench.length) }, (_, i) => ({
        left: homeRoster.bench[i] || null, right: awayRoster.bench[i] || null,
      }))
    : [];

  return (
    <div className="matchup-page">
      {/* Scoreboard strip: every game this week */}
      <div className="mu-strip">
        <WeekPicker week={week} setWeek={setWeek} min={1} max={14} />
        <div className="mu-strip-games">
          {allMatchups.map((m, i) => {
            const h = getTeam(m.home), a = getTeam(m.away);
            const hp = teamTotal(lineups[m.home], playerPoints);
            const ap = teamTotal(lineups[m.away], playerPoints);
            const selected = m.home === home && m.away === away;
            return (
              <button type="button" key={i} onClick={() => setSelectedMatchup(m)}
                className={`mu-chip${selected ? " selected" : ""}`}>
                <span className={`mu-chip-row${hasPoints && hp < ap ? " trailing" : ""}`}>
                  <span className="mu-chip-name">{h.displayName}</span><span>{hasPoints ? hp : "–"}</span>
                </span>
                <span className={`mu-chip-row${hasPoints && ap < hp ? " trailing" : ""}`}>
                  <span className="mu-chip-name">{a.displayName}</span><span>{hasPoints ? ap : "–"}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {!selectedMatchup ? (
        <div className="panel empty-state">
          <div className="empty-state-title">No matchups in Week {week}</div>
          <div className="empty-state-sub">Pick a different week.</div>
        </div>
      ) : (
        <div className="panel">
          {/* Score header */}
          <div className="mu-header">
            <ScoreSide team={getTeam(home)} total={homeTotal} leading={hasPoints && homeTotal > awayTotal}
              side="l" isMe={home === mySlot} onEditLineup={() => onEditLineup?.(home)} />
            <div className="mu-status">
              <span className={`mu-status-pill ${weekStatus.toLowerCase()}`}>{weekStatus}</span>
              <span className="mu-status-week">Week {week}</span>
            </div>
            <ScoreSide team={getTeam(away)} total={awayTotal} leading={hasPoints && awayTotal > homeTotal}
              side="r" isMe={away === mySlot} onEditLineup={() => onEditLineup?.(away)} />
          </div>

          {!hasPoints && (
            <div className="mu-notice">
              No scores yet for Week {week}. Points appear once the host enters scores or the live sync runs.
            </div>
          )}

          {/* Head-to-head table */}
          <div className="h2h">
            <div className="h2h-row h2h-head">
              <div className="h2h-player l">Starters</div>
              <div className="h2h-pts l">Pts</div>
              <div className="h2h-slot">Slot</div>
              <div className="h2h-pts r">Pts</div>
              <div className="h2h-player r">Starters</div>
            </div>
            {rows.map(r => (
              <H2HRow key={r.key} label={r.label} left={r.left} right={r.right}
                leftLineup={lineups[home]} rightLineup={lineups[away]} playerPoints={playerPoints} />
            ))}
            <div className="h2h-row h2h-total">
              <div className="h2h-player l">Total</div>
              <div className="h2h-pts l">{homeTotal}</div>
              <div className="h2h-slot" />
              <div className="h2h-pts r">{awayTotal}</div>
              <div className="h2h-player r">Total</div>
            </div>

            {benchRows.length > 0 && (
              <>
                <div className="h2h-row h2h-head">
                  <div className="h2h-player l">Bench</div>
                  <div className="h2h-pts l">Pts</div>
                  <div className="h2h-slot" />
                  <div className="h2h-pts r">Pts</div>
                  <div className="h2h-player r">Bench</div>
                </div>
                {benchRows.map((r, i) => (
                  <H2HRow key={i} label="BN" left={r.left} right={r.right} bench
                    leftLineup={null} rightLineup={null} playerPoints={playerPoints} />
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
