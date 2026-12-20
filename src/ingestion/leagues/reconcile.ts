import type { LeagueCatalogEntry } from '../../constants/leagues';
import { rankScorers, type ParsedLeagueMatch, type ParsedLeagueStanding, type ParsedLeagueScorer } from './parseLeagueSources';

const paths: Record<string, string> = {
  'v-league-1': '9088/overview/v-league', 'asean-championship': '9265/overview/asean-championship',
  'j1-league': '223/overview/j-league', 'la-liga': '87/overview/laliga',
  'caf-champions-league': '526/overview/caf-champions-league', 'premier-league': '47/overview/premier-league',
  bundesliga: '54/overview/bundesliga', 'serie-a': '55/overview/serie-a', 'ligue-1': '53/overview/ligue-1',
  'champions-league': '42/overview/champions-league', 'world-cup-2026': '77/overview/world-cup',
};

type ReferenceTeam = {
  id: number; name: string; deduction?: number; idx: number; played: number; wins: number; draws: number; losses: number; scoresStr: string; pts: number;
};
type Fixture = {
  home: { id: string; name?: string }; away: { id: string; name?: string };
  status: { utcTime: string; finished: boolean; cancelled: boolean; scoreStr?: string };
};
type Goal = { ParticipantName: string; ParticiantId: number; TeamId: number; StatValue: number };
type Reference = { teams: ReferenceTeam[]; fixtures: Fixture[]; goals: Goal[]; url: string };

export type Comparison = { total: number; compared: number; conflicts: string[] };
export type LeagueCheck = {
  checkedAt: string; url: string; primary: string; scoringBasis: string;
  standings: Comparison; matches: Comparison; scorers: Comparison;
  scorerConflictIds?: string[];
  pendingScorerAlerts?: { checkedAt: string; source: string; detail: string; playerId?: string }[];
  qualifyingUrl?: string;
  photos?: Record<string, string>;
  playerReview?: { url: string; name: string; goals: number };
  official?: { name: string; url: string; player: string; goals: number; agrees: boolean };
};

function props(html: string) {
  const raw = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  return raw ? JSON.parse(raw).props.pageProps : null;
}

async function get(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000),
    headers: { 'User-Agent': 'PitchIntel/1.0 (+https://pitchintel.orangecloud.vn)' } });
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
}

const qualifyingUrl = 'https://www.fotmob.com/leagues/10619/overview/caf-champions-league-qualification';

async function qualifyingFixtures(league: LeagueCatalogEntry): Promise<Fixture[]> {
  if (league.slug !== 'caf-champions-league') return [];
  const page = props(await get(qualifyingUrl));
  if (page?.details?.id !== 10619 || page.details.selectedSeason !== league.season.replace('-', '/')) return [];
  return page.fixtures.allMatches.filter((m: Fixture) => m.home?.name && m.away?.name && m.status?.utcTime);
}

export async function reference(league: LeagueCatalogEntry): Promise<Reference> {
  const path = paths[league.slug]!;
  const url = 'https://www.fotmob.com/leagues/' + path;
  const result: Reference = { teams: [], fixtures: [], goals: [], url };
  try {
    const [html, qualifiers] = await Promise.all([get(url), qualifyingFixtures(league).catch(() => [])]);
    const page = props(html);
    const id = Number(path.split('/')[0]);
    if (page?.details?.id !== id || page.details.selectedSeason !== league.season.replace('-', '/')) return result;
    const table = page.table[0].data;
    if (table.leagueId !== id) return result;
    const tables = (table.tables ?? [table]).filter((t: { leagueName: string }) => t.leagueName !== 'Best 3rd placed teams');
    const teams: ReferenceTeam[] = tables.flatMap((t: { table: { all: ReferenceTeam[] } }) => t.table.all);
    if (!teams.length || teams.some(t => !t?.name || !Number.isSafeInteger(t.id)) ||
        new Set(teams.map(t => t.id)).size !== teams.length) return result;
    result.teams = teams;
    result.fixtures = page.fixtures.allMatches.filter((m: Fixture) => m.home?.id && m.away?.id && m.status?.utcTime);
    result.fixtures.push(...qualifiers);
    const link = page.stats.players.find((s: { participant?: { stat?: { name: string } } }) =>
      s.participant?.stat?.name === 'goals')?.fetchAllUrl;
    // Only request this league's published scoring file, never an arbitrary embedded URL.
    const parts = link?.match(/^https:\/\/data\.fotmob\.com\/stats\/(\d+)\/season\/(\d+)\/goals\.json$/);
    if (Number(parts?.[1]) !== id) return result;
    const data = JSON.parse(await get('https://data.fotmob.com/stats/' + id + '/season/' + parts[2] + '/goals.json'));
    const list = data.TopLists.find((r: { StatName: string }) => r.StatName === 'goals')?.StatList;
    if (list?.length && list.every((r: Goal) => typeof r.ParticipantName === 'string' && r.ParticipantName && Number.isSafeInteger(r.ParticiantId) &&
      Number.isSafeInteger(r.TeamId) && Number.isSafeInteger(r.StatValue) && r.StatValue > 0)) result.goals = list;
  } catch { /* A partial response cannot certify the missing sections. */ }
  return result;
}

