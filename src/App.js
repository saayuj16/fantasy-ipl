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
  updateProfile,
} from "firebase/auth";

import { DraftPage }     from "./pages/DraftPage";
import { SeasonPage }    from "./pages/SeasonPage";
import { StandingsPage } from "./pages/StandingsPage";
import { LineupPage }    from "./pages/LineupPage";
import { ScoreEntryPage }from "./pages/ScoreEntryPage";
import { TopNav }        from "./components/TopNav";

function randomLeagueCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let s = "L-";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

export default function App() {
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser]               = useState(null);
  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [authMode, setAuthMode]       = useState("login");
  const [profileName, setProfileName] = useState("");
  const [email, setEmail]             = useState("");
  const [password, setPassword]       = useState("");
  const [authStatus, setAuthStatus]   = useState("");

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
    try { await signInWithPopup(auth, new GoogleAuthProvider()); }
    catch (e) { setAuthStatus(e?.message || "Google sign-in failed."); }
  };

  const login = async () => {
    setAuthStatus("");
    try { await signInWithEmailAndPassword(auth, email.trim(), password); }
    catch (e) { setAuthStatus(e?.message || "Login failed."); }
  };

  const createAccount = async () => {
    setAuthStatus("");
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (profileName.trim()) await updateProfile(cred.user, { displayName: profileName.trim() });
    } catch (e) { setAuthStatus(e?.message || "Signup failed."); }
  };

  const [leagueCodeInput, setLeagueCodeInput] = useState("");
  const [activeLeagueCode, setActiveLeagueCode] = useState("");
  const [tab,  setTab]  = useState("draft");
  const [leagueStatus, setLeagueStatus] = useState("");
  const [newLeagueName,  setNewLeagueName]  = useState("");
  const [newLeagueTeams, setNewLeagueTeams] = useState(6);
  const [newLeagueTimer, setNewLeagueTimer] = useState(60);
  const [myLeagueCodes,  setMyLeagueCodes]  = useState([]);
  const [leaguesByCode,  setLeaguesByCode]  = useState({});

  const normalizedCode = useMemo(() => activeLeagueCode.trim().toUpperCase(), [activeLeagueCode]);

  const logout = async () => {
    try {
      await signOut(auth);
      setLeagueCodeInput(""); setActiveLeagueCode(""); setLeagueStatus("");
      setTab("draft"); setMyLeagueCodes([]); setLeaguesByCode({});
    } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!user?.uid) { setMyLeagueCodes([]); setLeaguesByCode({}); return; }
    const r = ref(db, `userLeagues/${user.uid}`);
    const unsub = onValue(r, (snap) => {
      const val = snap.val() || {};
      setMyLeagueCodes(Object.keys(val).filter(k => val[k]));
    });
    return () => unsub();
  }, [user?.uid]);

  useEffect(() => {
    if (!myLeagueCodes.length) { setLeaguesByCode({}); return; }
    let cancelled = false;
    (async () => {
      const out = {};
      for (const code of myLeagueCodes) {
        try {
          const s = await get(ref(db, `leagues/${code}`));
          if (s.exists()) out[code] = s.val();
        } catch { /* ignore */ }
      }
      if (!cancelled) setLeaguesByCode(out);
    })();
    return () => { cancelled = true; };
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
    setLeagueStatus("Joining…");
    try {
      const snap = await get(ref(db, `leagues/${code}`));
      if (!snap.exists()) return setLeagueStatus("League not found.");
      const dn = (effectiveDisplayName || profileName || "").trim() || "Player";
      await update(ref(db), {
        [`leagues/${code}/members/${user.uid}`]: { uid: user.uid, name: dn, joinedAt: Date.now() },
        [`userLeagues/${user.uid}/${code}`]: true,
      });
      setLeagueStatus(`Joined ${code}.`);
      openLeague(code);
    } catch (e) { setLeagueStatus(e?.message || "Join failed."); }
  };

  const createLeague = async () => {
    if (!user?.uid) return setLeagueStatus("Log in first.");
    const name = newLeagueName.trim();
    if (!name) return setLeagueStatus("Enter a league name.");
    const code       = randomLeagueCode();
    const teamCount  = clamp(Number(newLeagueTeams), 2, 12);
    const timerSecs  = clamp(Number(newLeagueTimer), 10, 300);
    setLeagueStatus("Creating…");
    try {
      const dn = (effectiveDisplayName || profileName || "").trim() || "Host";
      await update(ref(db), {
        [`leagues/${code}`]: {
          code, name, createdAt: Date.now(), ownerUid: user.uid,
          phase: "draft", season: { week: 1 },
          settings: { teamCount, timerSeconds: timerSecs },
          members: { [user.uid]: { uid: user.uid, name: dn, joinedAt: Date.now() } },
          roomCode: code,
        },
        [`userLeagues/${user.uid}/${code}`]: true,
      });
      setLeagueStatus(`Created: ${code}`);
      setNewLeagueName("");
      openLeague(code);
    } catch (e) { setLeagueStatus(e?.message || "Create failed."); }
  };

  // ── Loading ──────────────────────────────────────────────────
  if (authLoading) {
    return (
      <div className="auth-screen">
        <div className="spinner" />
        <div style={{ color: "var(--text-dim)" }}>Loading…</div>
      </div>
    );
  }

  // ── Sign-in screen ───────────────────────────────────────────
  if (!user) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="auth-logo">
            <h1>🏏 Fantasy IPL</h1>
            <p>Sign in to create or join a league</p>
          </div>

          <button className="google-btn" onClick={loginWithGoogle} type="button">
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
              <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
              <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
              <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
            </svg>
            Continue with Google
          </button>

          {!showEmailLogin ? (
            <button style={{ width: "100%", marginTop: 10 }} onClick={() => setShowEmailLogin(true)} type="button">
              Continue with Email
            </button>
          ) : (
            <div style={{ marginTop: 16 }}>
              <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
                {["login", "signup"].map(m => (
                  <button
                    key={m}
                    className={authMode === m ? "primary" : ""}
                    onClick={() => setAuthMode(m)}
                    style={{ flex: 1 }}
                    type="button"
                  >
                    {m === "login" ? "Login" : "Sign Up"}
                  </button>
                ))}
              </div>

              {authMode === "signup" && (
                <>
                  <label className="label" style={{ display: "block", marginBottom: 6 }}>Display Name</label>
                  <input className="search-box" value={profileName} onChange={e => setProfileName(e.target.value)} style={{ marginBottom: 12 }} />
                </>
              )}

              <label className="label" style={{ display: "block", marginBottom: 6 }}>Email</label>
              <input className="search-box" value={email} onChange={e => setEmail(e.target.value)} style={{ marginBottom: 12 }} />

              <label className="label" style={{ display: "block", marginBottom: 6 }}>Password</label>
              <input className="search-box" type="password" value={password} onChange={e => setPassword(e.target.value)} style={{ marginBottom: 14 }} />

              <button
                className="primary"
                style={{ width: "100%" }}
                onClick={authMode === "signup" ? createAccount : login}
                type="button"
              >
                {authMode === "signup" ? "Create Account" : "Login"}
              </button>

              <button className="mini" style={{ marginTop: 10, width: "100%" }} onClick={() => setShowEmailLogin(false)} type="button">
                ← Back
              </button>
            </div>
          )}

          {authStatus && (
            <div style={{ marginTop: 12, fontSize: 13, color: "var(--red)", textAlign: "center" }}>
              {authStatus}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Main app ─────────────────────────────────────────────────
  return (
    <div className="app">
      {/* Top bar */}
      <div className="top">
        <div className="title">Fantasy IPL</div>

        <div className="join">
          <input
            value={leagueCodeInput}
            onChange={e => setLeagueCodeInput(e.target.value)}
            placeholder="League code"
            className="code"
          />
          <button className="primary" onClick={() => openLeague()} disabled={!leagueCodeInput.trim()} type="button">
            Open
          </button>
          <button onClick={joinLeague} disabled={!leagueCodeInput.trim()} type="button">
            Join
          </button>
          {normalizedCode && (
            <span className="pill muted" style={{ fontSize: 11 }}>{normalizedCode}</span>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ fontSize: 12, color: "var(--text-dim)" }}>{effectiveDisplayName}</span>
          <button className="mini" onClick={logout} type="button">Sign out</button>
        </div>
      </div>

      {/* League create + list */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 16 }}>
        {/* Create */}
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>Create League</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input
              className="search-box"
              value={newLeagueName}
              onChange={e => setNewLeagueName(e.target.value)}
              placeholder="League name"
            />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ fontSize: 13, color: "var(--text-dim)", display: "flex", alignItems: "center", gap: 6 }}>
                Teams
                <input type="number" min="2" max="12" value={newLeagueTeams}
                  onChange={e => setNewLeagueTeams(Number(e.target.value))}
                  style={{ width: 60, textAlign: "center" }} />
              </label>
              <label style={{ fontSize: 13, color: "var(--text-dim)", display: "flex", alignItems: "center", gap: 6 }}>
                Timer (s)
                <input type="number" min="10" max="300" value={newLeagueTimer}
                  onChange={e => setNewLeagueTimer(Number(e.target.value))}
                  style={{ width: 70, textAlign: "center" }} />
              </label>
              <button className="primary" onClick={createLeague} type="button">
                Create
              </button>
            </div>
            {leagueStatus && (
              <div style={{ fontSize: 13, color: "var(--gold)" }}>{leagueStatus}</div>
            )}
          </div>
        </div>

        {/* My leagues */}
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>My Leagues</div>
          {myLeagueCodes.length === 0 ? (
            <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
              No leagues yet. Create one or enter a code to join.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {myLeagueCodes.map(code => {
                const lg = leaguesByCode[code];
                const isActive = normalizedCode === code;
                return (
                  <div key={code} className="league-row" style={{
                    background: isActive ? "rgba(245,166,35,0.06)" : "transparent",
                    borderRadius: "var(--radius-sm)",
                    border: isActive ? "1px solid rgba(245,166,35,0.2)" : "1px solid transparent",
                    padding: "10px 12px",
                  }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{lg?.name || "League"}</div>
                      <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 2 }}>
                        {code}
                        <span className="pill muted" style={{ marginLeft: 6 }}>{lg?.phase || "draft"}</span>
                      </div>
                    </div>
                    <button className={isActive ? "primary" : ""} onClick={() => openLeague(code)} type="button">
                      {isActive ? "Active" : "Open"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* League tabs + pages */}
      {normalizedCode && (
        <>
          <TopNav tab={tab} setTab={setTab} disabled={!normalizedCode} leagueCode={normalizedCode} />
          {tab === "draft"     && <DraftPage      leagueCode={normalizedCode} />}
          {tab === "lineup"    && <LineupPage     leagueCode={normalizedCode} />}
          {tab === "season"    && <SeasonPage     leagueCode={normalizedCode} />}
          {tab === "standings" && <StandingsPage  leagueCode={normalizedCode} />}
          {tab === "scores"    && <ScoreEntryPage leagueCode={normalizedCode} />}
        </>
      )}
    </div>
  );
}
