import { goalStatements } from './goalHistory';
import { reference, worldCupCheck, type LeagueCheck } from './reconcile';
import { buildTopScorersPayload } from '../../services/tournamentTopScorers';
import type { AppEnv } from '../../env';
import { parseEnv } from '../../env';
import {
  CLUB_LEAGUES, WORLD_CUP_CATALOG,
  clubLeagueIds,
  clubMatchId,
  clubTeamId,
  type LeagueCatalogEntry,
} from '../../constants/leagues';
import { nowIso } from '../../utils/time';
import { logError, logInfo, summarizeError } from '../../utils/logger';
import { publishNewsArticle } from '../../services/newsPublish';
import { recomputeMatchProbability } from '../../services/recomputeMatch';
import {
  buildMockLeagueMatches,
  buildMockLeagueNews,
  buildMockLeagueScorers,
  buildMockLeagueStandings,
} from './mockLeagueData';
import { loadRemoteLeague } from './leagueApiClient';
import type {
  ParsedLeagueMatch,
  ParsedLeagueNews,
  ParsedLeagueScorer,
  ParsedLeagueStanding,
  ParsedLeagueTeam,
} from './parseLeagueSources';

export type LeagueSyncResult = {
  leagueId: string;
  matchesUpserted: number;
  standingsUpserted: number;
  scorersUpserted: number;
  newsInserted: number;
  source: 'espn' | 'vpf' | 'mock' | 'empty';
};

function eloFromRank(rank: number): number {
  return Math.max(1200, 1850 - (rank - 1) * 18);
}

type Snapshot = {
  source: Exclude<LeagueSyncResult['source'], 'empty'>;
  matches: ParsedLeagueMatch[];
  standings: ParsedLeagueStanding[];
  scorers: ParsedLeagueScorer[];
  scorerSource?: string;
  comparedPlayers?: Pick<ParsedLeagueScorer, 'sourcePlayerId' | 'playerName'>[];
  report?: LeagueCheck;
  evidence?: ParsedLeagueMatch[];
};