export const laLigaUrl = 'https://www.laliga.com/en-GB/stats/laliga-easports/scorers';
export async function officialScorer(league: LeagueCatalogEntry) {
  if (league.slug === 'bundesliga') {
    const url = 'https://www.bundesliga.com/en/bundesliga/stats/players/goals';
    const html = await get(url);
    if (!html.includes('Statistics ' + league.year + '/' + String(league.year + 1).slice(-2) + ' | Players | Goals')) return;
    const card = html.match(/class="card-stats__rank">1<\/span>[\s\S]{0,120}?class="card-stats__name">([\s\S]{1,200}?)<\/span>[\s\S]{1,140}?class="card-stats__value">\s*(\d+)\s*<\/div>/);
    if (card) return { name: 'Bundesliga', url, player: card[1]!.replace(/<[^>]*>/g,'').trim(), goals: Number(card[2]) };
    return;
  }
  if (league.slug !== 'la-liga') return;
  const page = props(await get(laLigaUrl));
  if (Number(page?.season) !== league.year || page.selectedStatsCompetition !== 'primera-division') return;
  const leader = page.statsData.player_rankings[0];
  const goals = leader.stats.find((s: { name: string }) => s.name === 'total_goals')?.stat;
  if (leader.nickname && Number.isSafeInteger(goals)) return { name: 'LALIGA', url: laLigaUrl, player: String(leader.nickname), goals: Number(goals) };
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/đ/g, 'd').replace(/ø/g, 'o').replace(/[^a-z0-9]/g, '');
// Explicit provider IDs for sponsorship, translations and historical names. Never use positions as identities.
const aliases: Record<string, number> = {
  'vpf-thep-xanh-nam-dinh': 109375, 'vpf-ha-noi': 179219, 'vpf-ninh-binh': 1235223,
  'vpf-dong-a-thanh-hoa': 179226, 'vpf-cong-an-tphcm': 179228, 'vpf-shb-da-nang': 179220,
  'vpf-the-cong-viettel': 743070, 'vpf-binh-phuoc': 614353,
  // CAF preliminary entrants missing from the group table.
  133224: 2137072, 20854: 1221932, 133215: 1659204, 18831: 161713, 17797: 102054,
  7084: 4530, 22563: 1721920, 132908: 165110, 133210: 272441, 133216: 2137078,
  19220: 7756, 19222: 435398, 18601: 106975, 133217: 2137065, 133218: 2137050,
  132915: 1799390, 132934: 656285, 132909: 1142757, 132918: 164891, 132910: 1813917, 133213: 2136975,
  22522: 164739, 21361: 8542, 7111: 9756, 3393: 6223, 96: 9866, 90: 9783,
  8377: 8153, 19436: 101668, 132914: 1799393, 8392: 80591, 19221: 316652, 132911: 822400,
  132912: 102043, 18822: 164919, 132: 9823, 126: 8358, 3841: 8406, 10388: 8232,
  122: 8722, 2950: 9905, 127: 9790, 7911: 8226, 3307: 8460, 598: 8149, 110: 8636, 103: 8564,
  104: 8686, 174: 9829, 169: 9851, 172: 8583, 3236: 9746, 4411: 9977, 510: 8478, 142: 10235,
};
// The scoring feed omits several Vietnamese marks. Bind corrections to player ID.
const displayNames: Record<number, string> = {
  1543684: 'Nguyễn Đình Bắc', 690317: 'Nguyễn Xuân Son', 863137: 'Đỗ Hoàng Hên',
  1162356: 'Nguyễn Hai Long', 819727: 'Nguyễn Quang Hải',
};
// Provider IDs for known aliases. A same-team match is still required.
const playerIds: Record<string, number> = {
  226597: 690317, 3113443: 2106013, 259733: 863137, 319543: 876039, 201792: 558007,
  271683: 931201, 377525: 1238150, 284623: 1013014, 5332162: 2452159, 202047: 1088133,
  193010: 509151, 382839: 1656860, 362674: 1367618, 262071: 873270, 355113: 1504343,
  'vpf-floro-da-silva-daniel': 1448027, 'vpf-leonardo-artur-de-melo': 449784,
};

