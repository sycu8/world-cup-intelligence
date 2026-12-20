import { describe, it, expect } from 'vitest';
import { computeProbability } from '../src/models/probability/engine';
import type { MatchFeatureInput, TeamFeatures } from '../src/models/probability/types';

function baseTeam(id: string, elo: number): TeamFeatures {
  return {
    teamId: id,
    eloRating: elo,
    fifaRanking: 5,
    recentForm: 0.6,
    goalDifference: 5,
    xgDifference: 0.5,
    xgFor: 1.5,
    xgAgainst: 1.0,
    possessionProfile: 0.55,
    fieldTilt: 0.52,
    ppda: 9,
    highTurnovers: 0.6,
    transitionThreat: 0.65,
    setPieceXg: 0.25,
    setPieceXga: 0.2,
    defensiveCompactness: 0.7,
    formationStability: 0.75,
    benchDepth: 0.7,
    goalkeeperStrength: 0.72,
    restDays: 5,
  };
}

const input: MatchFeatureInput = {
  matchId: 'test',
  tournamentYear: 2022,
  stage: 'Final',
  minute: 0,
  second: 0,
  homeTeam: baseTeam('h', 1980),
  awayTeam: baseTeam('a', 1960),
  currentScore: { home: 0, away: 0 },
  sourceConfidence: 0.85,
};

describe('probability engine', () => {
  it('produces normalized W/D/L', async () => {
    const r = await computeProbability(input);
    const sum = r.homeWinProb + r.drawProb + r.awayWinProb;
    expect(sum).toBeCloseTo(1, 2);
    expect(r.confidence).toBeGreaterThan(0.85);
    expect(r.confidence).toBeLessThanOrEqual(0.96);
  });
});

describe('player form prior', () => {
  const form = { games: 5, includesAssists: true, home: { regulars: 9, trend: 5 }, away: { regulars: 8, trend: -2 } };
  it('moves xG, score distribution and WDL together with a small symmetric cap', async () => {
    const base = await computeProbability(input);
    const r = await computeProbability({ ...input, rosterForm: form });
    expect(r.modelVersion).toContain('+player-form-v1');
    expect(r.expectedHomeGoals).toBeCloseTo(base.expectedHomeGoals * 1.04);
    expect(r.expectedAwayGoals).toBeCloseTo(base.expectedAwayGoals * 0.96);
    expect(r.confidence).toBe(base.confidence);
    expect(r.homeWinProb).toBeGreaterThan(base.homeWinProb);
    expect(r.awayWinProb).toBeLessThan(base.awayWinProb);
    expect(r.inputHash).not.toBe(base.inputHash);
    expect(r.homeWinProb + r.drawProb + r.awayWinProb).toBeCloseTo(1, 8);
    expect(Object.values(r.scorelineDistribution).reduce((a,b) => a + b, 0)).toBeCloseTo(1, 8);
    const reversed = await computeProbability({ ...input, rosterForm: { ...form, home: form.away, away: form.home } });
    expect(reversed.formImpact?.homePct).toBe(-4);
    expect(reversed.homeWinProb).toBeLessThan(base.homeWinProb);
  });

  it('retains the exact original output for unsupported, flat or sparse inputs', async () => {
    for (const [mode, rosterForm] of [
      ['v4',form], ['v5',{...form, games: 2}], ['v5',{...form, home: form.away}],
      ['v5',{...form, home: {...form.home, regulars: 6}}],
    ] as const) {
      const base = await computeProbability(input, undefined, { mode });
      const r = await computeProbability({ ...input, rosterForm }, undefined, { mode });
      expect({ ...r, timestamp: base.timestamp }).toEqual(base);
    }
  });

  it('tapers the prior for live predictions and carries metadata through full computation', async () => {
    const { computeFullMatchProbability } = await import('../src/models/probability/fullMatchOutput');
    const full = await computeFullMatchProbability({ ...input, minute: 45, rosterForm: form });
    expect(full.formImpact?.homePct).toBe(2);
    expect(full.modelVersion).toContain('+player-form-v1');
    expect((await computeProbability({ ...input, minute: 90, rosterForm: form })).formImpact).toBeUndefined();
  });
});