/** A section and its timestamp commit together. Missing sections keep their last good snapshot. */
export async function saveSnapshot(env: AppEnv, league: LeagueCatalogEntry, data: Snapshot) {
  const db = env.DB;
  const now = nowIso();
  const stamp = (section: string) => db.prepare(
    `INSERT INTO league_sync_state (tournament_id, season, section, source, updated_at)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT(tournament_id, section) DO UPDATE SET
     season=excluded.season, source=excluded.source, updated_at=excluded.updated_at`,
  ).bind(league.id, league.season, section, section === 'scorers' ? data.scorerSource ?? data.source : data.source, now);

  const teams = new Map<string, { team: ParsedLeagueTeam; rank: number }>();
  for (const match of data.matches) {
    for (const team of [match.home, match.away]) teams.set(team.sourceId, { team, rank: 10 });
  }
  for (const row of data.standings) teams.set(row.team.sourceId, { team: row.team, rank: row.rank });
  const teamRows = [...teams.values()].map(({ team, rank }) => [
    clubTeamId(league, team.sourceId), team.name, team.shortName, team.countryCode ?? league.countryCode,
    team.crestUrl, eloFromRank(rank), Math.max(0.35, 0.92 - (rank - 1) * 0.03),
  ]);
  const stmts: D1PreparedStatement[] = [];
  if (teamRows.length) stmts.push(db.prepare(
    `INSERT INTO teams (id,name,short_name,country_code,crest_url,elo_rating,collective_strength_rating,updated_at)
     SELECT value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,? FROM json_each(?) WHERE true
     ON CONFLICT(id) DO UPDATE SET name=excluded.name, short_name=excluded.short_name,
       crest_url=COALESCE(excluded.crest_url,teams.crest_url),
       elo_rating=CASE WHEN ? THEN excluded.elo_rating ELSE teams.elo_rating END,
       collective_strength_rating=CASE WHEN ? THEN excluded.collective_strength_rating ELSE teams.collective_strength_rating END,
       updated_at=excluded.updated_at`,
  ).bind(now, JSON.stringify(teamRows), data.standings.length, data.standings.length));

  for (let i = 0; i < data.matches.length; i += 80) {
    const rows = data.matches.slice(i, i + 80).map(m => [
      clubMatchId(league, m.sourceEventId), m.stage, m.groupCode,
      clubTeamId(league, m.home.sourceId), clubTeamId(league, m.away.sourceId),
      m.kickoffUtc, m.status, m.minute, m.homeScore, m.awayScore, m.sourceEventId, m.matchweek, Number(!!m.kickoffTbd),
    ]);
    stmts.push(db.prepare(
      `INSERT INTO matches (id,tournament_id,stage,group_code,home_team_id,away_team_id,
          kickoff_utc,status,minute,home_score,away_score,source_event_id,matchweek,kickoff_tbd,updated_at)
       SELECT value->>0,?,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,
              value->>7,value->>8,value->>9,value->>10,value->>11,value->>12,? FROM json_each(?) WHERE true
       ON CONFLICT(id) DO UPDATE SET stage=excluded.stage,group_code=excluded.group_code,
          home_team_id=excluded.home_team_id,away_team_id=excluded.away_team_id,
          kickoff_utc=excluded.kickoff_utc,status=excluded.status,minute=excluded.minute,
          home_score=excluded.home_score,away_score=excluded.away_score,matchweek=excluded.matchweek,kickoff_tbd=excluded.kickoff_tbd,
          updated_at=excluded.updated_at
       WHERE (matches.status <> 'completed' OR excluded.status='completed')
         AND (matches.status='live' OR (matches.stage,matches.group_code,matches.home_team_id,matches.away_team_id,
             matches.kickoff_utc,matches.status,matches.minute,matches.home_score,matches.away_score,matches.matchweek,matches.kickoff_tbd)
          IS NOT (excluded.stage,excluded.group_code,excluded.home_team_id,excluded.away_team_id,
             excluded.kickoff_utc,excluded.status,excluded.minute,excluded.home_score,excluded.away_score,excluded.matchweek,excluded.kickoff_tbd))`,
    ).bind(league.id, now, JSON.stringify(rows)));
  }
  if (data.matches.length) stmts.push(stamp('matches'));
  if (data.evidence?.length) stmts.push(...goalStatements(db, league, data.evidence));
  if (data.standings.length) {
    const rows = data.standings.map(r => [clubTeamId(league, r.team.sourceId), r.groupCode, r.rank,
      r.played, r.won, r.drawn, r.lost, r.gf, r.ga, r.gd, r.points]);
    stmts.push(
      db.prepare('DELETE FROM league_table_rows WHERE tournament_id=?').bind(league.id),
      db.prepare(`INSERT INTO league_table_rows
        (tournament_id,team_id,group_code,rank,played,won,drawn,lost,gf,ga,gd,points,updated_at)
        SELECT ?,value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,value->>7,
          value->>8,value->>9,value->>10,? FROM json_each(?)`).bind(league.id, now, JSON.stringify(rows)),
      stamp('standings'),
    );
  }
  if (data.scorers.length) {
    const rows = JSON.stringify(data.scorers.map(r => [
      'player-' + league.slug + '-' + r.sourcePlayerId, r.sourceTeamId ? clubTeamId(league, r.sourceTeamId) : null,
      r.playerName, r.teamName, r.goals, r.rank, r.photoUrl ?? null,
      r.appearanceId ? 'player-' + league.slug + '-' + r.appearanceId : null,
    ]));
    stmts.push(
      db.prepare(`INSERT INTO players (id,primary_team_id,name,club,profile_status)
        SELECT value->>0,value->>1,value->>2,value->>3,'active' FROM json_each(?) WHERE true
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,club=excluded.club,primary_team_id=excluded.primary_team_id`).bind(rows),
      db.prepare('DELETE FROM league_scorers WHERE tournament_id=?').bind(league.id),
      db.prepare(`INSERT INTO league_scorers (tournament_id,player_id,team_id,player_name,team_name,goals,rank,photo_url,appearance_id,updated_at)
        SELECT ?,value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,value->>7,? FROM json_each(?)`).bind(league.id, now, rows),
      stamp('scorers'),
    );
  }
  if (stmts.length && data.report) {
    const r = data.report;
    if (r.scorers.conflicts.length || r.matches.conflicts.length || r.standings.conflicts.length || r.official?.agrees === false) {
      logError('league source discrepancy', { league: league.slug, report: JSON.stringify(r) });
    }
    // Retain the timestamp and alerts from the last comparison during outages.
    if (r.standings.compared || r.scorers.compared || r.matches.compared || r.official) {
      const report = await retainScorerAlerts(env, league, r, data.comparedPlayers ?? []);
      stmts.push(checkStatement(env, league, report));
    }
  }
  if (stmts.length) await db.batch(stmts);
}