function samePlayer(a: ParsedLeagueScorer, b: ParsedLeagueScorer) {
  if (!a.sourceTeamId || a.sourceTeamId !== b.sourceTeamId) return false;
  const [primary, other] = a.sourcePlayerId.startsWith('fm-') ? [b, a] : [a, b];
  const id = playerIds[primary.sourcePlayerId];
  return id ? other.sourcePlayerId === 'fm-' + id : fold(a.playerName) === fold(b.playerName);
}

const blank = (total: number): Comparison => ({ total, compared: 0, conflicts: [] });
function compare(c: Comparison, name: string, actual: string | number, other: string | number) {
  c.compared++;
  if (actual !== other) c.conflicts.push(name + ' · ' + actual + ' / ' + other);
}

// Require every completed match in the table and every scoring event. Exclude qualifiers,
// own goals and shootouts. Never combine Japan's spring transition tournament with the autumn season.
export function eventTotals(matches: ParsedLeagueMatch[], standings: ParsedLeagueStanding[]) {
  const games = matches.filter(m => m.status === 'completed' && !/prelim|qualif/i.test(m.stage));
  const counted = games.filter(m => !/final|round of|knockout|playoff/i.test(m.stage));
  if (!standings.length || !games.length || standings.some(r =>
    counted.filter(m => [m.home.sourceId, m.away.sourceId].includes(r.team.sourceId)).length !== r.played)) return [];
  const players = new Map<string, ParsedLeagueScorer>();
  for (const m of games.sort((a,b) => a.kickoffUtc.localeCompare(b.kickoffUtc))) {
    if (!m.goals || m.goals.length !== m.homeScore + m.awayScore) return [];
    for (const g of m.goals) {
      if (g.ownGoal) continue;
      const club = [m.home, m.away].find(t => t.sourceId === g.teamId);
      if (!club || !g.id || !g.name) return [];
      players.set(g.id, { sourcePlayerId: g.id, playerName: players.get(g.id)?.playerName ?? g.name, sourceTeamId: club.sourceId,
        teamName: club.name, goals: (players.get(g.id)?.goals ?? 0) + 1, rank: 0 });
    }
  }
  return rankScorers([...players.values()]);
}

