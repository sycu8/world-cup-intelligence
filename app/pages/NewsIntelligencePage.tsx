import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { NewsFeedPanel } from '../components/home/NewsFeedPanel';
import { Bilingual } from '../components/i18n/Bilingual';

const PAGE_SIZE = 8;
const REFRESH_MS = 900_000;

export function NewsIntelligencePage() {
  const navigate = useNavigate();
  const [hot, setHot] = useState<Awaited<ReturnType<typeof api.news>>['data']['hot']>([]);
  const [articles, setArticles] = useState<Awaited<ReturnType<typeof api.news>>['data']['articles']>([]);
  const [lastCrawl, setLastCrawl] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const requestId = useRef(0);
  const load = useCallback(async (p: number, background = false) => {
    const id = ++requestId.current;
    if (!background) setLoading(true);
    try {
      const r = await api.news({ page: p, pageSize: PAGE_SIZE });
      if (id !== requestId.current) return;
      startTransition(() => {
        setHot(r.data.hot);
        setArticles(r.data.articles);
        setLastCrawl(r.meta.lastCrawl);
        setTotalPages(r.meta.totalPages);
        setLoading(false);
      });
    } catch {
      if (id !== requestId.current) return;
      if (!background) {
        setHot([]);
        setArticles([]);
      }
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(page);
    const t = setInterval(() => {
      if (!document.hidden) void load(page, true);
    }, REFRESH_MS);
    return () => {
      requestId.current++;
      clearInterval(t);
    };
  }, [page, load]);

  const handlePageChange = (next: number) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openArticle = (id: string) => {
    navigate(`/news-intelligence/${id}`);
  };

  return (
    <div className="space-y-6">
      <header>
        <Bilingual
          k="news.pageTitle"
          as="h1"
          className="font-heading text-4xl tracking-tight md:text-5xl"
        />
        <Bilingual k="news.pageSubtitle" as="p" className="mt-2 max-w-2xl text-editorial text-muted" />
      </header>

      <NewsFeedPanel
        hot={hot}
        articles={articles}
        lastCrawl={lastCrawl}
        page={page}
        totalPages={totalPages}
        loading={loading}
        onPageChange={handlePageChange}
        onSelectArticle={(a) => openArticle(a.id)}
      />
    </div>
  );
}
