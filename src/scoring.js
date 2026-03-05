export function calcFantasyPoints(stats) {
  let pts = 0;

  // Batting
  pts += stats.runs * 1;
  pts += stats.fours * 1;
  pts += stats.sixes * 2;

  if (stats.runs >= 100) pts += 16;
  else if (stats.runs >= 50) pts += 8;
  else if (stats.runs >= 30) pts += 4;

  // Bowling
  pts += stats.wickets * 25;
  pts += stats.maidenOvers * 12;

  // Fielding
  pts += stats.catches * 8;
  pts += stats.stumpings * 12;
  pts += stats.runOuts * 12;

  return pts;
}