import { CLUB_LEAGUES, WORLD_CUP_CATALOG, type LeagueCatalogEntry } from '../constants/leagues';

const valid = `r.season=? AND r.home_score=m.home_score AND r.away_score=m.away_score AND r.fetched_at IS NOT NULL`;
const completed = "m.status IN ('completed','finished')";
const columns = `m.id matchId,m.kickoff_utc kickoff,m.home_score homeScore,m.away_score awayScore,
  h.name home,a.name away`;
const sides = 'JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id';

export type FormGame = {
  matchId: string; kickoff: string; home: string; away: string; homeScore: number; awayScore: number;
  atHome: number; starter: number; position: string | null; minutes: number | null;
  goals: number | null; assists: number | null; yellow: number | null; red: number | null;
  clean: number | null; sourceUrl: string | null;
};

async function worldCupStarts(db: D1Database, id: string) {
  // An unused substitute is not an appearance. Official starts are the
  // consistently verifiable subset for the historic FIFA data.
  return (await db.prepare(`SELECT DISTINCT ${columns},l.team_id=m.home_team_id atHome,1 starter,
    lp.role position,NULL minutes,NULL assists,NULL clean,NULL sourceUrl,
    (SELECT COUNT(*) FROM match_events e WHERE e.match_id=m.id AND e.player_id=lp.player_id
      AND e.event_type IN ('goal','penalty_goal') AND COALESCE(e.period,'') NOT IN ('SO','PEN')) goals,
    (SELECT COUNT(*) FROM match_events e WHERE e.match_id=m.id AND e.player_id=lp.player_id AND e.event_type='yellow_card') yellow,
    (SELECT COUNT(*) FROM match_events e WHERE e.match_id=m.id AND e.player_id=lp.player_id AND e.event_type='red_card') red
    FROM lineup_players lp JOIN lineups l ON l.id=lp.lineup_id JOIN matches m ON m.id=l.match_id ${sides}
    WHERE m.tournament_id=? AND ${completed} AND l.is_official=1 AND lp.is_starter=1 AND lp.player_id=?
    ORDER BY kickoff DESC,matchId LIMIT 5`).bind(WORLD_CUP_CATALOG.id,id).all<FormGame>()).results ?? [];
}

export async function playerForm(db: D1Database, playerId: string) {
  const club = CLUB_LEAGUES.find(l => playerId.startsWith('player-' + l.slug + '-'));
  const league = club ?? WORLD_CUP_CATALOG;
  const scorer = club ? await db.prepare(`SELECT s.goals,s.rank,s.team_name club,s.photo_url photo,
    s.appearance_id alias,s.updated_at updatedAt,ss.source FROM league_scorers s
    JOIN league_sync_state ss ON ss.tournament_id=s.tournament_id AND ss.section='scorers' AND ss.season=?
    WHERE s.tournament_id=? AND (s.player_id=? OR s.appearance_id=?) ORDER BY s.player_id=? DESC LIMIT 1`)
    .bind(club.season,club.id,playerId,playerId,playerId)
    .first<{goals:number; rank:number; club:string; photo:string|null; alias:string|null; updatedAt:string; source:string}>() : null;
  const games = club ? (await db.prepare(`SELECT ${columns},p.team_id=m.home_team_id atHome,p.starter,p.position,
      p.minutes,p.goals,p.assists,p.yellow,p.red,p.clean_sheet clean,r.source_url sourceUrl
    FROM league_appearances p JOIN matches m ON m.id=p.match_id
    JOIN league_game_reports r ON r.match_id=m.id ${sides}
    WHERE ${valid} AND m.tournament_id=? AND p.player_id=? AND ${completed}
    ORDER BY m.kickoff_utc DESC,m.id LIMIT 5`).bind(club.season,club.id,scorer?.alias ?? playerId)
    .all<FormGame>()).results ?? [] : await worldCupStarts(db,playerId);
  const minutesLast5 = games.length && games.every(g => g.minutes !== null)
    ? games.reduce((n,g) => n + g.minutes!,0) : null;
  return { playerId, league: club || games.length ? { slug: league.slug, season: league.season,
    name: league.name, nameVi: league.nameVi } : null, scorer, games, minutesLast5,
    startsOnly: !club, formScore: null };
}

