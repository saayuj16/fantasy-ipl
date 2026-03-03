// src/App.js
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./fantasy-ipl.css";
import { players as allPlayers } from "./players";
import { db } from "./firebase";

import {
  ref,
  onValue,
  get,
  set,
  update,
  runTransaction
} from "firebase/database";

const ROLE_LIMITS = { BAT: 5, BOWL: 5, ALLROUND: 3, WK: 2 };
const MAX_SQUAD = 15;

// up to 12 teams supported; host chooses how many
const TEAM_SLOTS = [
  "Team 1","Team 2","Team 3","Team 4","Team 5","Team 6",
  "Team 7","Team 8","Team 9","Team 10","Team 11","Team 12"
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

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function App() {
  const clientId = useMemo(() => makeClientId(), []);
  const [roomCode, setRoomCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [teamSlot, setTeamSlot] = useState(TEAM_SLOTS[0]);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState("");

  const [roomData, setRoomData] = useState(null);

  // UI
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");

  // local host control inputs
  const [hostTeamCountInput, setHostTeamCountInput] = useState(6);
  const [hostTimerInput, setHostTimerInput] = useState(60);

  // timer rendering tick
  const [nowTick, setNowTick] = useState(Date.now());

  const roomPath = useMemo(() => {
    const code = roomCode.trim();
    if (!code) return null;
    return `rooms/${code}`;
  }, [roomCode]);

  const roomRef = useMemo(() => (roomPath ? ref(db, roomPath) : null), [roomPath]);

  useEffect(() => {
    if (!joined || !roomRef) return;
    const unsub = onValue(roomRef, (snap) => setRoomData(snap.val() || null));
    return () => unsub();
  }, [joined, roomRef]);

  // Update local "now" each second for countdown display
  useEffect(() => {
    if (!joined) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [joined]);

  // derived room settings
  const settings = roomData?.settings || {};
  const teamCount = settings.teamCount ?? 6;
  const timerSeconds = settings.timerSeconds ?? 60;
  const started = !!settings.started;
  const paused = !!settings.paused;
  const allowAutoPick = settings.allowAutoPick ?? true;

  const activeSlots = useMemo(() => TEAM_SLOTS.slice(0, teamCount), [teamCount]);
  const isHost = useMemo(() => roomData?.hostId === clientId, [roomData, clientId]);

  const slots = roomData?.slots || {}; // slotName -> { claimedBy, name, ready, joinedAt }
  const mySlotInfo = slots?.[teamSlot];
  const iAmInSlot = mySlotInfo?.claimedBy === clientId;

  const allPlayersObj = useMemo(() => {
    const obj = {};
    for (const p of allPlayers) {
      obj[String(p.id)] = {
        id: p.id,
        name: p.name,
        role: p.role,
        drafted: false,
        owner: ""
      };
    }
    return obj;
  }, []);

  const playersObj = roomData?.players || {};
  const playersArray = useMemo(() => Object.values(playersObj), [playersObj]);

  const playerById = useMemo(() => {
    const m = new Map();
    for (const p of playersArray) m.set(String(p.id), p);
    return m;
  }, [playersArray]);

  const teams = roomData?.teams || activeSlots.map((name) => ({ name, squadIds: [] }));

  const state = roomData?.state || {};
  const overallPick = state.overallPick ?? 1;
  const round = state.round ?? 1;
  const pickInRound = state.pickInRound ?? 1;
  const onTheClockTeam = state.onTheClockTeam ?? activeSlots[0];
  const clockEndsAt = state.clockEndsAt ?? 0;

  // compute my index (for checks)
  const myTeamIndex = useMemo(() => teams.findIndex((t) => t.name === teamSlot), [teams, teamSlot]);

  // Ready counts
  const participants = useMemo(() => {
    const vals = Object.entries(slots).map(([slotName, v]) => ({ slotName, ...v }));
    // only active slots matter
    return vals.filter((p) => activeSlots.includes(p.slotName));
  }, [slots, activeSlots]);

  const readyCount = participants.filter((p) => p.ready).length;
  const claimedCount = participants.length;

  const everyoneReady = claimedCount === teamCount && readyCount === teamCount;

  // countdown seconds remaining
  const secondsLeft = useMemo(() => {
    if (!started || paused || !clockEndsAt) return null;
    const diff = Math.ceil((clockEndsAt - nowTick) / 1000);
    return diff;
  }, [started, paused, clockEndsAt, nowTick]);

  // filtered available players
  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return playersArray
      .filter((p) => !p.drafted)
      .filter((p) => roleFilter === "ALL" || p.role === roleFilter)
      .filter((p) => (q ? p.name.toLowerCase().includes(q) : true))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [playersArray, search, roleFilter]);

  function computeTeamCounts(team) {
    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    const squadIds = team?.squadIds || [];
    for (const id of squadIds) {
      const pl = playerById.get(String(id));
      if (!pl) continue;
      if (counts[pl.role] !== undefined) counts[pl.role] += 1;
    }
    return { counts, total: squadIds.length };
  }

  function nextPickState(teamCountLocal, roundLocal, pickInRoundLocal) {
    // true snake:
    // pickInRound goes 1..teamCount; after that round++, pickInRound resets to 1
    let nextRound = roundLocal;
    let nextPick = pickInRoundLocal + 1;
    if (nextPick > teamCountLocal) {
      nextRound = roundLocal + 1;
      nextPick = 1;
    }

    // determine onTheClockTeam for given (round,pickInRound)
    const idx =
      nextRound % 2 === 1
        ? nextPick - 1
        : teamCountLocal - nextPick; // reversed
    const nextTeam = TEAM_SLOTS.slice(0, teamCountLocal)[idx] || TEAM_SLOTS[0];

    return {
      round: nextRound,
      pickInRound: nextPick,
      onTheClockTeam: nextTeam
    };
  }

  function currentPickTeamName(teamCountLocal, roundLocal, pickInRoundLocal) {
    const idx =
      roundLocal % 2 === 1 ? pickInRoundLocal - 1 : teamCountLocal - pickInRoundLocal;
    return TEAM_SLOTS.slice(0, teamCountLocal)[idx] || TEAM_SLOTS[0];
  }

  const currentExpectedTeam = useMemo(() => {
    return currentPickTeamName(teamCount, round, pickInRound);
  }, [teamCount, round, pickInRound]);

  // Keep onTheClockTeam consistent (in case older room)
  useEffect(() => {
    if (!joined || !roomPath || !roomData) return;
    if (!started) return;
    if (currentExpectedTeam === onTheClockTeam) return;
    // host can fix silently once
    if (!isHost) return;
    update(ref(db, `${roomPath}/state`), { onTheClockTeam: currentExpectedTeam }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, roomPath, started, currentExpectedTeam, onTheClockTeam, isHost]);

  // Build initial room
  const buildInitialRoom = () => {
    const initialTeamCount = 6;
    const initialTimer = 60;

    return {
      createdAt: Date.now(),
      hostId: clientId,
      settings: {
        teamCount: initialTeamCount,
        timerSeconds: initialTimer,
        started: false,
        paused: false,
        allowAutoPick: true
      },
      slots: {},
      players: allPlayersObj,
      teams: TEAM_SLOTS.slice(0, initialTeamCount).map((name) => ({ name, squadIds: [] })),
      picks: [], // { overall, round, pickInRound, team, playerId, ts }
      state: {
        overallPick: 1,
        round: 1,
        pickInRound: 1,
        onTheClockTeam: TEAM_SLOTS[0],
        clockEndsAt: 0
      }
    };
  };

  // Join room + claim slot (transaction for locking)
  const joinRoom = async () => {
    const code = roomCode.trim();
    const dn = displayName.trim();
    if (!code) return setStatus("Enter a room code.");
    if (!dn) return setStatus("Enter your name.");
    setStatus("Joining...");

    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) {
        await set(ref(db, `rooms/${code}`), buildInitialRoom());
      }

      // claim slot safely
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;

        const teamCountLocal = room.settings?.teamCount ?? 6;
        const active = TEAM_SLOTS.slice(0, teamCountLocal);

        if (!active.includes(teamSlot)) return room; // invalid slot with current teamCount

        room.slots = room.slots || {};
        const cur = room.slots[teamSlot];

        // If slot unclaimed OR claimed by me, set it
        if (!cur || cur.claimedBy === clientId) {
          room.slots[teamSlot] = {
            claimedBy: clientId,
            name: dn,
            ready: false,
            joinedAt: Date.now()
          };
        } else {
          // slot already taken by someone else
          return room;
        }

        return room;
      });

      setJoined(true);
      setStatus(`Joined "${code}" as ${dn} (${teamSlot}).`);
    } catch (e) {
      console.error(e);
      setStatus("Join failed (slot may be taken). Try a different slot.");
    }
  };

  // Toggle ready
  const toggleReady = async () => {
    const code = roomCode.trim();
    if (!code) return;
    if (!iAmInSlot) return setStatus("You must claim this slot to ready up.");

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room?.slots?.[teamSlot]) return room;
        const cur = room.slots[teamSlot];
        if (cur.claimedBy !== clientId) return room;
        room.slots[teamSlot] = { ...cur, ready: !cur.ready };
        return room;
      });
    } catch (e) {
      console.error(e);
      setStatus("Failed to toggle ready.");
    }
  };

  // Host: set team count (only before start)
  const hostSetTeamCount = async (n) => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    const next = clamp(Number(n), 2, 12);

    if (started) return setStatus("Can’t change team count after start.");

    try {
      await update(ref(db, `rooms/${code}`), {
        "settings/teamCount": next,
        teams: TEAM_SLOTS.slice(0, next).map((name) => ({ name, squadIds: [] })),
        picks: [],
        state: {
          overallPick: 1,
          round: 1,
          pickInRound: 1,
          onTheClockTeam: TEAM_SLOTS[0],
          clockEndsAt: 0
        }
      });
      setStatus(`Team count set to ${next}.`);
    } catch (e) {
      console.error(e);
      setStatus("Failed to update team count.");
    }
  };

  // Host: set timer seconds
  const hostSetTimer = async (n) => {
    const code = roomCode.trim();
    if (!code || !isHost) return;
    const next = clamp(Number(n), 10, 300);
    try {
      await update(ref(db, `rooms/${code}`), { "settings/timerSeconds": next });
      setStatus(`Timer set to ${next}s.`);
    } catch (e) {
      console.error(e);
      setStatus("Failed to update timer.");
    }
  };

  // Host: start draft (requires slots claimed; optionally require ready)
  const hostStartDraft = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    // require all slots claimed (and ready recommended)
    if (claimedCount < teamCount) {
      return setStatus(`Need ${teamCount} people claimed before starting.`);
    }

    try {
      const now = Date.now();
      await update(ref(db, `rooms/${code}`), {
        "settings/started": true,
        "settings/paused": false,
        "state/overallPick": 1,
        "state/round": 1,
        "state/pickInRound": 1,
        "state/onTheClockTeam": TEAM_SLOTS[0],
        "state/clockEndsAt": now + (timerSeconds * 1000)
      });
      setStatus("Draft started!");
    } catch (e) {
      console.error(e);
      setStatus("Failed to start draft.");
    }
  };

  // Host: pause/resume
  const hostTogglePause = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;
        if (!room.settings?.started) return room;

        const curPaused = !!room.settings.paused;
        room.settings.paused = !curPaused;

        // if resuming, reset clockEndsAt from now
        if (curPaused === true) {
          const secs = room.settings.timerSeconds ?? 60;
          room.state = room.state || {};
          room.state.clockEndsAt = Date.now() + secs * 1000;
        }
        return room;
      });
    } catch (e) {
      console.error(e);
      setStatus("Pause/resume failed.");
    }
  };

  // Host: reset room (clears draft, keeps settings/teamCount)
  const hostResetRoom = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;
    if (!window.confirm("Reset the room? This clears all picks and rosters.")) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;
        const tc = room.settings?.teamCount ?? 6;

        // reset players drafted flags
        const p = room.players || {};
        Object.keys(p).forEach((id) => {
          p[id] = { ...p[id], drafted: false, owner: "" };
        });

        room.players = p;
        room.teams = TEAM_SLOTS.slice(0, tc).map((name) => ({ name, squadIds: [] }));
        room.picks = [];
        room.settings.started = false;
        room.settings.paused = false;
        room.state = {
          overallPick: 1,
          round: 1,
          pickInRound: 1,
          onTheClockTeam: TEAM_SLOTS[0],
          clockEndsAt: 0
        };

        // reset ready state (keep claims)
        room.slots = room.slots || {};
        Object.keys(room.slots).forEach((s) => {
          room.slots[s] = { ...room.slots[s], ready: false };
        });

        return room;
      });
      setStatus("Room reset.");
    } catch (e) {
      console.error(e);
      setStatus("Reset failed.");
    }
  };

  // Host: undo last pick
  const hostUndoPick = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;
        if (!room.settings?.started) return room;

        const picks = room.picks || [];
        if (picks.length === 0) return room;

        const last = picks[picks.length - 1];
        const pid = String(last.playerId);

        // mark undrafted
        if (room.players?.[pid]) {
          room.players[pid] = { ...room.players[pid], drafted: false, owner: "" };
        }

        // remove from team roster
        const tIdx = (room.teams || []).findIndex((t) => t.name === last.team);
        if (tIdx >= 0) {
          const squad = room.teams[tIdx].squadIds || [];
          room.teams[tIdx].squadIds = squad.filter((x) => String(x) !== String(last.playerId));
        }

        // remove last pick
        picks.pop();
        room.picks = picks;

        // move state back to that pick
        const tc = room.settings.teamCount ?? 6;
        room.state = room.state || {};
        room.state.overallPick = Math.max(1, (room.state.overallPick ?? 1) - 1);
        room.state.round = last.round;
        room.state.pickInRound = last.pickInRound;
        room.state.onTheClockTeam = last.team;

        // reset timer
        const secs = room.settings.timerSeconds ?? 60;
        room.state.clockEndsAt = Date.now() + secs * 1000;

        return room;
      });

      setStatus("Undid last pick.");
    } catch (e) {
      console.error(e);
      setStatus("Undo failed.");
    }
  };

  // Pick validation helper (role + squad limits)
  function canDraft(team, player) {
    if (!team || !player) return { ok: false, reason: "Missing team/player" };
    const squadIds = team.squadIds || [];
    if (squadIds.length >= MAX_SQUAD) return { ok: false, reason: "Squad full" };

    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    for (const id of squadIds) {
      const pl = playersObj[String(id)];
      if (!pl) continue;
      if (counts[pl.role] !== undefined) counts[pl.role] += 1;
    }
    if ((counts[player.role] ?? 0) >= (ROLE_LIMITS[player.role] ?? 0)) {
      return { ok: false, reason: `Max ${ROLE_LIMITS[player.role]} ${player.role}` };
    }
    return { ok: true };
  }

  // Auto-pick strategy: role balance then alphabetical
  function chooseAutoPick(team, available) {
    if (!team) return available[0];
    const squadIds = team.squadIds || [];

    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    for (const id of squadIds) {
      const pl = playersObj[String(id)];
      if (!pl) continue;
      if (counts[pl.role] !== undefined) counts[pl.role] += 1;
    }

    // priority: fill missing WK first, then role deficits
    const needOrder = ["WK", "ALLROUND", "BAT", "BOWL"].slice();
    // sort by "how far from limit" descending
    needOrder.sort((a, b) => {
      const da = (ROLE_LIMITS[a] ?? 0) - (counts[a] ?? 0);
      const db = (ROLE_LIMITS[b] ?? 0) - (counts[b] ?? 0);
      return db - da;
    });

    for (const role of needOrder) {
      const candidate = available.find((p) => p.role === role);
      if (candidate) return candidate;
    }
    return available[0];
  }

  // Draft action (transaction)
  const draftPlayer = async (playerId) => {
    const code = roomCode.trim();
    if (!code) return;
    if (!started || paused) return setStatus("Draft not running.");
    if (!iAmInSlot) return setStatus("You must claim this slot to draft.");

    // must be your team on clock
    if (teamSlot !== onTheClockTeam) return setStatus(`Waiting for ${onTheClockTeam}.`);

    setStatus("Drafting...");
    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;
        if (!room.settings?.started || room.settings?.paused) return room;

        const tc = room.settings.teamCount ?? 6;
        const r = room.state?.round ?? 1;
        const pir = room.state?.pickInRound ?? 1;
        const expectedTeam = currentPickTeamName(tc, r, pir);
        const onClock = room.state?.onTheClockTeam ?? expectedTeam;

        if (onClock !== teamSlot) return room;

        const pid = String(playerId);
        const player = room.players?.[pid];
        if (!player || player.drafted) return room;

        // team lookup
        const tIdx = (room.teams || []).findIndex((t) => t.name === teamSlot);
        if (tIdx < 0) return room;
        const team = room.teams[tIdx];

        // enforce limits
        const squadIds = team.squadIds || [];
        if (squadIds.length >= MAX_SQUAD) return room;

        const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
        for (const id of squadIds) {
          const pl = room.players?.[String(id)];
          if (!pl) continue;
          if (roleCounts[pl.role] !== undefined) roleCounts[pl.role] += 1;
        }
        const role = player.role;
        if ((roleCounts[role] ?? 0) >= (ROLE_LIMITS[role] ?? 0)) return room;

        // apply pick
        room.players[pid] = { ...player, drafted: true, owner: teamSlot };
        room.teams[tIdx] = { ...team, squadIds: [...squadIds, player.id] };

        // append to picks
        room.picks = room.picks || [];
        room.picks.push({
          overall: room.state?.overallPick ?? 1,
          round: r,
          pickInRound: pir,
          team: teamSlot,
          playerId: player.id,
          ts: Date.now()
        });

        // advance state
        const next = nextPickState(tc, r, pir);
        room.state = room.state || {};
        room.state.overallPick = (room.state.overallPick ?? 1) + 1;
        room.state.round = next.round;
        room.state.pickInRound = next.pickInRound;
        room.state.onTheClockTeam = next.onTheClockTeam;

        // reset timer
        const secs = room.settings.timerSeconds ?? 60;
        room.state.clockEndsAt = Date.now() + secs * 1000;

        return room;
      });

      setStatus("Pick submitted.");
    } catch (e) {
      console.error(e);
      setStatus("Draft failed. Check console.");
    }
  };

  // Auto-pick (host triggers when timer hits 0)
  const autopickLockRef = useRef(false);

  useEffect(() => {
    if (!joined || !roomPath || !roomData) return;
    if (!isHost) return;
    if (!started || paused || !allowAutoPick) return;
    if (secondsLeft === null) return;
    if (secondsLeft > 0) return;

    if (autopickLockRef.current) return;
    autopickLockRef.current = true;

    const doAuto = async () => {
      try {
        await runTransaction(ref(db, roomPath), (room) => {
          if (!room) return room;
          if (!room.settings?.started || room.settings?.paused) return room;

          const tc = room.settings.teamCount ?? 6;
          const r = room.state?.round ?? 1;
          const pir = room.state?.pickInRound ?? 1;
          const teamName = currentPickTeamName(tc, r, pir);

          // choose an available player
          const available = Object.values(room.players || {})
            .filter((p) => !p.drafted)
            .sort((a, b) => a.name.localeCompare(b.name));

          if (available.length === 0) return room;

          const tIdx = (room.teams || []).findIndex((t) => t.name === teamName);
          if (tIdx < 0) return room;

          const team = room.teams[tIdx];

          // pick best valid based on role limits
          let chosen = null;
          for (let i = 0; i < available.length; i++) {
            const cand = available[i];

            // validate limits
            const squadIds = team.squadIds || [];
            if (squadIds.length >= MAX_SQUAD) continue;

            const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
            for (const id of squadIds) {
              const pl = room.players?.[String(id)];
              if (!pl) continue;
              if (roleCounts[pl.role] !== undefined) roleCounts[pl.role] += 1;
            }
            if ((roleCounts[cand.role] ?? 0) >= (ROLE_LIMITS[cand.role] ?? 0)) continue;

            // role-balance prefer (simple)
            chosen = cand;
            break;
          }
          if (!chosen) {
            // if no valid due to role limits, just do nothing (rare)
            const secs = room.settings.timerSeconds ?? 60;
            room.state.clockEndsAt = Date.now() + secs * 1000;
            return room;
          }

          const pid = String(chosen.id);
          room.players[pid] = { ...chosen, drafted: true, owner: teamName };
          room.teams[tIdx] = { ...team, squadIds: [...(team.squadIds || []), chosen.id] };

          room.picks = room.picks || [];
          room.picks.push({
            overall: room.state?.overallPick ?? 1,
            round: r,
            pickInRound: pir,
            team: teamName,
            playerId: chosen.id,
            ts: Date.now(),
            auto: true
          });

          const next = nextPickState(tc, r, pir);
          room.state.overallPick = (room.state.overallPick ?? 1) + 1;
          room.state.round = next.round;
          room.state.pickInRound = next.pickInRound;
          room.state.onTheClockTeam = next.onTheClockTeam;

          const secs = room.settings.timerSeconds ?? 60;
          room.state.clockEndsAt = Date.now() + secs * 1000;

          return room;
        });
      } catch (e) {
        console.error(e);
      } finally {
        setTimeout(() => {
          autopickLockRef.current = false;
        }, 1500);
      }
    };

    doAuto();
  }, [joined, roomPath, roomData, isHost, started, paused, allowAutoPick, secondsLeft]);

  // Draft board helpers
  const picks = roomData?.picks || [];
  const pickLookup = useMemo(() => {
    const m = new Map();
    for (const p of picks) {
      m.set(`${p.round}_${p.team}`, p);
    }
    return m;
  }, [picks]);

  const roundsTotal = MAX_SQUAD; // 15 rounds

  // ---------------- JOIN SCREEN ----------------
  if (!joined) {
    return (
      <div className="App">
        <header>
          <h1>⚡ Fantasy IPL Draft Room</h1>
          <p>Enter a room code. First person to create it becomes Host.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 780, margin: "0 auto" }}>
            <h2>Join / Create</h2>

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
              Choose Team Slot
            </label>
            <select
              className="search-box"
              value={teamSlot}
              onChange={(e) => setTeamSlot(e.target.value)}
            >
              {TEAM_SLOTS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <button style={{ marginTop: 12 }} onClick={joinRoom}>
              Join Room
            </button>

            {status ? <p style={{ marginTop: 10 }}>{status}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  // ---------------- DRAFT ROOM ----------------
  return (
    <div className="App">
      <header>
        <h1>⚡ Fantasy IPL Draft Room</h1>

        <div style={{ marginTop: 6 }}>
          Room: <b>{roomCode.trim()}</b> • You: <b>{displayName || "?"}</b> • Slot:{" "}
          <b>{teamSlot}</b> {iAmInSlot ? "✅" : "❌ (slot not claimed by you)"}
        </div>

        <div style={{ marginTop: 6 }}>
          Status:{" "}
          <b style={{ color: started ? "#2ecc71" : "#e74c3c" }}>
            {started ? (paused ? "PAUSED" : "LIVE") : "NOT STARTED"}
          </b>
          {" • "}
          On the clock: <b>{currentExpectedTeam}</b>
          {" • "}
          Round <b>{round}</b> Pick <b>{pickInRound}</b> (Overall <b>{overallPick}</b>)
          {" • "}
          Timer:{" "}
          <b>
            {started
              ? paused
                ? "Paused"
                : secondsLeft === null
                ? "-"
                : secondsLeft <= 0
                ? "0"
                : secondsLeft
              : "-"}
          </b>
        </div>

        <div style={{ marginTop: 8 }}>
          <b>Slots:</b>{" "}
          {activeSlots.map((s) => {
            const info = slots[s];
            const label = info ? `${info.name}${info.ready ? " ✅" : ""}` : "Open";
            return (
              <span key={s} style={{ marginRight: 10 }}>
                {s}: <b>{label}</b>
              </span>
            );
          })}
        </div>

        <div style={{ marginTop: 10, display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button onClick={toggleReady} disabled={!iAmInSlot}>
            {mySlotInfo?.ready ? "Unready" : "Ready Up"}
          </button>
          <span style={{ opacity: 0.85 }}>
            Ready: <b>{readyCount}</b> / <b>{teamCount}</b>
            {everyoneReady ? " ✅" : ""}
          </span>
        </div>

        {isHost && (
          <div style={{ marginTop: 14, padding: 10, background: "#fff", borderRadius: 10 }}>
            <h3 style={{ margin: "4px 0 10px" }}>Host Controls</h3>

            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <label>
                Teams:
                <select
                  value={hostTeamCountInput}
                  onChange={(e) => setHostTeamCountInput(Number(e.target.value))}
                  style={{ marginLeft: 6 }}
                  disabled={started}
                >
                  {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
                <button
                  style={{ marginLeft: 8 }}
                  disabled={started}
                  onClick={() => hostSetTeamCount(hostTeamCountInput)}
                >
                  Apply
                </button>
              </label>

              <label>
                Timer (s):
                <input
                  type="number"
                  value={hostTimerInput}
                  onChange={(e) => setHostTimerInput(Number(e.target.value))}
                  style={{ marginLeft: 6, width: 90 }}
                />
                <button style={{ marginLeft: 8 }} onClick={() => hostSetTimer(hostTimerInput)}>
                  Apply
                </button>
              </label>

              <button onClick={hostStartDraft} disabled={started || claimedCount < teamCount}>
                Start Draft
              </button>

              <button onClick={hostTogglePause} disabled={!started}>
                {paused ? "Resume" : "Pause"}
              </button>

              <button onClick={hostUndoPick} disabled={!started || picks.length === 0}>
                Undo Last Pick
              </button>

              <button onClick={hostResetRoom}>
                Reset Room
              </button>
            </div>

            <div style={{ marginTop: 8, opacity: 0.85 }}>
              Tip: You can start when at least <b>{teamCount}</b> slots are claimed. (Ready system is
              optional but recommended.)
            </div>
          </div>
        )}
      </header>

      <div className="container">
        {/* LEFT: Available Players */}
        <div className="player-list">
          <h2>Available Players ({filteredPlayers.length})</h2>

          <input
            type="text"
            className="search-box"
            placeholder="Search player..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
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

          {filteredPlayers.map((p) => {
            const isMyTurn = started && !paused && teamSlot === currentExpectedTeam && iAmInSlot;
            return (
              <div key={p.id} className="player-card">
                <span>
                  {p.name}{" "}
                  <span className={`role-badge ${p.role}`}>{p.role}</span>
                </span>
                <button
                  disabled={!isMyTurn}
                  onClick={() => draftPlayer(p.id)}
                  style={!isMyTurn ? { opacity: 0.6, cursor: "not-allowed" } : null}
                >
                  Draft
                </button>
              </div>
            );
          })}
        </div>

        {/* RIGHT: Teams + Draft Board */}
        <div className="teams">
          {/* Draft Board */}
          <div className="team-card" style={{ marginBottom: 14 }}>
            <h3>Draft Board</h3>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 700 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #ddd" }}>
                      Round
                    </th>
                    {activeSlots.map((t) => (
                      <th
                        key={t}
                        style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #ddd" }}
                      >
                        {t}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: roundsTotal }, (_, rIdx) => rIdx + 1).map((rNum) => (
                    <tr key={rNum}>
                      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>
                        <b>{rNum}</b>
                      </td>
                      {activeSlots.map((t) => {
                        const pick = pickLookup.get(`${rNum}_${t}`);
                        let label = "-";
                        if (pick) {
                          const pl = playersObj[String(pick.playerId)];
                          label = pl ? pl.name : `#${pick.playerId}`;
                          if (pick.auto) label += " (AUTO)";
                        }
                        return (
                          <td key={`${rNum}_${t}`} style={{ padding: 8, borderBottom: "1px solid #eee" }}>
                            {label}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Team rosters */}
          {teams.map((team) => {
            const { counts, total } = computeTeamCounts(team);
            const isOnClock = team.name === currentExpectedTeam;
            return (
              <div
                key={team.name}
                className={`team-card ${isOnClock ? "current-turn" : ""}`}
              >
                <h3>
                  {team.name} ({total}/{MAX_SQUAD}) {isOnClock ? "⏱" : ""}
                </h3>
                <p>
                  BAT: {counts.BAT}/{ROLE_LIMITS.BAT} | BOWL: {counts.BOWL}/{ROLE_LIMITS.BOWL} |{" "}
                  ALLROUND: {counts.ALLROUND}/{ROLE_LIMITS.ALLROUND} | WK: {counts.WK}/{ROLE_LIMITS.WK}
                </p>

                {(team.squadIds || []).map((id) => {
                  const pl = playerById.get(String(id)) || playersObj[String(id)];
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

      {status ? <div style={{ padding: 12, opacity: 0.9 }}>{status}</div> : null}
    </div>
  );
}

export default App;