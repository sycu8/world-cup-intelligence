import { LeagueMedia } from '../components/leagues/LeagueMedia';
import { PlayerBoards } from '../components/leagues/PlayerBoards';
import { SourceCheck } from '../components/leagues/SourceCheck';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, type LeagueHubPayload } from '../lib/api';
import { LeagueTable } from '../components/leagues/LeagueTable';
import { LeagueMatchList } from '../components/leagues/LeagueMatchList';
import { NewsArticleCard } from '../components/news/NewsArticleCard';
import { useI18n } from '../lib/i18n/I18nContext';
import type { LocaleKey } from '../lib/i18n/locales';

type HubTab = 'overview' | 'standings' | 'scorers' | 'players' | 'fixtures' | 'results' | 'news';

const TABS: { id: HubTab; key: LocaleKey }[] = [
  { id: 'overview', key: 'leagues.tabOverview' },
  { id: 'standings', key: 'leagues.tabStandings' },
  { id: 'scorers', key: 'leagues.scorers' },
  { id: 'fixtures', key: 'leagues.tabFixtures' },
  { id: 'results', key: 'leagues.tabResults' },
  { id: 'news', key: 'leagues.tabNews' },
];

export function LeagueHubPage() {
  const { slug = '' } = useParams();
  return <LeagueHub key={slug} slug={slug} />;
}

