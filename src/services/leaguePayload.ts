import type { LeagueCheck } from '../ingestion/leagues/reconcile';
import type { AppEnv } from '../env';
import {
  ALL_LEAGUE_CATALOG,
  CLUB_LEAGUES,
  REGION_LABELS,
  REGION_ORDER,
  WORLD_CUP_CATALOG,
  getLeagueBySlug,
  type LeagueCatalogEntry,
  type LeagueRegion,
} from '../constants/leagues';
import { WC2026_TOURNAMENT_ID } from '../constants/tournament';
import { attachSlugToScheduleRow } from './matchRef';
import { fetchHotNewsArticlesForTournament } from './newsListPayload';
import { buildSchedulePayload, visibleClubMatches } from './schedulePayload';
import { buildTournamentMatchProbabilitiesPayload } from './tournamentMatchProbabilities';

export type LeagueCatalogCard = LeagueCatalogEntry & {
  check?: LeagueCheck;
  regionLabel: { vi: string; en: string };
  liveCount: number;
  upcomingCount: number;
  completedCount: number;
  href: string;
};

export type LeagueStandingView = {
  groupCode: string;
  rank: number;
  teamId: string;
  teamName: string;
  shortName: string | null;
  countryCode: string | null;
  crestUrl: string | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
};

export type LeagueHubPayload = {
  check?: LeagueCheck;
  league: LeagueCatalogEntry;
  regionLabel: { vi: string; en: string };
  standings: Record<string, LeagueStandingView[]>;
  live: unknown[];
  upcoming: unknown[];
  results: unknown[];
  matchProbabilities: Record<
    string,
    {
      homeWin: number;
      draw: number;
      awayWin: number;
      mostLikelyScore?: string;
      extraTimeProb?: number;
      penaltyProb?: number;
    }
  >;
  news: Awaited<ReturnType<typeof fetchHotNewsArticlesForTournament>>;
  topScorers: {
    photoUrl?: string | null;
    rank: number;
    playerId: string;
    playerName: string;
    teamId: string | null;
    teamName: string | null;
    goals: number;
  }[];
  teams: { id: string; name: string; shortName: string | null; countryCode: string | null }[];
  feeds?: Partial<Record<'matches' | 'standings' | 'scorers', { source: string; updatedAt: string }>>;
  lastSync: string | null;
};

async function countByStatus(env: AppEnv, tournamentId: string): Promise<{
  live: number;
  upcoming: number;
  completed: number;
}> {
  const { results } = await env.DB.prepare(
    `SELECT status, COUNT(*) AS n FROM matches WHERE tournament_id = ? ${tournamentId === WC2026_TOURNAMENT_ID ? '' : visibleClubMatches} GROUP BY status`,
  )
    .bind(tournamentId)
    .all<{ status: string; n: number }>();
  const counts = { live: 0, upcoming: 0, completed: 0 };
  for (const row of results ?? []) {
    const n = Number(row.n ?? 0);
    if (row.status === 'live') counts.live += n;
    else if (row.status === 'scheduled') counts.upcoming += n;
    else if (row.status === 'completed' || row.status === 'finished') counts.completed += n;
  }
  return counts;
}

export async function buildLeagueCatalogPayload(env: AppEnv): Promise<{
  featured: LeagueCatalogCard;
  regions: { region: LeagueRegion; label: { vi: string; en: string }; leagues: LeagueCatalogCard[] }[];
  leagues: LeagueCatalogCard[];
}> {
  const cards: LeagueCatalogCard[] = [];
  const checks = await env.DB.prepare('SELECT tournament_id,season,report FROM league_checks')
    .all<{ tournament_id: string; season: string; report: string }>();
  for (const league of ALL_LEAGUE_CATALOG) {
    const counts = await countByStatus(env, league.id);
    const check = checks.results?.find(r => r.tournament_id === league.id && r.season === league.season);
    cards.push({
      check: check ? JSON.parse(check.report) : undefined,
      ...league,
      regionLabel: REGION_LABELS[league.region],
      liveCount: counts.live,
      upcomingCount: counts.upcoming,
      completedCount: counts.completed,
      href: league.format === 'world_cup' ? '/' : `/leagues/${league.slug}`,
    });
  }

  const regions = REGION_ORDER.map((region) => ({
    region,
    label: REGION_LABELS[region],
    leagues: cards.filter((c) => c.region === region),
  })).filter((r) => r.leagues.length > 0);

  return {
    featured: cards.find((c) => c.id === WORLD_CUP_CATALOG.id) ?? cards[0]!,
    regions,
    leagues: cards.filter((c) => c.format !== 'world_cup'),
  };
}

