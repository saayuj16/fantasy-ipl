// src/App.js
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./fantasy-ipl.css";
import { players as allPlayers } from "./players";
import { db } from "./firebase";
import { ref, onValue, get, set, update, runTransaction } from "firebase/database";

const ROLE_LIMITS = { BAT: 5, BOWL: 5, ALLROUND: 3, WK: 2 };
const MAX_SQUAD = 15;

const TEAM_SLOTS = [
  "Team 1",
  "Team 2",
  "Team 3",
  "Team 4",
  "Team 5",
  "Team 6",
  "Team 7",
  "Team 8",
  "Team 9",
  "Team 10",
  "Team 11",
  "Team 12"
];

const ROLE_OPTIONS = ["ALL", "BAT", "BOWL", "ALLROUND", "WK"];

// Stable fallback so hook deps don't change every render (fixes CI lint deps issues)
const EMPTY_PICKS = [];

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

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Uses a stored order array (slotIds) and does snake per round
function currentPickTeamName(order, round, pickInRound) {
  const teamCount = order.length;
  const idx = round % 2 === 1 ? pickInRound - 1 : teamCount - pickInRound;
  return order[idx] || order[0];
}

function nextPickState(order, round, pickInRound) {
  const teamCount = order.length;
  let nextRound = round;
  let nextPick = pickInRound + 1;
  if (nextPick > teamCount) {
    nextRound = round + 1;
    nextPick = 1;
  }
  const nextTeam = currentPickTeamName(order, nextRound, nextPick);
  return { round: nextRound, pickInRound: nextPick, onTheClockTeam: nextTeam };
}

function getOrderForTeamCount(order, teamCount) {
  const fallback = TEAM_SLOTS.slice(0, teamCount);
  if (!Array.isArray(order) || order.length !== teamCount) return fallback;

  const allowed = new Set(fallback);
  const filtered = order.filter((x) => allowed.has(x));
  if (filtered.length !== teamCount) return fallback;

  const uniq = new Set(filtered);
  if (uniq.size !== teamCount) return fallback;

  return filtered;
}

function isMobileNow() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(max-width: 900px)").matches;
}

