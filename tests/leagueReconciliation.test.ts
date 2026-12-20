import { catchUpDays } from '../src/ingestion/leagues/leagueApiClient';
import { applyScoringPage, withHistory } from '../src/ingestion/leagues/goalHistory';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLeagueBySlug } from '../src/constants/leagues';
import { eventTotals, reconcile, reference, worldCupCheck } from '../src/ingestion/leagues/reconcile';
import { parseEspnScoreboardEvents } from '../src/ingestion/leagues/parseLeagueSources';

const league = getLeagueBySlug('la-liga')!;
const team = { sourceId: '83', name: 'Barcelona', shortName: 'Barça', abbreviation: 'BAR', countryCode: 'ES', crestUrl: null };
const standing = { team, rank: 1, played: 1, won: 1, lost: 0, drawn: 0, gd: 2, gf: 2, ga: 0, points: 3, groupCode: '' };
const goal = { team: { id: '83' }, scoringPlay: true, athletesInvolved: [{ id: '1', displayName: 'Raphinha' }] };
const match = parseEspnScoreboardEvents({ events: [{
  date: '2026-12-19T20:00:00Z', id: '1', competitions: [{
    competitors: [{ team: { id: '83', displayName: 'Barcelona' }, score: '2' },
      { team: { id: '1', displayName: 'Opponent' }, score: '0' }],
    status: { type: { state: 'post', completed: true } },
    details: [goal, { ...goal, ownGoal: true }, { ...goal, shootout: true }],
  }],
}] })[0]!;
const ref = { teams: [{ id: 8634, name: 'Barcelona', played: 1, wins: 1, draws: 0, losses: 0, scoresStr: '2-0', pts: 3, idx: 1 }],
  fixtures: [], url: '', goals: [{ ParticipantName: 'Raphinha', ParticiantId: 696679, TeamId: 8634, StatValue: 2 }] };

