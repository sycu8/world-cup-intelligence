import { rankScorers, type ParsedLeagueMatch, type ParsedLeagueStanding, type ParsedLeagueTeam } from './parseLeagueSources';

// VPF's season ID is shared by the standings, calendar and homepage leader cards.
const sid = '154439';
const plain = (s: string) => s.replace(/<[^>]*>/g, '').replace(/&#8211;/g, '–').replace(/&amp;/g, '&').trim();

function team(html: string): ParsedLeagueTeam | null {
  const slug = html.match(/\/team\/([\w-]+)\/\?sid=(\d+)"/);
  const name = plain(html.match(/\/team\/[^"]+">([^<]+)<\/a>/)?.[1] ?? '');
  if (!name || !slug || slug[2] !== sid) return null;
  return {
    sourceId: 'vpf-' + slug[1], name, shortName: name, abbreviation: name,
    countryCode: 'VN', crestUrl: html.match(/src="(https:\/\/vpf\.vn\/[^"]+)"/)?.[1] ?? null,
  };
}

export function parseVpfStandings(html: string): ParsedLeagueStanding[] {
  const table = html.split('id="jstable_1"')[1]?.split('</table>')[0] ?? '';
  const rows: ParsedLeagueStanding[] = [];
  for (const [tr] of table.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)) {
    const club = team(tr);
    if (!club) continue;
    const cells = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(m => plain(m[1]!));
    const [rank, , played, won, drawn, lost, , gd] = cells.map(Number);
    const [gf, ga] = (cells[6] ?? '').split('-').map(Number);
    rows.push({ groupCode: '', team: club, rank, played, won, drawn, lost, gf, ga, gd, points: Number(cells.at(-1)) });
  }
  return rows;
}

// Some VPF slugs contain percent-encoded combining accents. Decode only
// the player segment, and use the same identity on cards, teams and events.
export function vpfPlayer(html: string) {
  const link = html.match(/\/player\/([^/?#"]+)\/\?sid=(\d+)">([^<]+)<\/a>/);
  if (!link || link[2] !== sid) return null;
  try {
    const id = decodeURIComponent(link[1]!).normalize('NFC');
    if (!/^[\p{L}\p{M}\d_-]+$/u.test(id)) return null;
    return { id, name: plain(link[3]!).normalize('NFC') };
  } catch {
    return null;
  }
}

export function parseVpfScorers(html: string) {
  const cards = html.split('class="jo-bang-thong-ke"').slice(1);
  return rankScorers(cards.flatMap(card => {
    const block = card.split('</table>')[0]!;
    const player = vpfPlayer(block);
    const club = team(block);
    const goals = block.match(/jo-head-thong-ke-num">(\d+)<\/p>\s*<p[^>]*>Bàn Thắng</i);
    if (!goals || !club || !player) return [];
    return [{
      sourcePlayerId: 'vpf-' + player.id, playerName: player.name,
      sourceTeamId: club.sourceId, teamName: block.match(/alt="([^"]+)"[^>]*\/><\/a><\/th>/)?.[1] ?? club.name,
      goals: Number(goals[1]), rank: 0,
    }];
  }));
}

export function parseVpfCalendar(html: string): ParsedLeagueMatch[] {
  const matches: ParsedLeagueMatch[] = [];
  for (const round of html.split('class="jsrow-matchday-name"').slice(1)) {
    const week = Number(round.match(/(?:Vòng |V)(\d+) LPBank V.League 1-2026\/27/)?.[1]);
    if (!week) continue;
    for (const day of round.split('class="js-matchday-date">').slice(1)) {
      const date = day.match(/^(\d+) Tháng (\d+), (\d{4})/);
      if (!date) continue;
      for (const row of day.split('class="jstable-cell jsMatchDivTime"').slice(1)) {
        const time = row.match(/jsDivLineEmbl">\s*(\d{1,2}):(\d{2})</);
        const score = row.match(/\/match\/[^"]+">\s*(v|\d+\s*-\s*\d+)\s*<\/a>/)?.[1];
        const home = team(row.split('jsMatchDivScore')[0]!);
        const away = team(row.split('jsMatchDivAway"')[1]?.split('jsChannelDiv')[0] ?? '');
        if (!time || !score || !home || !away || home.sourceId === away.sourceId) continue;
        const kickoff = Date.UTC(+date[3]!, +date[2]! - 1, +date[1]!, +time[1]! - 7, +time[2]!);
        const completed = score !== 'v';
        const [homeScore, awayScore] = completed ? score.split('-').map(Number) : [0, 0];
        matches.push({
          vpfReport: row.match(/\/match\/([\w-]+)\/">/)?.[1],
          sourceEventId: home.sourceId + '-vs-' + away.sourceId, kickoffUtc: new Date(kickoff).toISOString(),
          status: completed ? 'completed' : 'scheduled', minute: completed ? 90 : 0,
          home, away, homeScore, awayScore, matchweek: week, stage: 'Vòng ' + week,
          groupCode: null, venueName: null,
        });
      }
    }
  }
  return matches;
}
