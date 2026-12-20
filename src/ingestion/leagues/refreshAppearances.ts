import { CLUB_LEAGUES, type LeagueCatalogEntry } from '../../constants/leagues';
import { logWarn } from '../../utils/logger';
import { espnReport, vpfReport, type Appearance, type ReportGame } from './playerReports';
import { parseVpfCalendar } from './vpf';

import type { ParsedLeagueMatch } from './parseLeagueSources';

export type VpfFixture = Pick<ParsedLeagueMatch, 'sourceEventId' | 'kickoffUtc' | 'homeScore' | 'awayScore' | 'vpfReport'>;

export function reportCalendar(matches: ParsedLeagueMatch[]): VpfFixture[] {
  return matches.filter(m => m.status === 'completed' && m.vpfReport)
    .map(({sourceEventId, kickoffUtc, homeScore, awayScore, vpfReport}) =>
      ({sourceEventId, kickoffUtc, homeScore, awayScore, vpfReport}));
}

async function read(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(url.startsWith('https://vpf.vn/') ? 18000 : 7500), headers: {
    'User-Agent': 'PitchIntel/1.0 (+https://pitchintel.orangecloud.vn)',
  } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

export async function storeReport(db: D1Database, league: LeagueCatalogEntry, game: ReportGame,
  url: string, players: Appearance[]) {
  if (!players.length) throw new Error('No verified lineup');
  const rows = JSON.stringify(players.map(p => [
    'player-' + league.slug + '-' + p.id, p.team, p.name, p.position, +p.starter,
    p.minutes, p.goals, p.assists, p.yellow, p.red, p.clean, p.team === game.home_team_id ? game.home : game.away,
  ]));
  // A corrected game replaces the previous lineup atomically. The ranking feed
  // retains ownership of existing player names and teams, including transfers.
  const now = Date.now();
  const retry = now - Date.parse(game.kickoff_utc) < 48 * 3600000 ? now + 6 * 3600000 : now + 30 * 86400000;
  await db.batch([
    db.prepare(`INSERT INTO league_game_reports(match_id,season,home_score,away_score,source_url,fetched_at,retry_at)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(match_id) DO UPDATE SET season=excluded.season,
      home_score=excluded.home_score,away_score=excluded.away_score,source_url=excluded.source_url,
      fetched_at=excluded.fetched_at,retry_at=excluded.retry_at`)
      .bind(game.id,league.season,game.home_score,game.away_score,url,new Date(now).toISOString(),new Date(retry).toISOString()),
    db.prepare(`INSERT OR IGNORE INTO players(id,primary_team_id,name,position,club)
      SELECT value->>0,value->>1,value->>2,NULLIF(value->>3,'SUB'),value->>11 FROM json_each(?)`).bind(rows),
    db.prepare('DELETE FROM league_appearances WHERE match_id=?').bind(game.id),
    db.prepare(`INSERT INTO league_appearances(match_id,player_id,team_id,position,starter,minutes,goals,assists,yellow,red,clean_sheet)
      SELECT ?,value->>0,value->>1,value->>3,value->>4,value->>5,value->>6,value->>7,value->>8,value->>9,value->>10
      FROM json_each(?)`).bind(game.id,rows),
  ]);
}

export async function refreshLeagueReports(db: D1Database, league: LeagueCatalogEntry, supplied?: VpfFixture[],
  retryUnverified = false) {
  // Scoped repair after a parser fix. Only re-read the requested failed
  // VPF rows, never a verified report or an unrelated match.
  const retry = retryUnverified && league.slug === 'v-league-1';
  if (retry && (!supplied?.length || supplied.length > 4)) throw new Error('Invalid VPF retry selection');
  const eligible = retry
    ? 'r.fetched_at IS NULL AND r.match_id IS NOT NULL AND r.season=? AND m.source_event_id IN (SELECT value FROM json_each(?))'
    : '(r.match_id IS NULL OR r.season<>? OR r.retry_at<=?)';
  const { results } = await db.prepare(`SELECT m.id,m.source_event_id,m.kickoff_utc,m.home_team_id,m.away_team_id,
    m.home_score,m.away_score,h.name home,a.name away FROM matches m
    JOIN teams h ON h.id=m.home_team_id JOIN teams a ON a.id=m.away_team_id
    JOIN league_sync_state s ON s.tournament_id=m.tournament_id AND s.section='matches' AND s.season=?
    LEFT JOIN league_game_reports r ON r.match_id=m.id
    WHERE m.tournament_id=? AND m.status='completed' AND m.source_event_id NOT LIKE 'mock-%'
    AND m.kickoff_utc>=? AND m.kickoff_utc<? AND ${eligible}
    ORDER BY r.fetched_at IS NULL DESC,m.kickoff_utc DESC LIMIT 4`)
    .bind(league.season,league.id,league.year+'-07-01',(league.year+1)+'-07-01',league.season,
      retry ? JSON.stringify(supplied!.map(m => m.sourceEventId)) : new Date().toISOString())
    .all<ReportGame>();
  if (!results?.length) return;
  // Reuse the same season-validated feed as the results table. A failed
  // calendar request must not put four valid games on a six-hour cooldown.
  const calendar = league.espnSlug ? [] : supplied?.length ? supplied :
    reportCalendar(parseVpfCalendar(await read('https://vpf.vn/season/v-league-2027/?action=calendar&pagejs=1')));
  if (!league.espnSlug && !calendar.length) throw new Error('VPF report links unavailable');
  for (let i=0; i<results.length; i+=2) {
    await Promise.all(results.slice(i,i+2).map(async game => {
      try {
        const event = /^espn-(\d+)$/.exec(game.source_event_id)?.[1];
        const slug = calendar.find(m => m.sourceEventId === game.source_event_id &&
          m.kickoffUtc === game.kickoff_utc && m.homeScore === game.home_score && m.awayScore === game.away_score)?.vpfReport;
        const url = league.espnSlug && event ? 'https://www.espn.com/soccer/match/_/gameId/' + event :
          slug && /^[\w-]+$/.test(slug) ? 'https://vpf.vn/match/' + slug + '/' : null;
        if (!url) throw new Error('Missing report link');
        const html = await read(url);
        const rows = (league.espnSlug ? espnReport : vpfReport)(html,league,game);
        await storeReport(db,league,game,url,rows);
      } catch (error) {
        if (!league.espnSlug && !(error instanceof Error && ['No verified lineup','Missing report link'].includes(error.message))) {
          // Retry transient network/database errors through the ingest queue.
          throw error;
        }
        logWarn('Player report deferred', { match: game.id, error: String(error) });
        await db.prepare(`INSERT INTO league_game_reports(match_id,season,retry_at) VALUES (?,?,?)
          ON CONFLICT(match_id) DO UPDATE SET retry_at=excluded.retry_at`)
          .bind(game.id,league.season,new Date(Date.now()+6*3600000).toISOString()).run();
      }
    }));
  }
}

// A bounded backfill independent of the standings and scorer refresh.
export async function refreshAppearances(db: D1Database) {
  const espn = CLUB_LEAGUES.filter(l => l.espnSlug);
  for (let i=0; i<espn.length; i+=2) {
    await Promise.all(espn.slice(i,i+2).map(league =>
      refreshLeagueReports(db,league).catch(error => logWarn('Player reports unavailable',
        { league: league.slug, error: String(error) }))));
  }
}