describe('league reconciliation', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('marks placeholder kickoff times as unconfirmed', () => {
    const games = parseEspnScoreboardEvents({ events: [{
      id: 'tbc', date: '2027-01-17T20:00Z', competitions: [{ timeValid: false, status: { type: { state: 'pre' } },
        competitors: [{ team: { id: 'a', displayName: 'A' } }, { team: { id: 'b', displayName: 'B' } }] }],
    }] });
    expect(games[0]?.kickoffTbd).toBe(true);
    expect(match.kickoffTbd).toBe(false);
  });

  it('checks CAF qualifiers by team, date and score without including them in group scoring', () => {
    const caf = getLeagueBySlug('caf-champions-league')!;
    const game = { ...match, stage: 'first preliminary round' };
    const data = reconcile(caf, [game], [], [], { ...ref, fixtures: [{
      home: { id: '38', name: game.home.name }, away: { id: '39', name: game.away.name },
      status: { utcTime: game.kickoffUtc, finished: true, cancelled: false, scoreStr: '2 - 0' },
    }] });
    expect(data.report.matches).toEqual({ total: 1, compared: 1, conflicts: [] });
    expect(data.scorers).toEqual([]);
    expect(reconcile(caf, [game], [], [], ref).report.matches.compared).toBe(0);
  });

  it('uses a validated scorecard to count multiple goals, excluding own goals', () => {
    const game = { ...match, sourceEventId: 'espn-1', goals: undefined, homeScore: 3 };
    const competitors = [{ id: '83', isHome: true, score: 3, goals: [
      { id: '1', name: 'Raphinha', clock: "1', 5'" }, { id: '2', name: 'Opponent', clock: "45'+1' OG" },
    ] }, { id: '1', isHome: false, score: 0 }];
    const page = { gmsByLeague: [{ league: { slug: 'esp.1' }, evts: [{ id: '1', completed: true, competitors }] }] };
    expect(applyScoringPage(page, league, [{ ...game, awayScore: 1 }])).toEqual([]);
    expect(applyScoringPage(page, league, [game])).toHaveLength(1);
    expect(eventTotals([game], [standing])).toMatchObject([{ goals: 2 }]);
  });

  it('skips catch-up for complete seasons and always retries the most recent gap', () => {
    expect(catchUpDays([])).toEqual([]);
    expect(catchUpDays([match, match])).toEqual(['2026-12-19']);
    const days = catchUpDays([match, { ...match, kickoffUtc: '2026-12-12' }, { ...match, kickoffUtc: '2026-11-01' }]);
    expect(days).toHaveLength(2);
    expect(days[0]).toBe('2026-12-19');
    expect(days[1]).not.toBe(days[0]);
  });

  it('keeps cached goals out of the incoming snapshot and tolerates corrupt rows', async () => {
    const fresh = { ...match, goals: undefined };
    const row = { source_event_id: match.sourceEventId, kickoff_utc: match.kickoffUtc, stage: 'League',
      home_team_id: 'team-liga-83', away_team_id: 'team-liga-1', home_name: 'Barcelona', away_name: 'Opponent',
      home_score: 2, away_score: 0, goals: JSON.stringify(match.goals) };
    const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [row] }) }) }) } as unknown as D1Database;
    expect((await withHistory(db, league, [fresh]))[0]?.goals).toEqual(match.goals);
    expect(fresh.goals).toBeUndefined();
    for (const invalid of ['{', '{}', '[null]', '[{"id":false}]']) {
      row.goals = invalid;
      expect((await withHistory(db, league, [fresh]))[0]?.goals).toBeUndefined();
    }
  });

  it('retains history for rolling feeds and invalidates goals on a changed score', async () => {
    const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: [{
      source_event_id: match.sourceEventId, kickoff_utc: match.kickoffUtc, stage: 'League',
      home_team_id: 'team-liga-83', away_team_id: 'team-liga-1', home_name: 'Barcelona', away_name: 'Opponent',
      home_score: 2, away_score: 0, goals: JSON.stringify(match.goals),
    }] }) }) }) } as unknown as D1Database;
    const prior = await withHistory(db, league, []);
    expect(eventTotals(prior, [standing])[0]?.goals).toBe(1);
    const changed = await withHistory(db, league, [{ ...match, homeScore: 1, goals: undefined }]);
    expect(changed).toHaveLength(1);
    expect(changed[0]?.goals).toBeUndefined();
  });

  it('requires complete match coverage and excludes shootouts, qualifiers and own goals', () => {
    expect(eventTotals([match, { ...match, stage: 'first preliminary round' }], [standing]))
      .toMatchObject([{ playerName: 'Raphinha', goals: 1 }]);
    expect(eventTotals([{ ...match, goals: [] }], [standing])).toEqual([]);
    expect(eventTotals([match], [{ ...standing, played: 2 }])).toEqual([]);
  });

  it('matches on team and player, marks conflicting values and treats missing results as unchecked', () => {
    const { report, scorers } = reconcile(league, [match], [standing], [], ref,
      { name: 'LALIGA', player: 'Raphinha', url: '', goals: 2 });
    expect(report.scorers).toEqual({ compared: 1, total: 1, conflicts: ['Raphinha · 1 / 2'] });
    expect(report.official?.agrees).toBe(false);
    expect(report.matches).toMatchObject({ compared: 0, total: 1 });
    expect(scorers[0]?.photoUrl).toContain('/696679.png');
    expect(reconcile(league, [match], [standing], [], { ...ref, goals: [{ ...ref.goals[0]!, TeamId: 1 }] })
      .report.scorers.compared).toBe(0);
  });

  it('applies a confirmed deduction once and only for the affected competition', () => {
    const row = { ...standing, team: { ...team, name: 'Marseille', sourceId: '176' } };
    const source = { ...ref, teams: [{ ...ref.teams[0]!, id: 8592, name: 'Marseille', pts: 2, deduction: -1 }] };
    reconcile(league, [], [row], [], source);
    expect(row.points).toBe(3);
    for (let i=0; i<2; i++) {
      const check = reconcile(getLeagueBySlug('ligue-1')!, [], [row], [], source);
      expect(check.report.standings.conflicts).toEqual([]);
      expect(row.points).toBe(2);
    }
  });

  it('rejects other seasons and foreign scoring URLs before requesting their data', async () => {
    const props = (season: string) => '<script id="__NEXT_DATA__">' + JSON.stringify({ props: { pageProps: {
      details: { id: 87, selectedSeason: season }, table: [{ data: { leagueId: 87, table: { all: ref.teams } } }],
      fixtures: { allMatches: [] }, stats: { players: [{ participant: { stat: { name: 'goals' } }, fetchAllUrl: 'https://example.org/goals.json' }] },
    } } }) + '</script>';
    const fetch = vi.fn().mockResolvedValueOnce(new Response(props('2025/2026'))).mockResolvedValueOnce(new Response(props('2026/2027')));
    vi.stubGlobal('fetch', fetch);
    expect((await reference(league)).teams).toEqual([]);
    expect((await reference(league)).goals).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('checks World Cup player identity including the national team', () => {
    const check = worldCupCheck({ ...ref, teams: [{ ...ref.teams[0]!, name: 'Brazil' }] },
      [{ playerId: '1', playerName: 'Raphinha', teamName: 'Brazil', goals: 2 }], []);
    expect(check.scorers).toEqual({ total: 1, compared: 1, conflicts: [] });
  });
});
