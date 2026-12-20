import { useState } from 'react';

export function LeagueMedia({ src, name = '', portrait = false }: { src?: string | null; name: string; portrait?: boolean }) {
  const [failed, setFailed] = useState<string>();
  const valid = src && src !== failed && /^https:\/\/(a\.espncdn\.com|vpf\.vn|images\.fotmob\.com)\//.test(src);
  const size = portrait ? 'h-10 w-10' : 'h-6 w-6';
  if (valid) return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer"
    className={size + ' shrink-0 object-contain ' + (portrait ? 'rounded-full bg-panel2' : '')}
    onError={() => setFailed(src)} />;
  return <span aria-hidden className={size + ' grid shrink-0 place-items-center rounded-full bg-cyan/10 text-[10px] font-semibold text-cyan'}>
    {name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase()}
  </span>;
}
