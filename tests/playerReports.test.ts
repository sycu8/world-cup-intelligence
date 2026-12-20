// @vitest-environment node
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi } from 'vitest';
import { getLeagueBySlug } from '../src/constants/leagues';
import { espnReport, vpfReport, type ReportGame } from '../src/ingestion/leagues/playerReports';
import { refreshLeagueReports, storeReport } from '../src/ingestion/leagues/refreshAppearances';
import { vpfPlayer } from '../src/ingestion/leagues/vpf';
import { loadRosterForm } from '../src/services/rosterForm';
import { comparisonPlayers, playerForm, playerLeaders } from '../src/services/playerForm';

const liga = getLeagueBySlug('la-liga')!;
const game: ReportGame = {
  id: 'm-liga-espn-111', source_event_id: 'espn-111', kickoff_utc: '2026-12-19T20:00:00.000Z',
  home_team_id: 'team-liga-83', away_team_id: 'team-liga-89', home: 'Barcelona', away: 'Real Sociedad',
  home_score: 3, away_score: 0,
};
function lineup(home: boolean) {
  return { team: { homeAway: home ? 'home' : 'away' },
    playersMap: Array.from({ length: 13 }, (_, i) => ({
      id: String(i + (home ? 1 : 21)), name: 'Name ' + i, pos: i === 0 ? 'G' : 'F',
      plyrPlys: i === 1 ? [{ minute: "72'", iconType: 'subOut' }] :
        i === 11 ? [{ minute: "72'", iconType: 'subIn' }] : [],
      stats: { appearances: i === 12 ? '0' : '1', subIns: i === 11 ? '1' : '0',
        totalGoals: home && i === 1 ? '2' : '0', goalAssists: home && [1,2].includes(i) ? '1' : '0',
        yellowCards: i === 1 ? '1' : '0', redCards: '0' },
    })) };
}
const html = () => "window['__espnfitt__']=" + JSON.stringify({page:{content:{gamepackage:{
  lgSlug:'esp.1',gmStrp:{gid:'111',dt:game.kickoff_utc,status:{state:'post',det:'FT'},
    tms:[{id:'83',score:'3',isHome:true},{id:'89',score:'0',isHome:false}]},
  lineUps:[lineup(true),lineup(false)],
}}}}) + ';</script>';
const dbs: DatabaseSync[] = [];
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); dbs.splice(0).forEach(db => db.close()); });

function database() {
  const sql = new DatabaseSync(':memory:');
  dbs.push(sql);
  sql.exec(`
    CREATE TABLE matches(id TEXT PRIMARY KEY,tournament_id TEXT,source_event_id TEXT,kickoff_utc TEXT,
      home_team_id TEXT,away_team_id TEXT,home_score INTEGER,away_score INTEGER,status TEXT);
    CREATE TABLE teams(id TEXT PRIMARY KEY,name TEXT);
    CREATE TABLE players(id TEXT PRIMARY KEY,primary_team_id TEXT,name TEXT,position TEXT,club TEXT);
    CREATE TABLE league_scorers(player_id TEXT,player_name TEXT,goals INTEGER,rank INTEGER,team_name TEXT,
      photo_url TEXT,updated_at TEXT,tournament_id TEXT);
    CREATE TABLE league_sync_state(tournament_id TEXT,season TEXT,section TEXT,source TEXT);
    INSERT INTO teams VALUES ('team-liga-83','Barcelona'),('team-liga-89','Real Sociedad');
    INSERT INTO league_sync_state VALUES ('t-la-liga','2026-2027','matches','espn'),('t-la-liga','2026-2027','scorers','fotmob');
  `);
  sql.exec(readFileSync('migrations/0049_player_form.sql','utf8'));
  sql.exec("INSERT INTO league_scorers VALUES ('player-la-liga-fm-9','Name 1',24,1,'Barcelona',NULL,'today','t-la-liga','player-la-liga-2')");
  const add = (g: ReportGame) => sql.prepare("INSERT INTO matches VALUES (?,?,?,?,?,?,?,?,'completed')")
    .run(g.id,liga.id,g.source_event_id,g.kickoff_utc,g.home_team_id,g.away_team_id,g.home_score,g.away_score);
  add(game);
  const db = {
    prepare: (s: string) => ({ bind: (...params: string[]) => ({
      run: () => sql.prepare(s).run(...params),
      first: () => sql.prepare(s).get(...params) ?? null,
      all: () => ({results: sql.prepare(s).all(...params)}),
    }) }),
    batch: (statements: {run():unknown}[]) => statements.map(st => st.run()),
  } as unknown as D1Database;
  return { sql, db, add };
}