export function reconcile(league: LeagueCatalogEntry, matches: ParsedLeagueMatch[], standings: ParsedLeagueStanding[],
  summary: ParsedLeagueScorer[], ref: Reference, official?: Awaited<ReturnType<typeof officialScorer>>) {
  const vpf = !league.espnSlug;
  const caf = league.slug === 'caf-champions-league';
  const games = matches.filter(m => m.status === 'completed' && (caf || !/prelim|qualif/i.test(m.stage)));
  const table = blank(standings.length);
  const results = blank(games.length);
  const clubs = new Map<number, ParsedLeagueStanding['team']>();
  const ids = new Map<string, number>();
  for (const r of standings) {
    const alias = aliases[r.team.sourceId];
    const candidates = ref.teams.filter(t => alias ? t.id === alias : fold(t.name) === fold(r.team.name));
    const t = candidates[0];
    // DNCG 17 Dec 2026, immediate one-point penalty. Do not deduct twice,
    // or apply a historic ruling after the second source removes it.
    // https://www.lfp.fr/article/decision-de-la-commission-de-controle-des-clubs-professionnels-du-17-12-2026
    if (league.slug === 'ligue-1' && league.season === '2026-2027' && r.team.sourceId === '176' &&
        (!t || (t.id === 8592 && t.deduction === -1)) && r.points === r.won * 3 + r.drawn) {
      r.points--;
      standings.slice().sort((a,b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf || a.rank - b.rank)
        .forEach((team,i) => { team.rank = i+1; });
    }
    if (candidates.length !== 1 || !t || clubs.has(t.id)) continue;
    r.team.crestUrl ??= 'https://images.fotmob.com/image_resources/logo/teamlogo/' + t.id + '.png';
    clubs.set(t.id, r.team);
    ids.set(r.team.sourceId, t.id);
    compare(table, r.team.name, [r.played,r.won,r.drawn,r.lost,r.gf+'-'+r.ga,r.points].join(' '),
      [t.played,t.wins,t.draws,t.losses,t.scoresStr,t.pts].join(' '));
  }
  if (caf) {
    // Entrants eliminated before the group stage have no row in the main table.
    const sides = ref.fixtures.flatMap(m => [m.home, m.away]);
    for (const team of games.flatMap(m => [m.home,m.away])) {
      if (ids.has(team.sourceId)) continue;
      const alias = aliases[team.sourceId];
      const hits = new Set(sides.filter(side => alias ? Number(side.id) === alias :
        side.name && fold(side.name) === fold(team.name)).map(side => Number(side.id)));
      if (hits.size === 1) ids.set(team.sourceId, [...hits][0]!);
    }
  }
  for (const game of games) {
    const f = ref.fixtures.find(m => m.status.finished && !m.status.cancelled &&
      Number(m.home.id) === ids.get(game.home.sourceId) && Number(m.away.id) === ids.get(game.away.sourceId) &&
      Math.abs(Date.parse(m.status.utcTime) - Date.parse(game.kickoffUtc)) < 86400000);
    const score = f?.status.scoreStr?.replace(/\s/g, '');
    if (score && /^\d+-\d+$/.test(score)) compare(results, game.home.name + ' – ' + game.away.name,
      game.homeScore + '-' + game.awayScore, score);
  }
  const events = eventTotals(matches, standings);
  const baseline = events.length ? events : summary;
  const mapped = rankScorers(ref.goals.flatMap(g => {
    const team = clubs.get(g.TeamId);
    if (!team) return [];
    return [{ playerName: displayNames[g.ParticiantId] ?? g.ParticipantName, sourcePlayerId: 'fm-' + g.ParticiantId,
      sourceTeamId: team.sourceId, teamName: team.name, rank: 0, goals: g.StatValue,
      photoUrl: 'https://images.fotmob.com/image_resources/playerimages/' + g.ParticiantId + '.png' }];
  }));
  const useReference = !vpf && mapped.length >= 12 && ref.goals.slice(0,12).every(g =>
    mapped.some(r => r.sourcePlayerId === 'fm-' + g.ParticiantId)) &&
    clubs.size === standings.length && !table.conflicts.length;
  const other = useReference ? baseline : mapped;
  const selected = (useReference ? mapped : baseline).slice().sort((a,b) => b.goals - a.goals || a.playerName.localeCompare(b.playerName)).slice(0,12);
  const scoring = blank(selected.length);
  const comparedPlayers: Pick<ParsedLeagueScorer, 'sourcePlayerId' | 'playerName'>[] = [];
  const conflictIds: string[] = [];
  const scorers: ParsedLeagueScorer[] = selected.map(r => {
    const hits = other.filter(p => samePlayer(p,r));
    const hit = hits.length === 1 ? hits[0] : undefined;
    if (hit) {
      if (vpf) {
        comparedPlayers.push({ sourcePlayerId: r.sourcePlayerId, playerName: r.playerName });
        if (r.goals !== hit.goals) conflictIds.push(r.sourcePlayerId);
      }
      compare(scoring, r.playerName, r.goals, hit.goals);
    }
    return { ...r, photoUrl: r.photoUrl ?? hit?.photoUrl,
      appearanceId: useReference ? hit?.sourcePlayerId : r.sourcePlayerId };
  });
  if (selected[0] && other[0] && !scoring.conflicts.length &&
      !selected.some(p => p.rank === 1 && other.some(q => q.rank === 1 && samePlayer(p,q) && p.goals === q.goals))) {
    if (vpf) conflictIds.push(selected[0].sourcePlayerId);
    scoring.conflicts.push(selected[0].playerName + ' / ' + other[0].playerName + ' · ' + selected[0].goals + ' / ' + other[0].goals);
  }
  const report: LeagueCheck = {
    checkedAt: new Date().toISOString(), url: ref.url, primary: vpf ? 'VPF' : 'ESPN',
    scoringBasis: vpf ? 'VPF' : events.length ? 'ESPN (events)' : 'ESPN',
    standings: table, matches: results, scorers: scoring,
    ...(conflictIds.length ? { scorerConflictIds: conflictIds } : {}),
    qualifyingUrl: caf ? qualifyingUrl : undefined,
    official: official && selected.length ? { ...official, agrees: selected.some(p =>
      p.rank === 1 && fold(p.playerName) === fold(official.player) && p.goals === official.goals) } : undefined,
  };
  return { report, scorers, comparedPlayers, scorerSource: useReference ? 'fotmob' : events.length ? 'espn-events' : vpf ? 'vpf' : 'espn' };
}

const countriesByFifaName: Record<string, string> = {
  korearepublic: 'southkorea', unitedstates: 'usa', cotedivoire: 'ivorycoast',
  iriran: 'iran', caboverde: 'capeverde', congodr: 'drcongo',
};
const country = (s: string) => countriesByFifaName[fold(s)] ?? fold(s);

export function worldCupCheck(ref: Reference,
  players: { playerId: string; playerName: string; teamName: string; goals: number }[],
  games: { home_name: string; away_name: string; home_score: number; away_score: number; kickoff_utc: string }[]): LeagueCheck {
  const photos: Record<string,string> = {};
  const scorers = blank(players.length);
  const matches = blank(games.length);
  const countries = new Map(ref.teams.map(t => [t.id, fold(t.name)]));
  for (const row of players) {
    const hit = ref.goals.filter(g => fold(g.ParticipantName) === fold(row.playerName) && countries.get(g.TeamId) === country(row.teamName));
    if (hit.length !== 1) continue;
    compare(scorers, row.playerName, row.goals, hit[0]!.StatValue);
    photos[row.playerId] = 'https://images.fotmob.com/image_resources/playerimages/' + hit[0]!.ParticiantId + '.png';
  }
  for (const game of games) {
    const f = ref.fixtures.find(m => m.status.finished &&
      countries.get(Number(m.home.id)) === country(game.home_name) && countries.get(Number(m.away.id)) === country(game.away_name) &&
      Math.abs(Date.parse(m.status.utcTime) - Date.parse(game.kickoff_utc)) < 86400000);
    const score = f?.status.scoreStr?.replace(/\s/g,'');
    if (score && /^\d+-\d+$/.test(score)) compare(matches, game.home_name + ' – ' + game.away_name,
      game.home_score + '-' + game.away_score, score);
  }
  return { primary: 'FIFA', scoringBasis: 'FIFA', url: ref.url, scorers, matches, standings: blank(0),
    photos, checkedAt: new Date().toISOString() };
}

// J1's aggregate pages can lag the official player log. Bind to the verified
// cross-provider identity, season, division and club, then recompute the ranks.
export async function checkJ1History(league: LeagueCatalogEntry, data: ReturnType<typeof reconcile>) {
  if (league.slug !== 'j1-league' || league.season !== '2026-2027') return;
  const row = data.scorers.find(p => p.sourceTeamId === '7114' && p.sourcePlayerId === 'fm-1337764');
  if (!row) return;
  const url = 'https://www.jleague.jp/player/1636237/';
  const html = (await get(url)).replace(/\\"/g, '"');
  if (!html.includes('鈴木 章斗') || !html.includes('サンフレッチェ広島')) return;
  const raw = html.match(/"playerHistory":(\[.*?\])/)?.[1];
  if (!raw) return;
  type Entry = { gameKindId: number; id: string; date: string; team: string; goals: number };
  const games = (JSON.parse(raw) as Entry[]).filter(m => m.gameKindId === 2 && m.team === '広島' &&
    m.date >= '26/07/01' && m.date < '27/07/01');
  if (!games.length || games.some(m => !Number.isSafeInteger(m.goals) || m.goals < 0) ||
      new Set(games.map(m => m.id)).size !== games.length) return;
  const goals = games.reduce((sum, m) => sum + m.goals, 0);
  const review = { url, name: row.playerName, goals };
  if (goals === row.goals) data.report.playerReview = review;
  // Only promote an official correction if independently supported by ESPN.
  if (!data.report.scorers.conflicts.includes(row.playerName + ' · ' + row.goals + ' / ' + goals)) return;
  data.report.playerReview = review;
  row.goals = goals;
  data.scorers = rankScorers(data.scorers);
}