// A successful table refresh says nothing about a missing scorer comparison.
// Keep historical evidence separate from the current counts and timestamp.
async function retainScorerAlerts(env: AppEnv, league: LeagueCatalogEntry, current: LeagueCheck, compared: NonNullable<Snapshot['comparedPlayers']>) {
  const vpf = league.slug === 'v-league-1';
  if (!vpf && (league.slug !== 'la-liga' || current.official)) return current;
  const row = await env.DB.prepare('SELECT report FROM league_checks WHERE tournament_id=? AND season=?')
    .bind(league.id, league.season).first<{ report: string }>();
  if (!row) return current;
  const previous: LeagueCheck = JSON.parse(row.report);
  const pending = [...(previous.pendingScorerAlerts ?? [])];
  const checkedAt = previous.checkedAt;
  if (vpf) {
    for (const [i, detail] of previous.scorers.conflicts.entries()) {
      pending.push({ checkedAt, source: 'VPF / FotMob', detail, playerId: previous.scorerConflictIds?.[i] });
    }
  } else if (previous.official?.agrees === false) {
    const { name, player, goals } = previous.official;
    pending.push({ checkedAt, source: name, detail: player + ' · ' + goals });
  }
  // Only legacy rows lack provider IDs. A fully checked shorter list may
  // still omit the disputed player, so require an actual match.
  const unresolved = pending.filter(({ detail, playerId }) => {
    if (!vpf) return true;
    if (current.scorers.conflicts.includes(detail)) return false;
    if (playerId) return !compared.some(p => p.sourcePlayerId === playerId);
    return !compared.some(p => detail.startsWith(p.playerName + ' · ') || detail.startsWith(p.playerName + ' / '));
  });
  return unresolved.length ? { ...current, pendingScorerAlerts: unresolved } : current;
}

export function checkStatement(env: AppEnv, league: LeagueCatalogEntry, report: LeagueCheck) {
  return env.DB.prepare(`INSERT INTO league_checks(tournament_id,season,checked_at,report) VALUES (?,?,?,?)
    ON CONFLICT(tournament_id,season) DO UPDATE SET checked_at=excluded.checked_at,report=excluded.report`)
    .bind(league.id, league.season, report.checkedAt, JSON.stringify(report));
}

async function persistNews(
  env: AppEnv,
  league: LeagueCatalogEntry,
  articles: ParsedLeagueNews[],
): Promise<number> {
  let inserted = 0;
  const feed = {
    id: `espn-${league.slug}`,
    name: `ESPN ${league.shortName}`,
    publisher: 'ESPN',
    url: `https://www.espn.com/soccer/${league.espnSlug ?? league.slug}`,
    reliability: 0.8,
    tournamentId: league.id,
  };
  for (const article of articles.slice(0, 8)) {
    const docId = await publishNewsArticle(env, feed, {
      title: article.title,
      link: article.url,
      description: article.description,
      pubDate: article.publishedAt,
      imageUrl: article.imageUrl,
    });
    if (docId) inserted++;
  }
  return inserted;
}

// Keep the most recent failure available to operators even when trace sampling is off.
async function recordFailure(env: AppEnv, league: LeagueCatalogEntry, stage: string, error: unknown) {
  const failure = { at: nowIso(), league: league.slug, stage, error: summarizeError(error) };
  logError('league sync failed', failure);
  await env.KV?.put('meta:league_failure:' + league.slug, JSON.stringify(failure),
    { expirationTtl: 86400 }).catch(() => undefined);
}

export async function syncLeague(env: AppEnv, league: LeagueCatalogEntry): Promise<LeagueSyncResult> {
  const cfg = parseEnv(env);
  const localDemo = cfg.mockSources && ['development', 'local', 'test'].includes(cfg.environment);
  const payload = localDemo ? {
    matches: buildMockLeagueMatches(league), standings: buildMockLeagueStandings(league),
    scorers: buildMockLeagueScorers(league), news: buildMockLeagueNews(league), source: 'mock' as const,
  } : await loadRemoteLeague(league, env.DB, error => recordFailure(env, league, 'history', error));

  // An aggregate page can lag the last match or cover a different stage. Never
  // replace an event-based or season-verified ranking with that weaker fallback.
  if ('scorerSource' in payload && payload.scorerSource === 'espn' && payload.scorers.length) {
    const previous = await env.DB.prepare(`SELECT source FROM league_sync_state WHERE tournament_id=?
      AND season=? AND section='scorers'`).bind(league.id, league.season).first<{ source: string }>();
    if (previous && ['fotmob','espn-events'].includes(previous.source)) {
      payload.scorers = [];
      payload.report.scorers = { total: 0, compared: 0, conflicts: [] };
      delete payload.report.official;
    }
  }
  // Keep the last verified ranking and comparison when D1 history is unavailable.
  if ('historyFailed' in payload && payload.historyFailed) {
    payload.scorers = [];
    await saveSnapshot(env, league, { ...payload, evidence: [], report: undefined });
  } else {
    await saveSnapshot(env, league, payload);
  }
  if (!localDemo && league.slug === 'v-league-1') {
    // Keep the slower report requests off the shared scheduled invocation.
    const { reportCalendar, refreshLeagueReports } = await import('./refreshAppearances');
    const calendar = reportCalendar(payload.matches);
    const work = env.INGEST_QUEUE
      ? env.INGEST_QUEUE.send({ type: 'sync_vpf_reports', idempotencyKey: crypto.randomUUID(), calendar })
      : refreshLeagueReports(env.DB, league, calendar);
    await work.catch(error => recordFailure(env, league, 'vpf-reports', error));
  }
  const matchesUpserted = payload.matches.length;
  const standingsUpserted = payload.standings.length;
  const scorersUpserted = payload.scorers.length;
  const source = matchesUpserted || standingsUpserted || scorersUpserted ? payload.source : 'empty';
  const newsInserted = await persistNews(env, league, payload.news).catch(() => 0);

  logInfo('league sync', {
    league: league.slug,
    source,
    matchesUpserted,
    standingsUpserted,
    scorersUpserted,
    newsInserted,
  });

  return {
    leagueId: league.id,
    matchesUpserted,
    standingsUpserted,
    scorersUpserted,
    newsInserted,
    source,
  };
}

