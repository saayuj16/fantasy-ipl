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
import { DraftRecapPage } from "./pages/DraftRecapPage";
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

  const [leagueCodeInput, setLeagueCodeInput] = useState("");
  const [activeLeagueCode, setActiveLeagueCode] = useState("");
  const [tab, setTab] = useState("draft");
  const [leagueStatus, setLeagueStatus] = useState("");

  const [newLeagueName, setNewLeagueName] = useState("");
  const [newLeagueTeams, setNewLeagueTeams] = useState(6);
  const [newLeagueTimer, setNewLeagueTimer] = useState(60);

  const [myLeagueCodes, setMyLeagueCodes] = useState([]);
  const [leaguesByCode, setLeaguesByCode] = useState({});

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

  const normalizedCode = useMemo(() => activeLeagueCode.trim().toUpperCase(), [activeLeagueCode]);
  const activeLeague = leaguesByCode[normalizedCode] || null;
  const activeMemberCount = Object.keys(activeLeague?.members || {}).length;
  const draftReadyLeagues = myLeagueCodes.filter((code) => {
    const phase = leaguesByCode[code]?.phase;
    return phase === "draft" || !phase;
  }).length;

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

  const openLeague = (codeRaw) => {
    const code = (codeRaw || leagueCodeInput).trim().toUpperCase();
    if (!code) return;
    setActiveLeagueCode(code);
    setLeagueCodeInput(code);
    setTab("draft");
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
      <div className="espn-shell">
        <header className="masthead">
          <h1>Fantasy IPL HQ</h1>
          <p>Loading your club dashboard...</p>
        </header>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="espn-shell">
        <header className="masthead auth-hero">
          <h1>Fantasy IPL HQ</h1>
          <p>Draft live, manage weekly lineups, and track standings like a broadcast desk.</p>
        </header>

        <section className="auth-grid">
          <div className="auth-benefits panel">
            <div className="panel-title">Why managers switch to Fantasy IPL HQ</div>
            <ul>
              <li>Live draft room with snake order + auto-pick safety.</li>
              <li>Week-by-week lineup center inspired by ESPN workflows.</li>
              <li>Instant standings, playoff race, and matchup tracking.</li>
            </ul>
          </div>

          <div className="auth-card">
            <div className="panel-title">Sign in to continue</div>
            <button className="google-btn" onClick={loginWithGoogle} type="button">
              Continue with Google
            </button>

            {!showEmailLogin ? (
              <button className="ghost-btn" style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(true)} type="button">
                Continue with Email
              </button>
            ) : (
              <div style={{ marginTop: 16 }}>
                <div className="auth-switch-row">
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
                    <label className="auth-label">Display Name</label>
                    <input className="search-box" value={profileName} onChange={(e) => setProfileName(e.target.value)} placeholder="Your team manager name" />
                  </>
                ) : null}

                <label className="auth-label">Email</label>
                <input className="search-box" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />

                <label className="auth-label">Password</label>
                <input className="search-box" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />

                <button className="auth-submit" onClick={authMode === "signup" ? createAccount : login} type="button">
                  {authMode === "signup" ? "Create Account" : "Login"}
                </button>

                <button className="mini" style={{ marginTop: 10 }} onClick={() => setShowEmailLogin(false)} type="button">
                  Back
                </button>
              </div>
            )}

            {authStatus ? <p className="auth-status">{authStatus}</p> : null}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="espn-shell">
      <header className="masthead app-masthead">
        <div>
          <div className="kicker">IPL Fantasy Network</div>
          <h1>League Command Center</h1>
          <p>Welcome back, {effectiveDisplayName || "Manager"}.</p>
        </div>
        <button className="mini" onClick={logout} type="button">
          Sign out
        </button>
      </header>

      <section className="stats-grid">
        <article className="stat-card">
          <div className="stat-label">My Leagues</div>
          <div className="stat-value">{myLeagueCodes.length}</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">Draft Active</div>
          <div className="stat-value">{draftReadyLeagues}</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">Current League</div>
          <div className="stat-value">{normalizedCode || "—"}</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">Members</div>
          <div className="stat-value">{activeMemberCount || "—"}</div>
        </article>
      </section>

      <section className="control-grid">
        <div className="panel">
          <div className="panel-title">Join or Open League</div>
          <div className="join-row">
            <input
              value={leagueCodeInput}
              onChange={(e) => setLeagueCodeInput(e.target.value)}
              placeholder="Enter league code"
              className="code"
            />
            {myLeagueCodes.length > 0 ? (
              <select value={normalizedCode || ""} onChange={(e) => openLeague(e.target.value)} style={{ minWidth: 180 }}>
                <option value="">Quick switch league</option>
                {myLeagueCodes.map((code) => (
                  <option key={code} value={code}>{code} — {leaguesByCode[code]?.name || "League"}</option>
                ))}
              </select>
            ) : null}
            <button className="primary" onClick={() => openLeague()} disabled={!leagueCodeInput.trim()} type="button">
              Open
            </button>
            <button onClick={joinLeague} disabled={!leagueCodeInput.trim()} type="button">
              Join
            </button>
          </div>
        </div>

        <div className="panel">
          <div className="panel-title">Create League</div>
          <div style={{ display: "grid", gap: 10 }}>
            <input
              className="search-box"
              value={newLeagueName}
              onChange={(e) => setNewLeagueName(e.target.value)}
              placeholder="League name"
            />
            <div className="create-row">
              <label>
                Teams
                <input
                  type="number"
                  min="2"
                  max="12"
                  value={newLeagueTeams}
                  onChange={(e) => setNewLeagueTeams(Number(e.target.value))}
                  style={{ width: 70, marginLeft: 8 }}
                />
              </label>
              <label>
                Timer (sec)
                <input
                  type="number"
                  min="10"
                  max="300"
                  value={newLeagueTimer}
                  onChange={(e) => setNewLeagueTimer(Number(e.target.value))}
                  style={{ width: 90, marginLeft: 8 }}
                />
              </label>
              <button onClick={createLeague} type="button">
                Create
              </button>
            </div>
          </div>
        </div>
      </section>

      {leagueStatus ? <div className="status-banner">{leagueStatus}</div> : null}

      <section className="panel" style={{ marginTop: 12 }}>
        <div className="panel-title">My Leagues</div>
        {myLeagueCodes.length === 0 ? (
          <div style={{ opacity: 0.75 }}>You are not in any leagues yet.</div>
        ) : (
          <div className="league-list">
            {myLeagueCodes.map((code) => {
              const lg = leaguesByCode[code];
              return (
                <div key={code} className="league-card">
                  <div>
                    <div style={{ fontWeight: 700 }}>{lg?.name || "League"}</div>
                    <div style={{ opacity: 0.7, fontSize: 13 }}>
                      {code} • {lg?.phase || "draft"}
                    </div>
                  </div>
                  <button className="primary" onClick={() => openLeague(code)} type="button">
                    Open
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {normalizedCode ? (
        <>
          <TopNav tab={tab} setTab={setTab} disabled={!normalizedCode} />
          {tab === "draft" ? (
            activeLeague?.phase === "season" ? <DraftRecapPage leagueCode={normalizedCode} /> : <DraftPage leagueCode={normalizedCode} />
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
