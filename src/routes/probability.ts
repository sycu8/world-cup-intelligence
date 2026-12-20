import { Hono } from 'hono';
import type { AppEnv } from '../env';
import { resolveMatchRef } from '../services/matchRef';
import * as teamsRepo from '../db/repositories/teamsRepo';
import * as probabilityRepo from '../db/repositories/probabilityRepo';
import * as tournamentsRepo from '../db/repositories/tournamentsRepo';
import type { FormImpact } from '../models/probability/rosterForm';
import { computeProbability } from '../models/probability/engine';
import { buildMatchFeaturesWithForm } from '../services/matchFeatures';
import { getCachedBriefing, fallbackBriefing } from '../ai/tacticalBriefing';
import { requestBriefingGeneration } from '../ai/briefingQueue';
import { logAiCallFailure } from '../utils/logger';
import { parseEnv } from '../env';
import { getCachedJson } from '../services/payloadCache';
import { withPathCache } from '../services/workersPathCache';

export const probabilityRoutes = new Hono<{ Bindings: AppEnv }>();

function parseDistributionJson(json: string | null): Record<string, number> | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Record<string, number>;
    if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseIntervalJson(json: string | null): Record<string, unknown> | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Object.keys(parsed).length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function snapshotIsComplete(snap: {
  scoreline_json: string | null;
  interval_json: string | null;
}): boolean {
  return parseDistributionJson(snap.scoreline_json) !== null && parseIntervalJson(snap.interval_json) !== null;
}

function topScorelinesFromDistribution(dist: Record<string, number> | null, limit = 5) {
  if (!dist) return [];
  return Object.entries(dist)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([score, prob]) => ({ score, prob }));
}

function parseExplanationDrivers(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json) as { factors?: { label?: string }[]; summary?: string };
    if (Array.isArray(parsed.factors)) {
      return parsed.factors.map((f) => f.label).filter((x): x is string => !!x);
    }
    if (parsed.summary) return [parsed.summary];
    return [];
  } catch {
    return [];
  }
}

function storedImpact(json: string | null): FormImpact | undefined {
  if (!json) return;
  try {
    const impact = JSON.parse(json)?.formImpact as FormImpact | undefined;
    if (impact && Number.isFinite(impact.homePct) && Number.isFinite(impact.awayPct) &&
        impact.home?.regulars && impact.away?.regulars && impact.games) return impact;
  } catch {
    return;
  }
}

function enrichProbabilityPayload(
  data: Record<string, unknown> & {
    scorelineDistribution?: Record<string, number>;
    topPositiveFactors?: { label: string }[];
    timestamp?: string;
    explanation?: string;
  },
) {
  const dist = data.scorelineDistribution ?? null;
  const drivers =
    data.topPositiveFactors?.map((f) => f.label).filter(Boolean) ??
    (data.explanation ? [data.explanation] : []);
  return {
    ...data,
    updatedAt: (data.updatedAt as string | undefined) ?? data.timestamp ?? null,
    topScorelines: topScorelinesFromDistribution(dist ?? null),
    drivers,
  };
}

async function resolveProbability(
  c: { env: AppEnv; req?: { query: (k: string) => string | undefined } },
  ref: string,
  recompute = false,
) {
  const resolved = await resolveMatchRef(c.env.DB, ref, c.env.KV);
  if (!resolved) return null;
  const match = resolved;
  const matchId = resolved.id;
  if (!recompute) {
    const snap = await probabilityRepo.getDisplaySnapshot(c.env.DB, matchId, match.status);
    if (snap && snapshotIsComplete(snap)) {
      const cacheKey = `cache:prob:${matchId}:${snap.id}`;
      return getCachedJson(
        c.env,
        cacheKey,
        async () => ({
          fromSnapshot: true,
          data: {
            matchId,
            homeWinProb: snap.home_win_prob,
            drawProb: snap.draw_prob,
            awayWinProb: snap.away_win_prob,
            expectedHomeGoals: snap.expected_home_goals,
            expectedAwayGoals: snap.expected_away_goals,
            mostLikelyScore: snap.most_likely_score,
            scorelineDistribution: parseDistributionJson(snap.scoreline_json)!,
            intervalDistribution: parseIntervalJson(snap.interval_json)!,
            confidence: snap.confidence,
            modelVersion: snap.model_version,
            formImpact: storedImpact(snap.explanation_json),
            updatedAt: snap.created_at ?? null,
            topScorelines: topScorelinesFromDistribution(parseDistributionJson(snap.scoreline_json)),
            drivers: parseExplanationDrivers(snap.explanation_json),
          } as Record<string, unknown>,
        }),
        120,
      );
    }
  }
  const home = await teamsRepo.getTeam(c.env.DB, match.home_team_id);
  const away = await teamsRepo.getTeam(c.env.DB, match.away_team_id);
  if (!home || !away) return null;
  const tournament = await c.env.DB
    .prepare('SELECT year FROM tournaments WHERE id = ?')
    .bind(match.tournament_id)
    .first<{ year: number }>();
  const features = await buildMatchFeaturesWithForm(c.env, match, home, away, tournament?.year ?? 2026);
  const result = await computeProbability(features);
  await probabilityRepo.saveSnapshot(c.env.DB, result);
  return { fromSnapshot: false, data: enrichProbabilityPayload(result) };
}

