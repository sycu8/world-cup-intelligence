import { LeagueMedia } from './LeagueMedia';
import { Link } from 'react-router-dom';
import type { ScheduleMatch } from '../../lib/api';
import { resolveMatchHref } from '../../lib/matchPaths';
import { useI18n } from '../../lib/i18n/I18nContext';
import { CompactMatchProb } from '../tournament/CompactMatchProb';
import { MatchForecastScore } from '../match/MatchForecastScore';
import { MatchKickoffDisplay } from '../match/MatchKickoffDisplay';
import { MatchResultScore, hasMatchResult } from '../match/MatchResultScore';

type Props = {
  matches: ScheduleMatch[];
  crests?: Record<string, string | null>;
  probs?: Record<
    string,
    { homeWin: number; draw: number; awayWin: number; mostLikelyScore?: string }
  >;
  emptyKey?: 'leagues.emptyMatches';
};

export function LeagueMatchList({ matches, crests = {}, probs = {}, emptyKey = 'leagues.emptyMatches' }: Props) {
  const { t, mode } = useI18n();
  if (!matches.length) {
    return <p className="text-sm text-muted">{t(emptyKey)}</p>;
  }

  return (
    <ul className="divide-y divide-border/40">
      {matches.map((match) => {
        const prob = probs[match.id];
        const live = match.status === 'live';
        const forecast =
          !hasMatchResult(match.status) && !live ? prob?.mostLikelyScore : undefined;
        return (
          <li key={match.id}>
            <Link
              to={resolveMatchHref(match)}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg py-3 hover:bg-panel2/50"
            >
              <div className="min-w-0">
                <div className="grid gap-1.5 text-sm font-medium">
                  {(['home', 'away'] as const).map(side => (
                    <div className="flex items-center gap-2" key={side}>
                      <LeagueMedia name={match[`${side}_name`]} src={crests[match[`${side}_team_id`] ?? '']} />
                      <span>{match[`${side}_name`]}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-1 text-xs text-muted">
                  {match.kickoff_tbd ? <span className="text-yellow">
                    {new Date(match.kickoff_utc).toLocaleDateString(mode === 'vi' ? 'vi-VN' : 'en-GB', { timeZone: 'UTC' })}
                    {' · '}{mode === 'vi' ? 'Lịch dự kiến, chưa chốt giờ' : 'Provisional date, time TBC'}
                  </span> : <MatchKickoffDisplay kickoffUtc={match.kickoff_utc} showDate inlineDate showLocalReference={false} showGmt7Label />}
                  {match.stage && !/^(?:\d{4}|regular season|league)/i.test(match.stage) ? ` · ${match.stage}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
                {live ? <span className="text-xs font-semibold text-cyan">{t('common.live')}</span> : null}
                {hasMatchResult(match.status) || live ? (
                  <MatchResultScore
                    homeScore={match.home_score}
                    awayScore={match.away_score}
                    status={match.status}
                  />
                ) : (
                  <>
                    {forecast ? <MatchForecastScore score={forecast} /> : null}
                    {prob && <CompactMatchProb homeWin={prob.homeWin} draw={prob.draw} awayWin={prob.awayWin} />}
                  </>
                )}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
