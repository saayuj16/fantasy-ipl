import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ref, onValue, update } from "firebase/database";
import { auth, db } from "../firebase";
import { players as allPlayers } from "../players";
import { subscribeLeague, getWeekSchedule } from "../services/leagueApi";
import { WeekPicker } from "../components/WeekPicker";
import { MatchupCard } from "../components/MatchupCard";

const EMPTY_ARR = [];
const STARTER_COUNT = 11;

function seededWeekScore(playerId, week) {
  const seed = Number(playerId || 0) * 37 + Number(week || 0) * 101;
  const base = 18 + (seed % 42);
  return Number((base + ((seed % 7) - 3) * 0.7).toFixed(1));
}

function roleSlot(role, idx) {
  if (role === "WK") return idx === 0 ? "WK" : "BAT";
  if (role === "BAT") return idx < 3 ? "BAT" : "FLEX";
  if (role === "ALLROUND") return "AR";
  if (role === "BOWL") return idx < 3 ? "BOWL" : "FLEX";
  return "BENCH";
}

function normalizeRosterIds(leagueRoster, roomRoster) {
  if (Array.isArray(leagueRoster)) {
    return leagueRoster.map((p) => String(typeof p === "object" ? p?.id : p)).filter(Boolean);
  }
  if (Array.isArray(roomRoster)) return roomRoster.map((x) => String(x));
  return EMPTY_ARR;
}

