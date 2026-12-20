// @vitest-environment node
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { getDisplaySnapshot, listLatestSnapshotsForTournament, saveSnapshot } from '../src/db/repositories/probabilityRepo';
import type { ProbabilityResult } from '../src/models/probability/types';

it('uses current form on both views despite UUID order and keeps the original archived prediction', async () => {
  const sql = new DatabaseSync(':memory:');
  try {
    sql.exec(`
      CREATE TABLE matches(id TEXT PRIMARY KEY,tournament_id TEXT);
      INSERT INTO matches VALUES('fixture','liga'),('other','epl');
      CREATE TABLE probability_snapshots(
        id TEXT PRIMARY KEY,match_id TEXT,minute INTEGER,second INTEGER,
        home_win_prob REAL,draw_prob REAL,away_win_prob REAL,expected_home_goals REAL,expected_away_goals REAL,
        most_likely_score TEXT,scoreline_json TEXT,interval_json TEXT,confidence REAL,
        model_version TEXT,input_hash TEXT,feature_snapshot_r2_key TEXT,explanation_json TEXT,
        created_at TEXT DEFAULT '2026-12-19');
      INSERT INTO probability_snapshots(id,match_id,minute,second,home_win_prob,created_at)
        VALUES ('z','fixture',0,0,0.3,'2026-12-18'), ('y','fixture',0,0,0.4,'2026-12-19');
    `);
    const db = {
      prepare: (s: string) => ({ bind: (...params: string[]) => ({
        run: () => sql.prepare(s).run(...params),
        first: () => sql.prepare(s).get(...params) ?? null,
        all: () => ({ results: sql.prepare(s).all(...params) }),
      }) }),
    } as unknown as D1Database;
    const formImpact = { games: 4, includesAssists: false, home: {regulars: 9,trend: 1},
      away: {regulars: 8,trend: 0}, homePct: 1.5, awayPct: -1.5 };
    const result = {
      matchId:'fixture',minute:0,second:0,homeWinProb:0.5,drawProb:0.3,awayWinProb:0.2,
      expectedHomeGoals:1.2,expectedAwayGoals:0.8,mostLikelyScore:'1-0',scorelineDistribution:{'1-0':0.2},
      intervalDistribution:{},confidence:0.8,modelVersion:'wc-prob-v5+player-form-v1',inputHash:'test',formImpact,
    } as ProbabilityResult;
    const id = await saveSnapshot(db, result);
    const latest = await getDisplaySnapshot(db, 'fixture', 'scheduled');
    expect(latest?.id).toBe(id);
    expect(JSON.parse(latest!.explanation_json!).formImpact).toEqual(formImpact);
    expect(await listLatestSnapshotsForTournament(db, 'liga')).toMatchObject([{matchId:'fixture',homeWinProb:0.5}]);
    expect((await getDisplaySnapshot(db, 'fixture', 'completed'))?.id).toBe('z');
    sql.exec(`ALTER TABLE matches ADD COLUMN status TEXT DEFAULT 'scheduled';
      ALTER TABLE matches ADD COLUMN kickoff_utc TEXT DEFAULT '2099-01-01T00:00:00Z';`);
    const next = { ...result, inputHash:'updated' };
    await saveSnapshot(db, next, undefined, true);
    await saveSnapshot(db, next, undefined, true);
    sql.exec("UPDATE matches SET status='completed'");
    await saveSnapshot(db, { ...next, inputHash:'late' }, undefined, true);
    expect(sql.prepare("SELECT input_hash FROM probability_snapshots WHERE input_hash IN ('late','updated')").all())
      .toEqual([{ input_hash:'updated' }]);
  } finally {
    sql.close();
  }
});
