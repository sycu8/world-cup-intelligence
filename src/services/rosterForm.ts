import { getLeagueById } from '../constants/leagues';
import type { MatchRow } from '../db/schema';
import { summarizeRoster, type AppearanceRow } from '../models/probability/rosterForm';
import { logWarn } from '../utils/logger';

type Fixture = Pick<MatchRow, 'id' | 'tournament_id' | 'home_team_id' | 'away_team_id' |
  'kickoff_utc' | 'status' | 'kickoff_tbd'>;

const recent = (side: 'home' | 'away') => `SELECT * FROM (
  SELECT '${side}' side, ? team,id,kickoff_utc,home_score,away_score FROM matches
  WHERE tournament_id=? AND status IN ('completed','finished')
    AND (home_team_id=? OR away_team_id=?) AND id<>? AND source_event_id NOT LIKE 'mock-%'
    AND kickoff_utc>=? AND kickoff_utc<?
  ORDER BY kickoff_utc DESC,id LIMIT 5
)`;

export async function loadRosterForm(db: D1Database, match: Fixture, asOf?: string) {
  const league = getLeagueById(match.tournament_id);
  if (!league || league.format === 'world_cup' || !match.kickoff_utc || match.kickoff_tbd ||
      !['scheduled','live'].includes(match.status)) return;

  const kickoff = Date.parse(match.kickoff_utc);
  const cutoff = Math.min(Date.now(), kickoff, asOf ? Date.parse(asOf) : Infinity);
  if (!Number.isFinite(cutoff)) return;
  const before = new Date(cutoff).toISOString();
  const since = new Date(kickoff - 90 * 86400000).toISOString();
  if (since >= before) return;
  const args = (id: string) => [id, league.id, id, id, match.id, since, before];
  try {
    const { results } = await db.prepare(`WITH recent AS (
      ${recent('home')} UNION ALL ${recent('away')}
    )
    SELECT m.side,m.id game,p.player_id player,p.starter,p.goals,p.assists
    FROM recent m LEFT JOIN league_game_reports r ON r.match_id=m.id AND r.season=?
      AND r.home_score=m.home_score AND r.away_score=m.away_score
      AND r.fetched_at<? AND r.fetched_at>m.kickoff_utc
    LEFT JOIN league_appearances p ON p.match_id=r.match_id AND p.team_id=m.team
    ORDER BY m.kickoff_utc DESC,m.id,p.player_id`)
      .bind(...args(match.home_team_id), ...args(match.away_team_id), league.season, before)
      .all<AppearanceRow>();
    return summarizeRoster(results ?? []);
  } catch (error) {
    logWarn('Roster form unavailable', { match: match.id, error: String(error) });
    return;
  }
}
