"use client";

import { useEffect, useRef } from "react";

export default function ArticleAd() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || !document.querySelector('script[src*="adsbygoogle.js?client=ca-pub-6538893349343636"]') ||
        !('IntersectionObserver' in window) || (navigator as Navigator & {connection?: {saveData?: boolean}}).connection?.saveData) return;
    const controller = new AbortController();
    const { signal } = controller;
    let observer: IntersectionObserver | undefined;
    const timer = setTimeout(() => controller.abort(), 3500);
    fetch('https://orangecloud.vn/api/ads/config?site=' + location.hostname, {
      signal, credentials: 'omit', referrerPolicy: 'no-referrer'
    }).then(res => res.ok ? res.json() : null).then(value => {
      const config = value as { slot?: unknown } | null;
      clearTimeout(timer);
      const slot = config?.slot;
      if (typeof slot !== "string" || !/^\d{10}$/.test(slot) || signal.aborted || !root.isConnected ||
          root.getBoundingClientRect().top <= innerHeight || root.clientWidth < 250) return;
      // Reserve space below the fold before requesting any ad. Never overlay the article.
      root.style.cssText = 'min-height:290px;margin:40px auto;max-width:970px;clear:both';
      observer = new IntersectionObserver(entries => {
        if (signal.aborted || !entries.some(entry => entry.isIntersecting) || !root.isConnected) return;
        observer?.disconnect();
        const unit = document.createElement('ins');
        unit.className = 'adsbygoogle';
        unit.style.display = 'block';
        unit.dataset.adClient = 'ca-pub-6538893349343636';
        unit.dataset.adSlot = slot;
        unit.dataset.adFormat = 'horizontal';
        unit.dataset.fullWidthResponsive = 'true';
        root.replaceChildren(unit);
        const w = window as Window & { adsbygoogle?: object[] };
        try { (w.adsbygoogle = w.adsbygoogle || []).push({}); } catch { /* Ad unavailable */ }
      }, { rootMargin: '300px 0px' });
      observer.observe(root);
    }).catch(() => {}).finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
      observer?.disconnect();
      root.replaceChildren();
      root.removeAttribute("style");
    };
  }, []);
  return <div ref={ref} />;
}
