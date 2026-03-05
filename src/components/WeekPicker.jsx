// src/components/WeekPicker.jsx
import React from "react";

const weekLabel = (w) => {
  if (w === 13) return "Semifinals";
  if (w === 14) return "Final";
  return `Week ${w}`;
};

export function WeekPicker({ week, setWeek, min = 1, max = 14 }) {
  const canPrev = week > min;
  const canNext = week < max;

  const weeks = [];
  for (let w = min; w <= max; w++) weeks.push(w);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 0" }}>
      <button type="button" className="mini" disabled={!canPrev} onClick={() => setWeek(week - 1)}>
        ←
      </button>

      <div style={{ fontWeight: 700, minWidth: 110, textAlign: "center" }}>{weekLabel(week)}</div>

      <button type="button" className="mini" disabled={!canNext} onClick={() => setWeek(week + 1)}>
        →
      </button>

      <div style={{ marginLeft: 12 }}>
        <select value={week} onChange={(e) => setWeek(Number(e.target.value))}>
          {weeks.map((w) => (
            <option key={w} value={w}>
              {weekLabel(w)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
