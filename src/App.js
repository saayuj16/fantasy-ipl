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
  runTransaction
} from "firebase/database";

const ROLE_LIMITS = { BAT: 5, BOWL: 5, ALLROUND: 3, WK: 2 };
const MAX_SQUAD = 15;

// You can rename these to your friends’ names
const FRIENDS = ["Alice", "Bob", "Charlie", "David", "Eve", "Frank"];
const ROLE_OPTIONS = ["ALL", "BAT", "BOWL", "ALLROUND", "WK"];

function App() {
  // --- Local UI state (not shared) ---
  const [roomCode, setRoomCode] = useState("");
  const [teamName, setTeamName] = useState(FRIENDS[0]);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState("");

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  // --- Shared room state (from Firebase) ---
  const [roomData, setRoomData] = useState(null); // full room snapshot

  // Helpful lookup map from local players list (id -> player)
  const localPlayerById = useMemo(() => {
    const m = new Map();
    for (const p of allPlayers) m.set(String(p.id), p);
    return m;
  }, []);

  const myTeamIndex = useMemo(() => FRIENDS.indexOf(teamName), [teamName]);

  const roomRef = useMemo(() => {
    const code = roomCode.trim();
    if (!code) return null;
    return ref(db, `rooms/${code}`);
  }, [roomCode]);

  // Listen to room changes after joining
  useEffect(() => {
    if (!joined || !roomRef) return;

    const unsub = onValue(roomRef, (snap) => {
      const data = snap.val();
      setRoomData(data || null);
    });

    return () => unsub();
  }, [joined, roomRef]);

  // Build derived data from roomData
  const playersArray = useMemo(() => {
    if (!roomData?.players) return [];
    // stored as object keyed by id
    return Object.values(roomData.players);
  }, [roomData]);

  const playerById = useMemo(() => {
    const m = new Map();
    for (const p of playersArray) m.set(String(p.id), p);
    return m;
  }, [playersArray]);

  const teams = roomData?.teams || FRIENDS.map((name) => ({ name, squadIds: [] }));
  const turnIndex = roomData?.turnIndex ?? 0;
  const direction = roomData?.direction ?? 1;
  const currentTeam = teams[turnIndex]?.name ?? FRIENDS[0];

  // Available players with search + filter
  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playersArray
      .filter((p) => !p.drafted)
      .filter((p) => roleFilter === "ALL" || p.role === roleFilter)
      .filter((p) => (q ? p.name.toLowerCase().includes(q) : true))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [playersArray, search, roleFilter]);

  // Counts for a team (role counts, squad size)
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

  // Create room initial state
  const buildInitialRoom = () => {
    const playersObj = {};
    for (const p of allPlayers) {
      playersObj[String(p.id)] = {
        id: p.id,
        name: p.name,
        role: p.role, // must be BAT/BOWL/WK/ALLROUND
        drafted: false,
        owner: "" // team name that drafted
      };
    }

    return {
      createdAt: Date.now(),
      players: playersObj,
      teams: FRIENDS.map((name) => ({ name, squadIds: [] })),
      turnIndex: 0,
      direction: 1,
      pick: 1
    };
  };

  // Join (and create room if missing)
  const joinRoom = async () => {
    const code = roomCode.trim();
    if (!code) {
      setStatus("Enter a room code.");
      return;
    }
    if (myTeamIndex === -1) {
      setStatus("Pick a valid team.");
      return;
    }

    setStatus("Joining...");
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) {
        // create the room
        await set(ref(db, `rooms/${code}`), buildInitialRoom());
      }
      setJoined(true);
      setStatus(`Joined room "${code}" as ${teamName}.`);
    } catch (e) {
      console.error(e);
      setStatus("Join failed. Check console.");
    }
  };

  // Draft with transaction (prevents double-picks and enforces turn + limits)
  const draftPlayer = async (playerId) => {
    const code = roomCode.trim();
    if (!code) return;
    if (!joined) return;

    const pid = String(playerId);

    setStatus("Drafting...");
    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;

        const teamsTx = room.teams || FRIENDS.map((name) => ({ name, squadIds: [] }));
        const playersTx = room.players || {};
        const turnTx = room.turnIndex ?? 0;
        const dirTx = room.direction ?? 1;

        // Must be your turn
        if (turnTx !== myTeamIndex) return room;

        const playerTx = playersTx[pid];
        if (!playerTx) return room;
        if (playerTx.drafted) return room;

        const team = teamsTx[turnTx];
        if (!team) return room;
        const squadIds = Array.isArray(team.squadIds) ? team.squadIds : [];

        // Squad size limit
        if (squadIds.length >= MAX_SQUAD) return room;

        // Role limit check
        const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
        for (const id of squadIds) {
          const pl = playersTx[String(id)];
          if (!pl) continue;
          if (roleCounts[pl.role] !== undefined) roleCounts[pl.role] += 1;
        }
        const role = playerTx.role;
        if ((roleCounts[role] ?? 0) >= (ROLE_LIMITS[role] ?? 0)) return room;

        // Apply pick
        playersTx[pid] = {
          ...playerTx,
          drafted: true,
          owner: team.name
        };
        teamsTx[turnTx] = {
          ...team,
          squadIds: [...squadIds, playerTx.id]
        };

        // Advance snake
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

  // If not joined yet, show join screen
  if (!joined) {
    return (
      <div className="App">
        <header>
          <h1>⚡ Fantasy IPL Multiplayer Draft</h1>
          <p>Join the same room code on all devices.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 700, margin: "0 auto" }}>
            <h2>Join / Create Room</h2>

            <label style={{ display: "block", marginBottom: 6 }}>
              Room Code (share this with friends)
            </label>
            <input
              className="search-box"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="e.g. room123"
            />

            <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>
              Pick your team
            </label>
            <select
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              className="search-box"
            >
              {FRIENDS.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>

            <button onClick={joinRoom} style={{ marginTop: 12 }}>
              Join Room
            </button>

            {status ? <p style={{ marginTop: 10 }}>{status}</p> : null}

            <p style={{ marginTop: 12, opacity: 0.8 }}>
              Tip: Everyone opens the site and enters the exact same room code.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Joined view
  return (
    <div className="App">
      <header>
        <h1>⚡ Fantasy IPL Multiplayer Draft</h1>
        <h2>
          Room: <span style={{ fontWeight: 800 }}>{roomCode.trim()}</span> • You:{" "}
          <span style={{ fontWeight: 800 }}>{teamName}</span>
        </h2>
        <h2>
          Current Turn: <span style={{ fontWeight: 800 }}>{currentTeam}</span>{" "}
          {currentTeam === teamName ? "✅ (Your pick)" : "⏳"}
        </h2>
        <p style={{ marginTop: 6, opacity: 0.9 }}>
          Pick #{roomData?.pick ?? 1} • Direction: {direction === 1 ? "→" : "←"} •{" "}
          {status}
        </p>
      </header>

      <div className="container">
        {/* Available Players */}
        <div className="player-list">
          <h2>Available Players ({filteredPlayers.length})</h2>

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
                {role === "ALLROUND" ? "ALLROUND" : role}
              </button>
            ))}
          </div>

          {filteredPlayers.map((player) => {
            const disabled = currentTeam !== teamName; // only your turn can draft
            return (
              <div key={player.id} className="player-card">
                <span>
                  {player.name}{" "}
                  <span className={`role-badge ${player.role}`}>{player.role}</span>
                </span>
                <button
                  disabled={disabled}
                  onClick={() => draftPlayer(player.id)}
                  title={disabled ? `Waiting for ${currentTeam}` : "Draft"}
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
            const isMe = team.name === teamName;

            return (
              <div
                key={team.name}
                className={`team-card ${isCurrent ? "current-turn" : ""}`}
                style={isMe ? { boxShadow: "0 0 0 2px rgba(0,0,0,0.15)" } : null}
              >
                <h3>
                  {team.name} {isMe ? " (You)" : ""} ({total}/{MAX_SQUAD})
                </h3>

                <p>
                  BAT: {counts.BAT}/{ROLE_LIMITS.BAT} | BOWL: {counts.BOWL}/{ROLE_LIMITS.BOWL} |{" "}
                  ALLROUND: {counts.ALLROUND}/{ROLE_LIMITS.ALLROUND} | WK: {counts.WK}/{ROLE_LIMITS.WK}
                </p>

                {(team.squadIds || []).map((id) => {
                  const pl = playerById.get(String(id)) || localPlayerById.get(String(id));
                  const name = pl?.name ?? `Player ${id}`;
                  const role = pl?.role ?? "";
                  return (
                    <div key={`${team.name}-${id}`} className="player-card drafted">
                      {name} {role ? `(${role})` : ""}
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