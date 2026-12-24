import { Link } from 'react-router-dom';
import { brandTheme } from '../../lib/brand/brandTheme';
import { useI18n } from '../../lib/i18n/I18nContext';

const LINKEDIN_URL = 'https://www.linkedin.com/in/sycule/';
const GITHUB_URL = 'https://github.com/sycu8/';
const BUY_ME_A_COFFEE_URL = 'https://buymeacoffee.com/sycule';

export function Footer() {
  const { t, mode } = useI18n();
  const authorName = mode === 'en' ? 'Cuong Le Sy' : 'Lê Sỹ Cường';

  return (
    <footer className="mt-10 min-h-[9.5rem] border-t border-border/60 py-8">
      <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-heading text-lg font-extrabold tracking-tight text-foreground">
            {brandTheme.name}
          </p>
          <p className="mt-1 text-base text-foreground/85">{t('footer.tagline')}</p>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">{t('footer.description')}</p>
          <Link to="/privacy" className="mt-3 inline-block text-sm font-medium text-muted hover:text-cyan hover:underline">
            {t('footer.privacy')}
          </Link>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end sm:text-right">
          <p className="text-sm text-muted-dim">
            FIFA World Cup 2026 · La Liga · V.League · {t('footer.analytics')}
          </p>
          <p className="text-sm text-muted">
            {t('footer.builtBy')}{' '}
            <a
              href={LINKEDIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-cyan hover:underline"
            >
              {authorName}
            </a>
          </p>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm font-medium text-muted hover:text-cyan hover:underline"
          >
            {t('footer.github')}
          </a>
          <a
            href={BUY_ME_A_COFFEE_URL}
            target="_blank"
            rel="noopener noreferrer"
            lang="en"
            className="mt-1 inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-xl bg-[#ffdd00] px-4 text-sm font-bold text-background transition-colors hover:bg-[#ffe64d] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan"
          >
            <svg
              aria-hidden="true"
              className="size-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M5 3v2m5-2v2m5-2v2M3 9h14v7a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z" />
              <path d="M17 10h2a3 3 0 0 1 0 6h-2" />
            </svg>
            Buy Me a Coffee
          </a>
        </div>
      </div>
    </footer>
  );
}