export function SeasonPage({ leagueCode }) {
  const [league, setLeague] = useState(null);
  const [room, setRoom] = useState(null);
  const [week, setWeek] = useState(1);
  const [selectedTeam, setSelectedTeam] = useState("");
  const [lineupStatus, setLineupStatus] = useState("");
  const [weekStatus, setWeekStatus] = useState("");
  const [faStatus, setFaStatus] = useState("");
  const [faSearch, setFaSearch] = useState("");
  const [dropPlayerId, setDropPlayerId] = useState("");

  const code = useMemo(() => (leagueCode || "").trim().toUpperCase(), [leagueCode]);
  const currentUid = auth.currentUser?.uid || "";
  const isHost = !!currentUid && currentUid === (league?.ownerUid || "");

  const playersById = useMemo(() => {
    const map = new Map();
    allPlayers.forEach((p) => map.set(String(p.id), p));
    return map;
  }, []);

  useEffect(() => subscribeLeague(db, leagueCode, setLeague), [leagueCode]);

  useEffect(() => {
    if (!code) {
      setRoom(null);
      return;
    }
    const unsub = onValue(ref(db, `rooms/${code}`), (snap) => setRoom(snap.val() || null));
    return () => unsub();
  }, [code]);

  const scheduleWeek = useMemo(() => getWeekSchedule(league, week), [league, week]);

  const matchups = useMemo(() => {
    const ms = scheduleWeek?.matchups || [];
    return ms.map((m) => ({
      home: m.home ?? m.homeTeam ?? m.homeName ?? "TBD",
      away: m.away ?? m.awayTeam ?? m.awayName ?? "TBD",
      homePoints: m.homePoints,
      awayPoints: m.awayPoints
    }));
  }, [scheduleWeek]);

  const header = useMemo(() => {
    if (!scheduleWeek) return "No schedule found for this week yet.";
    if (scheduleWeek.type === "semifinals") return "Playoffs: Semifinals";
    if (scheduleWeek.type === "final") return "Playoffs: Final";
    return "Regular Season";
  }, [scheduleWeek]);

  const teams = useMemo(() => room?.teams || EMPTY_ARR, [room?.teams]);

  useEffect(() => {
    if (!teams.length) {
      setSelectedTeam("");
      return;
    }
    if (!teams.some((t) => t.name === selectedTeam)) {
      setSelectedTeam(teams[0]?.name || "");
    }
  }, [teams, selectedTeam]);

  const selectedTeamData = useMemo(() => teams.find((t) => t.name === selectedTeam) || null, [teams, selectedTeam]);

  const ownersByTeam = league?.season?.ownersByTeam || {};
  const myManagedTeamName = useMemo(
    () => Object.keys(ownersByTeam).find((teamName) => ownersByTeam[teamName] === currentUid) || "",
    [ownersByTeam, currentUid]
  );

  const rosterIds = useMemo(() => {
    const seasonRoster = league?.season?.rostersByTeam?.[selectedTeam];
    return normalizeRosterIds(seasonRoster, selectedTeamData?.squadIds);
  }, [league?.season?.rostersByTeam, selectedTeam, selectedTeamData?.squadIds]);

  const myManagedRosterIds = useMemo(() => {
    if (!myManagedTeamName) return EMPTY_ARR;
    const seasonRoster = league?.season?.rostersByTeam?.[myManagedTeamName];
    const roomTeam = teams.find((t) => t.name === myManagedTeamName);
    return normalizeRosterIds(seasonRoster, roomTeam?.squadIds);
  }, [league?.season?.rostersByTeam, myManagedTeamName, teams]);

  useEffect(() => {
    if (!myManagedRosterIds.length) {
      setDropPlayerId("");
      return;
    }
    if (!myManagedRosterIds.includes(String(dropPlayerId))) {
      setDropPlayerId(String(myManagedRosterIds[0]));
    }
  }, [myManagedRosterIds, dropPlayerId]);

  const savedLineup = useMemo(
    () => league?.season?.lineups?.[String(week)]?.[selectedTeam] || null,
    [league?.season?.lineups, selectedTeam, week]
  );

  const currentSeasonWeek = Number(league?.season?.week || 1);
  const isLockedWeek = week < currentSeasonWeek || !!savedLineup?.locked;

  const lineupRows = useMemo(() => {
    const roster = rosterIds
      .map((id) => {
        const p = playersById.get(String(id));
        return { id: String(id), name: p?.name || `Player ${id}`, role: p?.role || "BAT" };
      })
      .filter(Boolean);

    const fallbackStarters = roster.slice(0, STARTER_COUNT).map((p) => String(p.id));
    const starterSet = new Set((savedLineup?.starters || fallbackStarters).map(String));

    const starters = [];
    const bench = [];

    roster.forEach((p) => {
      const row = {
        id: p.id,
        name: p.name,
        role: p.role,
        isStarter: starterSet.has(String(p.id)),
        weekPoints: seededWeekScore(p.id, week),
        seasonPoints: seededWeekScore(p.id, week) * Math.max(week, 1)
      };
      if (row.isStarter) starters.push(row);
      else bench.push(row);
    });

    const startersWithSlots = starters.map((row, idx) => ({ ...row, slot: roleSlot(row.role, idx) }));
    const benchRows = bench.map((row) => ({
      ...row,
      slot: "Bench",
      weekPoints: row.weekPoints * 0.65,
      seasonPoints: row.seasonPoints * 0.72
    }));

    return [...startersWithSlots, ...benchRows];
  }, [playersById, rosterIds, savedLineup?.starters, week]);

  const starterIds = useMemo(() => lineupRows.filter((r) => r.isStarter).map((r) => String(r.id)), [lineupRows]);

  const starterTotal = useMemo(
    () => lineupRows.filter((r) => r.isStarter).reduce((acc, r) => acc + Number(r.weekPoints || 0), 0).toFixed(2),
    [lineupRows]
  );

  const saveLineup = useCallback(
    async (nextStarterIds) => {
      if (!code || !selectedTeam) return;
      const starters = Array.from(new Set(nextStarterIds.map(String)));
      const bench = rosterIds.map(String).filter((id) => !starters.includes(id));
      const startersBySlot = {};

      starters.forEach((id, idx) => {
        const p = playersById.get(String(id));
        startersBySlot[roleSlot(p?.role || "BAT", idx)] = id;
      });

      await update(ref(db, `leagues/${code}/season/lineups/${week}/${selectedTeam}`), {
        starters,
        bench,
        startersBySlot,
        locked: false,
        lockedAt: 0,
        lastSavedAt: Date.now()
      });
    },
    [code, playersById, rosterIds, selectedTeam, week]
  );

  const toggleStarter = async (playerId) => {
    if (isLockedWeek) {
      setLineupStatus("This week is locked. You can no longer edit this lineup.");
      return;
    }

    const id = String(playerId);
    const isInStarters = starterIds.includes(id);

    if (!isInStarters && starterIds.length >= STARTER_COUNT) {
      setLineupStatus(`Max ${STARTER_COUNT} starters allowed. Move someone to bench first.`);
      return;
    }

    const nextStarters = isInStarters ? starterIds.filter((x) => x !== id) : [...starterIds, id];

    try {
      await saveLineup(nextStarters);
      setLineupStatus("Lineup saved.");
    } catch (e) {
      setLineupStatus(e?.message || "Failed to save lineup.");
    }
  };

  const roomPlayers = room?.players || {};

  const freeAgents = useMemo(() => {
    const q = faSearch.trim().toLowerCase();
    return Object.values(roomPlayers)
      .filter((p) => !p?.drafted)
      .filter((p) => (q ? String(p?.name || "").toLowerCase().includes(q) : true))
      .slice(0, 50);
  }, [roomPlayers, faSearch]);

  const myManagedRoster = useMemo(
    () => myManagedRosterIds.map((id) => playersById.get(String(id)) || { id, name: `Player ${id}`, role: "BAT" }),
    [myManagedRosterIds, playersById]
  );

  const addFreeAgent = async (faId) => {
    if (!code || !myManagedTeamName) {
      setFaStatus("You must own a team in this league to use free agency.");
      return;
    }
    if (!dropPlayerId) {
      setFaStatus("Choose a player to drop first.");
      return;
    }

    const addId = String(faId);
    const dropId = String(dropPlayerId);
    if (addId === dropId) {
      setFaStatus("Cannot add and drop the same player.");
      return;
    }

    try {
      const nextRosterIds = myManagedRosterIds.filter((id) => id !== dropId);
      nextRosterIds.push(addId);

      const updatesObj = {};

      const nextRosterObjects = nextRosterIds.map((id) => {
        const p = playersById.get(String(id)) || { id, name: `Player ${id}`, role: "BAT" };
        return { id: Number(p.id), name: p.name, role: p.role };
      });

      updatesObj[`leagues/${code}/season/rostersByTeam/${myManagedTeamName}`] = nextRosterObjects;

      const lineupPath = `leagues/${code}/season/lineups/${week}/${myManagedTeamName}`;
      const existingLineup = league?.season?.lineups?.[String(week)]?.[myManagedTeamName] || {};
      const starters = (existingLineup.starters || EMPTY_ARR).map(String).filter((id) => id !== dropId);
      const bench = (existingLineup.bench || nextRosterIds).map(String).filter((id) => id !== dropId && id !== addId);
      bench.push(addId);

      updatesObj[`${lineupPath}/starters`] = starters;
      updatesObj[`${lineupPath}/bench`] = bench;
      updatesObj[`${lineupPath}/lastSavedAt`] = Date.now();

      const roomTeamIdx = teams.findIndex((t) => t.name === myManagedTeamName);
      if (roomTeamIdx >= 0) {
        updatesObj[`rooms/${code}/teams/${roomTeamIdx}/squadIds`] = nextRosterIds.map((id) => Number(id));
      }

      updatesObj[`rooms/${code}/players/${addId}/drafted`] = true;
      updatesObj[`rooms/${code}/players/${addId}/owner`] = myManagedTeamName;
      updatesObj[`rooms/${code}/players/${dropId}/drafted`] = false;
      updatesObj[`rooms/${code}/players/${dropId}/owner`] = "";

      await update(ref(db), updatesObj);
      setFaStatus("Transaction complete: player added from free agency.");
    } catch (e) {
      setFaStatus(e?.message || "Free agency transaction failed.");
    }
  };

  const teamScoreByName = useMemo(() => {
    const out = {};
    const lineupsByTeam = league?.season?.lineups?.[String(week)] || {};
    teams.forEach((team) => {
      const teamName = team.name;
      const roster = normalizeRosterIds(league?.season?.rostersByTeam?.[teamName], team?.squadIds);
      const starters = lineupsByTeam?.[teamName]?.starters || roster.slice(0, STARTER_COUNT);
      let total = 0;
      starters.forEach((id) => {
        total += seededWeekScore(id, week);
      });
      out[teamName] = Number(total.toFixed(2));
    });
    return out;
  }, [league?.season?.lineups, league?.season?.rostersByTeam, teams, week]);

  const finalizeWeekScores = async () => {
    if (!isHost) {
      setWeekStatus("Only the league host can finalize weekly matchup scores.");
      return;
    }
    if (!code) return;

    const ms = scheduleWeek?.matchups || EMPTY_ARR;
    if (!ms.length) {
      setWeekStatus("No matchups found for this week.");
      return;
    }

    try {
      const updatesObj = {};
      ms.forEach((m, idx) => {
        const home = m.home ?? m.homeTeam ?? null;
        const away = m.away ?? m.awayTeam ?? null;
        if (!home || !away) return;
        const hp = teamScoreByName[home] ?? 0;
        const ap = teamScoreByName[away] ?? 0;
        updatesObj[`leagues/${code}/season/schedule/${week}/matchups/${idx}/homePoints`] = hp;
        updatesObj[`leagues/${code}/season/schedule/${week}/matchups/${idx}/awayPoints`] = ap;
      });

      updatesObj[`leagues/${code}/season/lastFinalizedWeek`] = week;
      updatesObj[`leagues/${code}/season/lastFinalizedAt`] = Date.now();
      updatesObj[`leagues/${code}/season/week`] = Math.max(Number(league?.season?.week || 1), week + 1);

      await update(ref(db), updatesObj);
      setWeekStatus(`Week ${week} finalized. Matchup scores saved.`);
    } catch (e) {
      setWeekStatus(e?.message || "Failed to finalize week.");
    }
  };

  return (
    <div>
      <div className="panel" style={{ padding: 16 }}>
        <div style={{ fontWeight: 800, fontSize: 18 }}>Season</div>
        <div style={{ opacity: 0.75 }}>League: {leagueCode}</div>

        <WeekPicker week={week} setWeek={setWeek} min={1} max={14} />

        <div style={{ fontWeight: 700, marginTop: 6 }}>{header}</div>
        {!scheduleWeek ? (
          <div style={{ opacity: 0.8, marginTop: 8 }}>
            Your schedule gets created automatically when the host finalizes the draft.
          </div>
        ) : null}
      </div>

      <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
        {matchups.length === 0 ? (
          <div className="panel" style={{ padding: 16, opacity: 0.8 }}>
            No matchups for this week.
          </div>
        ) : (
          matchups.map((m, idx) => <MatchupCard key={`${m.home}-${m.away}-${idx}`} matchup={m} />)
        )}
      </div>

      <div className="panel" style={{ padding: 16, marginTop: 12 }}>
        <div className="espn-lineup-head">
          <div style={{ fontWeight: 800, fontSize: 18 }}>Lineup Center</div>
          <div className="muted">Week {week} • ESPN style roster view</div>
        </div>

        <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button type="button" className="primary" onClick={finalizeWeekScores} disabled={!isHost || !scheduleWeek}>
            Finalize Week {week}
          </button>
          <span className="muted">Host-only: writes matchup points and advances season week.</span>
        </div>
        {weekStatus ? <div className="auth-status" style={{ marginTop: 10 }}>{weekStatus}</div> : null}

        <div className="espn-team-tabs" style={{ marginTop: 10 }}>
          {teams.length === 0 ? (
            <span className="muted">Draft team rosters will appear after teams join the room.</span>
          ) : (
            teams.map((team) => (
              <button
                key={team.name}
                type="button"
                className={`mini ${selectedTeam === team.name ? "active-pill" : ""}`}
                onClick={() => setSelectedTeam(team.name)}
              >
                {team.name}
              </button>
            ))
          )}
        </div>

        {selectedTeamData ? (
          <div style={{ marginTop: 12, overflowX: "auto" }}>
            <table className="espn-lineup-table">
              <thead>
                <tr>
                  <th>Slot</th>
                  <th>Player</th>
                  <th>Role</th>
                  <th>Action</th>
                  <th>Week {week}</th>
                  <th>Season</th>
                </tr>
              </thead>
              <tbody>
                {lineupRows.map((row, idx) => (
                  <tr key={`${row.name}-${idx}`}>
                    <td>{row.slot}</td>
                    <td>{row.name}</td>
                    <td>{row.role}</td>
                    <td>
                      <button type="button" className="mini" onClick={() => toggleStarter(row.id)} disabled={isLockedWeek}>
                        {row.isStarter ? "Bench" : "Start"}
                      </button>
                    </td>
                    <td>{Number(row.weekPoints).toFixed(1)}</td>
                    <td>{Number(row.seasonPoints).toFixed(1)}</td>
                  </tr>
                ))}
                <tr className="totals-row">
                  <td colSpan="4">Starter Total</td>
                  <td>{starterTotal}</td>
                  <td>{isLockedWeek ? "Locked" : "Editable"}</td>
                </tr>
              </tbody>
            </table>
            {lineupStatus ? <div className="auth-status" style={{ marginTop: 10 }}>{lineupStatus}</div> : null}
          </div>
        ) : null}
      </div>

      <div className="panel" style={{ padding: 16, marginTop: 12 }}>
        <div className="espn-lineup-head">
          <div style={{ fontWeight: 800, fontSize: 18 }}>Free Agency</div>
          <div className="muted">Add undrafted players by dropping from your roster.</div>
        </div>

        {!myManagedTeamName ? (
          <div style={{ marginTop: 10, opacity: 0.75 }}>You must claim a team to use free agency.</div>
        ) : (
          <>
            <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
              <label>
                Drop from {myManagedTeamName}
                <select value={dropPlayerId} onChange={(e) => setDropPlayerId(e.target.value)} style={{ marginLeft: 8 }}>
                  {myManagedRoster.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.role})</option>
                  ))}
                </select>
              </label>
              <input
                className="search-box"
                placeholder="Search free agents..."
                value={faSearch}
                onChange={(e) => setFaSearch(e.target.value)}
              />
            </div>

            <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
              {freeAgents.length === 0 ? (
                <div style={{ opacity: 0.75 }}>No free agents available.</div>
              ) : (
                freeAgents.map((p) => (
                  <div key={p.id} className="player-card">
                    <div>
                      <strong>{p.name}</strong> <span style={{ opacity: 0.7 }}>({p.role})</span>
                    </div>
                    <button type="button" className="mini" onClick={() => addFreeAgent(p.id)}>
                      Add
                    </button>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {faStatus ? <div className="auth-status" style={{ marginTop: 10 }}>{faStatus}</div> : null}
      </div>
    </div>
  );
}
