// src/App.js
import React, { useEffect, useMemo, useState } from "react";
import "./fantasy-ipl.css";
import { players as allPlayers } from "./players";
import { db } from "./firebase";

import {
  ref,
  onValue,
  get,
  set,
  runTransaction,
  update
} from "firebase/database";

const ROLE_LIMITS = { BAT: 5, BOWL: 5, ALLROUND: 3, WK: 2 };
const MAX_SQUAD = 15;

// You can add more names for bigger drafts
const FRIENDS = [
  "Team 1", "Team 2", "Team 3", "Team 4", "Team 5", "Team 6",
  "Team 7", "Team 8", "Team 9", "Team 10", "Team 11", "Team 12"
];

const ROLE_OPTIONS = ["ALL", "BAT", "BOWL", "ALLROUND", "WK"];

function makeClientId() {
  const key = "fantasy_ipl_client_id";
  let v = localStorage.getItem(key);
  if (!v) {
    v = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    localStorage.setItem(key, v);
  }
  return v;
}

function App() {
  const clientId = useMemo(() => makeClientId(), []);

  // --- local UI ---
  const [roomCode, setRoomCode] = useState("");
  const [teamName, setTeamName] = useState(FRIENDS[0]);
  const [displayName, setDisplayName] = useState("");
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState("");

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  // --- shared room state ---
  const [roomData, setRoomData] = useState(null);

  const roomRef = useMemo(() => {
    const code = roomCode.trim();
    if (!code) return null;
    return ref(db, `rooms/${code}`);
  }, [roomCode]);

  useEffect(() => {
    if (!joined || !roomRef) return;
    const unsub = onValue(roomRef, (snap) => setRoomData(snap.val() || null));
    return () => unsub();
  }, [joined, roomRef]);

  const teamCount = roomData?.settings?.teamCount ?? 6;
  const started = roomData?.settings?.started ?? false;

  const activeTeamsList = useMemo(() => FRIENDS.slice(0, teamCount), [teamCount]);
  const myTeamIndex = useMemo(
    () => activeTeamsList.indexOf(teamName),
    [activeTeamsList, teamName]
  );

  const isHost = useMemo(() => roomData?.hostId === clientId, [roomData, clientId]);

 const participants = useMemo(() => {
  const usersObj = roomData?.users;
  return usersObj ? Object.values(usersObj) : [];
}, [roomData?.users]);

  const playersArray = useMemo(() => {
    if (!roomData?.players) return [];
    return Object.values(roomData.players);
  }, [roomData]);

  const playerById = useMemo(() => {
    const m = new Map();
    for (const p of playersArray) m.set(String(p.id), p);
    return m;
  }, [playersArray]);

  const teams =
    roomData?.teams || activeTeamsList.map((name) => ({ name, squadIds: [] }));

  const turnIndex = roomData?.turnIndex ?? 0;
  const direction = roomData?.direction ?? 1;
  const currentTeam = teams[turnIndex]?.name ?? activeTeamsList[0];

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playersArray
      .filter((p) => !p.drafted)
      .filter((p) => roleFilter === "ALL" || p.role === roleFilter)
      .filter((p) => (q ? p.name.toLowerCase().includes(q) : true))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [playersArray, search, roleFilter]);

  const computeTeamCounts = (team) => {
    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    const squadIds = team?.squadIds || [];
    for (const id of squadIds) {
      const pl = playerById.get(String(id));
      if (!pl) continue;
      if (counts[pl.role] !== undefined) counts[pl.role] += 1;
    }
    return { counts, total: squadIds.length };
  };

  const buildInitialRoom = () => {
    const playersObj = {};
    for (const p of allPlayers) {
      playersObj[String(p.id)] = {
        id: p.id,
        name: p.name,
        role: p.role, // BAT/BOWL/WK/ALLROUND
        drafted: false,
        owner: ""
      };
    }

    const initialTeamCount = 6;

    return {
      createdAt: Date.now(),
      hostId: clientId,
      settings: {
        teamCount: initialTeamCount,
        started: false
      },
      players: playersObj,
      teams: FRIENDS.slice(0, initialTeamCount).map((name) => ({
        name,
        squadIds: []
      })),
      turnIndex: 0,
      direction: 1,
      pick: 1,
      users: {}
    };
  };

  const joinRoom = async () => {
    const code = roomCode.trim();
    const dn = displayName.trim();

    if (!code) return setStatus("Enter a room code.");
    if (!dn) return setStatus("Enter your name.");
    if (!activeTeamsList.includes(teamName)) return setStatus("Pick a valid team.");

    setStatus("Joining...");
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) {
        // Create the room (this device becomes host)
        await set(ref(db, `rooms/${code}`), buildInitialRoom());
      }

      // Register user in room
      await update(ref(db, `rooms/${code}`), {
        [`users/${clientId}`]: { name: dn, teamName: teamName, joinedAt: Date.now() }
      });

      setJoined(true);
      setStatus(`Joined room "${code}" as ${dn} (${teamName}).`);
    } catch (e) {
      console.error(e);
      setStatus("Join failed. Check console.");
    }
  };

  const hostSetTeamCount = async (newCount) => {
    const code = roomCode.trim();
    if (!code || !isHost || !roomData) return;

    if (roomData.settings?.started) {
      setStatus("Can’t change team count after draft starts.");
      return;
    }

    const c = Math.max(2, Math.min(12, Number(newCount)));
    const newTeams = FRIENDS.slice(0, c).map((name) => ({ name, squadIds: [] }));

    try {
      await update(ref(db, `rooms/${code}`), {
        "settings/teamCount": c,
        teams: newTeams,
        turnIndex: 0,
        direction: 1,
        pick: 1
      });
      setStatus(`Team count set to ${c}.`);
    } catch (e) {
      console.error(e);
      setStatus("Failed to update team count.");
    }
  };

  const hostStartDraft = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    try {
      await update(ref(db, `rooms/${code}`), {
        "settings/started": true
      });
      setStatus("Draft started!");
    } catch (e) {
      console.error(e);
      setStatus("Failed to start draft.");
    }
  };

  const draftPlayer = async (playerId) => {
    const code = roomCode.trim();
    if (!code || !joined) return;

    if (!started) {
      setStatus("Draft hasn’t started yet.");
      return;
    }

    if (myTeamIndex === -1) {
      setStatus("Your team isn’t in the current teamCount.");
      return;
    }

    setStatus("Drafting...");
    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;

        if (!room.settings?.started) return room;

        const teamsTx = room.teams || [];
        const playersTx = room.players || {};
        const turnTx = room.turnIndex ?? 0;
        const dirTx = room.direction ?? 1;

        if (turnTx !== myTeamIndex) return room; // not your turn

        const pid = String(playerId);
        const playerTx = playersTx[pid];
        if (!playerTx || playerTx.drafted) return room;

        const team = teamsTx[turnTx];
        if (!team) return room;

        const squadIds = Array.isArray(team.squadIds) ? team.squadIds : [];
        if (squadIds.length >= MAX_SQUAD) return room;

        const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
        for (const id of squadIds) {
          const pl = playersTx[String(id)];
          if (!pl) continue;
          if (roleCounts[pl.role] !== undefined) roleCounts[pl.role] += 1;
        }

        const role = playerTx.role;
        if ((roleCounts[role] ?? 0) >= (ROLE_LIMITS[role] ?? 0)) return room;

        // Draft it
        playersTx[pid] = { ...playerTx, drafted: true, owner: team.name };
        teamsTx[turnTx] = { ...team, squadIds: [...squadIds, playerTx.id] };

        // Snake advance (bounce style)
        let nextIndex = turnTx + dirTx;
        let nextDir = dirTx;

        if (nextIndex >= teamsTx.length) {
          nextIndex = teamsTx.length - 1;
          nextDir = -1;
        } else if (nextIndex < 0) {
          nextIndex = 0;
          nextDir = 1;
        }

        room.players = playersTx;
        room.teams = teamsTx;
        room.turnIndex = nextIndex;
        room.direction = nextDir;
        room.pick = (room.pick ?? 1) + 1;

        return room;
      });

      setStatus("Draft complete.");
    } catch (e) {
      console.error(e);
      setStatus("Draft failed. Check console.");
    }
  };

  // ---------------- JOIN SCREEN ----------------
  if (!joined) {
    return (
      <div className="App">
        <header>
          <h1>⚡ Fantasy IPL Multiplayer Draft</h1>
          <p>Everyone joins with the same room code. Host creates the room first.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 700, margin: "0 auto" }}>
            <h2>Join / Create Room</h2>

            <label style={{ display: "block", marginBottom: 6 }}>Room Code</label>
            <input
              className="search-box"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="e.g. room123"
            />

            <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>
              Your Name
            </label>
            <input
              className="search-box"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Saayuj"
            />

            <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>
              Pick Team Slot
            </label>
            <select
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              className="search-box"
            >
              {FRIENDS.slice(0, 12).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>

            <button onClick={joinRoom} style={{ marginTop: 12 }}>
              Join Room
            </button>

            {status ? <p style={{ marginTop: 10 }}>{status}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- DRAFT SCREEN ----------------
  return (
    <div className="App">
      <header>
        <h1>⚡ Fantasy IPL Multiplayer Draft</h1>
        <h2>
          Room: <b>{roomCode.trim()}</b> • You: <b>{displayName}</b> ({teamName})
        </h2>

        <h2>
          Draft:{" "}
          <b style={{ color: started ? "#28a745" : "#c0392b" }}>
            {started ? "STARTED" : "NOT STARTED"}
          </b>
        </h2>

        <h2>
          Current Turn: <b>{currentTeam}</b>{" "}
          {started ? (currentTeam === teamName ? "✅ (Your pick)" : "⏳") : "🛑"}
        </h2>

        <p style={{ marginTop: 6, opacity: 0.9 }}>
          Pick #{roomData?.pick ?? 1} • Direction: {direction === 1 ? "→" : "←"} • {status}
        </p>

        <div style={{ marginTop: 10 }}>
          <b>Participants:</b>{" "}
          {participants.length
            ? participants.map((p) => `${p.name} (${p.teamName})`).join(" • ")
            : "No one yet"}
        </div>

        {/* HOST CONTROLS */}
        {isHost && (
          <div style={{ marginTop: 12, padding: 10, background: "#fff", borderRadius: 8 }}>
            <h3 style={{ margin: "6px 0" }}>Host Controls</h3>

            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <label>
                Teams:
                <select
                  value={teamCount}
                  onChange={(e) => hostSetTeamCount(e.target.value)}
                  disabled={started}
                  style={{ marginLeft: 6 }}
                >
                  {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>

              <button onClick={hostStartDraft} disabled={started}>
                Start Draft
              </button>
            </div>

            {started && (
              <p style={{ marginTop: 6, opacity: 0.8 }}>
                Draft started — team count can’t be changed now.
              </p>
            )}
          </div>
        )}
      </header>

      <div className="container">
        {/* Available Players */}
        <div className="player-list">
          <h2>Available Players</h2>

          <input
            type="text"
            placeholder="Search player..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="search-box"
          />

          <div className="filters">
            {ROLE_OPTIONS.map((role) => (
              <button
                key={role}
                className={roleFilter === role ? "active" : ""}
                onClick={() => setRoleFilter(role)}
              >
                {role}
              </button>
            ))}
          </div>

          {filteredPlayers.map((player) => {
            const disabled = !started || currentTeam !== teamName;
            return (
              <div key={player.id} className="player-card">
                <span>
                  {player.name}{" "}
                  <span className={`role-badge ${player.role}`}>{player.role}</span>
                </span>
                <button
                  disabled={disabled}
                  onClick={() => draftPlayer(player.id)}
                  style={disabled ? { opacity: 0.6, cursor: "not-allowed" } : null}
                >
                  Draft
                </button>
              </div>
            );
          })}
        </div>

        {/* Teams */}
        <div className="teams">
          {teams.map((team, idx) => {
            const { counts, total } = computeTeamCounts(team);
            const isCurrent = idx === turnIndex;

            return (
              <div key={team.name} className={`team-card ${isCurrent ? "current-turn" : ""}`}>
                <h3>
                  {team.name} ({total}/{MAX_SQUAD})
                </h3>

                <p>
                  BAT: {counts.BAT}/{ROLE_LIMITS.BAT} | BOWL: {counts.BOWL}/{ROLE_LIMITS.BOWL} |{" "}
                  ALLROUND: {counts.ALLROUND}/{ROLE_LIMITS.ALLROUND} | WK: {counts.WK}/{ROLE_LIMITS.WK}
                </p>

                {(team.squadIds || []).map((id) => {
                  const pl = playerById.get(String(id));
                  return (
                    <div key={`${team.name}-${id}`} className="player-card drafted">
                      {pl ? `${pl.name} (${pl.role})` : `Player ${id}`}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default App;