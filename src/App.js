// src/App.js
import React, { useEffect, useMemo, useState } from "react";
import "./fantasy-ipl.css";
import { auth } from "./firebase";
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

export default function App() {
  // ---------- AUTH ----------
  const [authLoading, setAuthLoading] = useState(true);
  const [user, setUser] = useState(null);

  const [showEmailLogin, setShowEmailLogin] = useState(false);
  const [authMode, setAuthMode] = useState("login"); // "login" | "signup"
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
    } catch {
      // ignore
    }
  };

  // ---------- ROUTING / LEAGUE ----------
  const [leagueCode, setLeagueCode] = useState("");
  const [activeCode, setActiveCode] = useState("");
  const [tab, setTab] = useState("draft"); // "draft" | "season" | "standings"

  const normalizedCode = useMemo(() => activeCode.trim().toUpperCase(), [activeCode]);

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

        <div className="join">
          <input
            value={leagueCode}
            onChange={(e) => setLeagueCode(e.target.value)}
            placeholder="Enter league code"
            className="code"
          />
          <button
            className="primary"
            onClick={() => {
              setActiveCode(leagueCode);
              setTab("draft");
            }}
            disabled={!leagueCode.trim()}
            type="button"
          >
            Open League
          </button>

          <button className="mini" onClick={logout} type="button">
            Sign out
          </button>

          {normalizedCode ? <span className="muted">League: {normalizedCode}</span> : null}
        </div>
      </div>

      <TopNav tab={tab} setTab={setTab} disabled={!normalizedCode} />

      {!normalizedCode ? (
        <div className="panel" style={{ padding: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Open a league to continue</div>
          <div style={{ opacity: 0.8, lineHeight: 1.5 }}>
            Enter your league code above. Once opened, you can switch between Draft, Season, and Standings.
          </div>
        </div>
      ) : tab === "draft" ? (
        <DraftPage leagueCode={normalizedCode} />
      ) : tab === "season" ? (
        <SeasonPage leagueCode={normalizedCode} />
      ) : (
        <StandingsPage leagueCode={normalizedCode} />
      )}
    </div>
  );
}
