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

const EMPTY_OBJ = {};
const EMPTY_ARR = [];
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

  // ---------- AUTH ----------
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [showEmailLogin, setShowEmailLogin] = useState(false);

  const [authMode, setAuthMode] = useState("login"); // login | signup
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profileName, setProfileName] = useState("");
  const [authStatus, setAuthStatus] = useState("");

  
  // Load scoring rules (league override -> global standard)
  useEffect(() => {
    let cancelled = false;

    const loadRules = async () => {
      const code = (activeLeagueCode || "").trim().toUpperCase();
      if (!code) {
        if (!cancelled) setScoringRules(null);
        return;
      }

      try {
        // 1) League-specific override
        const leagueSnap = await get(ref(db, `leagues/${code}/season/scoringRules`));
        if (leagueSnap.exists()) {
          if (!cancelled) setScoringRules(leagueSnap.val());
          return;
        }

        // 2) Global standard fallback
        const standardSnap = await get(ref(db, `config/scoringRulesStandard`));
        if (standardSnap.exists()) {
          if (!cancelled) setScoringRules(standardSnap.val());
        } else {
          if (!cancelled) setScoringRules(null);
        }
      } catch (err) {
        console.error("Failed to load scoring rules", err);
        if (!cancelled) setScoringRules(null);
      }
    };

    loadRules();

    return () => {
      cancelled = true;
    };
  }, [activeLeagueCode]);

useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u || null);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const clientId = user?.uid ?? anonClientId;
  const effectiveDisplayName =
    (user?.displayName && user.displayName.trim()) ||
    (user?.email ? user.email.split("@")[0] : "");

  // ---------- ROUTING (CUSTOM JOIN LINK) ----------
  const [screen, setScreen] = useState("leagues"); // leagues | draft
  const [activeLeagueCode, setActiveLeagueCode] = useState("");
  const [leagueCodeInput, setLeagueCodeInput] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [deepLinkStatus, setDeepLinkStatus] = useState("");

  useEffect(() => {
    const path = window.location.pathname || "";
    if (path.startsWith("/join/")) {
      const code = (path.split("/join/")[1] || "").trim().toUpperCase();
      if (code) {
        setLeagueCodeInput(code);
        setActiveLeagueCode(code);
        setRoomCode(code);
        setScreen("draft");
        setDeepLinkStatus(`Loaded invite link for ${code}.`);
      }
    }
  }, []);

  // ---------- LEAGUES ----------
  const [leagueStatus, setLeagueStatus] = useState("");
  const [newLeagueName, setNewLeagueName] = useState("");
  const [newLeagueTeams, setNewLeagueTeams] = useState(6);
  const [newLeagueTimer, setNewLeagueTimer] = useState(60);

  const [myLeagueCodes, setMyLeagueCodes] = useState([]);
  const [leaguesByCode, setLeaguesByCode] = useState({});
  const [activeLeague, setActiveLeague] = useState(null); // live league doc

  // ---------- Draft state ----------
  const [displayName, setDisplayName] = useState("");
  const [teamSlot, setTeamSlot] = useState(TEAM_SLOTS[0]);
  const [joined, setJoined] = useState(false);
  const [status, setStatus] = useState("");

  const [roomData, setRoomData] = useState(null);
  const [previewRoom, setPreviewRoom] = useState(null);

  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [needOnly, setNeedOnly] = useState(false);
  const [sortMode, setSortMode] = useState("AZ"); // AZ | ROLE | NEED

  const [hostTeamCountInput, setHostTeamCountInput] = useState(6);
  const [hostTimerInput, setHostTimerInput] = useState(60);

  const [nowTick, setNowTick] = useState(Date.now());
  const [collapsedTeams, setCollapsedTeams] = useState(() => (isMobileNow() ? {} : {}));
  const [historyOpen, setHistoryOpen] = useState(() => !isMobileNow());

  // ---------- SEASON TAB ----------
  const [tab, setTab] = useState("draft"); // draft | season
  const [seasonStatus, setSeasonStatus] = useState("");
  const [seasonWeek, setSeasonWeek] = useState(1);
  const [scoringRules, setScoringRules] = useState(null);
  const [seasonMoveId, setSeasonMoveId] = useState(null);

  // local player template object for initial room
  const initialPlayersObj = useMemo(() => {
    const obj = {};
    for (const p of allPlayers) {
      obj[String(p.id)] = { id: p.id, name: p.name, role: p.role, drafted: false, owner: "" };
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

  // fetch league objects for codes (light fetch)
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

  // live subscribe to active league doc (for phase + week)
  useEffect(() => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) {
      setActiveLeague(null);
      return;
    }
    const r = ref(db, `leagues/${code}`);
    const unsub = onValue(r, (snap) => setActiveLeague(snap.val() || null));
    return () => unsub();
  }, [activeLeagueCode]);

  useEffect(() => {
    const w = Number(activeLeague?.season?.week ?? activeLeague?.seasonWeek ?? 1);
    setSeasonWeek(clamp(w, 1, 60));
  }, [activeLeague?.season?.week, activeLeague?.seasonWeek]);

  useEffect(() => {
    // auto tab selection based on league phase
    const phase = activeLeague?.phase || "draft";
    if (phase === "season") setTab("season");
    else setTab("draft");
  }, [activeLeague?.phase]);

  // ---------- AUTH ACTIONS ----------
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
      setTab("draft");
    } catch (e) {}
  };

  // ---------- OWNER/HOST ENFORCEMENT ----------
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

  // ---------- LEAGUE ACTIONS ----------
  const joinLeague = async (codeRaw) => {
    if (!user?.uid) return setLeagueStatus("Log in first.");
    const code = (codeRaw || leagueCodeInput).trim().toUpperCase();
    if (!code) return setLeagueStatus("Enter a league code.");

    setLeagueStatus("Joining league...");
    try {
      const snap = await get(ref(db, `leagues/${code}`));
      if (!snap.exists()) return setLeagueStatus("League not found.");

      const dn = (effectiveDisplayName || profileName || "").trim() || "Player";

      const updatesObj = {};
      updatesObj[`leagues/${code}/members/${user.uid}`] = { uid: user.uid, name: dn, joinedAt: Date.now() };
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
        phase: "draft", // ✅ NEW
        season: { week: 1 }, // ✅ NEW
        settings: { teamCount, timerSeconds },
        members: { [user.uid]: { uid: user.uid, name: dn, joinedAt: Date.now() } },
        roomCode: code
      };

      const initialOrder = TEAM_SLOTS.slice(0, teamCount);
      const roomObj = {
        createdAt: Date.now(),
        hostId: user.uid,
        settings: { teamCount, timerSeconds, started: false, paused: false, allowAutoPick: true, draftOrder: initialOrder },
        slots: {},
        players: initialPlayersObj,
        teams: TEAM_SLOTS.slice(0, teamCount).map((n) => ({ name: n, squadIds: [] })),
        picks: [],
        state: { overallPick: 1, round: 1, pickInRound: 1, onTheClockTeam: initialOrder[0], clockEndsAt: 0 }
      };

      const updatesObj = {};
      updatesObj[`leagues/${code}`] = leagueObj;
      updatesObj[`userLeagues/${user.uid}/${code}`] = true;
      updatesObj[`rooms/${code}`] = roomObj;

      await update(ref(db), updatesObj);

      setLeagueStatus(`League created: ${code}`);
      setActiveLeagueCode(code);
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

  // ---------- ROOM SUBSCRIPTIONS ----------
  const roomPath = useMemo(() => {
    const code = roomCode.trim();
    return code ? `rooms/${code}` : null;
  }, [roomCode]);

  const roomRef = useMemo(() => (roomPath ? ref(db, roomPath) : null), [roomPath]);

  useEffect(() => {
    if (!joined || !roomRef) return;
    const unsub = onValue(roomRef, (snap) => setRoomData(snap.val() || null));
    return () => unsub();
  }, [joined, roomRef]);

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

  useEffect(() => {
    if (!joined) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [joined]);

  // ---------- DERIVED ROOM ----------
  const teamCount = roomData?.settings?.teamCount ?? 6;
  const timerSeconds = roomData?.settings?.timerSeconds ?? 60;
  const started = !!roomData?.settings?.started;
  const paused = !!roomData?.settings?.paused;
  const allowAutoPick = roomData?.settings?.allowAutoPick ?? true;

  const activeSlots = useMemo(() => TEAM_SLOTS.slice(0, teamCount), [teamCount]);

  const draftOrder = useMemo(() => {
    const raw = roomData?.settings?.draftOrder;
    return getOrderForTeamCount(raw, teamCount);
  }, [roomData?.settings?.draftOrder, teamCount]);

  const isHost = roomData?.hostId === clientId;

  const slotLabel = (slotId) => {
    const n = roomData?.slots?.[slotId]?.name;
    const cleaned = typeof n === "string" ? n.trim() : "";
    return cleaned ? cleaned : slotId;
  };

  // preview helpers
  const previewTeamCount = previewRoom?.settings?.teamCount ?? 6;
  const previewActiveSlots = useMemo(() => TEAM_SLOTS.slice(0, previewTeamCount), [previewTeamCount]);
  const previewSlots = useMemo(() => previewRoom?.slots ?? EMPTY_OBJ, [previewRoom?.slots]);
  const getPreviewSlotStatus = useMemo(() => (slotId) => previewSlots[slotId] || null, [previewSlots]);

  const previewSlotLabel = (slotId) => {
    const n = previewSlots?.[slotId]?.name;
    const cleaned = typeof n === "string" ? n.trim() : "";
    return cleaned ? cleaned : slotId;
  };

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

  const playersArray = useMemo(() => {
    const p = roomData?.players;
    return p ? Object.values(p) : EMPTY_ARR;
  }, [roomData?.players]);

  const playersObj = roomData?.players ?? EMPTY_OBJ;

  const playerById = useMemo(() => {
    const m = new Map();
    for (const p of playersArray) m.set(String(p.id), p);
    return m;
  }, [playersArray]);

  const teams = roomData?.teams || activeSlots.map((name) => ({ name, squadIds: [] }));
  const picks = roomData?.picks ?? EMPTY_PICKS;

  const pickLookup = useMemo(() => {
    const m = new Map();
    for (const p of picks) m.set(`${p.round}_${p.team}`, p);
    return m;
  }, [picks]);

  const overallPick = roomData?.state?.overallPick ?? 1;
  const round = roomData?.state?.round ?? 1;
  const pickInRound = roomData?.state?.pickInRound ?? 1;
  const onTheClockTeam = roomData?.state?.onTheClockTeam ?? draftOrder[0];
  const clockEndsAt = roomData?.state?.clockEndsAt ?? 0;

  const expectedTeam = useMemo(
    () => currentPickTeamName(draftOrder, round, pickInRound),
    [draftOrder, round, pickInRound]
  );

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

    if (needOnly && iAmInSlot) list = list.filter((p) => (myDeficits[p.role] ?? 0) > 0);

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

  const history = useMemo(() => {
    const arr = [...(picks || EMPTY_PICKS)];
    arr.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
    return arr.slice(0, 20);
  }, [picks]);
  const latestPick = history.length ? history[0] : null;

  // ---------- ACTIONS ----------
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
        if (!lg.exists()) return setStatus("Room/League not found.");

        const ownerUid = lg.val()?.ownerUid;
        const tc = lg.val()?.settings?.teamCount ?? 6;
        const ts = lg.val()?.settings?.timerSeconds ?? 60;

        const initialOrder = TEAM_SLOTS.slice(0, tc);
        await set(ref(db, `rooms/${code}`), {
          createdAt: Date.now(),
          hostId: ownerUid || clientId,
          settings: { teamCount: tc, timerSeconds: ts, started: false, paused: false, allowAutoPick: true, draftOrder: initialOrder },
          slots: {},
          players: initialPlayersObj,
          teams: TEAM_SLOTS.slice(0, tc).map((n) => ({ name: n, squadIds: [] })),
          picks: [],
          state: { overallPick: 1, round: 1, pickInRound: 1, onTheClockTeam: initialOrder[0], clockEndsAt: 0 }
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
          room.slots[teamSlot] = { claimedBy: clientId, name: dn, ready: false, joinedAt: Date.now() };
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
        state: { overallPick: 1, round: 1, pickInRound: 1, onTheClockTeam: nextOrder[0], clockEndsAt: 0 }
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

    if (claimedCount < teamCount) return setStatus(`Need ${teamCount} claimed slots before starting.`);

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
        room.state = { overallPick: 1, round: 1, pickInRound: 1, onTheClockTeam: order[0], clockEndsAt: 0 };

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

        if (room.players?.[pid]) room.players[pid] = { ...room.players[pid], drafted: false, owner: "" };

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

  // host-triggered autopick when timer hits 0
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
            const candidates = available.filter((p) => p.role === rp.role).sort((a, b) => a.name.localeCompare(b.name));
            if (candidates.length) {
              chosen = candidates[0];
              break;
            }
          }

          if (!chosen) {
            const anyValid = available
              .filter((p) => (roleCounts[p.role] ?? 0) < (ROLE_LIMITS[p.role] ?? 0))
              .sort((a, b) => a.name.localeCompare(b.name));
            if (anyValid.length) chosen = anyValid[0];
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

  // ---------- NEW: FINALIZE DRAFT -> START SEASON ----------
  
  // ---------- SEASON: SCHEDULE GENERATOR ----------
  // Round-robin "circle method" + extend to fixed weeks (12) by flipping home/away on repeats.
  const generateRegularSeasonSchedule = (teamNames, weeksRegular = 12) => {
    const teams = (teamNames || []).filter(Boolean).slice(0);
    if (teams.length < 2) return [];

    const list = teams.slice(0);
    const hadOdd = list.length % 2 === 1;
    if (hadOdd) list.push("BYE");

    const n = list.length; // even
    const rounds = n - 1;

    const fixed = list[0];
    let rotating = list.slice(1);

    // Base round-robin rounds (circle method)
    const baseRounds = [];
    for (let r = 0; r < rounds; r++) {
      const left = [fixed, ...rotating.slice(0, n / 2 - 1)];
      const right = rotating.slice(n / 2 - 1).slice().reverse();

      const matchups = [];
      for (let i = 0; i < n / 2; i++) {
        const a = left[i];
        const b = right[i];
        if (a === "BYE" || b === "BYE") continue;

        // balance home/away within base
        const home = r % 2 === 0 ? a : b;
        const away = r % 2 === 0 ? b : a;
        matchups.push({ home, away });
      }

      baseRounds.push(matchups);

      // rotate
      rotating = [rotating[rotating.length - 1], ...rotating.slice(0, rotating.length - 1)];
    }

    // If base already meets weeksRegular, truncate
    if (baseRounds.length >= weeksRegular) {
      return baseRounds.slice(0, weeksRegular).map((m, i) => ({ week: i + 1, matchups: m }));
    }

    // ----- Smarter extension to fixed weeks (spreads rematches out) -----
    // We pick which base round to repeat next using a penalty:
    // - Big penalty if a matchup happened recently (last 2 weeks)
    // - Smaller penalty for overall repeat count
    // - Flip home/away on repeat to keep it fair
    const key = (a, b) => {
      const x = String(a), y = String(b);
      return x < y ? `${x}|${y}` : `${y}|${x}`;
    };

    const playedCount = new Map();   // pairKey -> times played
    const lastPlayed = new Map();    // pairKey -> last week number

    const out = [];
    const applyWeek = (weekNum, matchups) => {
      out.push({ week: weekNum, matchups });
      for (const mu of matchups) {
        const k = key(mu.home, mu.away);
        playedCount.set(k, (playedCount.get(k) || 0) + 1);
        lastPlayed.set(k, weekNum);
      }
    };

    // Seed with base rounds in order first (no duplicates yet)
    for (let w = 0; w < baseRounds.length; w++) {
      applyWeek(w + 1, baseRounds[w]);
    }

    // Now extend remaining weeks
    while (out.length < weeksRegular) {
      const weekNum = out.length + 1;

      // Consider each base round as a candidate to repeat next.
      // We'll flip home/away on repeats with odd repeat index for fairness.
      let bestIdx = 0;
      let bestFlip = false;
      let bestScore = Infinity;

      for (let idx = 0; idx < baseRounds.length; idx++) {
        // Determine how many times we've already used this round in the extension phase
        // We'll approximate by using weekNum to alternate flips globally (keeps deterministic).
        for (const flip of [false, true]) {
          const cand = flip ? baseRounds[idx].map(({ home, away }) => ({ home: away, away: home })) : baseRounds[idx];

          let score = 0;
          for (const mu of cand) {
            const k = key(mu.home, mu.away);
            const cnt = playedCount.get(k) || 0;
            const lp = lastPlayed.get(k) || 0;

            // Recent rematch penalties
            if (lp === weekNum - 1) score += 100; // immediate rematch (avoid)
            else if (lp === weekNum - 2) score += 30;

            // Repeat count penalty
            score += cnt * 8;

            // Tiny penalty to keep home/away varied (prefer flipping sometimes)
            if (flip) score += 0.5;
          }

          if (score < bestScore) {
            bestScore = score;
            bestIdx = idx;
            bestFlip = flip;
          }
        }
      }

      const chosen = bestFlip
        ? baseRounds[bestIdx].map(({ home, away }) => ({ home: away, away: home }))
        : baseRounds[bestIdx];

      applyWeek(weekNum, chosen);
    }

    return out;
  };

  const buildPlayoffSchedule = (teamCount) => {
    // Week 13: semis (top 4)   Week 14: finals
    if (teamCount >= 4) {
      return {
        13: {
          type: "semifinals",
          matchups: [
            { id: "SF1", homeSeed: 1, awaySeed: 4 },
            { id: "SF2", homeSeed: 2, awaySeed: 3 }
          ]
        },
        14: {
          type: "final",
          matchups: [{ id: "F1", homeFrom: "SF1", awayFrom: "SF2" }]
        }
      };
    }
    // If fewer than 4 teams, fall back to a single final (top 2) in week 14
    return {
      14: { type: "final", matchups: [{ id: "F1", homeSeed: 1, awaySeed: 2 }] }
    };
  };


const hostFinalizeDraftStartSeason = async () => {
    const code = roomCode.trim().toUpperCase();
    if (!code || !isHost) return;
    setSeasonStatus("");

    try {
      const [lgSnap, roomSnap] = await Promise.all([get(ref(db, `leagues/${code}`)), get(ref(db, `rooms/${code}`))]);
      if (!lgSnap.exists()) return setSeasonStatus("League not found.");
      if (!roomSnap.exists()) return setSeasonStatus("Room not found.");

      const lg = lgSnap.val();
      const room = roomSnap.val();

      const tc = room?.settings?.teamCount ?? lg?.settings?.teamCount ?? 6;
      const teamList = (room?.teams || TEAM_SLOTS.slice(0, tc).map((n) => ({ name: n, squadIds: [] }))).slice(0, tc);
      const players = room?.players || EMPTY_OBJ;
      const slots = room?.slots || EMPTY_OBJ;

      // Build rosters snapshot for season
      const rostersByTeam = {};
      for (const t of teamList) {
        const ids = t.squadIds || [];
        rostersByTeam[t.name] = ids.map((id) => {
          const p = players[String(id)];
          return p ? { id: p.id, name: p.name, role: p.role } : { id, name: `#${id}`, role: "UNK" };
        });
      }

      // Who owns each team slot (uid) for season permissions (from room slots)
      const ownersByTeam = {};
      Object.keys(slots).forEach((slotId) => {
        ownersByTeam[slotId] = slots[slotId]?.claimedBy || "";
      });

      // Initialize empty lineup for week 1
      const lineupsWeek1 = {};
      teamList.forEach((t) => {
        lineupsWeek1[t.name] = {
          starters: [],
          bench: (t.squadIds || []).slice(0), // start with everyone on bench
          startersBySlot: {},
          locked: false,
          lockedAt: 0,
          lastSavedAt: 0
        };
      });


      // Build regular season schedule (weeks 1-12) and playoff placeholders (weeks 13-14)
      // Only generate once.
      const scheduleAlready = !!lg?.season?.scheduleGeneratedAt;
      const teamNames = teamList.map((t) => t.name);
      const regular = generateRegularSeasonSchedule(teamNames, 12);
      const playoffs = buildPlayoffSchedule(tc);

      const updatesObj = {};

      if (!scheduleAlready) {
        updatesObj[`leagues/${code}/season/config/weeksRegular`] = 12;
        updatesObj[`leagues/${code}/season/config/weekSemis`] = 13;
        updatesObj[`leagues/${code}/season/config/weekFinal`] = 14;
        updatesObj[`leagues/${code}/season/config/playoffTeams`] = tc >= 4 ? 4 : 2;

        regular.forEach((w) => {
          updatesObj[`leagues/${code}/season/schedule/${w.week}`] = { type: "regular", matchups: w.matchups };
        });
        Object.keys(playoffs).forEach((wk) => {
          updatesObj[`leagues/${code}/season/schedule/${wk}`] = playoffs[wk];
        });
        updatesObj[`leagues/${code}/season/scheduleGeneratedAt`] = Date.now();
      }
      updatesObj[`leagues/${code}/phase`] = "season";
      updatesObj[`leagues/${code}/season/week`] = lg?.season?.week ?? 1;
      updatesObj[`leagues/${code}/season/teamCount`] = tc;
      updatesObj[`leagues/${code}/season/ownersByTeam`] = ownersByTeam;
      updatesObj[`leagues/${code}/season/rostersByTeam`] = rostersByTeam;
      updatesObj[`leagues/${code}/season/lineups/${lg?.season?.week ?? 1}`] = lineupsWeek1;
      updatesObj[`leagues/${code}/season/finalizedAt`] = Date.now();

      await update(ref(db), updatesObj);

      setSeasonStatus("Season started! Switch to the Season tab.");
      setTab("season");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Finalize failed. Check console.");
    }
  };

  // ---------- SEASON: LINEUP TOGGLE ----------
  const mySeasonTeamSlot = teamSlot; // same slot id used in draft
  const myRoster = useMemo(() => {
    const roster = activeLeague?.season?.rostersByTeam?.[mySeasonTeamSlot] || EMPTY_ARR;
    // normalize
    return Array.isArray(roster) ? roster : EMPTY_ARR;
  }, [activeLeague?.season?.rostersByTeam, mySeasonTeamSlot]);

  const myLineup = useMemo(() => {
    const w = seasonWeek;
    const lu = activeLeague?.season?.lineups?.[w]?.[mySeasonTeamSlot] || null;
    return lu;
  }, [activeLeague?.season?.lineups, seasonWeek, mySeasonTeamSlot]);

  const canEditMyLineup = useMemo(() => {
    const owners = activeLeague?.season?.ownersByTeam || EMPTY_OBJ;
    return owners?.[mySeasonTeamSlot] === user?.uid;
  }, [activeLeague?.season?.ownersByTeam, mySeasonTeamSlot, user?.uid]);


  // ESPN-style slot lineup (customize if you want)
  const STARTING_XI_SLOTS = [
    { id: "WK", label: "WK", accepts: ["WK"] },
    { id: "BAT1", label: "BAT", accepts: ["BAT", "WK"] },
    { id: "BAT2", label: "BAT", accepts: ["BAT", "WK"] },
    { id: "BAT3", label: "BAT", accepts: ["BAT", "WK"] },
    { id: "AR1", label: "ALLROUND", accepts: ["ALLROUND"] },
    { id: "AR2", label: "ALLROUND", accepts: ["ALLROUND"] },
    { id: "BOWL1", label: "BOWL", accepts: ["BOWL"] },
    { id: "BOWL2", label: "BOWL", accepts: ["BOWL"] },
    { id: "BOWL3", label: "BOWL", accepts: ["BOWL"] },
    { id: "FLEX1", label: "FLEX", accepts: ["BAT", "BOWL", "ALLROUND", "WK"] },
    { id: "FLEX2", label: "FLEX", accepts: ["BAT", "BOWL", "ALLROUND", "WK"] }
  ];
  const STARTER_CAP = STARTING_XI_SLOTS.length;

  const getRosterPlayer = (id) => myRoster.find((x) => String(x.id) === String(id)) || null;

  const roleOf = (id) => getRosterPlayer(id)?.role || null;

  const normalizeLineup = (cur) => {
    const bench = Array.isArray(cur?.bench) ? cur.bench.slice(0) : [];
    let startersBySlot = cur?.startersBySlot && typeof cur.startersBySlot === "object" ? { ...cur.startersBySlot } : null;

    if (!startersBySlot) {
      const startersArr = Array.isArray(cur?.starters) ? cur.starters.slice(0) : [];
      startersBySlot = {};
      for (const s of STARTING_XI_SLOTS) startersBySlot[s.id] = null;

      const remaining = startersArr.slice(0);

      // strict fit pass
      for (const slot of STARTING_XI_SLOTS) {
        const idx = remaining.findIndex((pid) => slot.accepts.includes(roleOf(pid)));
        if (idx >= 0) startersBySlot[slot.id] = remaining.splice(idx, 1)[0];
      }

      // leftover pass
      for (const pid of remaining) {
        const s2 = STARTING_XI_SLOTS.find((s) => !startersBySlot[s.id] && s.accepts.includes(roleOf(pid)));
        if (s2) startersBySlot[s2.id] = pid;
        else bench.push(pid);
      }
    }

    for (const s of STARTING_XI_SLOTS) {
      if (!(s.id in startersBySlot)) startersBySlot[s.id] = null;
    }

    const starterIds = new Set(Object.values(startersBySlot).filter(Boolean).map((x) => String(x)));
    const nextBench = bench.filter((x) => !starterIds.has(String(x)));

    return { startersBySlot, bench: nextBench };
  };

  const findPlayerSlot = (playerId, startersBySlot) => {
    const pid = String(playerId);
    for (const s of STARTING_XI_SLOTS) {
      if (String(startersBySlot?.[s.id] || "") === pid) return s.id;
    }
    return null;
  };

  const placeInSlot = async (playerId, toSlotId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");

    const w = seasonWeek;
    setSeasonStatus("");

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;
        const { startersBySlot, bench } = normalizeLineup(cur);

        const pid = String(playerId);
        const role = roleOf(pid);
        const slot = STARTING_XI_SLOTS.find((s) => s.id === toSlotId);
        if (!slot || !role || !slot.accepts.includes(role)) return cur;

        // remove from its current slot if any
        const fromSlot = findPlayerSlot(pid, startersBySlot);
        if (fromSlot) startersBySlot[fromSlot] = null;

        // remove from bench
        let nextBench = bench.filter((x) => String(x) !== pid);

        // swap destination occupant to bench
        const destOcc = startersBySlot[toSlotId];
        if (destOcc) nextBench = nextBench.concat([destOcc]);

        startersBySlot[toSlotId] = Number.isFinite(Number(pid)) ? Number(pid) : playerId;

        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);

        return { ...cur, startersBySlot, starters: startersArr, bench: nextBench };
      });

      setSeasonMoveId(null);
      showSavedToast("Saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Lineup update failed.");
    }
  };

  const sendToBench = async (playerId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");

    const w = seasonWeek;
    setSeasonStatus("");

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;
        const { startersBySlot, bench } = normalizeLineup(cur);
        const pid = String(playerId);

        const fromSlot = findPlayerSlot(pid, startersBySlot);
        if (fromSlot) startersBySlot[fromSlot] = null;

        const nextBench = bench.map(String).includes(pid) ? bench : [...bench, playerId];
        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);

        return { ...cur, startersBySlot, starters: startersArr, bench: nextBench };
      });

      setSeasonMoveId(null);
      showSavedToast("Saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Lineup update failed.");
    }
  };

  const moveToStarterSlot = async (playerId, toSlotId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;
    setSeasonStatus("");

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;

        const { startersBySlot, bench } = normalizeLineup(cur);
        const pid = String(playerId);

        const role = roleOf(pid);
        const slot = STARTING_XI_SLOTS.find((s) => s.id === toSlotId);
        if (!slot || !role || !slot.accepts.includes(role)) return cur;

        const fromSlot = findPlayerSlot(pid, startersBySlot);

        // Remove from bench if needed
        let nextBench = bench.filter((x) => String(x) !== pid);

        const destOcc = startersBySlot[toSlotId];

        if (fromSlot) {
          if (fromSlot === toSlotId) return cur;

          if (destOcc) {
            // starter-to-starter swap ONLY if dest occupant fits the fromSlot
            const dor = roleOf(destOcc);
            const fromSlotDef = STARTING_XI_SLOTS.find((s) => s.id === fromSlot);
            if (!fromSlotDef || !dor || !fromSlotDef.accepts.includes(dor)) return cur;

            startersBySlot[toSlotId] = Number.isFinite(Number(pid)) ? Number(pid) : playerId;
            startersBySlot[fromSlot] = destOcc;
          } else {
            startersBySlot[toSlotId] = Number.isFinite(Number(pid)) ? Number(pid) : playerId;
            startersBySlot[fromSlot] = null;
          }
        } else {
          // from bench -> place into slot, swap dest occupant to bench
          if (destOcc) nextBench = nextBench.concat([destOcc]);
          startersBySlot[toSlotId] = Number.isFinite(Number(pid)) ? Number(pid) : playerId;
        }

        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);
        return { ...cur, startersBySlot, starters: startersArr, bench: nextBench, lastSavedAt: Date.now() };
      });

      setSeasonMoveId(null);
      showSavedToast("Saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Lineup update failed.");
    }
  };

  const moveToBenchOnly = async (playerId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;
    setSeasonStatus("");

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;
        const { startersBySlot, bench } = normalizeLineup(cur);
        const pid = String(playerId);

        const fromSlot = findPlayerSlot(pid, startersBySlot);
        if (!fromSlot) return cur;

        startersBySlot[fromSlot] = null;
        const nextBench = bench.map(String).includes(pid) ? bench : [...bench, playerId];
        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);

        return { ...cur, startersBySlot, starters: startersArr, bench: nextBench, lastSavedAt: Date.now() };
      });

      setSeasonMoveId(null);
      showSavedToast("Saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Lineup update failed.");
    }
  };

  const swapWithBench = async (starterPlayerId, benchPlayerId) => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;
    setSeasonStatus("");

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;

        const { startersBySlot, bench } = normalizeLineup(cur);
        const sid = String(starterPlayerId);
        const bid = String(benchPlayerId);

        const fromSlot = findPlayerSlot(sid, startersBySlot);
        if (!fromSlot) return cur;

        // bench player must fit the starter's slot
        const dor = roleOf(bid);
        const fromSlotDef = STARTING_XI_SLOTS.find((s) => s.id === fromSlot);
        if (!fromSlotDef || !dor || !fromSlotDef.accepts.includes(dor)) return cur;

        // bench must contain the bench player
        if (!bench.map(String).includes(bid)) return cur;

        // perform swap
        startersBySlot[fromSlot] = Number.isFinite(Number(bid)) ? Number(bid) : benchPlayerId;

        let nextBench = bench.filter((x) => String(x) !== bid);
        nextBench = nextBench.map(String).includes(sid) ? nextBench : [...nextBench, starterPlayerId];

        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);
        return { ...cur, startersBySlot, starters: startersArr, bench: nextBench, lastSavedAt: Date.now() };
      });

      setSeasonMoveId(null);
      showSavedToast("Saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Swap failed.");
    }
  };

  
  const getLineupWarnings = () => {
    const phaseNow = activeLeague?.phase || "draft";
    if (phaseNow !== "season") return [];

    const norm = normalizeLineup(myLineup || {});
    const startersBySlot = norm.startersBySlot || {};
    const bench = norm.bench || [];

    const warnings = [];

    const wkId = startersBySlot["WK"];
    if (!wkId) warnings.push("Need a WK in your Starting XI.");

    const filled = Object.values(startersBySlot).filter(Boolean).length;
    if (filled < STARTER_CAP) warnings.push(`Only ${filled}/${STARTER_CAP} starting slots filled.`);

    // Role distribution warning (soft)
    const counts = { BAT: 0, BOWL: 0, ALLROUND: 0, WK: 0 };
    Object.values(startersBySlot).forEach((pid) => {
      const r = pid ? roleOf(pid) : null;
      if (r && counts[r] != null) counts[r] += 1;
    });

    if (counts.BOWL < 3) warnings.push("Consider adding more BOWL to your Starting XI (recommended: 3+).");
    if (counts.BAT < 3) warnings.push("Consider adding more BAT to your Starting XI (recommended: 3+).");

    if ((bench || []).length === 0 && myRoster.length > 0) warnings.push("Bench is empty (double-check you didn’t lose players).");

    return warnings;
  };

  const showSavedToast = (msg = "Saved.") => {
    setSeasonStatus(msg);
    window.clearTimeout(showSavedToast._t);
    showSavedToast._t = window.setTimeout(() => setSeasonStatus(""), 1500);
  };

  const saveLineupConfirmation = async () => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;
        const norm = normalizeLineup(cur || {});
        return { ...(cur || {}), ...norm, lastSavedAt: Date.now() };
      });
      showSavedToast("Lineup saved.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Save failed.");
    }
  };

  const toggleLineupLock = async () => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        const locked = !!cur?.locked;
        // allow unlock (no deadline yet)
        return { ...(cur || {}), locked: !locked, lockedAt: !locked ? Date.now() : 0 };
      });
      setSeasonMoveId(null);
      showSavedToast("Updated.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Lock update failed.");
    }
  };

  const autoFillBestLineup = async () => {
    const code = (activeLeagueCode || "").trim().toUpperCase();
    if (!code) return;
    if (!canEditMyLineup) return setSeasonStatus("You don’t own this team slot in season.");
    const w = seasonWeek;

    try {
      await runTransaction(ref(db, `leagues/${code}/season/lineups/${w}/${mySeasonTeamSlot}`), (cur) => {
        if (cur?.locked) return cur;

        const norm = normalizeLineup(cur || {});
        const startersBySlot = { ...(norm.startersBySlot || {}) };

        // Pool: every roster player id
        const pool = myRoster
          .map((p) => p.id)
          .filter((id) => id != null)
          .slice(0);

        // Sort pool to be deterministic (name asc)
        pool.sort((a, b) => {
          const pa = getRosterPlayer(a);
          const pb = getRosterPlayer(b);
          return (pa?.name || "").localeCompare(pb?.name || "");
        });

        const used = new Set();

        // helper: pick first player matching accepted roles and not used
        const pick = (accepts) => {
          const idx = pool.findIndex((id) => {
            if (used.has(String(id))) return false;
            const r = roleOf(id);
            return r && accepts.includes(r);
          });
          if (idx < 0) return null;
          const id = pool[idx];
          used.add(String(id));
          return id;
        };

        // Fill slots in order (specialized first, then flex)
        for (const slot of STARTING_XI_SLOTS) startersBySlot[slot.id] = null;

        for (const slot of STARTING_XI_SLOTS) {
          const id = pick(slot.accepts);
          if (id) startersBySlot[slot.id] = id;
        }

        // Remaining to bench
        const startersArr = STARTING_XI_SLOTS.map((s) => startersBySlot[s.id]).filter(Boolean);
        const starterSet = new Set(startersArr.map((x) => String(x)));
        const bench = pool.filter((id) => !starterSet.has(String(id)));

        return { ...(cur || {}), startersBySlot, starters: startersArr, bench, lastSavedAt: Date.now() };
      });

      setSeasonMoveId(null);
      showSavedToast("Auto-filled lineup.");
    } catch (e) {
      console.error(e);
      setSeasonStatus("Auto-fill failed.");
    }
  };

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
          <p>Sign in to create/join leagues.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 520, margin: "0 auto" }}>
            <button className="google-btn" onClick={loginWithGoogle}>
              Continue with Google
            </button>

            {!showEmailLogin ? (
              <button style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(true)}>
                Continue with Email
              </button>
            ) : (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <button className={authMode === "login" ? "active" : ""} onClick={() => setAuthMode("login")}>
                    Login
                  </button>
                  <button className={authMode === "signup" ? "active" : ""} onClick={() => setAuthMode("signup")}>
                    Sign Up
                  </button>
                </div>

                {authMode === "signup" && (
                  <>
                    <label style={{ display: "block", marginBottom: 6 }}>Display Name</label>
                    <input className="search-box" value={profileName} onChange={(e) => setProfileName(e.target.value)} />
                  </>
                )}

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Email</label>
                <input className="search-box" value={email} onChange={(e) => setEmail(e.target.value)} />

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Password</label>
                <input className="search-box" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />

                <button style={{ marginTop: 14 }} onClick={authMode === "signup" ? createAccount : login}>
                  {authMode === "signup" ? "Create Account" : "Login"}
                </button>

                <button className="mini" style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(false)}>
                  Back
                </button>
              </div>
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
                <input className="search-box" value={newLeagueName} onChange={(e) => setNewLeagueName(e.target.value)} />

                <div style={{ display: "flex", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
                  <label>
                    Teams:
                    <select value={newLeagueTeams} onChange={(e) => setNewLeagueTeams(Number(e.target.value))} style={{ marginLeft: 8 }}>
                      {Array.from({ length: 11 }, (_, i) => i + 2).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Timer (s):
                    <input type="number" value={newLeagueTimer} onChange={(e) => setNewLeagueTimer(Number(e.target.value))} style={{ marginLeft: 8, width: 90 }} />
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
                        navigator.clipboard?.writeText(activeLeagueCode).catch(() => {});
                      }}
                    >
                      Copy
                    </button>{" "}
                    <button
                      className="mini"
                      onClick={() => {
                        const url = `${window.location.origin}/join/${activeLeagueCode}`;
                        navigator.clipboard?.writeText(url).catch(() => {});
                        setLeagueStatus("Invite link copied!");
                      }}
                    >
                      Copy Invite Link
                    </button>
                  </div>
                ) : null}
              </div>

              <div style={{ background: "#fff", borderRadius: 12, padding: 12 }}>
                <h2 style={{ marginTop: 0 }}>Join League</h2>

                <label style={{ display: "block", marginBottom: 6 }}>League Code</label>
                <input className="search-box" value={leagueCodeInput} onChange={(e) => setLeagueCodeInput(e.target.value)} placeholder="e.g. L-AB12CD" />

                <button style={{ marginTop: 12 }} onClick={() => joinLeague()}>
                  Join
                </button>
              </div>
            </div>

            {leagueStatus ? <p style={{ marginTop: 10 }}>{leagueStatus}</p> : null}
            {deepLinkStatus ? <p style={{ marginTop: 6, opacity: 0.9 }}>{deepLinkStatus}</p> : null}

            <hr style={{ margin: "16px 0" }} />

            <h2 style={{ marginTop: 0 }}>My Leagues</h2>
            {myLeagueCodes.length === 0 ? (
              <div style={{ opacity: 0.8 }}>No leagues yet. Create one or join with a code.</div>
            ) : (
              <div className="slot-grid" style={{ marginTop: 10 }}>
                {myLeagueCodes.map((code) => {
                  const lg = leaguesByCode[code];
                  const title = lg?.name || code;
                  const phase = lg?.phase || "draft";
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
                        setSeasonStatus("");
                        await enforceOwnerAsHost(code);
                      }}
                      title="Open league"
                    >
                      <div style={{ fontWeight: 800 }}>{title}</div>
                      <div style={{ fontSize: 12, opacity: 0.85 }}>
                        Code: {code} • Phase: {phase} • Teams: {lg?.settings?.teamCount ?? 6} • Timer: {lg?.settings?.timerSeconds ?? 60}s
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
          <h1>Fantasy IPL</h1>
          <p>
            League code: <b>{activeLeagueCode || code || "-"}</b> • Phase: <b>{activeLeague?.phase || "draft"}</b>
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
            <button className="mini" onClick={() => setScreen("leagues")}>
              Back to Leagues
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
            <input className="search-box" value={roomCode} onChange={(e) => setRoomCode(e.target.value)} disabled={!!activeLeagueCode} />

            <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Your Name</label>
            <input className="search-box" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={effectiveDisplayName || "Your name"} />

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

              {selectedTaken ? <div style={{ marginTop: 10, color: "#c0392b" }}>That slot is taken. Pick an open slot.</div> : null}
            </div>

            <button style={{ marginTop: 14 }} onClick={joinRoom}>
              Join Room
            </button>

            {status ? <p style={{ marginTop: 10 }}>{status}</p> : null}
            {deepLinkStatus ? <p style={{ marginTop: 6, opacity: 0.9 }}>{deepLinkStatus}</p> : null}
          </div>
        </div>
      </div>
    );
  }

  // ---------- DRAFT ROOM + SEASON TAB ----------
  const isMyTurn = started && !paused && iAmInSlot && teamSlot === expectedTeam;

  const toggleTeamCollapse = (slotId) => setCollapsedTeams((prev) => ({ ...prev, [slotId]: !prev[slotId] }));
  const isTeamCollapsed = (slotId) => (collapsedTeams[slotId] ?? isMobileNow());

  const phase = activeLeague?.phase || "draft";

  return (
    <div className="App">
      <header>
        <h1>Fantasy IPL</h1>

        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginBottom: 10 }}>
          <button className="mini" onClick={() => setScreen("leagues")}>
            Back to Leagues
          </button>
          <button className="mini" onClick={logout}>
            Log out
          </button>
        </div>

        <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <button className={tab === "draft" ? "active" : ""} onClick={() => setTab("draft")}>
            Draft
          </button>
          <button className={tab === "season" ? "active" : ""} onClick={() => setTab("season")}>
            Season (My Team)
          </button>
        </div>

        <div style={{ opacity: 0.9, textAlign: "center" }}>
          League: <b>{activeLeague?.name || activeLeagueCode || roomCode.trim().toUpperCase()}</b> • Phase: <b>{phase}</b>
        </div>

        {tab === "draft" ? (
          <>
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
                  Need: {neededRolesSorted.length ? neededRolesSorted.map((x) => `${x.role}(${x.deficit})`).join(", ") : "Balanced"}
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
              <button
                className="mini"
                onClick={() => {
                  const url = `${window.location.origin}/join/${roomCode.trim().toUpperCase()}`;
                  navigator.clipboard?.writeText(url).catch(() => {});
                  setStatus("Invite link copied!");
                }}
              >
                Copy Invite Link
              </button>
            </div>

            {isHost && (
              <div style={{ marginTop: 14, padding: 10, background: "#fff", borderRadius: 10 }}>
                <h3 style={{ margin: "4px 0 10px" }}>Host Controls</h3>

                <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
                  <label>
                    Teams:
                    <select value={hostTeamCountInput} onChange={(e) => setHostTeamCountInput(Number(e.target.value))} style={{ marginLeft: 6 }} disabled={started}>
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
                    <input type="number" value={hostTimerInput} onChange={(e) => setHostTimerInput(Number(e.target.value))} style={{ marginLeft: 6, width: 90 }} />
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

                  <button
                    onClick={hostFinalizeDraftStartSeason}
                    disabled={phase === "season"}
                    title="Creates season rosters + lineup storage and switches league phase to season"
                  >
                    Finalize Draft → Start Season
                  </button>
                </div>

                {seasonStatus ? <div style={{ marginTop: 10 }}>{seasonStatus}</div> : null}
                <div style={{ marginTop: 8, opacity: 0.85 }}>Need <b>{teamCount}</b> slots claimed to start.</div>
              </div>
            )}
          </>
        ) : (
          <>
            <div style={{ marginTop: 12, padding: 12, background: "#fff", borderRadius: 12, maxWidth: 980, marginInline: "auto" }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <b>Season</b> • Week{" "}
                  <select value={seasonWeek} onChange={(e) => setSeasonWeek(Number(e.target.value))} style={{ marginLeft: 6 }}>
                    {Array.from({ length: 30 }, (_, i) => i + 1).map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ opacity: 0.9 }}>
                  Team: <b>{slotLabel(mySeasonTeamSlot)}</b> {canEditMyLineup ? "" : "(view only)"}
                </div>
              </div>

              {phase !== "season" ? (
                <div style={{ marginTop: 10, opacity: 0.9 }}>
                  Season hasn’t started yet. The host must click <b>Finalize Draft → Start Season</b> in the Draft tab.
                </div>
              ) : (
                <>
                  {seasonStatus ? <div style={{ marginTop: 10 }}>{seasonStatus}</div> : null}

                  
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                      <h3 style={{ margin: 0 }}>My Roster</h3>
                      {phase === "season" ? (
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                          <button
                            className="mini"
                            onClick={autoFillBestLineup}
                            disabled={!canEditMyLineup || !!(myLineup?.locked)}
                            title="Auto-fill Starting XI based on role fit"
                          >
                            Auto-Fill Best Lineup
                          </button>

                          <button
                            className="mini"
                            onClick={saveLineupConfirmation}
                            disabled={!canEditMyLineup || !!(myLineup?.locked)}
                            title="Saves lineup (confirmation like ESPN)"
                          >
                            Save
                          </button>

                          <button
                            className="mini"
                            onClick={toggleLineupLock}
                            disabled={!canEditMyLineup}
                            title="Lock lineup to prevent changes (you can unlock for now)"
                          >
                            {myLineup?.locked ? "Unlock Lineup" : "Lock Lineup"}
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div style={{ opacity: 0.85, marginTop: 6 }}>
                      ESPN-style: tap a player, then tap a slot to swap/replace. {myLineup?.locked ? "Lineup is locked." : ""}
                    </div>

                    {getLineupWarnings().length ? (
                      <div style={{ marginTop: 10, padding: 10, border: "1px solid #f1c40f", borderRadius: 10, background: "#fff8df" }}>
                        <div style={{ fontWeight: 800, marginBottom: 6 }}>Lineup Warnings</div>
                        <ul style={{ margin: 0, paddingLeft: 18 }}>
                          {getLineupWarnings().map((w, i) => (
                            <li key={i} style={{ marginBottom: 4 }}>
                              {w}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    
                    {/* ESPN-style table lineup */}
                    <div
                      style={{
                        marginTop: 10,
                        border: "1px solid rgba(0,0,0,0.12)",
                        borderRadius: 10,
                        overflow: "hidden",
                        background: "#fff"
                      }}
                    >
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "90px 1fr 110px",
                          padding: "10px 12px",
                          background: "#f6f7f9",
                          borderBottom: "1px solid rgba(0,0,0,0.10)",
                          fontWeight: 900,
                          fontSize: 12,
                          letterSpacing: 0.2
                        }}
                      >
                        <div>SLOT</div>
                        <div>PLAYER</div>
                        <div style={{ textAlign: "right" }}>ACTION</div>
                      </div>

                      {(() => {
                        const norm = normalizeLineup(myLineup || {});
                        const startersBySlot = norm.startersBySlot || {};
                        const bench = norm.bench || [];

                        const rowStyle = (isSectionBreak) => ({
                          display: "grid",
                          gridTemplateColumns: "90px 1fr 110px",
                          padding: "10px 12px",
                          alignItems: "center",
                          borderBottom: isSectionBreak ? "1px solid rgba(0,0,0,0.10)" : "1px solid rgba(0,0,0,0.06)"
                        });

                        const pillBtn = (disabled) => ({
                          justifySelf: "end",
                          padding: "6px 14px",
                          borderRadius: 999,
                          border: "1px solid #2e6cff",
                          background: disabled ? "rgba(46,108,255,0.10)" : "#fff",
                          color: "#2e6cff",
                          fontWeight: 900,
                          fontSize: 12,
                          cursor: disabled ? "not-allowed" : "pointer",
                          opacity: disabled ? 0.55 : 1
                        });

                        const playerLine = (p) => (
                          <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
                            <div style={{ fontWeight: 900, color: "#111" }}>{p.name}</div>
                            <div style={{ fontSize: 11, color: "rgba(0,0,0,0.55)" }}>{p.role}</div>
                          </div>
                        );

                        return (
                          <>
                            {/* STAR TERS section label */}
                            <div style={{ padding: "8px 12px", fontWeight: 900, fontSize: 12, color: "rgba(0,0,0,0.65)" }}>
                              STARTERS
                            </div>

                            {STARTING_XI_SLOTS.map((slot) => {
                              const pid = startersBySlot?.[slot.id];
                              const p = pid ? getRosterPlayer(pid) : null;
                              const selectedIsThis = seasonMoveId && String(seasonMoveId) === String(pid);

                              return (
                                <div key={slot.id} style={rowStyle(false)}>
                                  <div style={{ fontWeight: 900, fontSize: 12, color: "rgba(0,0,0,0.75)" }}>{slot.label}</div>

                                  <div
                                    style={{
                                      padding: "6px 8px",
                                      borderRadius: 8,
                                      border: selectedIsThis ? "2px solid rgba(46,108,255,0.55)" : "1px solid transparent",
                                      background: selectedIsThis ? "rgba(46,108,255,0.05)" : "transparent",
                                      cursor: canEditMyLineup && !myLineup?.locked && p ? "pointer" : "default"
                                    }}
                                    onClick={() => p && canEditMyLineup && !myLineup?.locked && setSeasonMoveId(String(p.id))}
                                    title={p ? "Click to select" : ""}
                                  >
                                    {p ? playerLine(p) : <span style={{ color: "rgba(0,0,0,0.45)" }}>Empty</span>}
                                  </div>

                                  {(() => {
                                    const moving = !!seasonMoveId;
                                    const sid = seasonMoveId ? String(seasonMoveId) : "";
                                    const role = sid ? roleOf(sid) : null;
                                    const fromSlot = sid ? findPlayerSlot(sid, startersBySlot) : null;

                                    const thisPid = pid ? String(pid) : "";
                                    const isThisMoving = moving && thisPid && thisPid === sid;

                                    // Can place moving player into this slot?
                                    let canHere = false;
                                    if (moving && role && slot.accepts.includes(role)) {
                                      if (!pid) {
                                        // empty slot always ok
                                        canHere = true;
                                      } else if (!fromSlot) {
                                        // moving from bench: can swap occupant to bench
                                        canHere = true;
                                      } else {
                                        // moving from another starter slot: only if occupant fits fromSlot
                                        const occRole = roleOf(thisPid);
                                        const fromDef = STARTING_XI_SLOTS.find((s) => s.id === fromSlot);
                                        canHere = !!fromDef && !!occRole && fromDef.accepts.includes(occRole);
                                      }
                                    }

                                    if (!moving) {
                                      return (
                                        <button
                                          style={pillBtn(!p || !canEditMyLineup || !!myLineup?.locked)}
                                          disabled={!p || !canEditMyLineup || !!myLineup?.locked}
                                          onClick={() => p && setSeasonMoveId(String(p.id))}
                                        >
                                          MOVE
                                        </button>
                                      );
                                    }

                                    if (isThisMoving) {
                                      return (
                                        <button
                                          style={pillBtn(false)}
                                          onClick={() => setSeasonMoveId(null)}
                                          title="Cancel move"
                                        >
                                          CANCEL
                                        </button>
                                      );
                                    }

                                    return (
                                      <button
                                        style={pillBtn(!canHere || !canEditMyLineup || !!myLineup?.locked)}
                                        disabled={!canHere || !canEditMyLineup || !!myLineup?.locked}
                                        onClick={() => canHere && moveToStarterSlot(sid, slot.id)}
                                      >
                                        HERE
                                      </button>
                                    );
                                  })()}
                                </div>
                              );
                            })}

                            {/* BENCH section label */}
                            <div style={{ padding: "8px 12px", fontWeight: 900, fontSize: 12, color: "rgba(0,0,0,0.65)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                              <span>BENCH</span>
                              {(() => {
                                const moving = !!seasonMoveId;
                                const sid = seasonMoveId ? String(seasonMoveId) : "";
                                const fromSlot = sid ? findPlayerSlot(sid, startersBySlot) : null;
                                if (!moving || !fromSlot) return null;
                                return (
                                  <button
                                    style={{
                                      padding: "6px 14px",
                                      borderRadius: 999,
                                      border: "1px solid #2e6cff",
                                      background: "#fff",
                                      color: "#2e6cff",
                                      fontWeight: 900,
                                      fontSize: 12,
                                      cursor: canEditMyLineup && !myLineup?.locked ? "pointer" : "not-allowed",
                                      opacity: canEditMyLineup && !myLineup?.locked ? 1 : 0.55
                                    }}
                                    disabled={!canEditMyLineup || !!myLineup?.locked}
                                    onClick={() => moveToBenchOnly(sid)}
                                    title="Move selected starter to bench"
                                  >
                                    HERE
                                  </button>
                                );
                              })()}
                            </div>

                            {bench.length ? (
                              bench.map((id) => {
                                const p = getRosterPlayer(id);
                                const selected = seasonMoveId && String(seasonMoveId) === String(id);
                                return (
                                  <div key={`bn-${id}`} style={rowStyle(false)}>
                                    <div style={{ fontWeight: 900, fontSize: 12, color: "rgba(0,0,0,0.60)" }}>Bench</div>

                                    <div
                                      style={{
                                        padding: "6px 8px",
                                        borderRadius: 8,
                                        border: selected ? "2px solid rgba(46,108,255,0.55)" : "1px solid transparent",
                                        background: selected ? "rgba(46,108,255,0.05)" : "transparent",
                                        cursor: canEditMyLineup && !myLineup?.locked ? "pointer" : "default"
                                      }}
                                      onClick={() => canEditMyLineup && !myLineup?.locked && setSeasonMoveId(String(id))}
                                      title="Click to select"
                                    >
                                      {p ? playerLine(p) : <span style={{ color: "rgba(0,0,0,0.55)" }}>#{id}</span>}
                                    </div>

                                    {(() => {
                                      const moving = !!seasonMoveId;
                                      const sid = seasonMoveId ? String(seasonMoveId) : "";
                                      const fromSlot = sid ? findPlayerSlot(sid, startersBySlot) : null;

                                      const benchId = String(id);
                                      const isThisMoving = moving && benchId === sid;

                                      if (!moving) {
                                        return (
                                          <button
                                            style={pillBtn(!canEditMyLineup || !!myLineup?.locked)}
                                            disabled={!canEditMyLineup || !!myLineup?.locked}
                                            onClick={() => setSeasonMoveId(String(id))}
                                          >
                                            MOVE
                                          </button>
                                        );
                                      }

                                      if (isThisMoving) {
                                        return (
                                          <button style={pillBtn(false)} onClick={() => setSeasonMoveId(null)}>
                                            CANCEL
                                          </button>
                                        );
                                      }

                                      // If moving from starters, bench rows act as swap targets INTO the starter's slot.
                                      if (fromSlot) {
                                        const benchRole = roleOf(benchId);
                                        const fromDef = STARTING_XI_SLOTS.find((s) => s.id === fromSlot);
                                        const canHere = !!fromDef && !!benchRole && fromDef.accepts.includes(benchRole);
                                        return (
                                          <button
                                            style={pillBtn(!canHere || !canEditMyLineup || !!myLineup?.locked)}
                                            disabled={!canHere || !canEditMyLineup || !!myLineup?.locked}
                                            onClick={() => canHere && swapWithBench(sid, benchId)}
                                            title="Swap with this bench player"
                                          >
                                            HERE
                                          </button>
                                        );
                                      }

                                      // moving from bench: no special meaning on other bench rows
                                      return (
                                        <button style={pillBtn(true)} disabled title="Select a starter slot (HERE) to place">
                                          --
                                        </button>
                                      );
                                    })()}
                                  </div>
                                );
                              })
                            ) : (
                              <div style={{ padding: "10px 12px", color: "rgba(0,0,0,0.55)" }}>No bench players.</div>
                            )}
                          </>
                        );
                      })()}
                    </div>
{/* move overlay removed */}
<div style={{ marginTop: 14, opacity: 0.85 }}>
                      Next upgrades: add a real deadline (auto-lock) + points scoring + matchup schedule.
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </header>

      {tab === "draft" && latestPick ? (
        <div className="draft-ticker">
          {slotLabel(latestPick.team)} drafted {playersObj[String(latestPick.playerId)]?.name || "Player"}
          {latestPick.auto ? " (AUTO)" : ""}
        </div>
      ) : null}

      {tab === "draft" ? (
        <div className="container">
          <div className={`player-list ${isMyTurn ? "myturn-panel" : ""}`}>
            <div className="panel-head">
              <h2 style={{ margin: 0 }}>Available Players ({filteredPlayers.length})</h2>

              <div className="filter-row">
                <label className="toggle">
                  <input type="checkbox" checked={needOnly} onChange={(e) => setNeedOnly(e.target.checked)} disabled={!iAmInSlot} />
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

            <input type="text" className="search-box" placeholder="Search player..." value={search} onChange={(e) => setSearch(e.target.value)} />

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
                  onClick={() => canDraft && draftPlayer(p.id)}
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

            {/* Draft Board */}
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
                    BAT: {counts.BAT}/{ROLE_LIMITS.BAT} | BOWL: {counts.BOWL}/{ROLE_LIMITS.BOWL} | ALLROUND: {counts.ALLROUND}/{ROLE_LIMITS.ALLROUND} | WK:{" "}
                    {counts.WK}/{ROLE_LIMITS.WK}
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
      ) : null}

      {status ? <div style={{ padding: 12, opacity: 0.9 }}>{status}</div> : null}
    </div>
  );
}