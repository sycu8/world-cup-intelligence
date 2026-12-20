import { clubMatchId, clubTeamId, teamIdPrefix, type LeagueCatalogEntry } from '../../constants/leagues';
import type { ParsedLeagueMatch, ParsedLeagueTeam } from './parseLeagueSources';

type Game = ParsedLeagueMatch;
type GoalList = NonNullable<Game['goals']>;
type Stored = {
  source_event_id: string; kickoff_utc: string; stage: string; home_team_id: string; away_team_id: string;
  home_name: string; away_name: string; home_score: number; away_score: number; goals: string | null;
};

function readGoals(raw: unknown): GoalList | undefined {
  if (raw == null) return;
  try {
    const goals = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(goals) && goals.every(g => g && typeof g === 'object' &&
        (g.ownGoal === undefined || typeof g.ownGoal === 'boolean') &&
        (g.ownGoal || (typeof g.id === 'string' && typeof g.name === 'string' && typeof g.teamId === 'string'))))
      return goals;
  } catch { /* A malformed entry needs a fresh scorecard. */ }
}

export function completeGoals(m: Game) {
  return m.status === 'completed' && m.goals?.length === m.homeScore + m.awayScore &&
    m.goals.every(g => g.ownGoal || (g.id && g.name && [m.home.sourceId, m.away.sourceId].includes(g.teamId ?? '')));
}

// A rolling ESPN page may contain just a few days, or no games at all.
// Use the existing season for comparisons only. Never write old results back as live updates.
export async function withHistory(db: D1Database, league: LeagueCatalogEntry, fresh: Game[]) {
  const stored = await db.prepare(`SELECT m.source_event_id,m.kickoff_utc,m.stage,m.home_team_id,m.away_team_id,
      h.name home_name,a.name away_name,m.home_score,m.away_score,g.goals
    FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id
    LEFT JOIN league_goal_history g ON g.match_id=m.id AND g.home_id=m.home_team_id AND g.away_id=m.away_team_id
      AND g.home_score=m.home_score AND g.away_score=m.away_score
    WHERE m.tournament_id=? AND m.status='completed' AND m.source_event_id LIKE 'espn-%'
      AND m.kickoff_utc>=? AND m.kickoff_utc<?`)
    .bind(league.id, league.year + '-07-01', (league.year + 1) + '-07-01').all<Stored>();
  const prefix = teamIdPrefix(league) + '-';
  const side = (id: string, name: string): ParsedLeagueTeam => ({
    sourceId: id.slice(prefix.length), name, shortName: name, abbreviation: '', crestUrl: null, countryCode: null,
  });
  const all = new Map(fresh.map(m => [m.sourceEventId, m]));
  for (const row of stored.results ?? []) {
    if (!row.home_team_id.startsWith(prefix) || !row.away_team_id.startsWith(prefix)) continue;
    const current = all.get(row.source_event_id);
    const goals = readGoals(row.goals);
    if (current?.status === 'completed') {
      if (!completeGoals(current) && current.homeScore === row.home_score && current.awayScore === row.away_score &&
        current.home.sourceId === row.home_team_id.slice(prefix.length) && current.away.sourceId === row.away_team_id.slice(prefix.length))
        all.set(row.source_event_id, { ...current, goals });
      continue;
    }
    all.set(row.source_event_id, {
      sourceEventId: row.source_event_id, kickoffUtc: row.kickoff_utc, stage: row.stage,
      home: side(row.home_team_id, row.home_name), away: side(row.away_team_id, row.away_name),
      homeScore: row.home_score, awayScore: row.away_score, status: 'completed',
      goals, minute: 90, groupCode: null, matchweek: null, venueName: null,
    });
  }
  return [...all.values()];
}

type Side = { id: string; score: number; isHome: boolean; goals?: { id: string; name: string; clock: string }[] };
type Event = { id: string; completed: boolean; competitors: Side[] };
export function applyScoringPage(page: { gmsByLeague?: { league: { slug: string }; evts: Event[] }[] },
  league: LeagueCatalogEntry, matches: Game[]) {
  const events = page?.gmsByLeague?.find(g => g.league.slug === league.espnSlug)?.evts ?? [];
  const updated: Game[] = [];
  games: for (const event of events) {
    const m = matches.find(game => game.sourceEventId === 'espn-' + event.id);
    if (!m || !event.completed || event.competitors.length !== 2 || completeGoals(m)) continue;
    if (event.competitors.filter(s => s.isHome).length !== 1) continue;
    const goals: GoalList = [];
    for (const s of event.competitors) {
      if (s.id !== (s.isHome ? m.home : m.away).sourceId || s.score !== (s.isHome ? m.homeScore : m.awayScore)) continue games;
      const start = goals.length;
      for (const scorer of s.goals ?? []) {
        for (const minute of scorer.clock.split(',')) {
          if (!/^\s*\d+'/.test(minute)) continue;
          goals.push({ id: scorer.id, name: scorer.name, teamId: s.id, ownGoal: /\bOG\b/i.test(minute) });
        }
      }
      if (goals.length - start !== s.score) continue games;
    }
    if (completeGoals({ ...m, goals })) {
      m.goals = goals;
      updated.push(m);
    }
  }
  return updated;
}

export function goalStatements(db: D1Database, league: LeagueCatalogEntry, games: Game[]) {
  const valid = games.filter(m => m.sourceEventId.startsWith('espn-') && completeGoals(m));
  const statements: D1PreparedStatement[] = [];
  for (let i = 0; i < valid.length; i += 60) {
    const rows = valid.slice(i,i+60).map(m => [clubMatchId(league,m.sourceEventId), clubTeamId(league,m.home.sourceId),
      clubTeamId(league,m.away.sourceId), m.homeScore, m.awayScore, JSON.stringify(m.goals)]);
    statements.push(db.prepare(`INSERT INTO league_goal_history(match_id,home_id,away_id,home_score,away_score,goals)
      SELECT value->>0,value->>1,value->>2,value->>3,value->>4,value->>5 FROM json_each(?) WHERE true
      ON CONFLICT(match_id) DO UPDATE SET home_id=excluded.home_id,away_id=excluded.away_id,
        home_score=excluded.home_score,away_score=excluded.away_score,goals=excluded.goals
      WHERE (home_id,away_id,home_score,away_score,goals) IS NOT
        (excluded.home_id,excluded.away_id,excluded.home_score,excluded.away_score,excluded.goals)`).bind(JSON.stringify(rows)));
  }
  return statements;
}
