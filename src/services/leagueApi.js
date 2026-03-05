// src/services/leagueApi.js
import { get, ref, update } from "firebase/database";

/**
 * Loads scoring rules with fallback:
 * 1) leagues/{code}/season/scoringRules (optional override)
 * 2) config/scoringRulesStandard (default for all leagues)
 */
export async function loadScoringRulesWithFallback(db, code) {
  const leagueSnap = await get(ref(db, `leagues/${code}/season/scoringRules`));
  if (leagueSnap.exists()) return leagueSnap.val();

  const standardSnap = await get(ref(db, `config/scoringRulesStandard`));
  if (standardSnap.exists()) return standardSnap.val();

  return null;
}

/**
 * Writes the season schedule to the league if it hasn't been generated yet.
 * scheduleObj is an array: [{week, matchups}] for weeks 1..weeksRegular.
 * playoffsObj is an object keyed by week number: {13:{...},14:{...}}
 */
export async function writeSeasonScheduleIfMissing(db, code, leagueSnapshot, scheduleObj, playoffsObj, teamCount) {
  const already = !!leagueSnapshot?.season?.scheduleGeneratedAt;
  if (already) return;

  const updatesObj = {};
  updatesObj[`leagues/${code}/season/config/weeksRegular`] = 12;
  updatesObj[`leagues/${code}/season/config/weekSemis`] = 13;
  updatesObj[`leagues/${code}/season/config/weekFinal`] = 14;
  updatesObj[`leagues/${code}/season/config/playoffTeams`] = teamCount >= 4 ? 4 : 2;

  scheduleObj.forEach((w) => {
    updatesObj[`leagues/${code}/season/schedule/${w.week}`] = { type: "regular", matchups: w.matchups };
  });

  Object.keys(playoffsObj || {}).forEach((wk) => {
    updatesObj[`leagues/${code}/season/schedule/${wk}`] = playoffsObj[wk];
  });

  updatesObj[`leagues/${code}/season/scheduleGeneratedAt`] = Date.now();

  await update(ref(db), updatesObj);
}
