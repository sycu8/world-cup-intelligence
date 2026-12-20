import { LeagueMedia } from './LeagueMedia';
import { Link } from 'react-router-dom';
import type { LeagueStandingView } from '../../lib/api';
import { useI18n } from '../../lib/i18n/I18nContext';

type Props = {
  rows: LeagueStandingView[];
  groupLabel?: string;
  compact?: boolean;
};

export function LeagueTable({ rows, groupLabel, compact }: Props) {
  const { t, mode } = useI18n();
  if (!rows.length) {
    return <p className="text-sm text-muted">{t('leagues.emptyStandings')}</p>;
  }

  return (
    <div className="mt-3">
      {groupLabel ? (
        <h3 className="mb-2 font-heading text-sm uppercase tracking-wide text-muted">{groupLabel}</h3>
      ) : null}
      <table className="w-full text-left text-sm">
        <thead className="text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="px-1 py-2.5">#</th>
            <th className="px-1 py-2.5">{t('standings.team')}</th>
            <th className="px-1 py-2.5 text-right">{t('standings.played')}</th>
            {!compact && (mode === 'vi' ? ['T', 'H', 'B'] : ['W', 'D', 'L']).map(label => (
              <th key={label} className="hidden px-2 py-2 text-right sm:table-cell">{label}</th>
            ))}
            <th className="px-1 py-2.5 text-right">{t('standings.gd')}</th>
            <th className="px-1 py-2.5 text-right">{t('standings.pts')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.groupCode}-${row.teamId}`} className="border-t border-border/50 hover:bg-panel2/50">
              <td className="px-1 py-2.5 font-mono-data text-muted">{row.rank}</td>
              <td className="px-1 py-2.5">
                <Link to={`/teams/${row.teamId}`} className="flex items-center gap-2 font-medium hover:text-cyan">
                  <LeagueMedia src={row.crestUrl} name={row.teamName} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{row.teamName}</span>
                </Link>
              </td>
              <td className="px-1 py-2.5 text-right font-mono-data">{row.played}</td>
              {!compact && [row.won, row.drawn, row.lost].map((value, i) => (
                <td key={i} className="hidden px-2 py-2 text-right font-mono-data sm:table-cell">{value}</td>
              ))}
              <td className="px-1 py-2.5 text-right font-mono-data">{row.gd > 0 ? '+' : ''}{row.gd}</td>
              <td className="px-1 py-2.5 text-right font-mono-data font-semibold text-cyan">{row.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.some(r => r.teamId === 'team-ligue-1-176' && r.points === r.won * 3 + r.drawn - 1) &&
        <a href="https://www.lfp.fr/article/decision-de-la-commission-de-controle-des-clubs-professionnels-du-17-12-2026"
          className="mt-2 inline-block text-xs text-muted underline" target="_blank" rel="noreferrer">
          {mode === 'vi' ? 'Marseille bị trừ 1 điểm theo quyết định của LFP ngày 17/12/2026.' : 'Marseille deducted 1 point by LFP on 17 Dec 2026.'}
        </a>}
    </div>
  );
}
