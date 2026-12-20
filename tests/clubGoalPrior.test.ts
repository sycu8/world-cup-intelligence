import { it, expect } from 'vitest';
import { buildFormSnapshotFromRows } from '../src/services/teamFormStats';

const sample = {
  home_team_id:'a', away_team_id:'b', home_score:3, away_score:0, home_xg:0, away_xg:0,
  source_event_id:'espn-1', tournament_id:'t-la-liga',
};

it('estimates missing calendar xG for both directions without changing raw data', () => {
  for (const row of [sample,{...sample,tournament_id:'t-vleague',source_event_id:'vpf-a-vs-vpf-b'}]) {
    const a = buildFormSnapshotFromRows([row], 'a')!;
    const b = buildFormSnapshotFromRows([row], 'b')!;
    expect(a.xgForPerGame).toBeCloseTo(2.7525);
    expect(b.xgForPerGame).toBeCloseTo(0.2025);
    expect(a.xgForPerGame).toBe(b.xgAgainstPerGame);
    expect(b.xgForPerGame).toBe(a.xgAgainstPerGame);
    expect(row.home_xg).toBe(0);
  }
});

it('preserves measured zeros, unknown sources, World Cup inputs and existing null fallback', () => {
  expect(buildFormSnapshotFromRows([{...sample,home_xg:2.1}], 'b')).toMatchObject({
    xgForPerGame:0, xgAgainstPerGame:2.1,
  });
  expect(buildFormSnapshotFromRows([{...sample,tournament_id:'t-2026'}], 'a')?.xgForPerGame).toBe(0);
  expect(buildFormSnapshotFromRows([{...sample,source_event_id:'other'}], 'a')?.xgForPerGame).toBe(0);
  expect(buildFormSnapshotFromRows([{...sample,tournament_id:'t-2026',home_xg:null}], 'a')?.xgForPerGame)
    .toBeCloseTo(2.55);
});
