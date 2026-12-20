import { clubTeamId, type LeagueCatalogEntry } from '../../constants/leagues';

export type ReportGame = {
  id: string; source_event_id: string; kickoff_utc: string;
  home_team_id: string; away_team_id: string; home_score: number; away_score: number;
  home: string; away: string;
};
export type Appearance = {
  id: string; name: string; team: string; position: string; starter: boolean;
  minutes: number | null; goals: number | null; assists: number | null;
  yellow: number | null; red: number | null; clean: number | null;
};

function count(value: unknown) {
  return typeof value === 'string' && /^\d{1,2}$/.test(value) ? Number(value) : null;
}

function complete(rows: Appearance[], g: ReportGame) {
  if (rows.length > 48 || new Set(rows.map(p => p.id)).size !== rows.length) return [];
  for (const id of [g.home_team_id, g.away_team_id]) {
    const side = rows.filter(p => p.team === id);
    if (side.filter(p => p.starter).length !== 11) return [];
    const score = id === g.home_team_id ? g.home_score : g.away_score;
    if (side.reduce((n,p) => n + (p.goals ?? 0),0) > score) return [];
  }
  return rows;
}

type EspnPlayer = {
  id: string; name: string; pos: string; stats: Record<string,string>;
  plyrPlys?: { minute: string; iconType?: string }[];
};
type Package = {
  lgSlug: string;
  gmStrp: { gid: string; dt: string; status: { state: string; det: string };
    tms: { id: string; isHome: boolean; score: string }[] };
  lineUps: { team: { homeAway: string }; playersMap: Record<string,EspnPlayer> }[];
};

export function espnReport(html: string, league: LeagueCatalogEntry, game: ReportGame): Appearance[] {
  const state = html.split("window['__espnfitt__']=")[1]?.split('</script>')[0]?.trim().replace(/;$/, '');
  if (!state) return [];
  const data: Package = JSON.parse(state).page.content.gamepackage;
  const strip = data.gmStrp;
  if (data.lgSlug !== league.espnSlug || game.source_event_id !== 'espn-' + strip.gid ||
      strip.status.state !== 'post' || Date.parse(strip.dt) !== Date.parse(game.kickoff_utc) ||
      data.lineUps?.length !== 2) return [];
  const result: Appearance[] = [];
  for (const home of [true,false]) {
    const team = strip.tms.find(t => t.isHome === home);
    const teamId = home ? game.home_team_id : game.away_team_id;
    const against = home ? game.away_score : game.home_score;
    if (!team || clubTeamId(league,team.id) !== teamId ||
        count(team.score) !== (home ? game.home_score : game.away_score)) return [];
    const lineup = data.lineUps.find(l => l.team.homeAway === (home ? 'home' : 'away'));
    if (!lineup) return [];
    for (const p of Object.values(lineup.playersMap)) {
      const s = p.stats;
      if (s?.appearances !== '1') continue;
      if (!/^\d+$/.test(p.id) || !p.name?.trim() || !['0','1'].includes(s.subIns)) return [];
      const starter = s.subIns === '0';
      const sub = (icon: string) => count(p.plyrPlys?.find(x => x.iconType === icon)?.minute?.match(/^(\d+)/)?.[1]);
      const entered = starter ? 0 : sub('subIn');
      const left = sub('subOut') ?? 90;
      const red = count(s.redCards);
      // Regulation time only. Do not assume dismissal time or extra time.
      const minutes = strip.status.det === 'FT' && entered !== null && red === 0 && entered <= left &&
        left <= 90 ? left - entered : null;
      result.push({ id: p.id, name: p.name, team: teamId, position: p.pos, starter, minutes,
        goals: count(s.totalGoals), assists: count(s.goalAssists), yellow: count(s.yellowCards), red,
        clean: p.pos === 'G' && starter && red === 0 && !p.plyrPlys?.some(x => x.iconType === 'subOut')
          ? Number(against === 0) : null });
    }
  }
  return complete(result,game);
}

export function vpfReport(html: string, league: LeagueCatalogEntry, game: ReportGame): Appearance[] {
  const timeline = html.split('id="stab_main"')[1]?.split('id="stab_about"')[0] ?? '';
  const sides = html.split('id="stab_squad"')[1]?.split('jo-team-squad').slice(1);
  const teams = [...new Set(Array.from(timeline.matchAll(/\/team\/([\w-]+)\/\?sid=154439"/g),
    m => clubTeamId(league, 'vpf-' + m[1])))];
  if (league.slug !== 'v-league-1' || league.season !== '2026-2027' || sides?.length !== 2 ||
      teams[0] !== game.home_team_id || teams[1] !== game.away_team_id) return [];
  const player = /\/player\/([\w-]+)\/\?sid=154439">([^<]+)<\/a>/;
  const rows: Appearance[] = [];
  for (const [i,side] of sides.entries()) {
    for (const [group,part] of side.split('jo-squad-subs').entries()) {
      for (const row of part.split('class="jstable-row"').slice(1)) {
        const p = row.match(player);
        if (!p || (group && !row.includes('/in-new.png'))) continue;
        const position = row.match(/<\/a>\s*<\/div>\s*<div class="jstable-cell">([^<]*)</)?.[1]?.trim() ?? '';
        rows.push({ id: 'vpf-' + p[1], name: p[2]!.trim(), team: teams[i]!, position, starter: !group,
          minutes: null, goals: 0, assists: null, yellow: 0, red: 0, clean: null });
      }
    }
  }
  // VPF publishes a timeline but does not always name assists or record minutes.
  const events = timeline.split('jsTblVerticalTimeLine')[1]?.split('</table>')[0];
  if (!events) return [];
  for (const tr of events.split('<tr>').slice(1)) {
    const id = tr.match(player)?.[1];
    const p = rows.find(row => row.id === 'vpf-' + id);
    if (!p) continue;
    if (/\/(?:goal|penalty_goal)\.png/.test(tr)) p.goals!++;
    if (tr.includes('/yellow_card.png')) p.yellow!++;
    if (tr.includes('/red_card.png')) p.red!++;
  }
  for (const [i,team] of teams.entries()) {
    const side = rows.filter(r => r.team === team);
    if (side.reduce((n,r) => n + r.goals!,0) !== (i ? game.away_score : game.home_score)) {
      for (const p of side) p.goals = null;
    }
    const keeper = side.filter(p => p.position === 'Thủ môn');
    if (keeper.length === 1 && keeper[0]!.starter && keeper[0]!.red === 0)
      keeper[0]!.clean = Number((i ? game.home_score : game.away_score) === 0);
  }
  return complete(rows,game);
}
