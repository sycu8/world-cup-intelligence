import { applyScoringPage, completeGoals, withHistory } from './goalHistory';
import { checkJ1History, officialScorer, reconcile, reference } from './reconcile';
import { ASEAN_CHAMP_ID, CAF_CL_ID, V_LEAGUE_ID, type LeagueCatalogEntry } from '../../constants/leagues';
import { logError } from '../../utils/logger';
import {
  parseEspnNews, rankScorers, parseEspnScoreboardEvents, parseEspnScoringPage, parseEspnStandings,
  type ParsedLeagueStanding, type ParsedLeagueMatch, type ParsedLeagueScorer,
} from './parseLeagueSources';
import { parseVpfCalendar, parseVpfScorers, parseVpfStandings } from './vpf';

const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_V2 = 'https://site.api.espn.com/apis/v2/sports/soccer';
const VPF = 'https://vpf.vn/';
const VPF_SEASON = VPF + 'season/v-league-2027/';

async function read<T>(url: string, parse: (body: string) => T[], timeout = 12_000): Promise<T[]> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'PitchIntel/1.0 (+https://pitchintel.orangecloud.vn)' },
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return parse(await response.text());
  } catch (error) {
    logError('league feed unavailable', { url, error: String(error) });
    return [];
  }
}

export function validTable(league: LeagueCatalogEntry, rows: ParsedLeagueStanding[]): boolean {
  const [groups, size] = league.id === ASEAN_CHAMP_ID ? [2, 5] : league.id === CAF_CL_ID ? [4, 4]
    : [1, league.id === V_LEAGUE_ID ? 14 : league.id === 't-ucl' ? 36
      : ['ger.1', 'fra.1'].includes(league.espnSlug ?? '') ? 18 : 20];
  if (rows.length !== groups * size || new Set(rows.map(r => r.team.sourceId)).size !== rows.length) return false;
  const codes = new Set(rows.map(r => r.groupCode));
  if (codes.size !== groups || (groups > 1 && codes.has(''))) return false;
  for (const code of codes) {
    const group = rows.filter(r => r.groupCode === code);
    if (group.length !== size || new Set(group.map(r => r.rank)).size !== size) return false;
    if (group.some(r => !r.team.sourceId || !r.team.name || /^Team \d+$/.test(r.team.name) ||
      ![r.rank, r.played, r.won, r.drawn, r.lost, r.gf, r.ga, r.gd, r.points].every(Number.isSafeInteger) ||
      Math.min(r.won, r.drawn, r.lost, r.gf, r.ga) < 0 || r.rank < 1 || r.rank > size ||
      r.played !== r.won + r.drawn + r.lost || r.gd !== r.gf - r.ga ||
      r.played > 2 * (size - 1) || r.points > 3 * r.won + r.drawn)) return false;
    if (group.reduce((s, r) => s + r.gd, 0) !== 0 || group.reduce((s, r) => s + r.won - r.lost, 0) !== 0) return false;
  }
  return rows.some(r => r.played > 0);
}

export function espnMatches(body: string, league: LeagueCatalogEntry): ParsedLeagueMatch[] {
  const data = JSON.parse(body);
  if (data.leagues?.[0]?.slug !== league.espnSlug) return [];
  // ESPN calendar years include the end of the previous campaign and Japan's transition tournament.
  return parseEspnScoreboardEvents(data, league.year)
    .filter(m => m.kickoffUtc >= league.year + '-07-01' && m.kickoffUtc < (league.year + 1) + '-07-01')
    .map(m => ({ ...m, sourceEventId: 'espn-' + m.sourceEventId }));
}

// The JSON endpoints can be unavailable from Workers while ESPN's public
// pages still serve structured data. Reuse the same validation and event IDs.
function pageContent(html: string) {
  const state = html.split("window['__espnfitt__']=")[1]?.split('</script>')[0]?.trim().replace(/;$/, '');
  return state ? JSON.parse(state).page.content : null;
}

