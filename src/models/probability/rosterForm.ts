export type AppearanceRow = {
  side: 'home' | 'away';
  game: string;
  player: string | null;
  starter: number | null;
  goals: number | null;
  assists: number | null;
};

export type RosterForm = {
  games: number;
  includesAssists: boolean;
  home: { regulars: number; trend: number };
  away: { regulars: number; trend: number };
};

export type FormImpact = RosterForm & { homePct: number; awayPct: number };

// Rows arrive newest first. Keep empty matches as gaps, so older reports
// cannot silently replace missing fixtures in either team's window.
function consecutive(rows: AppearanceRow[], side: AppearanceRow['side']) {
  const games = new Map<string, AppearanceRow[]>();
  for (const row of rows) {
    if (row.side !== side) continue;
    if (!games.has(row.game)) games.set(row.game, []);
    games.get(row.game)!.push(row);
  }
  const window: AppearanceRow[][] = [];
  for (const group of games.values()) {
    if (group.filter(r => r.starter === 1).length !== 11 ||
        group.some(r => !r.player || r.goals == null || r.goals < 0)) break;
    window.push(group);
    if (window.length === 5) break;
  }
  return window;
}

function summarize(rows: AppearanceRow[], assists: boolean) {
  const players = new Map<string, AppearanceRow[]>();
  for (const row of rows) {
    if (!players.has(row.player!)) players.set(row.player!, []);
    players.get(row.player!)!.push(row);
  }
  let regulars = 0;
  let trend = 0;
  for (const apps of players.values()) {
    if (apps.length < 3 || apps.filter(a => a.starter).length < 2) continue;
    regulars++;
    // Compare each regular's latest two appearances with their own prior
    // appearances. Avoid reusing the team's raw goal total as a second rating.
    const mean = (sample: AppearanceRow[]) => sample.reduce((n, a) =>
      n + a.goals! + (assists ? 0.5 * a.assists! : 0), 0) / sample.length;
    const change = mean(apps.slice(0, 2)) - mean(apps.slice(2));
    trend += Math.max(-1, Math.min(1, change)) * apps.length / 5;
  }
  return { regulars, trend };
}

export function summarizeRoster(rows: AppearanceRow[]): RosterForm | undefined {
  const h = consecutive(rows, 'home');
  const a = consecutive(rows, 'away');
  const games = Math.min(h.length, a.length);
  if (games < 3) return;
  const left = h.slice(0, games).flat();
  const right = a.slice(0, games).flat();
  const includesAssists = [...left, ...right].every(r => r.assists != null && r.assists >= 0);
  const home = summarize(left, includesAssists);
  const away = summarize(right, includesAssists);
  if (Math.min(home.regulars, away.regulars) < 7) return;
  return { games, includesAssists, home, away };
}

// Experimental prior, in percent of the goal rate. Limit leverage to four
// percent per side and taper to zero as live evidence replaces the prior.
export function formImpact(form: RosterForm | undefined, minute: number): FormImpact | undefined {
  if (!form || minute >= 90 || form.games < 3 || form.games > 5 ||
      Math.min(form.home.regulars, form.away.regulars) < 7) return;
  const delta = form.home.trend - form.away.trend;
  if (!Number.isFinite(delta) || Math.abs(delta) < 1e-8) return;
  const homePct = Math.max(-4, Math.min(4, delta * 1.5)) * (1 - Math.max(0, minute) / 90);
  return { ...form, homePct, awayPct: -homePct };
}