probabilityRoutes.get('/:matchId/probability', async (c) => {
  const recompute = c.req.query('recompute') === '1';
  const matchRef = c.req.param('matchId');
  if (recompute) {
    const resolved = await resolveProbability(c, matchRef, true);
    if (!resolved) return c.json({ error: 'Not found' }, 404);
    return c.json({ data: enrichProbabilityPayload(resolved.data as Record<string, unknown>) });
  }

  return withPathCache(`api:probability:${matchRef}`, 30, async () => {
    const resolved = await resolveProbability(c, matchRef, false);
    if (!resolved) return c.json({ error: 'Not found' }, 404);
    return c.json(
      { data: enrichProbabilityPayload(resolved.data as Record<string, unknown>) },
      200,
      { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=120' },
    );
  });
});

probabilityRoutes.get('/:matchId/scoreline', async (c) => {
  const recompute = c.req.query('recompute') === '1';
  const resolved = await resolveProbability(c, c.req.param('matchId'), recompute);
  if (!resolved) return c.json({ error: 'Not found' }, 404);
  const dist = 'scorelineDistribution' in resolved.data ? resolved.data.scorelineDistribution : resolved.data;
  return c.json({ data: dist });
});

probabilityRoutes.get('/:matchId/intervals', async (c) => {
  const recompute = c.req.query('recompute') === '1';
  const resolved = await resolveProbability(c, c.req.param('matchId'), recompute);
  if (!resolved) return c.json({ error: 'Not found' }, 404);
  const intervals =
    'intervalDistribution' in resolved.data ? resolved.data.intervalDistribution : resolved.data;
  return c.json({ data: intervals });
});

probabilityRoutes.get('/:matchId/tactical-briefing', async (c) => {
  const matchRef = c.req.param('matchId');
  const recompute = c.req.query('recompute') === '1';
  const resolved = await resolveProbability(c, matchRef, recompute);
  if (!resolved) return c.json({ error: 'Not found' }, 404);
  const payload = resolved.data as Record<string, unknown>;
  const canonicalId = typeof payload.matchId === 'string' ? payload.matchId : '';
  if (!canonicalId) return c.json({ error: 'Not found' }, 404);
  const config = parseEnv(c.env);

  const cached = await getCachedBriefing(c.env, canonicalId);
  if (cached) return c.json({ data: cached, generating: false, briefingStatus: 'ready' });

  const input = {
    matchId: canonicalId,
    probability: resolved.data,
    aiFallback: config.aiFallback,
  };
  let generating = false;
  let briefingStatus: 'ready' | 'generating' | 'failed' = 'ready';
  if (!config.aiFallback) {
    try {
      const queued = await requestBriefingGeneration(c.env, canonicalId);
      generating = queued.generating;
      briefingStatus = queued.failed ? 'failed' : queued.generating ? 'generating' : 'ready';
    } catch (error) {
      logAiCallFailure('tactical briefing enqueue failed', error, {
        matchId: canonicalId,
        model: 'model-queue',
        durationMs: 0,
      });
    }
  }

  return c.json({ data: fallbackBriefing(input), generating, briefingStatus });
});