export function standingsPage(html: string, league: LeagueCatalogEntry) {
  if (!html.includes('/soccer/standings/_/league/' + league.espnSlug + '/season/' + league.year + '"')) return [];
  const table = pageContent(html)?.standings;
  if (table?.currentSeason?.year !== league.year || !table.groups?.headers) return [];
  const headers = Object.entries(table.groups.headers as Record<string, { i: number }>);
  type Entry = { team: { id: string; displayName: string; logo?: string }; stats: string[] };
  const children = table.groups.groups.map((group: { name: string; standings: Entry[] }) => ({
    name: group.name,
    standings: {
      entries: group.standings.map(({ team, stats }) => ({
        team: { ...team, logos: [{ href: team.logo }] },
        stats: headers.map(([name, header]) => ({ name, value: stats[header.i] })),
      })),
    },
  }));
  return parseEspnStandings({ children });
}

export function schedulePage(html: string, league: LeagueCatalogEntry) {
  const schedule = pageContent(html)?.schedule;
  if (!schedule || schedule.leagueSlug !== league.espnSlug || schedule.currentSeason?.year !== league.year) return [];
  type Side = { isHome: boolean; id: string; displayName: string; score?: number };
  type Game = {
    id: string; date: string; completed: boolean; season: { year: number; slug: string };
    competitors: Side[]; status: { state: string; detail: string; id: string };
  };
  const games = Object.values(schedule.events as Record<string, Game[]>).flat();
  const events = games.filter(game => game.status && game.competitors?.length === 2).map(game => ({
    id: game.id, date: game.date, season: game.season,
    competitions: [{
      competitors: game.competitors.map(side => ({
        team: side, homeAway: side.isHome ? 'home' : 'away', score: side.score,
      })),
      status: { type: { ...game.status, completed: game.completed,
        name: game.status.id === '6' || (game.status.state === 'post' && !game.completed)
          ? 'postponed' : game.status.detail } },
    }],
  }));
  return espnMatches(JSON.stringify({ leagues: [{ slug: league.espnSlug }], events }), league);
}

async function fetchTable(league: LeagueCatalogEntry) {
  const path = league.espnSlug + '/standings?season=' + league.year;
  const rows = await read(ESPN_V2 + '/' + path, s => {
    const data = JSON.parse(s);
    return data.season?.year === league.year && s.includes('/league/' + league.espnSlug + '"') ? parseEspnStandings(data) : [];
  });
  if (validTable(league, rows)) return rows;
  return read('https://www.espn.com/soccer/standings/_/league/' + league.espnSlug + '/season/' + league.year,
    html => standingsPage(html, league));
}

async function fetchCalendar(league: LeagueCatalogEntry) {
  const now = new Date();
  const dates = [String(league.year)];
  if (league.id !== ASEAN_CHAMP_ID && now >= new Date(league.year + '-12-01T00:00:00Z')) {
    dates.push(String(league.year + 1));
  }
  const result = new Map<string, ParsedLeagueMatch>();
  for (const date of dates) {
    const url = ESPN_SITE + '/' + league.espnSlug + '/scoreboard?dates=' + date + '&limit=500';
    let matches = await read(url, s => espnMatches(s, league), 5_000);
    if (!matches.length) {
      matches = await read(url.replace('site.api.espn.com', 'site.web.api.espn.com'),
        s => espnMatches(s, league), 5_000);
    }
    for (const m of matches) result.set(m.sourceEventId, m);
  }
  // Fetch the current match window even if only the next calendar year was returned.
  const today = new Date();
  const current = today.toISOString().slice(0, 10);
  const finishedCup = league.id === ASEAN_CHAMP_ID && current > '2026-08-26';
  if (!result.size || (!finishedCup && ![...result.values()].some(m => m.kickoffUtc.startsWith(current)))) {
    const date = finishedCup ? '20260826' : current.replace(/-/g, '');
    const url = 'https://www.espn.com/soccer/schedule/_/league/' + league.espnSlug + '/date/' + date;
    const rows = await read(url, html => schedulePage(html, league));
    for (const m of rows) if (!result.has(m.sourceEventId)) result.set(m.sourceEventId, m);
  }
  return [...result.values()];
}

