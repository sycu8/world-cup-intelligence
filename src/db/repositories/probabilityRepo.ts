import type { ProbabilitySnapshotRow } from '../schema';
import type { ProbabilityResult } from '../../models/probability/types';
import { newId } from '../../utils/ids';

// Snapshot IDs are random UUIDs. Use the match/time index for both views,
// breaking ties within a second by insertion order.
const latestOrder = 'minute DESC, second DESC, created_at DESC, rowid DESC';

export async function listLatestSnapshotsForTournament(
  db: D1Database,
  tournamentId: string,
): Promise<
  Array<{
    matchId: string;
    homeWinProb: number;
    drawProb: number;
    awayWinProb: number;
    mostLikelyScore: string | null;
  }>
> {
  const { results } = await db
    .prepare(
      `SELECT ps.match_id AS matchId, ps.home_win_prob AS homeWinProb,
              ps.draw_prob AS drawProb, ps.away_win_prob AS awayWinProb,
              ps.most_likely_score AS mostLikelyScore
       FROM matches m JOIN probability_snapshots ps ON ps.rowid = (
         SELECT rowid FROM probability_snapshots WHERE match_id=m.id
         ORDER BY ${latestOrder} LIMIT 1
       )
       WHERE m.tournament_id = ?`,
    )
    .bind(tournamentId)
    .all<{
      matchId: string;
      homeWinProb: number;
      drawProb: number;
      awayWinProb: number;
      mostLikelyScore: string | null;
    }>();
  return results ?? [];
}

export async function getLatestSnapshot(
  db: D1Database,
  matchId: string,
): Promise<ProbabilitySnapshotRow | null> {
  return db
    .prepare(
      `SELECT * FROM probability_snapshots WHERE match_id = ? ORDER BY ${latestOrder} LIMIT 1`,
    )
    .bind(matchId)
    .first<ProbabilitySnapshotRow>();
}

/** Earliest pre-match style snapshot — prefer minute 0, else oldest recorded. */
export async function getPreMatchSnapshot(
  db: D1Database,
  matchId: string,
): Promise<ProbabilitySnapshotRow | null> {
  return db
    .prepare(
      `SELECT * FROM probability_snapshots
       WHERE match_id = ?
       ORDER BY CASE WHEN minute = 0 THEN 0 ELSE 1 END, minute ASC, second ASC, created_at ASC
       LIMIT 1`,
    )
    .bind(matchId)
    .first<ProbabilitySnapshotRow>();
}

/** Snapshot for public API — live uses latest minute; completed uses kickoff (minute 0) only. */
export async function getDisplaySnapshot(
  db: D1Database,
  matchId: string,
  status: string,
): Promise<ProbabilitySnapshotRow | null> {
  if (status === 'live') {
    return getLatestSnapshot(db, matchId);
  }
  if (status === 'completed') {
    const pre = await getPreMatchSnapshot(db, matchId);
    if (pre && (pre.minute ?? 0) === 0) return pre;
    return null;
  }
  return getLatestSnapshot(db, matchId);
}

export async function saveSnapshot(db: D1Database, result: ProbabilityResult, r2Key?: string,
  scheduledOnly = false): Promise<string> {
  const id = newId('ps');
  // Recheck at write time. Retries must neither duplicate identical forecasts
  // nor add retrospective predictions if a match started during computation.
  const guard = scheduledOnly ? `WHERE EXISTS (
    SELECT 1 FROM matches WHERE id=? AND status='scheduled' AND datetime(kickoff_utc)>datetime('now')
  ) AND NOT EXISTS (SELECT 1 FROM (
    SELECT input_hash,model_version FROM probability_snapshots WHERE match_id=? ORDER BY ${latestOrder} LIMIT 1
  ) WHERE input_hash=? AND model_version=?)` : '';
  await db
    .prepare(
      `INSERT INTO probability_snapshots (
        id, match_id, minute, second, home_win_prob, draw_prob, away_win_prob,
        expected_home_goals, expected_away_goals, most_likely_score, scoreline_json,
        interval_json, confidence, model_version, input_hash, feature_snapshot_r2_key, explanation_json
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? ${guard}`,
    )
    .bind(
      id,
      result.matchId,
      result.minute,
      result.second,
      result.homeWinProb,
      result.drawProb,
      result.awayWinProb,
      result.expectedHomeGoals,
      result.expectedAwayGoals,
      result.mostLikelyScore,
      JSON.stringify(result.scorelineDistribution),
      JSON.stringify(result.intervalDistribution),
      result.confidence,
      result.modelVersion,
      result.inputHash,
      r2Key ?? null,
      JSON.stringify({
        formImpact: result.formImpact,
        topPositiveFactors: result.topPositiveFactors,
        topNegativeFactors: result.topNegativeFactors,
      }),
      ...(scheduledOnly ? [result.matchId, result.matchId, result.inputHash, result.modelVersion] : []),
    )
    .run();
  return id;
}
