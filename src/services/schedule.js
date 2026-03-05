// src/services/schedule.js
// Round-robin schedule generator that works for any number of teams (2+).
// Uses the circle method for the base round robin, then extends to a fixed number
// of weeks by choosing repeats that avoid immediate rematches and balance repeats.

export function generateRegularSeasonSchedule(teamNames, weeksRegular = 12) {
  const teams = (teamNames || []).filter(Boolean).slice(0);
  if (teams.length < 2) return [];

  const list = teams.slice(0);
  const hadOdd = list.length % 2 === 1;
  if (hadOdd) list.push("BYE");

  const n = list.length; // even
  const rounds = n - 1;

  const fixed = list[0];
  let rotating = list.slice(1);

  // Base round-robin rounds (circle method)
  const baseRounds = [];
  for (let r = 0; r < rounds; r++) {
    const left = [fixed, ...rotating.slice(0, n / 2 - 1)];
    const right = rotating.slice(n / 2 - 1).slice().reverse();

    const matchups = [];
    for (let i = 0; i < n / 2; i++) {
      const a = left[i];
      const b = right[i];
      if (a === "BYE" || b === "BYE") continue;

      // balance home/away within base
      const home = r % 2 === 0 ? a : b;
      const away = r % 2 === 0 ? b : a;
      matchups.push({ home, away });
    }

    baseRounds.push(matchups);

    // rotate
    rotating = [rotating[rotating.length - 1], ...rotating.slice(0, rotating.length - 1)];
  }

  // If base already meets weeksRegular, truncate
  if (baseRounds.length >= weeksRegular) {
    return baseRounds.slice(0, weeksRegular).map((m, i) => ({ week: i + 1, matchups: m }));
  }

  // ----- Smarter extension to fixed weeks (spreads rematches out) -----
  const key = (a, b) => {
    const x = String(a), y = String(b);
    return x < y ? `${x}|${y}` : `${y}|${x}`;
  };

  const playedCount = new Map();   // pairKey -> times played
  const lastPlayed = new Map();    // pairKey -> last week number

  const out = [];
  const applyWeek = (weekNum, matchups) => {
    out.push({ week: weekNum, matchups });
    for (const mu of matchups) {
      const k = key(mu.home, mu.away);
      playedCount.set(k, (playedCount.get(k) || 0) + 1);
      lastPlayed.set(k, weekNum);
    }
  };

  // Seed with base rounds in order first
  for (let w = 0; w < baseRounds.length; w++) {
    applyWeek(w + 1, baseRounds[w]);
  }

  while (out.length < weeksRegular) {
    const weekNum = out.length + 1;

    let bestIdx = 0;
    let bestFlip = false;
    let bestScore = Infinity;

    for (let idx = 0; idx < baseRounds.length; idx++) {
      for (const flip of [false, true]) {
        const cand = flip ? baseRounds[idx].map(({ home, away }) => ({ home: away, away: home })) : baseRounds[idx];

        let score = 0;
        for (const mu of cand) {
          const k = key(mu.home, mu.away);
          const cnt = playedCount.get(k) || 0;
          const lp = lastPlayed.get(k) || 0;

          if (lp === weekNum - 1) score += 100; // immediate rematch
          else if (lp === weekNum - 2) score += 30;

          score += cnt * 8;
          if (flip) score += 0.5;
        }

        if (score < bestScore) {
          bestScore = score;
          bestIdx = idx;
          bestFlip = flip;
        }
      }
    }

    const chosen = bestFlip
      ? baseRounds[bestIdx].map(({ home, away }) => ({ home: away, away: home }))
      : baseRounds[bestIdx];

    applyWeek(weekNum, chosen);
  }

  return out;
}

export function buildPlayoffSchedule(teamCount) {
  // Week 13: semis (top 4)   Week 14: final
  if (teamCount >= 4) {
    return {
      13: {
        type: "semifinals",
        matchups: [
          { id: "SF1", homeSeed: 1, awaySeed: 4 },
          { id: "SF2", homeSeed: 2, awaySeed: 3 }
        ]
      },
      14: {
        type: "final",
        matchups: [{ id: "F1", homeFrom: "SF1", awayFrom: "SF2" }]
      }
    };
  }
  // If fewer than 4 teams, fall back to a single final (top 2) in week 14
  return {
    14: { type: "final", matchups: [{ id: "F1", homeSeed: 1, awaySeed: 2 }] }
  };
}
