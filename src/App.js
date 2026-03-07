// src/App.js
import React, { useEffect, useMemo, useState } from "react";
import "./fantasy-ipl.css";
import { db, auth } from "./firebase";
import { ref, onValue, get, update } from "firebase/database";
import {
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile
} from "firebase/auth";

import { DraftPage } from "./pages/DraftPage";
import { SeasonPage } from "./pages/SeasonPage";
import { StandingsPage } from "./pages/StandingsPage";
import { TopNav } from "./components/TopNav";

function randomLeagueCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "L-";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [profileName, setProfileName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authStatus, setAuthStatus] = useState("");

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u || null);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const effectiveDisplayName =
    (user?.displayName && user.displayName.trim()) ||
    (user?.email ? user.email.split("@")[0] : "");

  const loginWithGoogle = async () => {
    setAuthStatus("");
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (e) {
      setAuthStatus(e?.message || "Google sign-in failed.");
    }
  };

  const login = async () => {
    setAuthStatus("");
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (e) {
      setAuthStatus(e?.message || "Login failed.");
    }
  };

  const createAccount = async () => {
    setAuthStatus("");
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (profileName.trim()) {
        await updateProfile(cred.user, { displayName: profileName.trim() });
      }
    } catch (e) {
      setAuthStatus(e?.message || "Signup failed.");
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
      setLeagueCodeInput("");
      setActiveLeagueCode("");
      setLeagueStatus("");
      setTab("draft");
      setMyLeagueCodes([]);
      setLeaguesByCode({});
    } catch {
      // ignore
    }
  };

  const [leagueCodeInput, setLeagueCodeInput] = useState("");
  const [activeLeagueCode, setActiveLeagueCode] = useState("");
  const [tab, setTab] = useState("draft");
  const [leagueStatus, setLeagueStatus] = useState("");

  const [newLeagueName, setNewLeagueName] = useState("");
  const [newLeagueTeams, setNewLeagueTeams] = useState(6);
  const [newLeagueTimer, setNewLeagueTimer] = useState(60);

  const [myLeagueCodes, setMyLeagueCodes] = useState([]);
  const [leaguesByCode, setLeaguesByCode] = useState({});

  const normalizedCode = useMemo(() => activeLeagueCode.trim().toUpperCase(), [activeLeagueCode]);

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
        } catch {
          // ignore
        }
      }
      if (!cancelled) setLeaguesByCode(out);
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [myLeagueCodes]);

  const openLeague = (codeRaw) => {
    const code = (codeRaw || leagueCodeInput).trim().toUpperCase();
    if (!code) return;
    setActiveLeagueCode(code);
    setLeagueCodeInput(code);
    setTab("draft");
  };

  const joinLeague = async () => {
    if (!user?.uid) return setLeagueStatus("Log in first.");
    const code = leagueCodeInput.trim().toUpperCase();
    if (!code) return setLeagueStatus("Enter a league code.");

    setLeagueStatus("Joining league...");
    try {
      const snap = await get(ref(db, `leagues/${code}`));
      if (!snap.exists()) return setLeagueStatus("League not found.");

      const dn = (effectiveDisplayName || profileName || "").trim() || "Player";

      const updatesObj = {};
      updatesObj[`leagues/${code}/members/${user.uid}`] = {
        uid: user.uid,
        name: dn,
        joinedAt: Date.now()
      };
      updatesObj[`userLeagues/${user.uid}/${code}`] = true;

      await update(ref(db), updatesObj);
      setLeagueStatus(`Joined league ${code}.`);
      openLeague(code);
    } catch (e) {
      setLeagueStatus(e?.message || "Join failed.");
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
        phase: "draft",
        season: { week: 1 },
        settings: { teamCount, timerSeconds },
        members: {
          [user.uid]: { uid: user.uid, name: dn, joinedAt: Date.now() }
        },
        roomCode: code
      };

      const updatesObj = {};
      updatesObj[`leagues/${code}`] = leagueObj;
      updatesObj[`userLeagues/${user.uid}/${code}`] = true;

      await update(ref(db), updatesObj);

      setLeagueStatus(`League created: ${code}`);
      setNewLeagueName("");
      openLeague(code);
    } catch (e) {
      setLeagueStatus(e?.message || "Create failed.");
    }
  };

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
          <p>Sign in to create or join leagues.</p>
        </header>

        <div className="container" style={{ display: "block" }}>
          <div className="player-list" style={{ maxWidth: 520, margin: "0 auto" }}>
            <button className="google-btn" onClick={loginWithGoogle} type="button">
              Continue with Google
            </button>

            {!showEmailLogin ? (
              <button style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(true)} type="button">
                Continue with Email
              </button>
            ) : (
              <div style={{ marginTop: 16 }}>
                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <button
                    className={authMode === "login" ? "active" : ""}
                    onClick={() => setAuthMode("login")}
                    type="button"
                  >
                    Login
                  </button>
                  <button
                    className={authMode === "signup" ? "active" : ""}
                    onClick={() => setAuthMode("signup")}
                    type="button"
                  >
                    Sign Up
                  </button>
                </div>

                {authMode === "signup" ? (
                  <>
                    <label style={{ display: "block", marginBottom: 6 }}>Display Name</label>
                    <input className="search-box" value={profileName} onChange={(e) => setProfileName(e.target.value)} />
                  </>
                ) : null}

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Email</label>
                <input className="search-box" value={email} onChange={(e) => setEmail(e.target.value)} />

                <label style={{ display: "block", marginTop: 12, marginBottom: 6 }}>Password</label>
                <input className="search-box" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />

                <button style={{ marginTop: 14 }} onClick={authMode === "signup" ? createAccount : login} type="button">
                  {authMode === "signup" ? "Create Account" : "Login"}
                </button>

                <button className="mini" style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(false)} type="button">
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

  return (
    <div className="app">
      <div className="top">
        <div className="title">Fantasy IPL</div>

        <div className="join" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input
            value={leagueCodeInput}
            onChange={(e) => setLeagueCodeInput(e.target.value)}
            placeholder="Enter league code"
            className="code"
          />
          <button className="primary" onClick={() => openLeague()} disabled={!leagueCodeInput.trim()} type="button">
            Open League
          </button>
          <button onClick={joinLeague} disabled={!leagueCodeInput.trim()} type="button">
            Join League
          </button>
          <button className="mini" onClick={logout} type="button">
            Sign out
          </button>
          <span className="muted" style={{ marginLeft: 6 }}>
            {effectiveDisplayName || "Signed in"}
          </span>
          {normalizedCode ? <span className="muted">League: {normalizedCode}</span> : null}
        </div>
      </div>

      <div className="panel" style={{ padding: 16, marginTop: 10 }}>
        <div style={{ fontWeight: 800, marginBottom: 10 }}>Create League</div>
        <div style={{ display: "grid", gap: 10, maxWidth: 560 }}>
          <input
            className="search-box"
            value={newLeagueName}
            onChange={(e) => setNewLeagueName(e.target.value)}
            placeholder="League name"
          />
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <label>
              Teams{" "}
              <input
                type="number"
                min="2"
                max="12"
                value={newLeagueTeams}
                onChange={(e) => setNewLeagueTeams(Number(e.target.value))}
                style={{ width: 70 }}
              />
            </label>
            <label>
              Timer (sec){" "}
              <input
                type="number"
                min="10"
                max="300"
                value={newLeagueTimer}
                onChange={(e) => setNewLeagueTimer(Number(e.target.value))}
                style={{ width: 90 }}
              />
            </label>
            <button onClick={createLeague} type="button">
              Create League
            </button>
          </div>
        </div>
        {leagueStatus ? <div style={{ marginTop: 10, opacity: 0.85 }}>{leagueStatus}</div> : null}
      </div>

      <div className="panel" style={{ padding: 16, marginTop: 12 }}>
        <div style={{ fontWeight: 800, marginBottom: 10 }}>My Leagues</div>

        {myLeagueCodes.length === 0 ? (
          <div style={{ opacity: 0.75 }}>You are not in any leagues yet.</div>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {myLeagueCodes.map((code) => {
              const lg = leaguesByCode[code];
              return (
                <div
                  key={code}
                  style={{
                    border: "1px solid rgba(255,255,255,0.08)",
                    borderRadius: 12,
                    padding: 12,
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    alignItems: "center"
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{lg?.name || "League"}</div>
                    <div style={{ opacity: 0.7, fontSize: 13 }}>
                      {code} • {lg?.phase || "draft"}
                    </div>
                  </div>

                  <button onClick={() => openLeague(code)} type="button">
                    Open
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {normalizedCode ? (
        <>
          <TopNav tab={tab} setTab={setTab} disabled={!normalizedCode} />
          {tab === "draft" ? (
            <DraftPage leagueCode={normalizedCode} />
          ) : tab === "season" ? (
            <SeasonPage leagueCode={normalizedCode} />
          ) : (
            <StandingsPage leagueCode={normalizedCode} />
          )}
        </>
      ) : null}
    </div>
  );
}
