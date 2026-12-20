import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Metric, PlayerLeaders } from '../../../src/services/playerForm';
import { api } from '../../lib/api';

const labels = {
  assists: ['Kiến tạo', 'Assists'], yellow: ['Thẻ vàng', 'Yellow cards'],
  red: ['Thẻ đỏ', 'Red cards'], clean: ['Giữ sạch lưới', 'Clean sheets'],
} as const;

export function PlayerBoards({ slug, vi }: { slug: string; vi: boolean }) {
  const [data, setData] = useState<PlayerLeaders>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [metric, setMetric] = useState<Metric>(slug === 'v-league-1' ? 'yellow' : 'assists');
  useEffect(() => {
    let live = true;
    const load = () => api.playerStats(slug).then(r => {
      if (live) { setData(r.data); setError(false); }
    }).catch(() => { if (live) setError(true); });
    void load();
    const timer = setInterval(load, 300_000);
    return () => { live = false; clearInterval(timer); };
  }, [slug, retry]);
  const rows = data?.leaders.filter(p => p.metric === metric);
  const coverage = data?.coverage;
  const label = labels[metric][vi ? 0 : 1];
  return <section className="panel min-w-0 space-y-4">
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 className="font-heading text-xl font-bold">{vi ? 'Thống kê cầu thủ' : 'Player stats'}</h2>
      {coverage && <p className="text-xs text-muted">{data?.source} · {coverage.covered}/{coverage.total}
        {vi ? ' trận có biên bản' : ' match reports'}{coverage.updatedAt &&
          <time dateTime={coverage.updatedAt}> · {new Date(coverage.updatedAt).toLocaleString(vi ? 'vi-VN' : 'en-GB')}</time>}
      </p>}
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {(Object.keys(labels) as Metric[]).map(key =>
        <button type="button" key={key} onClick={() => setMetric(key)} aria-pressed={key === metric}
          className={'min-h-11 rounded-lg px-2 text-sm font-semibold ' +
            (metric === key ? 'bg-cyan/15 text-cyan' : 'bg-panel2 hover:text-cyan')}>
          {labels[key][vi ? 0 : 1]}
        </button>)}
    </div>
    {error && <p role="alert" className="text-sm text-yellow">
      {vi ? 'Chưa tải được thống kê mới.' : 'Could not refresh stats.'}{' '}
      <button type="button" className="underline" onClick={() => setRetry(x => x + 1)}>{vi ? 'Thử lại' : 'Retry'}</button>
    </p>}
    {!data && !error && <div className="h-32 animate-pulse rounded-xl bg-panel2" aria-busy="true" />}
    {coverage && coverage.covered < coverage.total && <p className="text-xs text-yellow">
      {vi ? 'Đang bổ sung biên bản. Thứ hạng chỉ tính các trận đã có dữ liệu.' :
        'Rankings cover available reports only. More matches are being added.'}
    </p>}
    {metric === 'clean' && <p className="text-xs text-muted">
      {vi ? 'Chỉ tính thủ môn bắt trọn trận và không thủng lưới.' : 'Only full-match shutouts by goalkeepers count.'}
    </p>}
    {data && (metric === 'assists' && !data.assistsAvailable ?
      <p className="text-sm text-muted">{vi ? 'Biên bản VPF chưa cung cấp kiến tạo.' : 'VPF reports do not list assists.'}</p>
      : rows?.length ? <ol className="divide-y divide-border/60" aria-label={label}>
        {rows.map(row => <li key={row.id}>
          <Link to={'/players/' + encodeURIComponent(row.id)}
            className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-2 rounded-lg py-3 hover:bg-panel2">
            <span className={'text-center font-mono-data ' + (row.rank === 1 ? 'text-yellow' : 'text-muted')}>{row.rank}</span>
            <div className="min-w-0 break-words">
              <span className="font-semibold">{row.name}</span>
              <p className="text-xs text-muted">{row.club}</p>
              <div aria-hidden className="mt-1.5 h-1 rounded bg-panel2">
                <div className="h-full rounded bg-cyan" style={{width: (100 * row.total / rows[0]!.total) + '%'}} />
              </div>
            </div>
            <strong className="min-w-10 text-right font-mono-data text-xl text-cyan">{row.total}</strong>
          </Link>
        </li>)}
      </ol> : <p className="text-sm text-muted">{vi ? 'Chưa ghi nhận trong các biên bản hiện có.' : 'No entries in available reports.'}</p>)}
  </section>;
}
