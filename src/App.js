// src/App.js
import React, { useEffect, useMemo, useRef, useState } from "react";
import "./fantasy-ipl.css";
import { players as allPlayers } from "./players";
import { db, auth } from "./firebase";
import { ref, onValue, get, set, update, runTransaction } from "firebase/database";
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile
} from "firebase/auth";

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

// Stable empty objects/arrays so hook deps don't change every render
const EMPTY_OBJ = {};
const EMPTY_ARR = [];
const EMPTY_PICKS = [];

/**
 * HYBRID LINEUP (11 starters)
 * WK(1), BAT(3), BOWL(3), ALLROUND(1), FLEX(3)
 */
const LINEUP_SLOTS = [
  { key: "WK1", label: "WK", allowed: ["WK"] },

  { key: "BAT1", label: "BAT", allowed: ["BAT"] },
  { key: "BAT2", label: "BAT", allowed: ["BAT"] },
  { key: "BAT3", label: "BAT", allowed: ["BAT"] },

  { key: "BOWL1", label: "BOWL", allowed: ["BOWL"] },
  { key: "BOWL2", label: "BOWL", allowed: ["BOWL"] },
  { key: "BOWL3", label: "BOWL", allowed: ["BOWL"] },

  { key: "AR1", label: "ALLROUND", allowed: ["ALLROUND"] },

  { key: "FLEX1", label: "FLEX", allowed: ["BAT", "BOWL", "ALLROUND", "WK"] },
  { key: "FLEX2", label: "FLEX", allowed: ["BAT", "BOWL", "ALLROUND", "WK"] },
  { key: "FLEX3", label: "FLEX", allowed: ["BAT", "BOWL", "ALLROUND", "WK"] }
];

function roleOfPlayer(playersObj, playerId) {
  const p = playersObj?.[String(playerId)];
  return p?.role || null;
}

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

function randomLeagueCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "L-";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export default function App() {
  const anonClientId = useMemo(() => makeClientId(), []);

  // Master players object (always available even in season screens)
  const masterPlayersObj = useMemo(() => {
    const obj = {};
    for (const p of allPlayers) obj[String(p.id)] = { ...p };
    return obj;
  }, []);

  // ---------- AUTH ----------
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showEmailLogin, setShowEmailLogin] = useState(false);

  // auth form
  const [authMode, setAuthMode] = useState("login"); // login | signup
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profileName, setProfileName] = useState("");
  const [authStatus, setAuthStatus] = useState("");

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u || null);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const clientId = user?.uid ?? anonClientId;
  const effectiveDisplayName =
    (user?.displayName && user.displayName.trim()) || (user?.email ? user.email.split("@")[0] : "");

  // ---------- LEAGUES ----------
  const [screen, setScreen] = useState("leagues"); // leagues | draft | myteam
  const [leagueStatus, setLeagueStatus] = useState("");
  const [leagueCodeInput, setLeagueCodeInput] = useState("");
  const [newLeagueName, setNewLeagueName] = useState("");
  const [newLeagueTeams, setNewLeagueTeams] = useState(6);
  const [newLeagueTimer, setNewLeagueTimer] = useState(60);

  // user leagues list
  const [myLeagueCodes, setMyLeagueCodes] = useState([]);
  const [leaguesByCode, setLeaguesByCode] = useState({});

  // selected league
  const [activeLeagueCode, setActiveLeagueCode] = useState("");

  // ---------- Draft state ----------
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

  // ---------- SEASON / MY TEAM (NEW) ----------
  const [leaguePhase, setLeaguePhase] = useState("draft");
  const [myLeagueTeamId, setMyLeagueTeamId] = useState("");
  const [myRoster, setMyRoster] = useState(null);
  const [pickSlot, setPickSlot] = useState("");

  // parse /join/{CODE} deep link (NEW)
  useEffect(() => {
    const path = window.location.pathname || "";
    if (path.startsWith("/join/")) {
      const code = path.split("/join/")[1]?.toUpperCase();
      if (code) {
        setLeagueCodeInput(code);
        setActiveLeagueCode(code);
        setRoomCode(code);
        setScreen("draft");
      }
    }
  }, []);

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

  // subscribe: userLeagues/{uid}
  useEffect(() => {
    if (!user?.uid) {
      setMyLeagueCodes([]);
      setLeaguesByCode({});
      return;
    }
    const r = ref(db, `userLeagues/${user.uid}`);
    const unsub = onValue(r, (snap) => {
      const val = snap.val() || {};
      const codes = Object.keys(val).filter((k) => val[k]);
      setMyLeagueCodes(codes);
    });
    return () => unsub();
  }, [user?.uid]);

  // fetch league objects for codes
  useEffect(() => {
    if (!myLeagueCodes.length) {
      setLeaguesByCode({});
      return;
    }

    let cancelled = false;
    const load = async () => {
      const out = {};
      for (const code of myLeagueCodes) {
        try {
          const s = await get(ref(db, `leagues/${code}`));
          if (s.exists()) out[code] = s.val();
        } catch (e) {}
      }
      if (!cancelled) setLeaguesByCode(out);
    };

    load();
    return () => {
      cancelled = true;
    };
  }, [myLeagueCodes]);

  // Watch league phase (draft/season) (NEW)
  useEffect(() => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    const r = ref(db, `leagues/${code}/phase`);
    const unsub = onValue(r, (s) => setLeaguePhase(s.val() || "draft"));
    return () => unsub();
  }, [activeLeagueCode]);

  // Find which league team I own (NEW)
  useEffect(() => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code || !user?.uid) {
      setMyLeagueTeamId("");
      return;
    }

    const r = ref(db, `leagues/${code}/teams`);
    const unsub = onValue(r, (s) => {
      const teamsObj = s.val() || {};
      const found = Object.values(teamsObj).find((t) => t?.ownerUid === user.uid);
      setMyLeagueTeamId(found?.teamId || "");
    });
    return () => unsub();
  }, [activeLeagueCode, user?.uid]);

  // Subscribe to my roster (NEW)
  useEffect(() => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code || !myLeagueTeamId) {
      setMyRoster(null);
      return;
    }
    const r = ref(db, `leagues/${code}/rosters/${myLeagueTeamId}`);
    const unsub = onValue(r, (s) => setMyRoster(s.val() || null));
    return () => unsub();
  }, [activeLeagueCode, myLeagueTeamId]);

  const createAccount = async () => {
    setAuthStatus("");
    const e = email.trim();
    const p = password;
    const n = profileName.trim();
    if (!e || !p) return setAuthStatus("Enter email + password.");
    if (!n) return setAuthStatus("Enter a display name.");
    try {
      const cred = await createUserWithEmailAndPassword(auth, e, p);
      await updateProfile(cred.user, { displayName: n });
      setAuthStatus("Account created.");
    } catch (err) {
      console.error(err);
      setAuthStatus("Sign up failed. (Check email/password.)");
    }
  };

  const login = async () => {
    setAuthStatus("");
    const e = email.trim();
    const p = password;
    if (!e || !p) return setAuthStatus("Enter email + password.");
    try {
      await signInWithEmailAndPassword(auth, e, p);
      setAuthStatus("Logged in.");
    } catch (err) {
      console.error(err);
      setAuthStatus("Login failed. (Check email/password.)");
    }
  };

  const loginWithGoogle = async () => {
    setAuthStatus("");
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
      setAuthStatus("Logged in with Google.");
    } catch (err) {
      console.error(err);
      setAuthStatus("Google login failed.");
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setScreen("leagues");
      setActiveLeagueCode("");
      setLeagueStatus("");
      setJoined(false);
      setRoomData(null);
      setPreviewRoom(null);
      setRoomCode("");
      setStatus("");
    } catch (e) {}
  };

  // Enforce: league owner is draft host (before draft starts)
  const enforceOwnerAsHost = async (leagueCode) => {
    const code = (leagueCode || "").trim().toUpperCase();
    if (!code) return;
    try {
      const lgSnap = await get(ref(db, `leagues/${code}`));
      if (!lgSnap.exists()) return;

      const ownerUid = lgSnap.val()?.ownerUid;
      if (!ownerUid) return;

      const roomSnap = await get(ref(db, `rooms/${code}`));
      if (!roomSnap.exists()) return;

      const room = roomSnap.val();
      const started = !!room?.settings?.started;
      if (started) return;

      if (room?.hostId !== ownerUid) {
        await update(ref(db, `rooms/${code}`), { hostId: ownerUid });
      }
    } catch (e) {
      console.error(e);
    }
  };

  const joinLeague = async (codeRaw) => {
    if (!user?.uid) return setLeagueStatus("Log in first.");
    const code = (codeRaw || leagueCodeInput).trim().toUpperCase();
    if (!code) return setLeagueStatus("Enter a league code.");

    setLeagueStatus("Joining league...");
    try {
      const snap = await get(ref(db, `leagues/${code}`));
      if (!snap.exists()) {
        return setLeagueStatus("League not found.");
      }

      const dn = (effectiveDisplayName || profileName || "").trim() || "Player";

      const updatesObj = {};
      updatesObj[`leagues/${code}/members/${user.uid}`] = {
        uid: user.uid,
        name: dn,
        joinedAt: Date.now()
      };
      updatesObj[`userLeagues/${user.uid}/${code}`] = true;

      await update(ref(db), updatesObj);

      await enforceOwnerAsHost(code);

      setLeagueStatus(`Joined league ${code}.`);
    } catch (e) {
      console.error(e);
      setLeagueStatus("Join failed.");
    }
  };

  const createLeague = async () => {
    if (!user?.uid) return setLeagueStatus("Log in first.");
    const name = newLeagueName.trim();
    if (!name) return setLeagueStatus("Enter a league name.");

    const code = randomLeagueCode();
    const teamCount = clamp(Number(newLeagueTeams), 2, 12);
    const timerSeconds = clamp(Number(newLeagueTimer), 10, 300);

    setLeagueStatus("Creating league...");
    try {
      const dn = (effectiveDisplayName || profileName || "").trim() || "Host";

      const leagueObj = {
        code,
        name,
        createdAt: Date.now(),
        ownerUid: user.uid,
        settings: { teamCount, timerSeconds },
        members: {
          [user.uid]: { uid: user.uid, name: dn, joinedAt: Date.now() }
        },
        roomCode: code,
        phase: "draft"
      };

      // Create the draft room immediately so league owner is ALWAYS host
      const initialOrder = TEAM_SLOTS.slice(0, teamCount);
      const roomObj = {
        createdAt: Date.now(),
        hostId: user.uid, // ✅ owner host
        settings: {
          teamCount,
          timerSeconds,
          started: false,
          paused: false,
          allowAutoPick: true,
          draftOrder: initialOrder
        },
        slots: {},
        players: initialPlayersObj,
        teams: TEAM_SLOTS.slice(0, teamCount).map((n) => ({ name: n, squadIds: [] })),
        picks: [],
        state: {
          overallPick: 1,
          round: 1,
          pickInRound: 1,
          onTheClockTeam: initialOrder[0],
          clockEndsAt: 0
        }
      };

      const updatesObj = {};
      updatesObj[`leagues/${code}`] = leagueObj;
      updatesObj[`userLeagues/${user.uid}/${code}`] = true;
      updatesObj[`rooms/${code}`] = roomObj;

      await update(ref(db), updatesObj);

      setLeagueStatus(`League created: ${code}`);
      setActiveLeagueCode(code);
      setRoomCode(code);
      setScreen("draft");
    } catch (e) {
      console.error(e);
      setLeagueStatus("Create failed.");
    }
  };

  // When league selected, force roomCode to league code and name from account
  useEffect(() => {
    if (!activeLeagueCode) return;
    setRoomCode(activeLeagueCode);
    if (effectiveDisplayName) setDisplayName(effectiveDisplayName);
  }, [activeLeagueCode, effectiveDisplayName]);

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

  const previewActiveSlots = useMemo(() => TEAM_SLOTS.slice(0, previewTeamCount), [previewTeamCount]);
  const previewSlots = useMemo(() => previewRoom?.slots ?? EMPTY_OBJ, [previewRoom?.slots]);

  const getPreviewSlotStatus = useMemo(() => {
    return (slotId) => previewSlots[slotId] || null;
  }, [previewSlots]);

  const previewSlotLabel = (slotId) => {
    const n = previewSlots?.[slotId]?.name;
    const cleaned = typeof n === "string" ? n.trim() : "";
    return cleaned ? cleaned : slotId;
  };

  // auto-select first open slot when room code changes / preview loads
  useEffect(() => {
    if (joined) return;
    const code = roomCode.trim();
    if (!code) return;

    const active = previewActiveSlots;

    if (!active.includes(teamSlot)) {
      const firstOpen = active.find((s) => !getPreviewSlotStatus(s));
      setTeamSlot(firstOpen || active[0]);
      return;
    }

    const cur = getPreviewSlotStatus(teamSlot);
    if (cur && cur.claimedBy && cur.claimedBy !== clientId) {
      const firstOpen = active.find((s) => !getPreviewSlotStatus(s));
      if (firstOpen) setTeamSlot(firstOpen);
    }
  }, [joined, roomCode, previewActiveSlots, teamSlot, clientId, getPreviewSlotStatus]);

  // slots + participants
  const participants = useMemo(() => {
    const s = roomData?.slots;
    if (!s) return EMPTY_ARR;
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
  const playersObj = roomData?.players ?? EMPTY_OBJ;

  const playersArray = useMemo(() => {
    const p = roomData?.players;
    return p ? Object.values(p) : EMPTY_ARR;
  }, [roomData?.players]);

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
    const ids = myTeam?.squadIds || EMPTY_ARR;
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
      list = list.filter((p) => (myDeficits[p.role] ?? 0) > 0);
    }

    const cmpAZ = (a, b) => a.name.localeCompare(b.name);
    const cmpRole = (a, b) => (a.role === b.role ? cmpAZ(a, b) : a.role.localeCompare(b.role));
    const cmpNeed = (a, b) => {
      const da = myDeficits[a.role] ?? 0;
      const dbb = myDeficits[b.role] ?? 0;
      if (da === dbb) return cmpAZ(a, b);
      return dbb - da;
    };

    if (sortMode === "ROLE") list = list.sort(cmpRole);
    else if (sortMode === "NEED") list = list.sort(cmpNeed);
    else list = list.sort(cmpAZ);

    return list;
  }, [playersArray, search, roleFilter, needOnly, sortMode, iAmInSlot, myDeficits]);

  function computeTeamCounts(team) {
    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    const squadIds = team?.squadIds || EMPTY_ARR;
    for (const id of squadIds) {
      const pl = playerById.get(String(id));
      if (!pl) continue;
      if (counts[pl.role] !== undefined) counts[pl.role] += 1;
    }
    return { counts, total: squadIds.length };
  }

  // Draft History (most recent first)
  const history = useMemo(() => {
    const arr = [...(picks || EMPTY_PICKS)];
    arr.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    return arr.slice(0, 20);
  }, [picks]);

  const latestPick = history.length > 0 ? history[0] : null;

  // ---------- SEASON LINEUP ACTIONS (NEW) ----------
  const setLineupSlot = async (slotKey, playerId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code || !myLeagueTeamId) return;

    const slot = LINEUP_SLOTS.find((s) => s.key === slotKey);
    if (!slot) return;

    const role =
      roleOfPlayer(masterPlayersObj, playerId) ||
      roleOfPlayer(playersObj, playerId) ||
      roleOfPlayer(roomData?.players, playerId);

    if (!role || !slot.allowed.includes(role)) {
      setStatus(`Slot ${slot.label} only allows: ${slot.allowed.join(", ")}`);
      return;
    }

    try {
      await runTransaction(ref(db, `leagues/${code}/rosters/${myLeagueTeamId}`), (roster) => {
        if (!roster) return roster;

        roster.players = roster.players || {};
        roster.lineup = roster.lineup || {};
        roster.bench = roster.bench || {};

        if (!roster.players[String(playerId)]) return roster;

        // remove player from any existing lineup slot
        Object.keys(roster.lineup).forEach((k) => {
          if (String(roster.lineup[k]) === String(playerId)) delete roster.lineup[k];
        });

        // if slot already filled, move old guy back to bench
        const prev = roster.lineup[slotKey];
        if (prev) roster.bench[String(prev)] = true;

        roster.lineup[slotKey] = String(playerId);

        if (roster.bench[String(playerId)]) delete roster.bench[String(playerId)];

        return roster;
      });

      setPickSlot("");
      setStatus("Lineup updated.");
    } catch (e) {
      console.error(e);
      setStatus("Failed to update lineup.");
    }
  };

  const moveToBench = async (playerId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code || !myLeagueTeamId) return;

    try {
      await runTransaction(ref(db, `leagues/${code}/rosters/${myLeagueTeamId}`), (roster) => {
        if (!roster) return roster;

        roster.players = roster.players || {};
        roster.lineup = roster.lineup || {};
        roster.bench = roster.bench || {};

        if (!roster.players[String(playerId)]) return roster;

        Object.keys(roster.lineup).forEach((k) => {
          if (String(roster.lineup[k]) === String(playerId)) delete roster.lineup[k];
        });

        roster.bench[String(playerId)] = true;
        return roster;
      });

      setStatus("Moved to bench.");
    } catch (e) {
      console.error(e);
      setStatus("Move failed.");
    }
  };

  // ----- actions -----
  const joinRoom = async () => {
    const code = roomCode.trim().toUpperCase();
    const dn = displayName.trim();
    if (!code) return setStatus("Enter a room code.");
    if (!dn) return setStatus("Enter your name.");

    setStatus("Joining...");
    try {
      const snap = await get(ref(db, `rooms/${code}`));
      if (!snap.exists()) {
        const lg = await get(ref(db, `leagues/${code}`));
        if (!lg.exists()) {
          return setStatus("Room/League not found.");
        }
        const ownerUid = lg.val()?.ownerUid;
        const tc = lg.val()?.settings?.teamCount ?? 6;
        const ts = lg.val()?.settings?.timerSeconds ?? 60;

        const initialOrder = TEAM_SLOTS.slice(0, tc);
        await set(ref(db, `rooms/${code}`), {
          createdAt: Date.now(),
          hostId: ownerUid || clientId,
          settings: {
            teamCount: tc,
            timerSeconds: ts,
            started: false,
            paused: false,
            allowAutoPick: true,
            draftOrder: initialOrder
          },
          slots: {},
          players: initialPlayersObj,
          teams: TEAM_SLOTS.slice(0, tc).map((n) => ({ name: n, squadIds: [] })),
          picks: [],
          state: {
            overallPick: 1,
            round: 1,
            pickInRound: 1,
            onTheClockTeam: initialOrder[0],
            clockEndsAt: 0
          }
        });

        await enforceOwnerAsHost(code);
      } else {
        await enforceOwnerAsHost(code);
      }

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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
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
    const code = roomCode.trim().toUpperCase();
    if (!code || !isHost) return;
    if (!window.confirm("Reset the room? This clears all picks and rosters.")) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room) return room;

        const tc = room.settings?.teamCount ?? 6;
        const order = getOrderForTeamCount(room.settings?.draftOrder, tc);

        const p = room.players || {};
        Object.keys(p).forEach((id) => {
          p[id] = { ...p[id], drafted: false, owner: "" };
        });
        room.players = p;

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
    const code = roomCode.trim().toUpperCase();
    if (!code || !isHost) return;

    try {
      await runTransaction(ref(db, `rooms/${code}`), (room) => {
        if (!room?.settings?.started) return room;

        const pk = room.picks || [];
        if (pk.length === 0) return room;

        const last = pk[pk.length - 1];
        const pid = String(last.playerId);

        if (room.players?.[pid]) {
          room.players[pid] = { ...room.players[pid], drafted: false, owner: "" };
        }

        const tIdx = (room.teams || []).findIndex((t) => t.name === last.team);
        if (tIdx >= 0) {
          const squad = room.teams[tIdx].squadIds || [];
          room.teams[tIdx].squadIds = squad.filter((x) => String(x) !== String(last.playerId));
        }

        pk.pop();
        room.picks = pk;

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
    const code = roomCode.trim().toUpperCase();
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
        const squadIds = team.squadIds || EMPTY_ARR;
        if (squadIds.length >= MAX_SQUAD) return room;

        const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
        for (const id of squadIds) {
          const p2 = room.players?.[String(id)];
          if (!p2) continue;
          if (roleCounts[p2.role] !== undefined) roleCounts[p2.role] += 1;
        }
        if ((roleCounts[pl.role] ?? 0) >= (ROLE_LIMITS[pl.role] ?? 0)) return room;

        room.players[pid] = { ...pl, drafted: true, owner: teamSlot };
        room.teams[tIdx] = { ...team, squadIds: [...squadIds, pl.id] };

        room.picks = room.picks || [];
        room.picks.push({
          overall: room.state?.overallPick ?? 1,
          round: r,
          pickInRound: pir,
          team: teamSlot,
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
          const squadIds = team.squadIds || EMPTY_ARR;
          if (squadIds.length >= MAX_SQUAD) {
            const secs = room.settings.timerSeconds ?? 60;
            room.state.clockEndsAt = Date.now() + secs * 1000;
            return room;
          }

          const roleCounts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
          for (const id of squadIds) {
            const p2 = room.players?.[String(id)];
            if (!p2) continue;
            if (roleCounts[p2.role] !== undefined) roleCounts[p2.role] += 1;
          }

          const deficits = {
            BAT: (ROLE_LIMITS.BAT ?? 0) - (roleCounts.BAT ?? 0),
            BOWL: (ROLE_LIMITS.BOWL ?? 0) - (roleCounts.BOWL ?? 0),
            ALLROUND: (ROLE_LIMITS.ALLROUND ?? 0) - (roleCounts.ALLROUND ?? 0),
            WK: (ROLE_LIMITS.WK ?? 0) - (roleCounts.WK ?? 0)
          };

          const available = Object.values(room.players || EMPTY_OBJ).filter((p) => !p.drafted);
          if (available.length === 0) return room;

          const rolePriority = Object.keys(deficits)
            .map((role) => ({ role, deficit: deficits[role] }))
            .filter((x) => x.deficit > 0)
            .sort((a, b) => b.deficit - a.deficit);

          let chosen = null;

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

  // ---------- AUTH SCREEN ----------
  if (authLoading) {
    return (
      <div className="App">
        <header>
          <h1>Fantasy IPL</h1>
          <p>Loading...</p>
        </header>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="App">
        <header>
          <h1>Fantasy IPL</h1>
          <p>Create an account or log in to create/join leagues.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 520, margin: "0 auto" }}>
            <button className="google-btn" onClick={loginWithGoogle}>
              Continue with Google
            </button>

            {!showEmailLogin && (
              <button style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(true)}>
                Continue with Email
              </button>
            )}

            {showEmailLogin && (
              <>
                <div style={{ display: "flex", gap: 8, marginTop: 12, marginBottom: 12 }}>
                  <button
                    className={authMode === "login" ? "active" : ""}
                    onClick={() => setAuthMode("login")}
                  >
                    Login
                  </button>
                  <button
                    className={authMode === "signup" ? "active" : ""}
                    onClick={() => setAuthMode("signup")}
                  >
                    Sign Up
                  </button>
                </div>

                {authMode === "signup" ? (
                  <>
                    <label style={{ display: "block", marginBottom: 6 }}>Display Name</label>
                    <input
                      className="search-box"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      placeholder="e.g. Saayuj"
                    />
                  </>
                ) : null}

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Email</label>
                <input
                  className="search-box"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                />

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Password</label>
                <input
                  className="search-box"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />

                <button style={{ marginTop: 14 }} onClick={authMode === "signup" ? createAccount : login}>
                  {authMode === "signup" ? "Create Account" : "Login"}
                </button>
              </>
            )}

            {authStatus ? <p style={{ marginTop: 10 }}>{authStatus}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  // ---------- LEAGUES SCREEN ----------
  if (screen === "leagues") {
    return (
      <div className="App">
        <header>
          <h1>Fantasy IPL Leagues</h1>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <span>
              Logged in as <b>{effectiveDisplayName || user.email}</b>
            </span>
            <button className="mini" onClick={() => setScreen("myteam")}>
              My Team
            </button>
            <button className="mini" onClick={logout}>
              Log out
            </button>
          </div>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 900, margin: "0 auto" }}>
            <div style={{ display: "grid", gap: 14, gridTemplateColumns: "1fr 1fr" }}>
              <div style={{ background: "#fff", borderRadius: 12, padding: 12 }}>
                <h2 style={{ marginTop: 0 }}>Create League</h2>

                <label style={{ display: "block", marginBottom: 6 }}>League Name</label>
                <input
                  className="search-box"
                  value={newLeagueName}
                  onChange={(e) => setNewLeagueName(e.target.value)}
                  placeholder="e.g. Friends IPL 2026"
                />

                <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
                  <label>
                    Teams:
                    <select
                      value={newLeagueTeams}
                      onChange={(e) => setNewLeagueTeams(Number(e.target.value))}
                      style={{ marginLeft: 8 }}
                    >
                      {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Timer (s):
                    <input
                      type="number"
                      value={newLeagueTimer}
                      onChange={(e) => setNewLeagueTimer(Number(e.target.value))}
                      style={{ marginLeft: 8, width: 90 }}
                    />
                  </label>
                </div>

                <button style={{ marginTop: 12 }} onClick={createLeague}>
                  Create League
                </button>

                {activeLeagueCode ? (
                  <div style={{ marginTop: 10 }}>
                    League code: <b>{activeLeagueCode}</b>{" "}
                    <button
                      className="mini"
                      onClick={() => {
                        setLeagueCodeInput(activeLeagueCode);
                        navigator.clipboard?.writeText(activeLeagueCode).catch(() => {});
                      }}
                    >
                      Copy
                    </button>
                  </div>
                ) : null}
              </div>

              <div style={{ background: "#fff", borderRadius: 12, padding: 12 }}>
                <h2 style={{ marginTop: 0 }}>Join League</h2>

                <label style={{ display: "block", marginBottom: 6 }}>League Code</label>
                <input
                  className="search-box"
                  value={leagueCodeInput}
                  onChange={(e) => setLeagueCodeInput(e.target.value)}
                  placeholder="e.g. L-AB12CD"
                />

                <button style={{ marginTop: 12 }} onClick={() => joinLeague()}>
                  Join
                </button>
              </div>
            </div>

            {leagueStatus ? <p style={{ marginTop: 10 }}>{leagueStatus}</p> : null}

            <hr style={{ margin: "16px 0" }} />

            <h2 style={{ marginTop: 0 }}>My Leagues</h2>
            {myLeagueCodes.length === 0 ? (
              <div style={{ opacity: 0.8 }}>No leagues yet. Create one or join with a code.</div>
            ) : (
              <div className="slot-grid" style={{ marginTop: 10 }}>
                {myLeagueCodes.map((code) => {
                  const lg = leaguesByCode[code];
                  const title = lg?.name || code;
                  return (
                    <button
                      key={code}
                      className="slot-btn"
                      onClick={async () => {
                        setActiveLeagueCode(code);
                        setRoomCode(code);
                        setJoined(false);
                        setRoomData(null);
                        setPreviewRoom(null);
                        setScreen("draft");
                        setStatus("");

                        await enforceOwnerAsHost(code);
                      }}
                      title="Open draft room"
                    >
                      <div style={{ fontWeight: 800 }}>{title}</div>
                      <div style={{ fontSize: 12, opacity: 0.85 }}>
                        Code: {code} • Teams: {lg?.settings?.teamCount ?? 6} • Timer:{" "}
                        {lg?.settings?.timerSeconds ?? 60}s
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------- MY TEAM SCREEN (NEW) ----------
  if (screen === "myteam") {
    const code = (activeLeagueCode || roomCode || "").trim().toUpperCase();

    if (!code) {
      return (
        <div className="App">
          <header>
            <h1>My Team</h1>
            <button className="mini" onClick={() => setScreen("leagues")}>
              Back to Leagues
            </button>
          </header>
          <div className="container" style={{ display: "block" }}>
            <div className="player-list" style={{ maxWidth: 900, margin: "0 auto" }}>
              No active league selected.
            </div>
          </div>
        </div>
      );
    }

    if (leaguePhase !== "season") {
      return (
        <div className="App">
          <header>
            <h1>My Team</h1>
            <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              <button className="mini" onClick={() => setScreen("draft")}>
                Back to Draft
              </button>
              <button className="mini" onClick={() => setScreen("leagues")}>
                Back to Leagues
              </button>
            </div>
          </header>
          <div className="container" style={{ display: "block" }}>
            <div className="player-list" style={{ maxWidth: 900, margin: "0 auto" }}>
              League is not in season yet. Host needs to “Finalize Draft → Start Season”.
            </div>
          </div>
        </div>
      );
    }

    if (!myLeagueTeamId) {
      return (
        <div className="App">
          <header>
            <h1>My Team</h1>
            <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
              <button className="mini" onClick={() => setScreen("draft")}>
                Back to Draft
              </button>
              <button className="mini" onClick={() => setScreen("leagues")}>
                Back to Leagues
              </button>
            </div>
          </header>
          <div className="container" style={{ display: "block" }}>
            <div className="player-list" style={{ maxWidth: 900, margin: "0 auto" }}>
              You don’t own a team in this league yet (or teams haven’t been created).
            </div>
          </div>
        </div>
      );
    }

    const roster = myRoster || { players: {}, lineup: {}, bench: {} };
    const lineup = roster.lineup || {};
    const benchIds = Object.keys(roster.bench || {});
    const benchPlayers = benchIds
      .map((id) => masterPlayersObj[String(id)] || playersObj[String(id)])
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name));

    const slotToAllowed = new Map(LINEUP_SLOTS.map((s) => [s.key, s.allowed]));
    const filledCount = Object.keys(lineup).length;

    return (
      <div className="App">
        <header>
          <h1>My Team</h1>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <button className="mini" onClick={() => setScreen("draft")}>
              Back to Draft
            </button>
            <button className="mini" onClick={() => setScreen("leagues")}>
              Back to Leagues
            </button>
            <button className="mini" onClick={logout}>
              Log out
            </button>
          </div>

          <div style={{ marginTop: 10, opacity: 0.9 }}>
            Team: <b>{myLeagueTeamId}</b> • Lineup filled: <b>{filledCount}</b> /{" "}
            <b>{LINEUP_SLOTS.length}</b>
          </div>
        </header>

        <div className="container" style={{ display: "grid", gap: 16, gridTemplateColumns: "1.2fr 1fr" }}>
          <div className="player-list">
            <div className="panel-head" style={{ marginBottom: 10 }}>
              <h2 style={{ margin: 0 }}>Starters</h2>
              <div style={{ opacity: 0.8, fontSize: 13 }}>Click a slot to fill it from bench</div>
            </div>

            {LINEUP_SLOTS.map((s) => {
              const pid = lineup[s.key];
              const pl = pid ? masterPlayersObj[String(pid)] || playersObj[String(pid)] : null;

              return (
                <div
                  key={s.key}
                  className={`player-card ${pickSlot === s.key ? "clickable" : ""}`}
                  style={{ cursor: "pointer" }}
                  onClick={() => setPickSlot(pickSlot === s.key ? "" : s.key)}
                  title={`Allowed: ${s.allowed.join(", ")}`}
                >
                  <span>
                    <b style={{ display: "inline-block", width: 70 }}>{s.label}</b>{" "}
                    {pl ? (
                      <>
                        {pl.name} <span className={`role-badge ${pl.role}`}>{pl.role}</span>
                      </>
                    ) : (
                      <span style={{ opacity: 0.7 }}>Empty</span>
                    )}
                  </span>

                  {pl ? (
                    <button
                      className="mini"
                      onClick={(e) => {
                        e.stopPropagation();
                        moveToBench(pl.id);
                      }}
                    >
                      Bench
                    </button>
                  ) : (
                    <button className="mini">Set</button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="teams">
            <div className="team-card">
              <div className="card-head">
                <h3 style={{ margin: 0 }}>Bench</h3>
                <div style={{ opacity: 0.8, fontSize: 13 }}>
                  {pickSlot ? `Pick a player for ${pickSlot}` : "Pick a slot first"}
                </div>
              </div>

              {benchPlayers.length === 0 ? (
                <div style={{ opacity: 0.7 }}>No bench players.</div>
              ) : (
                benchPlayers.map((p) => {
                  const allowed = pickSlot ? slotToAllowed.get(pickSlot) || [] : [];
                  const canUse = pickSlot ? allowed.includes(p.role) : false;

                  return (
                    <div key={p.id} className="player-card">
                      <span>
                        {p.name} <span className={`role-badge ${p.role}`}>{p.role}</span>
                      </span>

                      <button
                        disabled={!canUse}
                        onClick={() => {
                          if (pickSlot && canUse) setLineupSlot(pickSlot, p.id);
                        }}
                        style={!canUse ? { opacity: 0.6, cursor: "not-allowed" } : null}
                      >
                        {pickSlot ? "Start" : "Select slot"}
                      </button>
                    </div>
                  );
                })
              )}

              <div style={{ marginTop: 10, opacity: 0.85, fontSize: 13 }}>
                Tip: Click a starter slot on the left, then pick a bench player who matches that slot’s allowed roles.
              </div>
            </div>
          </div>
        </div>

        {status ? <div style={{ padding: 12, opacity: 0.9 }}>{status}</div> : null}
      </div>
    );
  }

  // ---------- DRAFT JOIN SCREEN ----------
  if (!joined) {
    const code = roomCode.trim().toUpperCase();
    const active = previewActiveSlots;

    const selectedTaken = (() => {
      const info = getPreviewSlotStatus(teamSlot);
      return !!info?.claimedBy && info.claimedBy !== clientId;
    })();

    return (
      <div className="App">
        <header>
          <h1>Fantasy IPL Draft Room</h1>
          <p>
            League room code: <b>{activeLeagueCode || code || "-"}</b>
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <button className="mini" onClick={() => setScreen("leagues")}>
              Back to Leagues
            </button>
            <button className="mini" onClick={() => setScreen("myteam")}>
              My Team
            </button>
            <button className="mini" onClick={logout}>
              Log out
            </button>
          </div>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 820, margin: "0 auto" }}>
            <h2>Join Draft</h2>

            <label style={{ display: "block", marginBottom: 6 }}>Room Code</label>
            <input
              className="search-box"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="e.g. L-AB12CD"
              disabled={!!activeLeagueCode}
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
                  const info = getPreviewSlotStatus(s);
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
                      <div style={{ fontSize: 12, opacity: 0.85 }}>{taken ? `Taken (${info?.name || "?"})` : "Open"}</div>
                    </button>
                  );
                })}
              </div>

              {selectedTaken ? (
                <div style={{ marginTop: 10, color: "#c0392b" }}>That slot is taken. Pick an open slot.</div>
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

  // ---------- DRAFT ROOM ----------
  const isMyTurn = started && !paused && iAmInSlot && teamSlot === expectedTeam;

  const toggleTeamCollapse = (slotId) => {
    setCollapsedTeams((prev) => ({ ...prev, [slotId]: !prev[slotId] }));
  };

  const isTeamCollapsed = (slotId) => {
    const defaultCollapsed = isMobileNow();
    return collapsedTeams[slotId] ?? defaultCollapsed;
  };

  return (
    <div className="App">
      <header>
        <h1>Fantasy IPL Draft Room</h1>

        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <button className="mini" onClick={() => setScreen("leagues")}>
            Back to Leagues
          </button>
          <button className="mini" onClick={() => setScreen("myteam")}>
            My Team
          </button>
          <button className="mini" onClick={logout}>
            Log out
          </button>
        </div>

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
              Room: <b>{roomCode.trim().toUpperCase()}</b>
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
              {neededRolesSorted.length ? neededRolesSorted.map((x) => `${x.role}(${x.deficit})`).join(", ") : "Balanced"}
            </span>
          </div>
        </div>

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
                <button style={{ marginLeft: 8 }} disabled={started} onClick={() => hostSetTeamCount(hostTeamCountInput)}>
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

      {latestPick && (
        <div className="draft-ticker">
          {slotLabel(latestPick.team)} drafted{" "}
          {playersObj[String(latestPick.playerId)]?.name || masterPlayersObj[String(latestPick.playerId)]?.name || "Player"}
        </div>
      )}

      <div className="container">
        <div className={`player-list ${isMyTurn ? "myturn-panel" : ""}`}>
          <div className="panel-head">
            <h2 style={{ margin: 0 }}>Available Players ({filteredPlayers.length})</h2>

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
              <button key={role} className={roleFilter === role ? "active" : ""} onClick={() => setRoleFilter(role)}>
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

        <div className="teams">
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

          <div className="team-card" style={{ marginBottom: 14 }}>
            <h3>Draft Board</h3>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 700 }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: 8, borderBottom: "1px solid #ddd" }}>Round</th>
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
                  (team.squadIds || EMPTY_ARR).map((id) => {
                    const pl = playerById.get(String(id)) || playersObj[String(id)];
                    return (
                      <div key={`${team.name}-${id}`} className="player-card drafted">
                        {pl ? `${pl.name} (${pl.role})` : `Player ${id}`}
                      </div>
                    );
                  })
                ) : (
                  <div style={{ opacity: 0.75, fontSize: 13 }}>Tap expand to view roster.</div>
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