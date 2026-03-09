import React, { useEffect, useMemo, useState } from "react";
import { ref, onValue } from "firebase/database";
import { db } from "../firebase";

const EMPTY_ARR = [];

export function DraftRecapPage({ leagueCode }) {
  const [room, setRoom] = useState(null);

  useEffect(() => {
    const code = (leagueCode || "").trim().toUpperCase();
    if (!code) {
      setRoom(null);
      return;
    }
    const unsub = onValue(ref(db, `rooms/${code}`), (snap) => setRoom(snap.val() || null));
    return () => unsub();
  }, [leagueCode]);

  const picks = useMemo(() => {
    const arr = [...(room?.picks || EMPTY_ARR)];
    arr.sort((a, b) => (a.overall ?? 0) - (b.overall ?? 0));
    return arr;
  }, [room?.picks]);

  const teams = room?.teams || EMPTY_ARR;
  const players = room?.players || {};

  return (
    <div className="panel" style={{ padding: 16, marginTop: 12 }}>
      <div className="espn-lineup-head">
        <div style={{ fontWeight: 800, fontSize: 18 }}>Draft Recap</div>
        <div className="muted">League: {leagueCode}</div>
      </div>

      {picks.length === 0 ? (
        <div style={{ marginTop: 10, opacity: 0.75 }}>No picks recorded yet.</div>
      ) : (
        <div style={{ marginTop: 12, overflowX: "auto" }}>
          <table className="draft-player-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Round</th>
                <th>Team</th>
                <th>Player</th>
                <th>Type</th>
              </tr>
            </thead>
            <tbody>
              {picks.map((pk) => {
                const pl = players[String(pk.playerId)];
                return (
                  <tr key={`${pk.overall}-${pk.playerId}`}>
                    <td>{pk.overall}</td>
                    <td>{pk.round}</td>
                    <td>{pk.team}</td>
                    <td>{pl ? `${pl.name} (${pl.role})` : `#${pk.playerId}`}</td>
                    <td>{pk.auto ? "Auto" : "Manual"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>Final Rosters</div>
        <div className="teams">
          {teams.map((team) => (
            <div className="team-card" key={team.name}>
              <div className="card-head">
                <h3 style={{ margin: 0 }}>{team.name}</h3>
                <span className="muted">{(team.squadIds || EMPTY_ARR).length} players</span>
              </div>
              {(team.squadIds || EMPTY_ARR).map((id) => {
                const pl = players[String(id)];
                return (
                  <div key={`${team.name}-${id}`} className="player-card drafted">
                    {pl ? `${pl.name} (${pl.role})` : `Player ${id}`}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