export async function buildLeagueHubPayload(env: AppEnv, slug: string): Promise<LeagueHubPayload | null> {
  const league = getLeagueBySlug(slug);
  if (!league || league.format === 'world_cup') return null;

  const [standingsResult, schedule, news, scorersResult, teamsResult, probsPayload, sync, check] = await Promise.all([
    env.DB.prepare(
      `SELECT r.*, t.name AS team_name, t.short_name, t.country_code, t.crest_url
       FROM league_table_rows r
       JOIN teams t ON t.id = r.team_id
       WHERE r.tournament_id = ?
       ORDER BY r.group_code ASC, r.rank ASC`,
    )
      .bind(league.id)
      .all<{
        group_code: string;
        rank: number;
        team_id: string;
        team_name: string;
        short_name: string | null;
        country_code: string | null;
        crest_url: string | null;
        played: number;
        won: number;
        drawn: number;
        lost: number;
        gf: number;
        ga: number;
        gd: number;
        points: number;
      }>(),
    buildSchedulePayload(env, league.id),
    fetchHotNewsArticlesForTournament(env, league.id, 8),
    env.DB.prepare(
      `SELECT player_id, player_name, team_id, team_name, goals, rank, photo_url
       FROM league_scorers
       WHERE tournament_id = ? AND player_id NOT LIKE '%-mock-%' AND goals > 0
       ORDER BY goals DESC, player_name ASC
       LIMIT 12`,
    )
      .bind(league.id)
      .all<{
        player_id: string;
        photo_url: string | null;
        player_name: string;
        team_id: string | null;
        team_name: string | null;
        goals: number;
        rank: number | null;
      }>(),
    env.DB.prepare(
      `SELECT t.id, t.name, t.short_name, t.country_code
       FROM teams t
       INNER JOIN league_table_rows r ON r.team_id = t.id
       WHERE r.tournament_id = ?
       GROUP BY t.id
       ORDER BY MIN(r.rank) ASC`,
    )
      .bind(league.id)
      .all<{ id: string; name: string; short_name: string | null; country_code: string | null }>(),
    buildTournamentMatchProbabilitiesPayload(env, league.id, {
      skipInlineFill: true,
      scheduleBackgroundFill: false,
    }),
    env.DB.prepare(`SELECT section,source,updated_at FROM league_sync_state
      WHERE tournament_id=? AND season=? AND source IN ('espn','vpf','fotmob','espn-events')`)
      .bind(league.id, league.season).all<{ section: string; source: string; updated_at: string }>(),
    env.DB.prepare('SELECT report FROM league_checks WHERE tournament_id=? AND season=?')
      .bind(league.id, league.season).first<{ report: string }>(),
  ]);

  const feeds = Object.fromEntries((sync.results ?? []).map(row =>
    [row.section, { source: row.source, updatedAt: row.updated_at }]));
  const lastSync = Object.values(feeds).map(row => row.updatedAt).sort().at(-1) ?? null;
  const standings: Record<string, LeagueStandingView[]> = {};
  for (const row of feeds.standings ? standingsResult.results ?? [] : []) {
    const key = row.group_code || 'table';
    if (!standings[key]) standings[key] = [];
    standings[key].push({
      groupCode: row.group_code,
      rank: row.rank,
      teamId: row.team_id,
      teamName: row.team_name,
      shortName: row.short_name,
      countryCode: row.country_code,
      crestUrl: row.crest_url,
      played: row.played,
      won: row.won,
      drawn: row.drawn,
      lost: row.lost,
      gf: row.gf,
      ga: row.ga,
      gd: row.gd,
      points: row.points,
    });
  }

  const matches = schedule.data.matches as Array<Record<string, unknown> & { status: string; id: string }>;
  const live = matches.filter((m) => m.status === 'live').map((m) => attachSlugToScheduleRow(m));
  const upcoming = matches
    .filter((m) => m.status === 'scheduled')
    .map((m) => attachSlugToScheduleRow(m));
  const results = matches
    .filter((m) => m.status === 'completed' || m.status === 'finished')
    .reverse()
    .map((m) => attachSlugToScheduleRow(m));

  return {
    league,
    regionLabel: REGION_LABELS[league.region],
    standings,
    live,
    upcoming,
    results,
    matchProbabilities: Object.fromEntries(matches
      .filter(match => probsPayload.data[match.id])
      .map(match => [match.id, probsPayload.data[match.id]])),
    news,
    topScorers: (feeds.scorers ? scorersResult.results ?? [] : []).map((row, index) => ({
      rank: row.rank ?? index + 1,
      playerId: row.player_id,
      photoUrl: row.photo_url,
      playerName: row.player_name,
      teamId: row.team_id,
      teamName: row.team_name,
      goals: row.goals,
    })),
    teams: (feeds.standings ? teamsResult.results ?? [] : []).map((t) => ({
      id: t.id,
      name: t.name,
      shortName: t.short_name,
      countryCode: t.country_code,
    })),
    feeds, lastSync, check: check?.report ? JSON.parse(check.report) : undefined,
  };
}

export { CLUB_LEAGUES, WC2026_TOURNAMENT_ID };
