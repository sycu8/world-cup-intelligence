import type { LeagueHubPayload } from '../../lib/api';
import { useI18n } from '../../lib/i18n/I18nContext';

type Report = NonNullable<LeagueHubPayload['check']>;
export function hasAlert(check: Report) {
  return !!check.pendingScorerAlerts?.length || check.official?.agrees === false ||
    [check.standings,check.scorers,check.matches].some(c => c.conflicts.length);
}

export function SourceCheck({ check, source }: { check: Report; source?: string }) {
  const vi = useI18n().mode === 'vi';
  if (!check) return null;
  const alert = hasAlert(check);
  const labels = vi ? ['Đội bóng','Kết quả','Cầu thủ'] : ['Teams','Results','Players'];
  const sections = [check.standings,check.matches,check.scorers];
  const partial = sections.some(c => !c.total || c.total !== c.compared);
  const stale = Date.now() - Date.parse(check.checkedAt) > 3600000;
  const official = check.official;
  const goals = check.scoringBasis === 'ESPN (events)' ? (vi ? 'ESPN từng trận' : 'ESPN events') : check.scoringBasis;
  return <details className="rounded-xl border border-border bg-panel px-4 text-sm">
    <summary className={'cursor-pointer py-3 font-medium ' + (alert || stale ? 'text-yellow' : partial ? 'text-muted' : 'text-green')}>
      {alert ? (vi ? 'Có chênh lệch giữa các nguồn' : 'Sources disagree')
        : stale ? (vi ? 'Lần đối chiếu đã cũ' : 'Comparison delayed')
        : partial ? (vi ? 'Đã đối chiếu một phần' : 'Partial comparison')
        : (vi ? 'Hai nguồn khớp nhau' : 'Two sources agree')}
      <span className="ml-2 text-xs font-normal text-muted">{vi ? 'Chi tiết' : 'Details'}</span>
    </summary>
    <div className="space-y-2 pb-4 text-xs leading-relaxed text-muted">
      {stale && <p className="text-yellow">{vi ? 'Lần đối chiếu gần nhất đã quá 1 giờ.' : 'Last comparison was over an hour ago.'}</p>}
      <p>{check.primary} · <a className="text-cyan underline" href={check.url} rel="noreferrer" target="_blank">FotMob</a> ·{' '}
        <time dateTime={check.checkedAt}>{new Date(check.checkedAt).toLocaleString(vi ? 'vi-VN' : 'en-GB')}</time></p>
      {check.qualifyingUrl && <a className="inline-block text-cyan underline" href={check.qualifyingUrl} target="_blank" rel="noreferrer">
        {vi ? 'Kết quả vòng sơ loại CAF' : 'CAF qualifying results'}
      </a>}
      {sections.map((c,i) => <div key={labels[i]}>
        <strong className="text-foreground">{labels[i]} · {c.total ? c.compared + '/' + c.total : '—'}</strong>
        {' '}{i === 2 ? (source === 'fotmob' ? 'FotMob / ' + goals : goals + ' / FotMob') : check.primary + ' / FotMob'}
        {c.conflicts.map((line,j) => <p className="text-yellow" key={j}>{line}</p>)}
      </div>)}
      {check.playerReview && <p>
        <a className="underline" href={check.playerReview.url} rel="noreferrer" target="_blank">J.LEAGUE</a>
        {' · '}{check.playerReview.name} · {check.playerReview.goals} {vi ? 'bàn' : 'goals'}
      </p>}
      {official && <p className={official.agrees ? '' : 'text-yellow'}>
        <a href={official.url} target="_blank" rel="noreferrer" className="underline">{official.name}</a>
        {' · '}{official.player} · {official.goals} {vi ? 'bàn' : 'goals'}
      </p>}
      {check.pendingScorerAlerts?.map(({ checkedAt, source, detail }) => (
        <p key={source + detail} className="text-yellow">
          {vi ? 'Chênh lệch trước đó, đang chờ đối chiếu lại' : 'Previous discrepancy awaiting a new comparison'}
          {' · '}<time dateTime={checkedAt}>{new Date(checkedAt).toLocaleString(vi ? 'vi-VN' : 'en-GB')}</time>
          {' · '}{source} · {detail}
        </p>
      ))}
      <p>{vi ? 'Số đã đối chiếu / số bản ghi nhận được. Bảng thống kê có thể cập nhật chậm hơn trận đấu.'
        : 'Compared / received. Statistics may lag the latest match.'}</p>
    </div>
  </details>;
}