export const metrics = ['assists','yellow','red','clean'] as const;
export type Metric = typeof metrics[number];
type Leader = { id: string; name: string; club: string; total: number; rank: number; metric: Metric };

export async function playerLeaders(db: D1Database, league: LeagueCatalogEntry) {
  const [coverage, rows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) total, COUNT(r.fetched_at) covered,MAX(r.fetched_at) updatedAt
      FROM matches m LEFT JOIN league_game_reports r ON r.match_id=m.id AND ${valid}
      WHERE m.tournament_id=? AND ${completed} AND m.kickoff_utc>=? AND m.kickoff_utc<?`)
      .bind(league.season,league.id,league.year+'-07-01',(league.year+1)+'-07-01')
      .first<{ total: number; covered: number; updatedAt: string | null }>(),
    db.prepare(`WITH stats AS (
      SELECT p.player_id id,GROUP_CONCAT(DISTINCT t.name) club,SUM(p.assists) assists,
        SUM(p.yellow) yellow,SUM(p.red) red,SUM(p.clean_sheet) clean
      FROM league_appearances p JOIN matches m ON m.id=p.match_id JOIN league_game_reports r ON r.match_id=m.id
      JOIN teams t ON t.id=p.team_id WHERE ${valid} AND m.tournament_id=? AND ${completed}
      GROUP BY p.player_id
    ), scores AS (${metrics.map(key => "SELECT id,club,'" + key + "' metric," + key +
      " total FROM stats WHERE " + key + ">0").join(' UNION ALL ')}),
    ranked AS (SELECT *,RANK() OVER(PARTITION BY metric ORDER BY total DESC) rank FROM scores)
    SELECT COALESCE(s.player_id,b.id) id,COALESCE(s.player_name,p.name) name,b.club,b.total,b.rank,b.metric
    FROM ranked b JOIN players p ON p.id=b.id
    LEFT JOIN league_scorers s ON s.appearance_id=b.id AND s.tournament_id=?
    WHERE b.rank<=12 ORDER BY b.metric,b.rank,name,b.id`)
      .bind(league.season,league.id,league.id).all<Leader>(),
  ]);
  return { coverage, leaders: rows.results ?? [], source: league.espnSlug ? 'ESPN' : 'VPF',
    assistsAvailable: !!league.espnSlug };
}
export type PlayerForm = Awaited<ReturnType<typeof playerForm>>;
export type PlayerLeaders = Awaited<ReturnType<typeof playerLeaders>>;

export type PlayerOption = { id: string; name: string; club: string };

export async function comparisonPlayers(db: D1Database, league: LeagueCatalogEntry) {
  if (league.format === 'world_cup') {
    return (await db.prepare(`SELECT DISTINCT p.id,p.name,t.name club
      FROM lineups l JOIN lineup_players lp ON lp.lineup_id=l.id
      JOIN matches m ON m.id=l.match_id JOIN players p ON p.id=lp.player_id JOIN teams t ON t.id=l.team_id
      WHERE m.tournament_id=? AND ${completed} AND l.is_official=1 AND lp.is_starter=1
      ORDER BY p.name,p.id`).bind(league.id).all<PlayerOption>()).results ?? [];
  }
  // Keep public scorer links canonical when match sheets use another provider.
  return (await db.prepare(`WITH ranked AS (
      SELECT s.player_id id,s.player_name name,s.team_name club,s.appearance_id alias
      FROM league_scorers s JOIN league_sync_state ss ON ss.tournament_id=s.tournament_id
      WHERE s.tournament_id=? AND ss.section='scorers' AND ss.season=?
    ), roster AS (
      SELECT p.id,p.name,GROUP_CONCAT(DISTINCT t.name) club
      FROM league_appearances a JOIN players p ON p.id=a.player_id JOIN teams t ON t.id=a.team_id
      JOIN matches m ON m.id=a.match_id JOIN league_game_reports r ON r.match_id=m.id
      WHERE m.tournament_id=? AND ${valid} AND ${completed}
      GROUP BY p.id,p.name
    )
    SELECT id,name,club FROM ranked UNION ALL
    SELECT id,name,club FROM roster WHERE NOT EXISTS (
      SELECT 1 FROM ranked WHERE id=roster.id OR alias=roster.id
    ) ORDER BY name,id`).bind(league.id,league.season,league.id,league.season).all<PlayerOption>()).results ?? [];
}