function LeagueHub({ slug }: { slug: string }) {
  const navigate = useNavigate();
  const { t, mode } = useI18n();
  const vi = mode === 'vi';
  const [data, setData] = useState<LeagueHubPayload | null>(null);
  const [error, setError] = useState<'missing' | 'offline' | null>(null);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useSearchParams();
  const tab = query.get('tab') === 'players' ? 'players' : TABS.find(item => item.id === query.get('tab'))?.id ?? 'overview';
  const [limit, setLimit] = useState(15);
  const overview = tab === 'overview';
  const open = (id: HubTab) => {
    setLimit(15);
    setQuery(id === 'overview' ? {} : { tab: id });
  };

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const result = await api.league(slug);
        if (cancelled) return;
        setData(result.data);
        setError(null);
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof Error && e.message === 'API 404' ? 'missing' : 'offline');
      }
      timer = setTimeout(load, 60_000);
    }
    void load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [slug, retry]);

  const back = <Link to="/leagues" className="text-sm text-cyan hover:underline">← {t('leagues.back')}</Link>;
  const warning = error && (
    <div role="status" className="flex flex-wrap items-center gap-3 text-sm text-yellow">
      {error === 'missing' ? t('leagues.notFound') : vi ? 'Chưa tải được dữ liệu mới.' : 'Could not refresh data.'}
      <button type="button" className="underline" onClick={() => setRetry(n => n + 1)}>{vi ? 'Thử lại' : 'Retry'}</button>
    </div>
  );
  if (!data) return error ? <div className="panel space-y-4">{back}{warning}</div>
    : <div className="panel min-h-[40vh] animate-pulse" aria-busy />;

  const groups = Object.entries(data.standings);
  const crests = Object.fromEntries(groups.flatMap(([, rows]) => rows.map(r => [r.teamId, r.crestUrl])));
  const stamp = (section: 'standings' | 'matches' | 'scorers') => {
    const feed = data.feeds?.[section];
    if (!feed) return null;
    const time = new Date(feed.updatedAt);
    const stale = Date.now() - time.getTime() > 60 * 60_000;
    const date = time.toLocaleString(vi ? 'vi-VN' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return (
      <p className={'mt-3 text-xs ' + (stale ? 'text-yellow' : 'text-muted')}>
        {feed.source === 'fotmob' ? (section === 'scorers' && data.check?.playerReview ? 'FotMob · J.LEAGUE' : 'FotMob') : feed.source.toUpperCase()} · {stale ? (vi ? 'Cập nhật chậm' : 'Delayed') : (vi ? 'Cập nhật' : 'Updated')}{' '}
        <time dateTime={feed.updatedAt}>{date}</time>
      </p>
    );
  };
  const more = (id: HubTab) => (
    <button type="button" className="mt-3 min-h-10 text-sm font-medium text-cyan hover:underline"
      onClick={() => open(id)}>{vi ? 'Xem tất cả' : 'View all'} →</button>
  );
  const title = 'font-heading text-lg font-bold';
  const panel = 'panel min-w-0';
  const showTable = overview || tab === 'standings';
  const showScorers = overview || tab === 'scorers';
  const showResults = tab === 'results';
  const fixtures = [...data.live, ...data.upcoming];
  const list = showResults ? data.results : fixtures;

  return (
    <div className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-border bg-gradient-to-r from-cyan/10 to-panel p-4 sm:p-6">
        <div>
          {back}
          <h1 className="mt-2 font-heading text-3xl font-bold tracking-tight sm:text-4xl">
            {vi ? data.league.nameVi : data.league.name}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {vi ? data.regionLabel.vi : data.regionLabel.en} · {t('leagues.season')} {data.league.season}
          </p>
        </div>
        <div className="flex gap-5 text-sm text-muted">
          {data.live.length > 0 && <span className="text-green">● {data.live.length} {t('leagues.live')}</span>}
          <span><strong className="text-foreground">{data.results.length}</strong> {vi ? 'trận đã đá' : 'played'}</span>
          <span><strong className="text-foreground">{data.upcoming.length}</strong> {vi ? 'sắp đá' : 'upcoming'}</span>
        </div>
      </header>
      {warning}
      {data.check && <SourceCheck check={data.check} source={data.feeds?.scorers?.source} />}
      <nav aria-label={vi ? 'Nội dung giải đấu' : 'League sections'}
        className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-panel p-1 md:flex">
        {TABS.map(item => (
          <button key={item.id} type="button" aria-current={tab === item.id ? 'page' : undefined}
            onClick={() => open(item.id)}
            className={'min-h-11 rounded-lg px-1 text-sm font-medium sm:flex-1 ' +
              (tab === item.id ? 'bg-cyan/15 text-cyan' : 'text-foreground/80 hover:bg-panel2')}>
            {t(item.key)}
          </button>
        ))}
        <button type="button" aria-current={tab === 'players' ? 'page' : undefined}
          onClick={() => open('players')} className={'col-span-3 min-h-11 rounded-lg px-2 text-sm font-medium md:flex-1 ' +
            (tab === 'players' ? 'bg-cyan/15 text-cyan' : 'bg-panel2 text-foreground hover:text-cyan')}>
          {vi ? 'Thống kê cầu thủ' : 'Player stats'}
        </button>
      </nav>
      <div className={overview ? 'grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]' : ''}>
        {showTable && (
          <section className={panel}>
            <h2 className={title}>{t('leagues.standings')}</h2>
            {groups.length ? groups.map(([key, rows]) => (
              <LeagueTable key={key} rows={overview ? rows.slice(0, groups.length > 1 ? 2 : 6) : rows}
                compact={overview} groupLabel={key === 'table' ? undefined : (vi ? 'Bảng ' : 'Group ') + key} />
            )) : <p className="mt-3 text-sm text-muted">{t('leagues.emptyStandings')}</p>}
            {stamp('standings')}
            {overview && groups.length > 0 && more('standings')}
          </section>
        )}
        {showScorers && (
          <section className={panel}>
            <div className="flex items-center justify-between gap-2">
              <h2 className={title}>{vi ? 'Cầu thủ ghi bàn' : t('leagues.scorers')}</h2>
              <span className="text-xs font-semibold uppercase tracking-wide text-muted">{vi ? 'Bàn' : 'Goals'}</span>
            </div>
            {data.topScorers.length ? (
              <ol className="mt-3 divide-y divide-border/60 text-sm">
                {data.topScorers.slice(0, overview ? 5 : undefined).map(row => (
                  <li key={row.playerId} className="grid grid-cols-[1.5rem_auto_minmax(0,1fr)_auto] items-center gap-2 py-2.5">
                    <span className={'rounded-md py-1 text-center font-mono-data ' +
                      (row.rank === 1 ? 'bg-yellow/15 font-bold text-yellow' : 'text-muted')}>{row.rank}</span>
                    <LeagueMedia portrait name={row.playerName} src={row.photoUrl} />
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <Link to={'/players/' + encodeURIComponent(row.playerId)} className="font-semibold hover:text-cyan hover:underline">{row.playerName}</Link>
                      {row.teamName && <p className="text-xs text-muted">{row.teamName}</p>}
                    </div>
                    <strong className="rounded-lg bg-cyan/10 px-2 py-1 font-mono-data text-lg text-cyan">{row.goals}</strong>
                  </li>
                ))}
              </ol>
            ) : <p className="mt-3 text-sm text-muted">{t('leagues.emptyScorers')}</p>}
            {stamp('scorers')}
            {!overview && <button type="button" className="mt-2 min-h-11 text-sm text-cyan" onClick={() => open('players')}>
              {vi ? 'Kiến tạo, thẻ phạt và giữ sạch lưới' : 'Assists, cards and clean sheets'} →
            </button>}
            {overview && data.topScorers.length > 5 && more('scorers')}
          </section>
        )}
        {tab === 'players' && <PlayerBoards slug={slug} vi={vi} />}
        {overview && (['fixtures', 'results'] as const).map(id => {
          const rows = id === 'results' ? data.results : fixtures;
          if (!rows.length && id === 'fixtures' && data.results.length) return null;
          return (
            <section key={id} className={panel}>
              <h2 className={title}>{t(id === 'results' ? 'leagues.results' : data.live.length ? 'leagues.tabFixtures' : 'leagues.upcoming')}</h2>
              <LeagueMatchList crests={crests} matches={rows.slice(0, 4)} probs={data.matchProbabilities} />
              {stamp('matches')}
              {rows.length > 4 && more(id)}
            </section>
          );
        })}
        {(showResults || tab === 'fixtures') && (
          <section className={panel}>
            <h2 className={title}>{t(showResults ? 'leagues.results' : 'leagues.tabFixtures')}</h2>
            {stamp('matches')}
            <LeagueMatchList crests={crests} matches={list.slice(0, limit)} probs={data.matchProbabilities} />
            {limit < list.length && <button type="button" className="min-h-11 text-sm text-cyan"
              onClick={() => setLimit(n => n + 15)}>{vi ? 'Xem thêm' : 'Load more'} ({list.length - limit})</button>}
          </section>
        )}
        {tab === 'news' && (
          <section className="space-y-3">
            {data.news.length ? data.news.map(article => (
              <NewsArticleCard key={article.id} article={article} onSelect={() => navigate('/news-intelligence/' + article.id)} />
            )) : <p className="text-sm text-muted">{t('leagues.emptyNews')}</p>}
          </section>
        )}
      </div>
    </div>
  );
}