export function catchUpDays(missing: ParsedLeagueMatch[]) {
  const days = [...new Set(missing.map(m => m.kickoffUtc.slice(0, 10)))].sort().reverse();
  if (days.length <= 2) return days;
  // Keep the newest day, rotate among older gaps every 15 minutes.
  const cursor = 1 + Math.floor(Date.now() / 900000) % (days.length - 1);
  return [days[0]!, days[cursor]!];
}

export async function loadRemoteLeague(league: LeagueCatalogEntry, db?: D1Database,
  onHistoryError?: (error: unknown) => Promise<void>) {
  const slug = league.espnSlug;
  const vpf = league.id === V_LEAGUE_ID;
  const [matches, table, leaders, news, ref, official] = await Promise.all([
    vpf ? read(VPF_SEASON + '?action=calendar&pagejs=1', parseVpfCalendar) : fetchCalendar(league),
    vpf ? read(VPF_SEASON, parseVpfStandings) : fetchTable(league),
    vpf ? read(VPF, parseVpfScorers) : read('https://www.espn.com/soccer/stats/_/league/' + slug + '/season/' + league.year,
      s => parseEspnScoringPage(s, slug!, league.year)),
    vpf ? [] : read(ESPN_SITE + '/' + slug + '/news', s => parseEspnNews(JSON.parse(s))),
    reference(league), officialScorer(league).catch(() => undefined),
  ]);
  const standings = validTable(league, table) ? table : [];
  if (!standings.length || !leaders.length || !matches.length) {
    logError('incomplete league feed', {
      league: league.slug, matches: matches.length, standings: standings.length, scorers: leaders.length,
    });
  }
  const teams = new Map(standings.map(row => [row.team.sourceId, row.team]));
  const scorers: ParsedLeagueScorer[] = [];
  for (const leader of leaders) {
    const club = teams.get(leader.sourceTeamId ?? '');
    if (standings.length && !club) continue;
    scorers.push({ ...leader, teamName: club?.name ?? leader.teamName });
  }
  // Only persist newly fetched evidence. Cached rows are read-only.
  const evidence = matches.filter(m => completeGoals(m));
  let history = matches;
  let historyFailed = false;
  if (slug && db && standings.length) {
    try {
      history = await withHistory(db, league, matches);
    } catch (error) {
      historyFailed = true;
      await onHistoryError?.(error);
    }
    const missing = history.filter(m => m.status === 'completed' && !completeGoals(m) && !/prelim|qualif/i.test(m.stage));
    for (const day of catchUpDays(missing)) {
      const url = 'https://www.espn.com/soccer/scoreboard/_/league/' + slug + '/date/' + day.replace(/-/g, '');
      evidence.push(...await read(url, html => applyScoringPage(pageContent(html)?.scoreboard, league, missing)));
    }
  }
  const checked = reconcile(league, history, standings, scorers, ref, official);
  await checkJ1History(league, checked).catch(() => undefined);
  // Preserve an official correction through a short profile outage only while
  // the same player and the full event count continue to corroborate it.
  if (db && league.slug === 'j1-league' && !checked.report.playerReview &&
      checked.report.scoringBasis === 'ESPN (events)' && checked.report.scorers.conflicts.length) {
    const previous = await db.prepare('SELECT report FROM league_checks WHERE tournament_id=? AND season=?')
      .bind(league.id,league.season).first<{ report: string }>();
    const review = previous?.report && JSON.parse(previous.report).playerReview;
    const player = checked.scorers.find(p => p.sourcePlayerId === 'fm-1337764' && p.sourceTeamId === '7114');
    if (review && player && review.name === player.playerName &&
        checked.report.scorers.conflicts.includes(player.playerName + ' · ' + player.goals + ' / ' + review.goals)) {
      player.goals = review.goals;
      checked.scorers = rankScorers(checked.scorers);
      checked.report.playerReview = review;
    }
  }
  return { matches, evidence, standings, ...checked, historyFailed, news, source: vpf ? 'vpf' as const : 'espn' as const };
}
