import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SourceCheck, hasAlert } from '../app/components/leagues/SourceCheck';
import { getLeagueBySlug } from '../src/constants/leagues';
import type { AppEnv } from '../src/env';
import { reconcile, type LeagueCheck } from '../src/ingestion/leagues/reconcile';
import { saveSnapshot } from '../src/ingestion/leagues/syncLeagues';

vi.mock('../app/lib/i18n/I18nContext', () => ({ useI18n: () => ({ mode: 'vi' }) }));
vi.mock('../src/services/tournamentTopScorers', () => ({}));
vi.mock('../src/services/newsPublish', () => ({}));
vi.mock('../src/services/recomputeMatch', () => ({}));

const first = '2026-12-20T08:46:00.000Z';
const later = '2026-12-20T09:01:00.000Z';

// Replay the actual reconciliation, snapshot write and UI across successive polls.
function replay(slug: 'la-liga' | 'v-league-1', legacy = false) {
  const league = getLeagueBySlug(slug)!;
  const liga = slug === 'la-liga';
  const club = liga ? 'Barcelona' : 'Hồng Lĩnh Hà Tĩnh';
  const name = liga ? 'Raphinha' : 'Daniel Floro Da Silva';
  const team = { sourceId: liga ? '83' : 'vpf-hong-linh-ha-tinh', name: club, shortName: club,
    abbreviation: '', crestUrl: null, countryCode: null };
  const standings = [{ team, rank: 1, played: 1, won: 1, lost: 0, drawn: 0, gd: 2, gf: 2, ga: 0, points: 3, groupCode: '' }];
  const teams = [{ id: 8634, name: club, played: 1, wins: 1, draws: 0, losses: 0, scoresStr: '2-0', pts: 3, idx: 1 }];
  const rows = Array.from({ length: liga ? 12 : 3 }, (_, i) => ({
    playerName: i ? 'Forward ' + i : name, sourceTeamId: team.sourceId, teamName: club,
    sourcePlayerId: i ? 'other-' + i : liga ? '1' : 'vpf-floro-da-silva-daniel',
    goals: i ? (liga ? 16 - i : i === 1 ? 11 : 6) : liga ? 24 : 7, rank: liga ? i + 1 : [2,1,3][i]!,
  }));
  let saved: string | undefined;
  const env = { DB: {
    prepare: (sql: string) => ({ bind: (...args: string[]) => ({
      sql, args,
      first: async () => {
        expect(args).toEqual([league.id, league.season]);
        return saved ? { report: saved } : null;
      },
    }) }),
    batch: async (statements: { sql: string; args: string[] }[]) => {
      const check = statements.find(s => s.sql.includes('INSERT INTO league_checks'));
      if (check) {
        const report = JSON.parse(check.args[3]!);
        if (legacy) delete report.scorerConflictIds;
        saved = JSON.stringify(report);
      }
    },
  } } as unknown as AppEnv;

  return async (stage: 'conflict' | 'missing' | 'short' | 'agreement') => {
    const absent = stage === 'missing' || stage === 'short';
    const goals = rows.flatMap((p,i) => !liga && absent && !i ? [] : [{
      ParticipantName: p.playerName, ParticiantId: i || (liga ? 696679 : 1448027), TeamId: 8634,
      StatValue: !liga && !i && stage === 'conflict' ? 8 : p.goals,
    }]);
    const official = liga && !absent ? { name: 'LALIGA', url: '', player: name, goals: stage === 'conflict' ? 22 : 24 } : undefined;
    const data = reconcile(league, [], standings, stage === 'short' ? rows.slice(1) : rows,
      { teams, fixtures: [], goals, url: '' }, official);
    data.report.checkedAt = saved ? later : first;
    expect(data.scorerSource).toBe(liga ? 'fotmob' : 'vpf');
    if (stage !== 'short') expect(data.scorers.find(p => p.playerName === name)?.goals).toBe(liga ? 24 : 7);
    await saveSnapshot(env, league, { ...data, source: liga ? 'espn' : 'vpf', standings, matches: [] });
    return JSON.parse(saved!) as LeagueCheck;
  };
}

describe.each(['la-liga', 'v-league-1'] as const)('%s scorer alerts', slug => {
  it('keeps the original evidence across missing polls and clears it on agreement', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const poll = replay(slug);
    expect(hasAlert(await poll('conflict'))).toBe(true);
    const missing = await poll('missing');
    const again = await poll(slug === 'la-liga' ? 'missing' : 'short');
    expect(again.checkedAt).toBe(later);
    expect(again.pendingScorerAlerts).toEqual(missing.pendingScorerAlerts);
    expect(again.pendingScorerAlerts).toHaveLength(1);
    expect(hasAlert(again)).toBe(true);
    const ui = render(<SourceCheck check={again} />);
    expect(ui.container.querySelector('summary')?.textContent).toContain('Có chênh lệch');
    expect(ui.container.textContent).toContain('đang chờ đối chiếu lại');
    expect(ui.container.textContent).toContain(slug === 'la-liga' ? 'Raphinha · 22' : 'Daniel Floro Da Silva · 7 / 8');
    expect(ui.container.querySelector('time[datetime="' + first + '"]')).toBeTruthy();
    expect(hasAlert(await poll('agreement'))).toBe(false);
  });

  it('does not invent an alert and replaces historical evidence with a fresh conflict', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const poll = replay(slug);
    expect(hasAlert(await poll('missing'))).toBe(false);
    await poll('conflict');
    await poll('missing');
    const fresh = await poll('conflict');
    expect(hasAlert(fresh)).toBe(true);
    expect(fresh.pendingScorerAlerts).toBeUndefined();
  });
});

it('rechecks a VPF warning saved before player IDs were tracked', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const poll = replay('v-league-1', true);
  await poll('conflict');
  expect(hasAlert(await poll('short'))).toBe(true);
  expect(hasAlert(await poll('agreement'))).toBe(false);
});