/** Queue W/D/L + scoreline recompute for scheduled/live club-league matches (WC parity). */
export async function queueClubLeagueProbabilities(env: AppEnv, limit = 32): Promise<number> {
  const ids = clubLeagueIds();
  if (!ids.length) return 0;
  const placeholders = ids.map(() => '?').join(',');
  const matchIds =
    (
      await env.DB.prepare(
        `SELECT id FROM matches
         WHERE tournament_id IN (${placeholders})
           AND status IN ('scheduled', 'live') AND datetime(kickoff_utc) >= datetime('now','-4 hours') AND source_event_id NOT LIKE 'mock-%'
         ORDER BY kickoff_utc ASC
         LIMIT ?`,
      )
        .bind(...ids, limit)
        .all<{ id: string }>()
    ).results?.map((r) => r.id) ?? [];

  if (!matchIds.length) return 0;

  if (env.MODEL_QUEUE) {
    await env.MODEL_QUEUE.send({ type: 'recompute_all', matchIds });
  } else {
    for (const id of matchIds.slice(0, 12)) {
      await recomputeMatchProbability(env, id).catch(() => undefined);
    }
  }
  logInfo('club league probabilities queued', { count: matchIds.length });
  return matchIds.length;
}

export type LeagueSyncBatch = LeagueSyncResult[] & { done?: boolean; leagueCursor?: number };

export async function syncAllClubLeagues(
  env: AppEnv,
  options?: { leagueCursor?: number; budgetMs?: number },
): Promise<LeagueSyncBatch> {
  const start = options?.leagueCursor ?? 0;
  if (start >= CLUB_LEAGUES.length) {
    const empty: LeagueSyncBatch = [];
    empty.done = true;
    return empty;
  }
  const chunked = options?.budgetMs != null;
  const results: LeagueSyncBatch = [];
  let index = start;
  for (; index < CLUB_LEAGUES.length; index += 1) {
    const league = CLUB_LEAGUES[index]!;
    if (chunked && index > start) {
      results.done = false;
      results.leagueCursor = index;
      return results;
    }
    try {
      results.push(await syncLeague(env, league));
    } catch (error) {
      await recordFailure(env, league, 'sync', error);
      results.push({
        leagueId: league.id,
        matchesUpserted: 0,
        standingsUpserted: 0,
        scorersUpserted: 0,
        newsInserted: 0,
        source: 'empty',
      });
    }
  }
  results.done = true;
  if (!parseEnv(env).mockSources) await verifyWorldCup(env).catch(error =>
    logError('World Cup comparison unavailable', { error: String(error) }));
  await queueClubLeagueProbabilities(env).catch((error) => {
    logError('club league probability queue failed', { error: String(error) });
  });
  return results;
}

async function verifyWorldCup(env: AppEnv) {
  const cup = WORLD_CUP_CATALOG;
  const [ref, players, games] = await Promise.all([
    reference(cup), buildTopScorersPayload(env),
    env.DB.prepare(`SELECT h.name AS home_name, a.name AS away_name, m.home_score, m.away_score, m.kickoff_utc
      FROM matches m JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id
      WHERE m.tournament_id=? AND m.status IN ('completed','finished')`).bind(cup.id)
      .all<Parameters<typeof worldCupCheck>[2][number]>(),
  ]);
  if (!ref.goals.length || !players.scorers.length) return;
  const check = worldCupCheck(ref, players.scorers, games.results);
  if (check.scorers.conflicts.length || check.matches.conflicts.length)
    logError('World Cup source discrepancy', { report: JSON.stringify(check) });
  await checkStatement(env, cup, check).run();
}
