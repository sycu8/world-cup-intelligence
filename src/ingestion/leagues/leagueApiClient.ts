import { ASEAN_CHAMP_ID, CAF_CL_ID, V_LEAGUE_ID, type LeagueCatalogEntry } from '../../constants/leagues';
import { logError } from '../../utils/logger';
import {
  parseEspnNews, parseEspnScoreboardEvents, parseEspnScoringPage, parseEspnStandings,
  type ParsedLeagueStanding, type ParsedLeagueMatch, type ParsedLeagueScorer,
} from './parseLeagueSources';
import { parseVpfCalendar, parseVpfScorers, parseVpfStandings } from './vpf';

const ESPN_SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const ESPN_V2 = 'https://site.api.espn.com/apis/v2/sports/soccer';
const VPF = 'https://vpf.vn/';
const VPF_SEASON = VPF + 'season/v-league-2027/';

async function read<T>(url: string, parse: (body: string) => T[]): Promise<T[]> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'PitchIntel/1.0 (+https://pitchintel.orangecloud.vn)' },
      signal: AbortSignal.timeout(12_000),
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
    : [1, league.id === V_LEAGUE_ID ? 14 : 20];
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

async function fetchCalendar(league: LeagueCatalogEntry) {
  const now = new Date();
  const dates = [String(league.year)];
  if (league.id !== ASEAN_CHAMP_ID && now >= new Date(league.year + '-12-01T00:00:00Z')) {
    dates.push(String(league.year + 1));
  }
  const result = new Map<string, ParsedLeagueMatch>();
  for (const date of dates) {
    const url = ESPN_SITE + '/' + league.espnSlug + '/scoreboard?dates=' + date + '&limit=500';
    const matches = await read(url, s => espnMatches(s, league));
    for (const m of matches) result.set(m.sourceEventId, m);
  }
  return [...result.values()];
}

export async function loadRemoteLeague(league: LeagueCatalogEntry) {
  const slug = league.espnSlug;
  const vpf = league.id === V_LEAGUE_ID;
  const [matches, table, leaders, news] = await Promise.all([
    vpf ? read(VPF_SEASON + '?action=calendar&pagejs=1', parseVpfCalendar) : fetchCalendar(league),
    vpf ? read(VPF_SEASON, parseVpfStandings) : read(ESPN_V2 + '/' + slug + '/standings?season=' + league.year, s => {
      const data = JSON.parse(s);
      return data.season?.year === league.year && s.includes('/league/' + slug + '"') ? parseEspnStandings(data) : [];
    }),
    vpf ? read(VPF, parseVpfScorers) : read('https://www.espn.com/soccer/stats/_/league/' + slug + '/season/' + league.year,
      s => parseEspnScoringPage(s, slug!, league.year)),
    vpf ? [] : read(ESPN_SITE + '/' + slug + '/news', s => parseEspnNews(JSON.parse(s))),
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
  return { matches, standings, scorers, news, source: vpf ? 'vpf' as const : 'espn' as const };
}