export default function App() {
  const clientId = useMemo(() => makeClientId(), []);

  // join UI
  const [roomCode, setRoomCode] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [teamSlot, setTeamSlot] = useState(TEAM_SLOTS[0]);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState("");

  // room data (live after join)
  const [roomData, setRoomData] = useState(null);

  // pre-join preview of room (slot availability)
  const [previewRoom, setPreviewRoom] = useState(null);

  // filters
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [needOnly, setNeedOnly] = useState(false);
  const [sortMode, setSortMode] = useState("AZ"); // AZ | ROLE | NEED

  // host inputs
  const [hostTeamCountInput, setHostTeamCountInput] = useState(6);
  const [hostTimerInput, setHostTimerInput] = useState(60);

  // timer tick
  const [nowTick, setNowTick] = useState(Date.now());

  // collapsible teams + history
  const [collapsedTeams, setCollapsedTeams] = useState(() => (isMobileNow() ? {} : {}));
  const [historyOpen, setHistoryOpen] = useState(() => !isMobileNow());

  const roomPath = useMemo(() => {
    const code = roomCode.trim();
    return code ? `rooms/${code}` : null;
  }, [roomCode]);

  const roomRef = useMemo(() => (roomPath ? ref(db, roomPath) : null), [roomPath]);

  // subscribe to room (after join)
  useEffect(() => {
    if (!joined || !roomRef) return;
    const unsub = onValue(roomRef, (snap) => setRoomData(snap.val() || null));
    return () => unsub();
  }, [joined, roomRef]);

  // preview subscribe (before join) to show slot availability
  useEffect(() => {
    const code = roomCode.trim();
    if (!code) {
      setPreviewRoom(null);
      return;
    }
    const r = ref(db, `rooms/${code}`);
    const unsub = onValue(r, (snap) => setPreviewRoom(snap.val() || null));
    return () => unsub();
  }, [roomCode]);

  // tick for countdown UI
  useEffect(() => {
    if (!joined) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [joined]);

  // local player template object for initial room
  const initialPlayersObj = useMemo(() => {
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

  // ---- derived room settings/state ----
  const teamCount = roomData?.settings?.teamCount ?? 6;
  const timerSeconds = roomData?.settings?.timerSeconds ?? 60;
  const started = !!roomData?.settings?.started;
  const paused = !!roomData?.settings?.paused;
  const allowAutoPick = roomData?.settings?.allowAutoPick ?? true;

  const activeSlots = useMemo(() => TEAM_SLOTS.slice(0, teamCount), [teamCount]);

  // Draft order stored as slotIds (not labels)
  const draftOrder = useMemo(() => {
    const raw = roomData?.settings?.draftOrder;
    return getOrderForTeamCount(raw, teamCount);
  }, [roomData?.settings?.draftOrder, teamCount]);

  const isHost = roomData?.hostId === clientId;

  // slot label: if claimed, use that person's chosen displayName as the "team name"
  const slotLabel = (slotId) => {
    const n = roomData?.slots?.[slotId]?.name;
    const cleaned = typeof n === "string" ? n.trim() : "";
    return cleaned ? cleaned : slotId;
  };

  // PREVIEW helpers for join screen
  const previewTeamCount = previewRoom?.settings?.teamCount ?? 6;
  const previewActiveSlots = useMemo(
    () => TEAM_SLOTS.slice(0, previewTeamCount),
    [previewTeamCount]
  );
  const previewSlots = previewRoom?.slots || {};
  const previewSlotStatus = (slotId) => previewSlots?.[slotId] || null;
  const previewSlotLabel = (slotId) => {
    const n = previewSlots?.[slotId]?.name;
    const cleaned = typeof n === "string" ? n.trim() : "";
    return cleaned ? cleaned : slotId;
  };

  // auto-select first open slot when room code changes / preview loads (only if user hasn't picked yet)
  useEffect(() => {
    if (joined) return;
    const code = roomCode.trim();
    if (!code) return;
    // if selected slot isn't even active, pick first open
    const active = previewActiveSlots;
    if (!active.includes(teamSlot)) {
      const firstOpen = active.find((s) => !previewSlotStatus(s));
      setTeamSlot(firstOpen || active[0]);
      return;
    }
    // if current selection is taken, auto move to first open
    const cur = previewSlotStatus(teamSlot);
    if (cur && cur.claimedBy && cur.claimedBy !== clientId) {
      const firstOpen = active.find((s) => !previewSlotStatus(s));
      if (firstOpen) setTeamSlot(firstOpen);
    }
  }, [joined, roomCode, previewRoom, previewTeamCount, teamSlot, clientId, previewActiveSlots]);

  // slots + participants
  const participants = useMemo(() => {
    const s = roomData?.slots;
    if (!s) return [];
    const list = Object.entries(s).map(([slotName, v]) => ({ slotName, ...v }));
    return list.filter((p) => activeSlots.includes(p.slotName));
  }, [roomData?.slots, activeSlots]);

  const claimedCount = participants.length;
  const readyCount = participants.filter((p) => p.ready).length;

  const slotInfo = useMemo(() => {
    const s = roomData?.slots;
    return s ? s[teamSlot] : undefined;
  }, [roomData?.slots, teamSlot]);

  const iAmInSlot = slotInfo?.claimedBy === clientId;

  // players
  const playersArray = useMemo(() => {
    const p = roomData?.players;
    return p ? Object.values(p) : [];
  }, [roomData?.players]);

  const playersObj = roomData?.players || {};

  const playerById = useMemo(() => {
    const m = new Map();
    for (const p of playersArray) m.set(String(p.id), p);
    return m;
  }, [playersArray]);

  // teams
  const teams = roomData?.teams || activeSlots.map((name) => ({ name, squadIds: [] }));

  // picks (stable fallback)
  const picks = roomData?.picks ?? EMPTY_PICKS;

  const pickLookup = useMemo(() => {
    const m = new Map();
    for (const p of picks) m.set(`${p.round}_${p.team}`, p);
    return m;
  }, [picks]);

  // state
  const overallPick = roomData?.state?.overallPick ?? 1;
  const round = roomData?.state?.round ?? 1;
  const pickInRound = roomData?.state?.pickInRound ?? 1;
  const onTheClockTeam = roomData?.state?.onTheClockTeam ?? draftOrder[0];
  const clockEndsAt = roomData?.state?.clockEndsAt ?? 0;

  const expectedTeam = useMemo(
    () => currentPickTeamName(draftOrder, round, pickInRound),
    [draftOrder, round, pickInRound]
  );

  // keep onTheClockTeam consistent (host-only correction)
  useEffect(() => {
    if (!joined || !roomPath || !started) return;
    if (!isHost) return;
    if (onTheClockTeam === expectedTeam) return;
    update(ref(db, `${roomPath}/state`), { onTheClockTeam: expectedTeam }).catch(() => {});
  }, [joined, roomPath, started, isHost, onTheClockTeam, expectedTeam]);

  const secondsLeft = useMemo(() => {
    if (!started || paused || !clockEndsAt) return null;
    return Math.ceil((clockEndsAt - nowTick) / 1000);
  }, [started, paused, clockEndsAt, nowTick]);

  // My team quick view + needs
  const myTeam = useMemo(() => teams.find((t) => t.name === teamSlot) || null, [teams, teamSlot]);

  const myCounts = useMemo(() => {
    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    const ids = myTeam?.squadIds || [];
    for (const id of ids) {
      const p = playerById.get(String(id)) || playersObj[String(id)];
      if (!p) continue;
      if (counts[p.role] !== undefined) counts[p.role] += 1;
    }
    return counts;
  }, [myTeam, playerById, playersObj]);

  const myDeficits = useMemo(() => {
    return {
      BAT: (ROLE_LIMITS.BAT ?? 0) - (myCounts.BAT ?? 0),
      BOWL: (ROLE_LIMITS.BOWL ?? 0) - (myCounts.BOWL ?? 0),
      ALLROUND: (ROLE_LIMITS.ALLROUND ?? 0) - (myCounts.ALLROUND ?? 0),
      WK: (ROLE_LIMITS.WK ?? 0) - (myCounts.WK ?? 0)
    };
  }, [myCounts]);

  const neededRolesSorted = useMemo(() => {
    return Object.keys(myDeficits)
      .map((role) => ({ role, deficit: myDeficits[role] }))
      .filter((x) => x.deficit > 0)
      .sort((a, b) => b.deficit - a.deficit);
  }, [myDeficits]);

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = playersArray
      .filter((p) => !p.drafted)
      .filter((p) => roleFilter === "ALL" || p.role === roleFilter)
      .filter((p) => (q ? p.name.toLowerCase().includes(q) : true));

    if (needOnly && iAmInSlot) {
      // Only show roles you still need (based on limits)
      list = list.filter((p) => (myDeficits[p.role] ?? 0) > 0);
    }

    const cmpAZ = (a, b) => a.name.localeCompare(b.name);
    const cmpRole = (a, b) => (a.role === b.role ? cmpAZ(a, b) : a.role.localeCompare(b.role));
    const cmpNeed = (a, b) => {
      const da = myDeficits[a.role] ?? 0;
      const dbb = myDeficits[b.role] ?? 0;
      if (da === dbb) return cmpAZ(a, b);
      return dbb - da; // higher deficit first
    };

    if (sortMode === "ROLE") list = list.sort(cmpRole);
    else if (sortMode === "NEED") list = list.sort(cmpNeed);
    else list = list.sort(cmpAZ);

    return list;
  }, [playersArray, search, roleFilter, needOnly, sortMode, iAmInSlot, myDeficits]);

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

  // Draft History (most recent first)
  const history = useMemo(() => {
    const arr = [...(picks || [])];
    arr.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    return arr.slice(0, 20);
  }, [picks]);

  // ----- room creation -----
  function buildInitialRoom() {
    const initialTeamCount = 6;
    const initialTimer = 60;
    const initialOrder = TEAM_SLOTS.slice(0, initialTeamCount); // unshuffled until start
    return {
      createdAt: Date.now(),
      hostId: clientId,
      settings: {
        teamCount: initialTeamCount,
        timerSeconds: initialTimer,
        started: false,
        paused: false,
        allowAutoPick: true,
        draftOrder: initialOrder
      },
      slots: {},
      players: initialPlayersObj,
      teams: TEAM_SLOTS.slice(0, initialTeamCount).map((name) => ({ name, squadIds: [] })),
      picks: [],
      state: {
        overallPick: 1,
        round: 1,
        pickInRound: 1,
        onTheClockTeam: initialOrder[0],
        clockEndsAt: 0
      }
    };
  }

  // ----- actions -----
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

      // claim slot via transaction
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;
        const tc = room.settings?.teamCount ?? 6;
        const active = TEAM_SLOTS.slice(0, tc);
        if (!active.includes(teamSlot)) return room;

        room.slots = room.slots || {};
        const cur = room.slots[teamSlot];

        if (!cur || cur.claimedBy === clientId) {
          room.slots[teamSlot] = {
            claimedBy: clientId,
            name: dn,
            ready: false,
            joinedAt: Date.now()
          };
          return room;
        }

        // slot taken
        return room;
      });

      setJoined(true);
      setStatus(`Joined "${code}" as ${dn} (${teamSlot}).`);
    } catch (e) {
      console.error(e);
      setStatus("Join failed (slot may be taken). Try another slot.");
    }
  };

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

  const hostSetTeamCount = async (n) => {
    const code = roomCode.trim();
    if (!code || !isHost) return;
    if (started) return setStatus("Can’t change team count after start.");

    const next = clamp(Number(n), 2, 12);
    const nextOrder = TEAM_SLOTS.slice(0, next);

    try {
      await update(ref(db, `rooms/${code}`), {
        "settings/teamCount": next,
        "settings/draftOrder": nextOrder,
        teams: TEAM_SLOTS.slice(0, next).map((name) => ({ name, squadIds: [] })),
        picks: [],
        state: {
          overallPick: 1,
          round: 1,
          pickInRound: 1,
          onTheClockTeam: nextOrder[0],
          clockEndsAt: 0
        }
      });
      setStatus(`Team count set to ${next}.`);
    } catch (e) {
      console.error(e);
      setStatus("Failed to update team count.");
    }
  };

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

  const hostReshuffleOrder = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;
    if (started) return setStatus("Can’t reshuffle after start.");

    try {
      const shuffled = shuffleArray(TEAM_SLOTS.slice(0, teamCount));
      await update(ref(db, `rooms/${code}`), {
        "settings/draftOrder": shuffled,
        "state/onTheClockTeam": shuffled[0],
        "state/round": 1,
        "state/pickInRound": 1,
        "state/overallPick": 1,
        "state/clockEndsAt": 0
      });
      setStatus("Draft order reshuffled.");
    } catch (e) {
      console.error(e);
      setStatus("Failed to reshuffle order.");
    }
  };

  const hostStartDraft = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    if (claimedCount < teamCount) {
      return setStatus(`Need ${teamCount} claimed slots before starting.`);
    }

    try {
      const now = Date.now();
      const shuffled = shuffleArray(TEAM_SLOTS.slice(0, teamCount));

      await update(ref(db, `rooms/${code}`), {
        "settings/started": true,
        "settings/paused": false,
        "settings/draftOrder": shuffled,
        "state/overallPick": 1,
        "state/round": 1,
        "state/pickInRound": 1,
        "state/onTheClockTeam": shuffled[0],
        "state/clockEndsAt": now + timerSeconds * 1000
      });
      setStatus("Draft started!");
    } catch (e) {
      console.error(e);
      setStatus("Failed to start draft.");
    }
  };

  const hostTogglePause = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room?.settings?.started) return room;
        const curPaused = !!room.settings.paused;
        room.settings.paused = !curPaused;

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

  const hostResetRoom = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;
    if (!window.confirm("Reset the room? This clears all picks and rosters.")) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;

        const tc = room.settings?.teamCount ?? 6;
        const order = getOrderForTeamCount(room.settings?.draftOrder, tc);

        // reset players
        const p = room.players || {};
        Object.keys(p).forEach((id) => {
          p[id] = { ...p[id], drafted: false, owner: "" };
        });
        room.players = p;

        // reset teams/picks/state
        room.teams = TEAM_SLOTS.slice(0, tc).map((name) => ({ name, squadIds: [] }));
        room.picks = [];
        room.settings.started = false;
        room.settings.paused = false;
        room.settings.draftOrder = order;
        room.state = {
          overallPick: 1,
          round: 1,
          pickInRound: 1,
          onTheClockTeam: order[0],
          clockEndsAt: 0
        };

        // keep claims but reset ready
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

  const hostUndoPick = async () => {
    const code = roomCode.trim();
    if (!code || !isHost) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room?.settings?.started) return room;

        const pk = room.picks || [];
        if (pk.length === 0) return room;

        const last = pk[pk.length - 1];
        const pid = String(last.playerId);

        // undraft player
        if (room.players?.[pid]) {
          room.players[pid] = { ...room.players[pid], drafted: false, owner: "" };
        }

        // remove from team squadIds
        const tIdx = (room.teams || []).findIndex((t) => t.name === last.team);
        if (tIdx >= 0) {
          const squad = room.teams[tIdx].squadIds || [];
          room.teams[tIdx].squadIds = squad.filter((x) => String(x) !== String(last.playerId));
        }

        pk.pop();
        room.picks = pk;

        // rewind state
        const secs = room.settings.timerSeconds ?? 60;
        room.state = room.state || {};
        room.state.overallPick = Math.max(1, (room.state.overallPick ?? 1) - 1);
        room.state.round = last.round;
        room.state.pickInRound = last.pickInRound;
        room.state.onTheClockTeam = last.team;
        room.state.clockEndsAt = Date.now() + secs * 1000;

        return room;
      });

      setStatus("Undid last pick.");
    } catch (e) {
      console.error(e);
      setStatus("Undo failed.");
    }
  };

  const draftPlayer = async (playerId) => {
    const code = roomCode.trim();
    if (!code) return;
    if (!started || paused) return setStatus("Draft not running.");
    if (!iAmInSlot) return setStatus("You must claim this slot to draft.");
    if (teamSlot !== expectedTeam) return setStatus(`Waiting for ${slotLabel(expectedTeam)}.`);

    setStatus("Drafting...");
    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room?.settings?.started || room.settings?.paused) return room;

        const tc = room.settings.teamCount ?? 6;
        const order = getOrderForTeamCount(room.settings?.draftOrder, tc);

        const r = room.state?.round ?? 1;
        const pir = room.state?.pickInRound ?? 1;
        const expected = currentPickTeamName(order, r, pir);

        if (expected !== teamSlot) return room;

        const pid = String(playerId);
        const pl = room.players?.[pid];
        if (!pl || pl.drafted) return room;

        const tIdx = (room.teams || []).findIndex((t) => t.name === teamSlot);
        if (tIdx < 0) return room;

        const team = room.teams[tIdx];
        const squadIds = team.squadIds || [];
        if (squadIds.length >= MAX_SQUAD) return room;

        // role counts
        const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
        for (const id of squadIds) {
          const p2 = room.players?.[String(id)];
          if (!p2) continue;
          if (roleCounts[p2.role] !== undefined) roleCounts[p2.role] += 1;
        }
        if ((roleCounts[pl.role] ?? 0) >= (ROLE_LIMITS[pl.role] ?? 0)) return room;

        // draft
        room.players[pid] = { ...pl, drafted: true, owner: teamSlot };
        room.teams[tIdx] = { ...team, squadIds: [...squadIds, pl.id] };

        room.picks = room.picks || [];
        room.picks.push({
          overall: room.state?.overallPick ?? 1,
          round: r,
          pickInRound: pir,
          team: teamSlot, // slotId
          playerId: pl.id,
          ts: Date.now()
        });

        const next = nextPickState(order, r, pir);
        room.state = room.state || {};
        room.state.overallPick = (room.state.overallPick ?? 1) + 1;
        room.state.round = next.round;
        room.state.pickInRound = next.pickInRound;
        room.state.onTheClockTeam = next.onTheClockTeam;

        const secs = room.settings.timerSeconds ?? 60;
        room.state.clockEndsAt = Date.now() + secs * 1000;

        return room;
      });

      setStatus("Pick submitted.");
    } catch (e) {
      console.error(e);
      setStatus("Draft failed.");
    }
  };

  // host-triggered autopick when timer hits 0 (balance-first)
  const autopickLockRef = useRef(false);

  useEffect(() => {
    if (!joined || !roomPath || !roomData) return;
    if (!isHost) return;
    if (!started || paused || !allowAutoPick) return;
    if (secondsLeft === null || secondsLeft > 0) return;

    if (autopickLockRef.current) return;
    autopickLockRef.current = true;

    const doAuto = async () => {
      try {
        await runTransaction(ref(db, roomPath), (room) => {
          if (!room?.settings?.started || room.settings?.paused) return room;

          const tc = room.settings.teamCount ?? 6;
          const order = getOrderForTeamCount(room.settings?.draftOrder, tc);

          const r = room.state?.round ?? 1;
          const pir = room.state?.pickInRound ?? 1;
          const teamName = currentPickTeamName(order, r, pir);

          const tIdx = (room.teams || []).findIndex((t) => t.name === teamName);
          if (tIdx < 0) return room;

          const team = room.teams[tIdx];
          const squadIds = team.squadIds || [];
          if (squadIds.length >= MAX_SQUAD) {
            const secs = room.settings.timerSeconds ?? 60;
            room.state.clockEndsAt = Date.now() + secs * 1000;
            return room;
          }

          // current role counts
          const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
          for (const id of squadIds) {
            const p2 = room.players?.[String(id)];
            if (!p2) continue;
            if (roleCounts[p2.role] !== undefined) roleCounts[p2.role] += 1;
          }

          // deficits vs limits
          const deficits = {
            BAT: (ROLE_LIMITS.BAT ?? 0) - (roleCounts.BAT ?? 0),
            BOWL: (ROLE_LIMITS.BOWL ?? 0) - (roleCounts.BOWL ?? 0),
            ALLROUND: (ROLE_LIMITS.ALLROUND ?? 0) - (roleCounts.ALLROUND ?? 0),
            WK: (ROLE_LIMITS.WK ?? 0) - (roleCounts.WK ?? 0)
          };

          const available = Object.values(room.players || {}).filter((p) => !p.drafted);
          if (available.length === 0) return room;

          const rolePriority = Object.keys(deficits)
            .map((role) => ({ role, deficit: deficits[role] }))
            .filter((x) => x.deficit > 0)
            .sort((a, b) => b.deficit - a.deficit);

          let chosen = null;

          // 1) Pick from most-needed role first (alphabetical within role; add rank later if you want)
          for (const rp of rolePriority) {
            const role = rp.role;
            const candidates = available
              .filter((p) => p.role === role)
              .sort((a, b) => a.name.localeCompare(b.name));
            if (candidates.length > 0) {
              chosen = candidates[0];
              break;
            }
          }

          // 2) Fallback: any valid player that doesn't break role limits
          if (!chosen) {
            const anyValid = available
              .filter((p) => (roleCounts[p.role] ?? 0) < (ROLE_LIMITS[p.role] ?? 0))
              .sort((a, b) => a.name.localeCompare(b.name));
            if (anyValid.length > 0) chosen = anyValid[0];
          }

          const secs = room.settings.timerSeconds ?? 60;

          if (!chosen) {
            room.state.clockEndsAt = Date.now() + secs * 1000;
            return room;
          }

          const pid = String(chosen.id);
          room.players[pid] = { ...chosen, drafted: true, owner: teamName };
          room.teams[tIdx] = { ...team, squadIds: [...squadIds, chosen.id] };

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

          const next = nextPickState(order, r, pir);
          room.state = room.state || {};
          room.state.overallPick = (room.state.overallPick ?? 1) + 1;
          room.state.round = next.round;
          room.state.pickInRound = next.pickInRound;
          room.state.onTheClockTeam = next.onTheClockTeam;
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

  // ---- JOIN SCREEN (upgraded) ----
  if (!joined) {
    const code = roomCode.trim();
    const active = previewActiveSlots;
    const selectedTaken =
      previewSlotStatus(teamSlot) &&
      previewSlotStatus(teamSlot).claimedBy &&
      previewSlotStatus(teamSlot).claimedBy !== clientId;

    return (
      <div className="App">
        <header>
          <h1>Fantasy IPL Draft Room</h1>
          <p>Enter a room code. First person to create it becomes Host.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 820, margin: "0 auto" }}>
            <h2>Join / Create</h2>

            <label style={{ display: "block", marginBottom: 6 }}>Room Code</label>
            <input
              className="search-box"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="e.g. room123"
            />

            <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Your Name</label>
            <input
              className="search-box"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Saayuj"
            />

            <div style={{ marginTop: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                <h3 style={{ margin: 0 }}>Pick a slot</h3>
                <div style={{ opacity: 0.8 }}>
                  Active slots: <b>{code ? previewTeamCount : 6}</b>
                </div>
              </div>

              <div className="slot-grid" style={{ marginTop: 10 }}>
                {active.map((s) => {
                  const info = previewSlotStatus(s);
                  const taken = !!info?.claimedBy && info.claimedBy !== clientId;
                  const isSelected = teamSlot === s;
                  return (
                    <button
                      key={s}
                      className={`slot-btn ${isSelected ? "selected" : ""}`}
                      onClick={() => setTeamSlot(s)}
                      disabled={taken}
                      title={taken ? `Taken by ${info?.name || "someone"}` : "Open"}
                    >
                      <div style={{ fontWeight: 700 }}>{previewSlotLabel(s)}</div>
                      <div style={{ fontSize: 12, opacity: 0.85 }}>
                        {taken ? `Taken (${info?.name || "?"})` : "Open"}
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedTaken ? (
                <div style={{ marginTop: 10, color: "#c0392b" }}>
                  That slot is taken. Pick an open slot.
                </div>
              ) : null}
            </div>

            <button style={{ marginTop: 14 }} onClick={joinRoom}>
              Join Room
            </button>

            {status ? <p style={{ marginTop: 10 }}>{status}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  // --- UI booleans ---
  const isMyTurn = started && !paused && iAmInSlot && teamSlot === expectedTeam;

  const toggleTeamCollapse = (slotId) => {
    setCollapsedTeams((prev) => ({ ...prev, [slotId]: !prev[slotId] }));
  };

  const isTeamCollapsed = (slotId) => {
    // default collapsed on mobile for all teams
    const defaultCollapsed = isMobileNow();
    return collapsedTeams[slotId] ?? defaultCollapsed;
  };

  // ---- DRAFT ROOM ----
  return (
    <div className="App">
      <header>
        <h1>Fantasy IPL Draft Room</h1>

        {/* 1) Sticky bar: on the clock + big clarity */}
        <div className={`sticky-bar ${isMyTurn ? "myturn" : ""}`}>
          <div className="sticky-row">
            <div>
              On the clock: <b>{slotLabel(expectedTeam)}</b>
              {started ? (paused ? <span className="pill muted">Paused</span> : null) : <span className="pill muted">Not started</span>}
              {isMyTurn ? <span className="pill">Your turn</span> : null}
            </div>

            <div>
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
          </div>

          <div className="sticky-row small">
            <span>
              Room: <b>{roomCode.trim()}</b>
            </span>
            <span>
              You: <b>{displayName || "?"}</b>
            </span>
            <span>
              Slot: <b>{slotLabel(teamSlot)}</b> {iAmInSlot ? "(claimed)" : "(not claimed by you)"}
            </span>
            <span>
              Round <b>{round}</b> Pick <b>{pickInRound}</b> (Overall <b>{overallPick}</b>)
            </span>
          </div>
        </div>

        {/* 4) My Team quick view */}
        <div className="myteam-bar">
          <div className="myteam-left">
            <b>My Team:</b> {slotLabel(teamSlot)}{" "}
            <span style={{ opacity: 0.8 }}>
              ({(myTeam?.squadIds?.length ?? 0)}/{MAX_SQUAD})
            </span>
          </div>
          <div className="myteam-right">
            <span>BAT {myCounts.BAT}/{ROLE_LIMITS.BAT}</span>
            <span>BOWL {myCounts.BOWL}/{ROLE_LIMITS.BOWL}</span>
            <span>ALLROUND {myCounts.ALLROUND}/{ROLE_LIMITS.ALLROUND}</span>
            <span>WK {myCounts.WK}/{ROLE_LIMITS.WK}</span>
            <span className="needs">
              Need:{" "}
              {neededRolesSorted.length
                ? neededRolesSorted.map((x) => `${x.role}(${x.deficit})`).join(", ")
                : "Balanced"}
            </span>
          </div>
        </div>

        {/* Slots + ready */}
        <div style={{ marginTop: 10, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "center" }}>
          <button onClick={toggleReady} disabled={!iAmInSlot}>
            {slotInfo?.ready ? "Unready" : "Ready Up"}
          </button>
          <span style={{ opacity: 0.85 }}>
            Ready: <b>{readyCount}</b> / <b>{teamCount}</b>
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

              <button onClick={hostReshuffleOrder} disabled={started}>
                Reshuffle Order
              </button>

              <button onClick={hostStartDraft} disabled={started || claimedCount < teamCount}>
                Start Draft (random order)
              </button>

              <button onClick={hostTogglePause} disabled={!started}>
                {paused ? "Resume" : "Pause"}
              </button>

              <button onClick={hostUndoPick} disabled={!started || picks.length === 0}>
                Undo Last Pick
              </button>

              <button onClick={hostResetRoom}>Reset Room</button>
            </div>

            <div style={{ marginTop: 8, opacity: 0.85 }}>
              Need <b>{teamCount}</b> slots claimed to start.
            </div>
          </div>
        )}
      </header>

      <div className="container">
        {/* Available Players */}
        <div className={`player-list ${isMyTurn ? "myturn-panel" : ""}`}>
          <div className="panel-head">
            <h2 style={{ margin: 0 }}>Available Players ({filteredPlayers.length})</h2>

            {/* 5) Better filters */}
            <div className="filter-row">
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={needOnly}
                  onChange={(e) => setNeedOnly(e.target.checked)}
                  disabled={!iAmInSlot}
                />
                <span>Only roles I need</span>
              </label>

              <label className="sort">
                Sort:
                <select value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
                  <option value="AZ">A–Z</option>
                  <option value="ROLE">Role</option>
                  <option value="NEED">Need</option>
                </select>
              </label>
            </div>
          </div>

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
            const canDraft = isMyTurn;
            return (
              <div
                key={p.id}
                className={`player-card ${canDraft ? "clickable" : ""}`}
                // 2) One-click draft: tap the card (only when it's your turn)
                onClick={() => {
                  if (canDraft) draftPlayer(p.id);
                }}
                style={{ cursor: canDraft ? "pointer" : "default" }}
              >
                <span>
                  {p.name} <span className={`role-badge ${p.role}`}>{p.role}</span>
                </span>
                <button
                  disabled={!canDraft}
                  onClick={(e) => {
                    e.stopPropagation();
                    draftPlayer(p.id);
                  }}
                  style={!canDraft ? { opacity: 0.6, cursor: "not-allowed" } : null}
                >
                  Draft
                </button>
              </div>
            );
          })}
        </div>

        {/* Right side: Draft History + Draft Board + Teams */}
        <div className="teams">
          {/* 7) Draft History panel */}
          <div className="team-card" style={{ marginBottom: 14 }}>
            <div className="card-head">
              <h3 style={{ margin: 0 }}>Draft History</h3>
              <button className="mini" onClick={() => setHistoryOpen((v) => !v)}>
                {historyOpen ? "Hide" : "Show"}
              </button>
            </div>

            {historyOpen ? (
              <div className="history">
                {history.length === 0 ? (
                  <div style={{ opacity: 0.7 }}>No picks yet.</div>
                ) : (
                  history.map((pk) => {
                    const pl = playersObj[String(pk.playerId)];
                    const teamName = slotLabel(pk.team);
                    return (
                      <div key={`${pk.ts}-${pk.team}-${pk.playerId}`} className="history-row">
                        <span className="history-left">
                          <b>#{pk.overall}</b> {teamName}
                        </span>
                        <span className="history-right">
                          {pl ? pl.name : `#${pk.playerId}`}
                          {pk.auto ? <span className="pill muted">AUTO</span> : null}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>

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
                    {draftOrder.map((t) => (
                      <th key={t} style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #ddd" }}>
                        {slotLabel(t)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: MAX_SQUAD }, (_, rIdx) => rIdx + 1).map((rNum) => (
                    <tr key={rNum}>
                      <td style={{ padding: 8, borderBottom: "1px solid #eee" }}>
                        <b>{rNum}</b>
                      </td>
                      {draftOrder.map((t) => {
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

          {/* 3) Collapsible team cards */}
          {teams.map((team) => {
            const { counts, total } = computeTeamCounts(team);
            const isOnClock = team.name === expectedTeam;
            const collapsed = isTeamCollapsed(team.name);

            return (
              <div key={team.name} className={`team-card ${isOnClock ? "current-turn" : ""}`}>
                <div className="card-head">
                  <h3 style={{ margin: 0 }}>
                    {slotLabel(team.name)} ({total}/{MAX_SQUAD}) {isOnClock ? "(on clock)" : ""}
                  </h3>
                  <button className="mini" onClick={() => toggleTeamCollapse(team.name)}>
                    {collapsed ? "Expand" : "Collapse"}
                  </button>
                </div>

                <p style={{ marginTop: 8 }}>
                  BAT: {counts.BAT}/{ROLE_LIMITS.BAT} | BOWL: {counts.BOWL}/{ROLE_LIMITS.BOWL} | ALLROUND:{" "}
                  {counts.ALLROUND}/{ROLE_LIMITS.ALLROUND} | WK: {counts.WK}/{ROLE_LIMITS.WK}
                </p>

                {!collapsed ? (
                  (team.squadIds || []).map((id) => {
                    const pl = playerById.get(String(id)) || playersObj[String(id)];
                    return (
                      <div key={`${team.name}-${id}`} className="player-card drafted">
                        {pl ? `${pl.name} (${pl.role})` : `Player ${id}`}
                      </div>
                    );
                  })
                ) : (
                  <div style={{ opacity: 0.75, fontSize: 13 }}>
                    Tap expand to view roster.
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {status ? <div style={{ padding: 12, opacity: 0.9 }}>{status}</div> : null}
    </div>
  );
}