import { isClubLeagueTournamentId } from '../constants/leagues';
import type { D1Database } from '@cloudflare/workers-types';

export type TeamFormSnapshot = {
  matchesPlayed: number;
  pointsPerGame: number;
  goalsForPerGame: number;
  goalsAgainstPerGame: number;
  xgForPerGame: number;
  xgAgainstPerGame: number;
  recentForm: number;
  sourceConfidence: number;
};

type MatchRow = {
  home_team_id: string;
  away_team_id: string;
  home_score: number;
  away_score: number;
  home_xg: number | null;
  away_xg: number | null;
  tournament_id?: string;
  source_event_id?: string | null;
};

// ESPN scoreboard and VPF calendar inserts omit both xG fields. D1 fills
// these with zero. Keep measured pairs (including a single zero) unchanged.
// Weight selected on the first 877 fixtures, before the temporal holdout.
export function clubGoalEstimate(goals: number) {
  return goals * 0.85 + 1.35 * 0.15;
}

function needsClubEstimate(row: MatchRow) {
  return isClubLeagueTournamentId(row.tournament_id) &&
    /^(espn-|vpf-)/.test(row.source_event_id ?? '') &&
    (row.home_xg ?? 0) === 0 && (row.away_xg ?? 0) === 0;
}

const FORM_BLEND = 0.65;

export async function getTeamFormSnapshot(
  db: D1Database,
  teamId: string,
  limit = 6,
  tournamentId?: string,
  beforeKickoffUtc?: string,
): Promise<TeamFormSnapshot | null> {
  const beforeClause = beforeKickoffUtc ? ' AND kickoff_utc < ?' : '';
  const baseSql = `SELECT home_team_id, away_team_id, home_score, away_score, home_xg, away_xg, tournament_id, source_event_id
       FROM matches
       WHERE status IN ('completed', 'finished') AND (home_team_id = ? OR away_team_id = ?)${beforeClause}`;
  const orderLimit = ` ORDER BY kickoff_utc DESC LIMIT ?`;

  const binds: (string | number)[] = [teamId, teamId];
  if (beforeKickoffUtc) binds.push(beforeKickoffUtc);

  const { results } = tournamentId
    ? await db
        .prepare(`${baseSql} AND tournament_id = ?${orderLimit}`)
        .bind(...binds, tournamentId, limit)
        .all<MatchRow>()
    : await db
        .prepare(`${baseSql}${orderLimit}`)
        .bind(...binds, limit)
        .all<MatchRow>();

  if (!results?.length && tournamentId) {
    return getTeamFormSnapshot(db, teamId, limit, undefined, beforeKickoffUtc);
  }

  return buildFormSnapshotFromRows(results ?? [], teamId);
}

/** Form from completed matches before the live tournament (historical + pre-WC). */
/** Batch historical form for many teams (chunked D1 queries). */
export async function loadHistoricalFormForTeams(
  db: D1Database,
  teamIds: string[],
  limitPerTeam = 8,
  excludeTournamentId = 't-2026',
): Promise<Map<string, TeamFormSnapshot>> {
  const out = new Map<string, TeamFormSnapshot>();
  if (!teamIds.length) return out;

  const rowsByTeam = new Map<string, MatchRow[]>();
  const chunkSize = 8;

  for (let offset = 0; offset < teamIds.length; offset += chunkSize) {
    const chunk = teamIds.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => '?').join(',');
    const { results } = await db
      .prepare(
        `SELECT home_team_id, away_team_id, home_score, away_score, home_xg, away_xg, tournament_id, source_event_id, kickoff_utc
         FROM matches
         WHERE status IN ('completed', 'finished')
           AND tournament_id != ?
           AND (home_team_id IN (${placeholders}) OR away_team_id IN (${placeholders}))
         ORDER BY kickoff_utc DESC
         LIMIT ?`,
      )
      .bind(excludeTournamentId, ...chunk, ...chunk, limitPerTeam * chunk.length)
      .all<MatchRow & { kickoff_utc: string }>();

    for (const row of results ?? []) {
      for (const teamId of [row.home_team_id, row.away_team_id]) {
        if (!chunk.includes(teamId)) continue;
        const bucket = rowsByTeam.get(teamId) ?? [];
        if (bucket.length >= limitPerTeam) continue;
        bucket.push(row);
        rowsByTeam.set(teamId, bucket);
      }
    }
  }

  for (const teamId of teamIds) {
    const snapshot = buildFormSnapshotFromRows(rowsByTeam.get(teamId) ?? [], teamId);
    if (snapshot) out.set(teamId, snapshot);
  }

  return out;
}

export async function getTeamHistoricalFormSnapshot(
  db: D1Database,
  teamId: string,
  limit = 8,
  excludeTournamentId = 't-2026',
): Promise<TeamFormSnapshot | null> {
  const { results } = await db
    .prepare(
      `SELECT home_team_id, away_team_id, home_score, away_score, home_xg, away_xg, tournament_id, source_event_id
       FROM matches
       WHERE status = 'completed'
         AND (home_team_id = ? OR away_team_id = ?)
         AND tournament_id != ?
       ORDER BY kickoff_utc DESC
       LIMIT ?`,
    )
    .bind(teamId, teamId, excludeTournamentId, limit)
    .all<MatchRow>();

  const snapshot = buildFormSnapshotFromRows(results ?? [], teamId);
  if (snapshot) return snapshot;

  return getTeamFormSnapshot(db, teamId, limit);
}

export function buildFormSnapshotFromRows(results: MatchRow[], teamId: string): TeamFormSnapshot | null {
  if (!results.length) return null;

  let points = 0;
  let gf = 0;
  let ga = 0;
  let xgf = 0;
  let xga = 0;

  for (const m of results) {
    const isHome = m.home_team_id === teamId;
    const scored = isHome ? m.home_score : m.away_score;
    const conceded = isHome ? m.away_score : m.home_score;
    const estimate = needsClubEstimate(m);
    const xgScored = estimate ? clubGoalEstimate(scored) : ((isHome ? m.home_xg : m.away_xg) ?? scored * 0.85);
    const xgConceded = estimate ? clubGoalEstimate(conceded) : ((isHome ? m.away_xg : m.home_xg) ?? conceded * 0.85);

    gf += scored;
    ga += conceded;
    xgf += xgScored;
    xga += xgConceded;

    if (scored > conceded) points += 3;
    else if (scored === conceded) points += 1;
  }

  const n = results.length;
  const ppg = points / n;
  const recentForm = Math.max(0, Math.min(1, (ppg / 3) * 0.7 + (gf - ga) / (n * 4) * 0.3 + 0.15));

  return {
    matchesPlayed: n,
    pointsPerGame: ppg,
    goalsForPerGame: gf / n,
    goalsAgainstPerGame: ga / n,
    xgForPerGame: xgf / n,
    xgAgainstPerGame: xga / n,
    recentForm,
    sourceConfidence: Math.min(0.95, 0.72 + n * 0.04),
  };
}

export function blendFormWithBase(
  base: number,
  form: number | undefined,
  weight = FORM_BLEND,
): number {
  if (form === undefined) return base;
  return base * (1 - weight) + form * weight;
}
