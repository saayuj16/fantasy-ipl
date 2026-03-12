import React from "react";

const weekLabel = (w) => {
  if (w === 13) return "Semifinals";
  if (w === 14) return "Grand Final";
  return `Week ${w}`;
};

export function WeekPicker({ week, setWeek, min = 1, max = 14 }) {
  const weeks = [];
  for (let w = min; w <= max; w++) weeks.push(w);

  return (
    <div className="week-picker">
      <button
        type="button"
        className="mini"
        disabled={week <= min}
        onClick={() => setWeek(week - 1)}
      >
        ←
      </button>
      <div className="week-label">{weekLabel(week)}</div>
      <button
        type="button"
        className="mini"
        disabled={week >= max}
        onClick={() => setWeek(week + 1)}
      >
        →
      </button>
      <select
        value={week}
        onChange={(e) => setWeek(Number(e.target.value))}
        style={{ marginLeft: 8 }}
      >
        {weeks.map((w) => (
          <option key={w} value={w}>{weekLabel(w)}</option>
        ))}
      </select>
    </div>
  );
}
