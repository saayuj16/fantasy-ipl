// src/components/TopNav.jsx
import React from "react";

export function TopNav({ tab, setTab, disabled }) {
  const mk = (key, label) => (
    <button
      key={key}
      className={`tab ${tab === key ? "active" : ""}`}
      onClick={() => setTab(key)}
      disabled={disabled}
      type="button"
    >
      {label}
    </button>
  );

  return (
    <div className="tabs" style={{ display: "flex", gap: 8, padding: "8px 0" }}>
      {mk("draft", "Draft")}
      {mk("season", "Season")}
      {mk("standings", "Standings")}
    </div>
  );
}