it('checks both sides, event, kickoff and league and excludes unused players', () => {
  const rows = espnReport(html(),liga,game);
  expect(rows).toHaveLength(24);
  expect(rows[0]?.clean).toBe(1);
  expect(rows[1]).toMatchObject({ minutes:72, goals:2, assists:1, yellow:1 });
  expect(rows[11]).toMatchObject({ minutes:18, starter:false });
  expect(rows[12]?.clean).toBe(0);
  for (const change of [{away_score:1},{home_team_id:'other'},{source_event_id:'espn-0'},{kickoff_utc:'2025-02-19'}])
    expect(espnReport(html(),liga,{...game,...change})).toEqual([]);
  expect(espnReport(html(),getLeagueBySlug('serie-a')!,game)).toEqual([]);
  expect(espnReport(html().replace('"appearances":"1"', '"appearances":"0"'),liga,game)).toEqual([]);
});

it('counts confirmed VPF appearances and cards, leaving unpublished assists unknown', () => {
  const link = (id: string) => '<a href="/player/' + id + '/?sid=154439">' + id + '</a>';
  const side = (team: string) => 'jo-team-squad' + Array.from({ length:11 }, (_,i) =>
    '<div class="jstable-row"><div>' + link(team+i) + '</div><div class="jstable-cell">' +
    (i ? 'Tiền đạo' : 'Thủ môn') + '</div>').join('') + 'jo-squad-subs<div class="jstable-row">' + link(team+'sub');
  const doc = 'id="stab_main"<a href="/team/a/?sid=154439"><a href="/team/b/?sid=154439">' +
    'jsTblVerticalTimeLine<tr>' + link('a1') + '/yellow_card.png</tr></table>id="stab_squad"' + side('a') + side('b');
  const league = getLeagueBySlug('v-league-1')!;
  const match = {...game,home_team_id:'team-vl-vpf-a',away_team_id:'team-vl-vpf-b',home_score:0};
  const rows = vpfReport(doc,league,match);
  expect(rows).toHaveLength(22);
  expect(rows[1]).toMatchObject({yellow:1,assists:null,minutes:null});
  const encoded = doc.replaceAll('/player/a1/', '/player/vo-huu-vie%cc%a3t-hoang/')
    .replace('/player/vo-huu-vie%cc%a3t-hoang/', '/player/vo-huu-vie%CC%A3t-hoang/');
  const verified = vpfReport(encoded,league,match);
  expect(verified).toHaveLength(22);
  expect(verified[1]).toMatchObject({id:'vpf-vo-huu-viẹt-hoang',yellow:1});
  expect(vpfReport(encoded.replaceAll('%cc%a3','%2f'),league,match)).toEqual([]);
  expect(vpfPlayer('<a href="/player/x%zz/?sid=154439">X</a>')).toBeNull();
  expect(vpfReport(doc.replaceAll('154439','130000'),league,match)).toEqual([]);
});

