import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { FormGame, PlayerForm } from '../../src/services/playerForm';
import { PlayerComparison } from '../components/leagues/PlayerComparison';
import { LeagueMedia } from '../components/leagues/LeagueMedia';
import { api, type PlayerSummary } from '../lib/api';
import { useI18n } from '../lib/i18n/I18nContext';

export function PlayerPage() {
  const { playerId = '' } = useParams();
  return <Profile key={playerId} id={playerId} />;
}

function outcome(g: FormGame, vi: boolean) {
  const margin = (g.homeScore - g.awayScore) * (g.atHome ? 1 : -1);
  if (margin === 0) return [vi ? 'Hòa' : 'Draw', 'bg-yellow/10 text-yellow'];
  return margin > 0 ? [vi ? 'Thắng' : 'Win', 'bg-green/10 text-green'] :
    [vi ? 'Thua' : 'Loss', 'bg-danger/10 text-danger'];
}

function Profile({ id }: { id: string }) {
  const { mode, t } = useI18n();
  const vi = mode === 'vi';
  const [player, setPlayer] = useState<PlayerSummary>();
  const [form, setForm] = useState<PlayerForm>();
  const [error, setError] = useState<'missing' | 'retry'>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    setError(undefined);
    void api.player(id).then(async r => {
      if (!live) return;
      setPlayer(r.data);
      const stats = await api.playerForm(id);
      if (live) setForm(stats.data);
    }).catch(e => {
      if (live) setError(e instanceof Error && e.message === 'API 404' ? 'missing' : 'retry');
    });
    return () => { live = false; };
  }, [id, retry]);

  const league = form?.league;
  const back = league ? (form?.startsOnly ? '/' : '/leagues/' + league.slug + '?tab=' +
    (form?.scorer ? 'scorers' : 'players')) : '/leagues';
  const games = form?.games ?? [];
  const scorer = form?.scorer;
  const last = games[0];
  const club = scorer?.club ?? (last ? (last.atHome ? last.home : last.away) : player?.club);
  const metrics = [
    ['goals', vi ? 'Bàn thắng' : 'Goals'], ['assists', vi ? 'Kiến tạo' : 'Assists'],
    ['yellow', vi ? 'Thẻ vàng' : 'Yellow cards'], ['red', vi ? 'Thẻ đỏ' : 'Red cards'],
    ['clean', vi ? 'Sạch lưới' : 'Clean sheets'],
  ] as const;
  const shown = metrics.filter(([k]) => k !== 'clean' || games.some(g => g.clean != null));
  const position = games.find(g => g.position && g.position !== 'SUB')?.position ?? player?.position;
  return <div className="mx-auto max-w-4xl space-y-4">
    <Link to={back} className="text-sm text-cyan hover:underline">← {league ?
      (vi ? league.nameVi : league.name) + ' · ' + league.season : t('leagues.back')}</Link>
    {error && <div className="panel text-yellow" role="alert">{error === 'missing' ?
      (vi ? 'Không tìm thấy cầu thủ.' : 'Player not found.') :
      (vi ? 'Chưa tải được hồ sơ đầy đủ.' : 'Could not load the full profile.')}{' '}
      <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>{vi ? 'Thử lại' : 'Retry'}</button>
    </div>}
    {!form && !error && <p className="text-muted" role="status">{t('common.loading')}</p>}
    {player && <header className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-gradient-to-r from-cyan/10 to-panel p-5">
      <div className="[&>*]:h-16 [&>*]:w-16"><LeagueMedia portrait name={player.name} src={scorer?.photo} /></div>
      <div className="min-w-0 flex-1 basis-44">
        <h1 className="break-words font-heading text-3xl font-bold">{player.name}</h1>
        <p className="mt-1 text-sm text-muted">{[club,position].filter(Boolean).join(' · ')}</p>
      </div>
      {scorer && <div>
        <p className="text-xs text-muted">{vi ? 'Ghi bàn mùa này' : 'Season goals'} · #{scorer.rank}</p>
        <strong className="font-mono-data text-3xl text-cyan">{scorer.goals}</strong>
        <span className="ml-2 text-xs text-muted">{scorer.source.toUpperCase()}</span>
      </div>}
    </header>}
    {player && form?.league && <PlayerComparison player={player} form={form} vi={vi} />}
    {form && <section className="panel space-y-4">
      <h2 className="font-heading text-xl font-bold">{form.startsOnly ?
        (vi ? '5 trận đá chính gần nhất đã xác nhận' : 'Last 5 confirmed starts') :
        (vi ? '5 lần ra sân gần nhất đã xác nhận' : 'Last 5 confirmed appearances')}</h2>
      {!games.length ? <p className="text-muted">{vi ? 'Chưa có biên bản xác nhận lần ra sân.' : 'No confirmed appearances yet.'}</p> : <>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          {shown.map(([k,label]) => <div key={k} className="flex-1 rounded-xl bg-panel2 p-3">
            <div className="text-xs text-muted">{label}</div>
            <strong className="font-mono-data text-2xl">
              {games.every(g => g[k] != null) ? games.reduce((n,g) => n + g[k]!,0) : '—'}
            </strong>
          </div>)}
        </div>
        <p className="text-xs text-muted">{vi ? 'Tổng trong ' + games.length + ' trận bên dưới' : 'Totals for the ' + games.length + ' matches below'}
          {form.minutesLast5 != null && ' · ' + form.minutesLast5 + (vi ? ' phút chính thức' : ' regulation minutes')}
          {' · '}{vi ? 'Dấu — là thiếu dữ liệu.' : 'A dash means unavailable.'}</p>
        <ol className="divide-y divide-border">
          {games.map(g => {
            const [result,color] = outcome(g,vi);
            return <li className="space-y-2 py-4" key={g.matchId}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className={'rounded px-2 py-1 font-semibold ' + color}>{result}</span>
                <time dateTime={g.kickoff}>{new Date(g.kickoff).toLocaleDateString(vi ? 'vi-VN' : 'en-GB')}</time>
                <span>{g.starter ? (vi ? 'Đá chính' : 'Started') : (vi ? 'Vào thay người' : 'Substitute')}</span>
                {g.minutes != null && <span>{g.minutes}′</span>}
                {g.sourceUrl ? <a href={g.sourceUrl} target="_blank" rel="noreferrer" className="ml-auto text-cyan underline">
                  {g.sourceUrl.includes('vpf.vn/') ? 'VPF' : 'ESPN'} ↗</a> : <span className="ml-auto">FIFA</span>}
              </div>
              <Link to={'/matches/' + encodeURIComponent(g.matchId)} className="block font-semibold hover:underline">
                {g.home} <span className="whitespace-nowrap px-1 font-mono-data text-cyan">{g.homeScore}–{g.awayScore}</span> {g.away}
              </Link>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {shown.map(([k,label]) => <span key={k}>{label} <b className="text-foreground">{g[k] ?? '—'}</b></span>)}
              </div>
            </li>;
          })}
        </ol>
      </>}
    </section>}
  </div>;
}
