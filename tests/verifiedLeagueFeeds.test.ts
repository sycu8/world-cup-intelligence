import { describe, it, expect, vi, afterEach } from 'vitest';
import { getLeagueBySlug } from '../src/constants/leagues';
import { parseEspnLeaders, parseEspnScoringPage } from '../src/ingestion/leagues/parseLeagueSources';
import { espnMatches, validTable, standingsPage, schedulePage } from '../src/ingestion/leagues/leagueApiClient';
import { parseVpfScorers } from '../src/ingestion/leagues/vpf';
import { syncLeague } from '../src/ingestion/leagues/syncLeagues';
import { createMockEnv } from './helpers/mockEnv';
import { deriveScoreDetailFromFifa } from '../src/services/matchScoreDetail';

const league = getLeagueBySlug('la-liga')!;
const stats = {
  pageTitle: 'Spanish LALIGA Scoring Stats - 2026-27',
  tables: [{ style: 'top-score-table', headers: ['athlete', 'team', 'totalGoals'].map(type => ({ type })) }],
  tableRows: [[5, 10, 10].map((goals, i) => [
    { uid: 's:600~a:' + i, name: 'Name ' + i },
    { href: '/soccer/club/_/id/83/barcelona', name: 'Barcelona' }, { value: String(goals) },
  ])],
};
const html = '<link rel="canonical" href="https://www.espn.com/soccer/stats/_/league/esp.1/season/2026"/>' +
  "<script>window['__espnfitt__']=" + JSON.stringify({ page: { content: { statistics: stats } } }) + ';</script>';

describe('verified league feeds', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ignores assists, goals against, anonymous placeholders and wrong seasons', () => {
    for (const name of ['assists', 'goalsAgainst', 'ownGoals', 'goals']) {
      expect(parseEspnLeaders({ leaders: [{ name, leaders: [{
        athlete: { id: '1', displayName: name === 'goals' ? 'Nguyễn Văn A' : 'A' },
        team: { id: '83', displayName: 'Barcelona' }, value: 4,
      }] }] })).toEqual([]);
    }
    expect(parseEspnScoringPage(html, 'esp.1', 2025)).toEqual([]);
    expect(parseEspnScoringPage(html, 'jpn.1', 2026)).toEqual([]);
    expect(parseEspnScoringPage(html, 'esp.1', 2026).map(r => [r.goals, r.rank])).toEqual([[10, 1], [10, 1], [5, 3]]);
  });

  it('rejects partial tables and the previous season in a calendar year', () => {
    expect(validTable(league, Array(5).fill({ team: { sourceId: '83' } }))).toBe(false);
    const event = { date: '2026-09-20T18:00:00Z', competitions: [{
      status: { type: { state: 'post' } }, competitors: [
        { team: { id: '1', displayName: 'One' }, score: '1' },
        { team: { id: '2', displayName: 'Two' }, score: '2' },
      ],
    }] };
    const body = JSON.stringify({ leagues: [{ slug: 'esp.1' }], events: [
      { ...event, id: '1', season: { year: 2025 } }, { ...event, id: '2', season: { year: 2026 } },
    ] });
    expect(espnMatches(body, league).map(m => m.sourceEventId)).toEqual(['espn-2']);
  });

  it('recovers the same team and event IDs from ESPN pages when JSON is unavailable', () => {
    const content = {
      standings: { currentSeason: { year: 2026 }, groups: {
        headers: { points: { i: 1 }, rank: { i: 0 } },
        groups: [{ name: 'League', standings: [{ team: { id: '83', displayName: 'Barcelona' }, stats: ['1', '51'] }] }],
      } },
      schedule: { currentSeason: { year: 2026 }, leagueSlug: 'esp.1', events: { '20261219': [{
        id: '123', date: '2026-12-19T20:00Z', season: { year: 2026 }, completed: true,
        status: { state: 'post', detail: 'FT' }, competitors: [
          { isHome: false, id: '1', displayName: 'Away', score: 0 },
          { isHome: true, id: '83', displayName: 'Barcelona', score: 3 },
        ],
      }] } },
    };
    const page = '<link href="/soccer/standings/_/league/esp.1/season/2026">' +
      "<script>window['__espnfitt__']=" + JSON.stringify({ page: { content } }) + ';</script>';
    expect(standingsPage(page, league)).toMatchObject([{ team: { sourceId: '83' }, points: 51 }]);
    expect(schedulePage(page, league)).toMatchObject([{
      sourceEventId: 'espn-123', home: { sourceId: '83' }, status: 'completed', homeScore: 3, awayScore: 0,
    }]);
    expect(schedulePage(page, getLeagueBySlug('j1-league')!)).toEqual([]);
  });

  it('isolates V.League 1 from the second division on the same page', () => {
    const card = (sid: number) => '<div class="jo-bang-thong-ke"><p class="jo-head-thong-ke-num">11</p>' +
      '<p>Bàn Thắng</p><table><a href="/player/milan/?sid=' + sid + '">Milan</a>' +
      '<a href="/team/hai-phong/?sid=' + sid + '">HPFC</a></table>';
    expect(parseVpfScorers(card(154439) + card(154445))).toMatchObject([{ playerName: 'Milan', goals: 11 }]);
  });

  it('never writes sample data during an outage, even with an accidental production mock flag', async () => {
    const env = createMockEnv({ ENVIRONMENT: 'production', MOCK_SOURCES: 'true' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    expect(await syncLeague(env, league)).toMatchObject({ source: 'empty', scorersUpserted: 0 });
    expect(env.DB.prepare).not.toHaveBeenCalled();
  });

  it('refreshes the scoring snapshot without replacing a missing table or schedule', async () => {
    const env = createMockEnv({ ENVIRONMENT: 'production' });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(url.includes('/stats/') ? html : '{}')));
    const batch = vi.spyOn(env.DB, 'batch');
    expect(await syncLeague(env, league)).toMatchObject({ source: 'espn', scorersUpserted: 3, standingsUpserted: 0 });
    expect(batch).toHaveBeenCalledTimes(1);
    expect(env.DB.prepare).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM league_table_rows'));
  });

  it('counts a first-minute goal separately from FIFA period 11 shootouts', () => {
    const detail = deriveScoreDetailFromFifa({ HomeTeam: { Goals: [
      { Period: 2, Minute: "0'" }, { Period: 11, Minute: '' },
    ] }, AwayTeam: { Goals: [{ Period: 9, Minute: "118'" }] } } as never);
    expect(detail).toMatchObject({ ft90: { home: 1, away: 0 }, extraTime2: { home: 0, away: 1 }, penalties: { home: 1, away: 0 } });
  });
});