it('links provider IDs, ranks ties, limits to five, and excludes stale scorelines', async () => {
  const {db,sql,add} = database();
  const rows = espnReport(html(),liga,game);
  for (let i=0; i<6; i++) {
    const g = i ? {...game,id:'other-'+i,kickoff_utc:'2026-12-1'+i+'T20:00:00Z'} : game;
    if (i) add(g);
    await storeReport(db,liga,g,'https://www.espn.com/',rows);
  }
  await storeReport(db,liga,game,'https://www.espn.com/',rows);
  const form = await playerForm(db,'player-la-liga-fm-9');
  expect(form.games.map(g => g.matchId)).toEqual([game.id,'other-5','other-4','other-3','other-2']);
  expect(form.minutesLast5).toBe(360);
  expect(form.scorer?.goals).toBe(24);
  const leaders = await playerLeaders(db,liga);
  expect(leaders.coverage).toMatchObject({total:6,covered:6});
  expect(leaders.leaders.filter(r => r.metric === 'assists').map(r => [r.rank,r.total])).toEqual([[1,6],[1,6]]);
  expect(leaders.leaders.find(r => r.metric === 'yellow')?.id).toBe('player-la-liga-fm-9');
  sql.exec("UPDATE matches SET home_score=1");
  expect((await playerForm(db,'player-la-liga-fm-9')).games).toEqual([]);
  expect((await playerLeaders(db,liga)).leaders).toEqual([]);
});

it('backs off on invalid reports without losing the previous snapshot', async () => {
  const { db, sql } = database();
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(html())).mockResolvedValueOnce(new Response('unavailable'));
  vi.stubGlobal('fetch',fetcher);
  vi.spyOn(console,'warn').mockImplementation(() => {});
  await refreshLeagueReports(db,liga);
  sql.exec("UPDATE league_game_reports SET retry_at='2000'");
  await refreshLeagueReports(db,liga);
  await refreshLeagueReports(db,liga);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect((await playerForm(db,'player-la-liga-fm-9')).games).toHaveLength(1);
});

it('deduplicates scorer aliases and removes players from invalidated reports', async () => {
  const { db, sql } = database();
  await storeReport(db, liga, game, 'https://www.espn.com/', espnReport(html(), liga, game));
  const options = await comparisonPlayers(db, liga);
  expect(options).toHaveLength(24);
  expect(options.some(p => p.id === 'player-la-liga-2')).toBe(false);
  expect(options.some(p => p.id === 'player-la-liga-fm-9')).toBe(true);
  sql.exec('UPDATE matches SET away_score=1');
  expect(await comparisonPlayers(db, liga)).toHaveLength(1);
  sql.exec("UPDATE league_sync_state SET season='2025-2026'");
  expect(await comparisonPlayers(db, liga)).toHaveLength(0);
});

async function history() {
  const { db, sql, add } = database();
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T09:00:00Z'));
  for (let i = 0; i < 5; i++) {
    const g = i ? {...game,id:'older-'+i,kickoff_utc:'2026-12-1'+(9-i)+'T20:00:00.000Z'} : game;
    if (i) add(g);
    await storeReport(db, liga, g, 'https://www.espn.com/', espnReport(html(),liga,game));
  }
  sql.exec("UPDATE league_appearances SET goals=0,assists=0 WHERE match_id IN ('older-2','older-3','older-4')");
  const fixture = { ...game, id:'next', tournament_id:liga.id, status:'scheduled', kickoff_utc:'2026-12-21T12:00:00Z' };
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-20T10:00:00Z'));
  return { fixture, db, sql };
}

it('compares individual trends on equal samples and omits assists for both sides if missing', async () => {
  const { fixture, db, sql } = await history();
  const form = await loadRosterForm(db, fixture);
  expect(form).toMatchObject({ games:5, includesAssists:true, home:{regulars:11,trend:1.5}, away:{trend:0} });
  sql.exec("UPDATE league_appearances SET assists=NULL WHERE team_id='team-liga-89'");
  expect(await loadRosterForm(db, fixture)).toMatchObject({ includesAssists:false, home:{trend:1} });
  sql.exec("DELETE FROM league_appearances WHERE match_id='older-3' AND team_id='team-liga-89'");
  expect((await loadRosterForm(db, fixture))?.games).toBe(3);
  sql.exec("UPDATE league_appearances SET goals=NULL WHERE match_id='older-2' AND team_id='team-liga-89'");
  expect(await loadRosterForm(db, fixture)).toBeUndefined();
});

