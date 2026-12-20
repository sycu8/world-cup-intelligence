import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ALL_LEAGUE_CATALOG } from '../../../src/constants/leagues';
import type { PlayerForm, PlayerOption } from '../../../src/services/playerForm';
import { api, type PlayerSummary } from '../../lib/api';

type Profile = { player: PlayerSummary; form: PlayerForm };
const identity = (f: PlayerForm) => f.scorer?.alias || f.playerId;
const normalize = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

function stats(f: PlayerForm) {
  const games = f.games;
  const sum = (key: 'goals' | 'assists' | 'yellow' | 'red' | 'clean' | 'starter') =>
    games.length && games.every(g => g[key] != null)
      ? games.reduce((n, g) => n + g[key]!, 0) : null;
  const goals = sum('goals');
  return [f.scorer?.goals, games.length, sum('starter'), f.minutesLast5, goals,
    f.minutesLast5 && goals != null ? (90 * goals / f.minutesLast5).toFixed(2) : null,
    sum('assists'), sum('yellow'), sum('red'), sum('clean')];
}

function ComparisonTable({ left, right, vi }: { left: Profile; right: Profile; vi: boolean }) {
  const a = stats(left.form);
  const b = stats(right.form);
  const labels = vi
    ? ['Bàn cả mùa', 'Số trận mẫu', 'Đá chính', 'Phút thi đấu', 'Bàn thắng', 'Bàn/90 phút', 'Kiến tạo', 'Thẻ vàng', 'Thẻ đỏ', 'Sạch lưới']
    : ['Season goals', 'Games sampled', 'Starts', 'Minutes', 'Goals', 'Goals/90 min', 'Assists', 'Yellow cards', 'Red cards', 'Clean sheets'];
  return <>
    <table className="w-full table-fixed text-center text-sm">
      <caption className="pb-3 text-left text-xs text-muted">{vi
        ? 'Ngoài bàn cả mùa, các chỉ số tính trên tối đa 5 lần ra sân gần nhất đã xác nhận. Dấu — là thiếu dữ liệu.'
        : 'Except season goals, stats cover up to 5 recent confirmed appearances. A dash means unavailable.'}
        {(left.form.startsOnly || right.form.startsOnly) && (vi ? ' World Cup chỉ tính trận đá chính.' : ' World Cup includes starts only.')}
      </caption>
      <thead><tr><th scope="col" className="text-left">{vi ? 'Chỉ số' : 'Metric'}</th>
        {[left, right].map(({ player, form }) => <th key={player.id} scope="col" className="break-words px-1 pb-2 align-top">
          <Link className="text-cyan hover:underline" to={'/players/' + encodeURIComponent(player.id)}>{player.name}</Link>
          <span className="block text-xs font-normal text-muted">{vi ? form.league?.nameVi : form.league?.name} {form.league?.season}</span>
        </th>)}
      </tr></thead>
      <tbody>{labels.map((label, i) => <tr key={label} className="border-t border-border">
        <th scope="row" className="py-2 text-left font-normal text-muted">{label}</th>
        <td className="font-mono-data">{a[i] ?? '—'}</td><td className="font-mono-data">{b[i] ?? '—'}</td>
      </tr>)}</tbody>
    </table>
    <Link className="text-sm text-cyan" to={'/players/' + encodeURIComponent(right.player.id) +
      '?compare=' + encodeURIComponent(left.player.id)}>{vi ? 'Đổi vị trí hai cầu thủ' : 'Swap players'}</Link>
  </>;
}

function Picker({ form, vi, choose }: { form: PlayerForm; vi: boolean; choose: (id: string) => void }) {
  const [league, setLeague] = useState(form.league!.slug);
  const [term, setTerm] = useState('');
  const [rows, setRows] = useState<PlayerOption[]>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(undefined);
    setError(false);
    void api.comparisonPlayers(league).then(r => {
      if (active) setRows(r.data);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [league, retry]);
  const query = normalize(term);
  const matches = rows?.filter(p => p.id !== form.playerId && p.id !== identity(form) &&
    normalize(p.name + ' ' + p.club).includes(query));
  const search = vi ? 'Tìm tên cầu thủ hoặc đội' : 'Search player or team';
  return <div className="space-y-2">
    <select className="w-full rounded-lg bg-panel2 p-2" aria-label={vi ? 'Giải đấu' : 'Competition'}
      value={league} onChange={e => { setLeague(e.target.value); setTerm(''); }}>
      {ALL_LEAGUE_CATALOG.map(l => <option key={l.id} value={l.slug}>{vi ? l.nameVi : l.name} · {l.season}</option>)}
    </select>
    <input type="search" value={term} aria-label={search} placeholder={search}
      onChange={e => setTerm(e.target.value)} className="w-full rounded-lg border border-border bg-panel2 p-2" />
    {error ? <button type="button" className="text-yellow underline" onClick={() => setRetry(n => n + 1)}>
      {vi ? 'Lỗi tải danh sách. Thử lại' : 'List unavailable. Retry'}</button>
      : !matches ? <p role="status">{vi ? 'Đang tải…' : 'Loading…'}</p>
      : !matches.length ? <p role="status">{vi ? 'Không tìm thấy cầu thủ.' : 'No matching players.'}</p>
      : <ul className="max-h-56 divide-y divide-border overflow-y-auto">
        {matches.map(p => <li key={p.id}><button type="button" onClick={() => choose(p.id)}
          className="w-full py-2 text-left text-cyan hover:underline">{p.name} <span className="text-xs text-muted">{p.club}</span>
        </button></li>)}
      </ul>}
  </div>;
}

function Opponent({ left, id, vi }: { left: Profile; id: string; vi: boolean }) {
  const [right, setRight] = useState<Profile>();
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setError(false);
    void Promise.all([api.player(id), api.playerForm(id)]).then(([p, f]) => {
      if (active) setRight({ player: p.data, form: f.data });
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [id, retry]);
  if (error) return <button type="button" className="text-yellow underline" onClick={() => setRetry(n => n + 1)}>
    {vi ? 'Chưa tải được cầu thủ. Thử lại' : 'Player unavailable. Retry'}</button>;
  if (!right) return <p role="status">{vi ? 'Đang tải…' : 'Loading…'}</p>;
  if (identity(right.form) === identity(left.form)) return <p role="alert">{vi ? 'Hãy chọn cầu thủ khác.' : 'Choose a different player.'}</p>;
  return <ComparisonTable left={left} right={right} vi={vi} />;
}

export function PlayerComparison({ player, form, vi }: Profile & { vi: boolean }) {
  const [params, setParams] = useSearchParams();
  const [picking, setPicking] = useState(false);
  const id = params.get('compare');
  function choose(value?: string) {
    const next = new URLSearchParams(params);
    if (value) next.set('compare', value);
    else next.delete('compare');
    setPicking(false);
    setParams(next, { preventScrollReset: true });
  }
  return <section className="panel space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-heading text-xl font-bold">{vi ? 'So sánh cầu thủ' : 'Compare players'}</h2>
      <div className="flex gap-3 text-sm text-cyan">
        <button type="button" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          {picking ? (vi ? 'Đóng' : 'Close') : id ? (vi ? 'Chọn lại' : 'Change') : (vi ? '+ Chọn cầu thủ' : '+ Select player')}
        </button>
        {id && <button type="button" onClick={() => choose()}>{vi ? 'Xóa so sánh' : 'Clear'}</button>}
      </div>
    </div>
    {picking && <Picker form={form} vi={vi} choose={choose} />}
    {id && <Opponent key={id} left={{ player, form }} id={id} vi={vi} />}
  </section>;
}