it('never fills gaps with older matches or uses future, cross-season, corrected or post-kickoff reports', async () => {
  const { fixture, db, sql } = await history();
  expect(await loadRosterForm(db, fixture, '2026-12-20T08:00:00Z')).toBeUndefined();
  expect(await loadRosterForm(db, { ...fixture, status:'live', kickoff_utc:'2026-12-20T08:00:00Z' })).toBeUndefined();
  expect(await loadRosterForm(db, { ...fixture, status:'completed' })).toBeUndefined();
  expect(await loadRosterForm(db, { ...fixture, tournament_id:'t-2026' })).toBeUndefined();
  expect(await loadRosterForm(db, { ...fixture, away_team_id:'absent' })).toBeUndefined();
  for (const query of [
    "UPDATE matches SET home_score=1", "UPDATE league_game_reports SET season='2025-2026'",
    "UPDATE league_game_reports SET fetched_at='2026-12-20T11:00:00Z'",
    'DELETE FROM league_game_reports',
  ]) {
    sql.exec('SAVEPOINT orig');
    sql.exec(query + (query.includes('matches') ? " WHERE id='older-1'" : " WHERE match_id='older-1'"));
    expect(await loadRosterForm(db, fixture)).toBeUndefined();
    sql.exec('ROLLBACK TO orig; RELEASE orig');
  }
});

it('uses supplied VPF results without fetching the season page twice and preserves absent stats', async () => {
  const {db,sql} = database();
  sql.exec(`UPDATE league_sync_state SET tournament_id='t-vleague';
    UPDATE teams SET id='team-vl-vpf-a' WHERE id='team-liga-83';
    UPDATE teams SET id='team-vl-vpf-b' WHERE id='team-liga-89';
    UPDATE matches SET tournament_id='t-vleague',source_event_id='vpf-a-vs-vpf-b',
      home_team_id='team-vl-vpf-a',away_team_id='team-vl-vpf-b',home_score=0;`);
  const link = (id:string) => '<a href="/player/'+id+'/?sid=154439">'+id+'</a>';
  const side = (team:string) => 'jo-team-squad' + Array.from({length:11},(_,i) =>
    '<div class="jstable-row"><div>'+link(team+i)+'</div><div class="jstable-cell">'+
    (i?'Tiền đạo':'Thủ môn')+'</div>').join('');
  const doc = 'id="stab_main"<a href="/team/a/?sid=154439"><a href="/team/b/?sid=154439">' +
    'jsTblVerticalTimeLine<tr>'+link('a1')+'/yellow_card.png</tr></table>id="stab_squad"'+side('a')+side('b');
  const fetcher = vi.fn().mockImplementation(async () => new Response(doc));
  vi.stubGlobal('fetch',fetcher);
  const vpf = getLeagueBySlug('v-league-1')!;
  const calendar = [{
    sourceEventId:'vpf-a-vs-vpf-b',kickoffUtc:game.kickoff_utc,homeScore:0,awayScore:0,vpfReport:'a-vs-b',
  }];
  await refreshLeagueReports(db,vpf,calendar);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://vpf.vn/match/a-vs-b/');
  expect(sql.prepare('SELECT COUNT(*) n,COUNT(assists) a FROM league_appearances').get()).toMatchObject({n:22,a:0});
  await refreshLeagueReports(db,vpf,calendar,true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  sql.exec("UPDATE league_game_reports SET fetched_at=NULL, retry_at='2099-01-01'");
  await refreshLeagueReports(db,vpf,[{...calendar[0]!, sourceEventId:'different'}],true);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await refreshLeagueReports(db,vpf,calendar,true);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(sql.prepare('SELECT COUNT(fetched_at) n FROM league_game_reports').get()).toMatchObject({n:1});
});
