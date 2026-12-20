import type { LeagueCheck } from '../../src/ingestion/leagues/reconcile';
import type { PlayerForm, PlayerLeaders, PlayerOption } from '../../src/services/playerForm';
import type { LocalizedString } from './briefingText';
import { apiUrl } from './apiOrigin';

async function get<T>(path: string): Promise<T> {
  const res = await fetch(apiUrl(`/api${path}`));
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  health: () => get<{ status: string; dependencies?: Record<string, string> }>('/health'),
  dashboard: () =>
    get<{
      data: DashboardData;
    }>('/dashboard'),
  home: () => get<import('./homePrefetch').HomePayload>('/home'),
  /** Schedule is WC 2026 only; tournament param is ignored server-side */
  schedule: (tournament = 't-2026') =>
    get<{
      data: {
        byDate: Record<string, ScheduleMatch[]>;
        matches: ScheduleMatch[];
        tournamentId: string;
        total: number;
      };
      meta?: { expectedMatches: number; year: number };
    }>(`/schedule?tournament=${tournament}`),
  news: (opts?: { page?: number; pageSize?: number; hot?: number }) => {
    const page = opts?.page ?? 1;
    const pageSize = opts?.pageSize ?? 8;
    const hot = opts?.hot ?? 3;
    return get<{
      data: { hot: NewsArticle[]; articles: NewsArticle[] };
      meta: {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
        hotCount: number;
        lastCrawl: string | null;
        crawlIntervalSec: number;
      };
    }>(`/news?page=${page}&pageSize=${pageSize}&hot=${hot}`);
  },
  newsArticle: (id: string) => get<{ data: NewsArticle }>(`/news/${id}`),
  tournaments: () => get<{ data: unknown[] }>('/tournaments'),
  matches: () => get<{ data: MatchSummary[] }>('/matches'),
  match: (id: string) => get<{ data: MatchSummary }>(`/matches/${id}`),
  matchProbability: (id: string) => get<{ data: ProbabilityData }>(`/matches/${id}/probability`),
  matchEvents: (id: string) => get<{ data: unknown[] }>(`/matches/${id}/events`),
  matchHistory: (id: string) =>
    get<{
      data: {
        history: HistoryMatch[];
        worldCupHistory: HistoryMatch[];
        summary: H2HSummary;
        worldCupSummary: H2HSummary;
        current: HistoryMatch;
        homeRecentWc: TeamRecentWcMatch[];
        awayRecentWc: TeamRecentWcMatch[];
      };
    }>(`/matches/${id}/history`),
  matchHints: (id: string) =>
    get<{ data: { hints: ProbabilityHint[] } }>(`/matches/${id}/hints`),
  matchBriefing: (id: string) =>
    get<{
      data: TacticalBriefing;
      generating?: boolean;
      briefingStatus?: 'ready' | 'generating' | 'failed';
    }>(`/matches/${id}/tactical-briefing`),
  matchPreview: (id: string) => get<{ data: MatchPreviewAnalysis }>(`/matches/${id}/preview`),
  matchLineups: (id: string) => get<{ data: MatchLineupsPayload }>(`/matches/${id}/lineups`),
  matchPitchMap: (id: string) => get<{ data: PitchMapPayload }>(`/matches/${id}/pitch-map`),
  matchTeamSystem: (id: string) =>
    get<{ data: TeamSystemPayload; ai?: unknown }>(`/matches/${id}/team-system`),
  matchScenarios: (id: string) =>
    get<{ data: ScenariosPayload; ai?: unknown }>(`/matches/${id}/scenarios`),
  matchScenarioPredictions: (id: string) =>
    get<{ data: MatchScenarioSet }>(`/matches/${id}/scenario-predictions`),
  matchScenarioComparison: (id: string) =>
    get<{ data: unknown; ai?: unknown }>(`/matches/${id}/scenario-comparison`),
  matchMarketSignals: (id: string) =>
    get<{ data: MarketSignalsPayload }>(`/matches/${id}/market-signals`),
  matchModelVsMarket: (id: string) =>
    get<{ data: ModelVsMarketData | null; ai?: unknown }>(`/matches/${id}/model-vs-market`),
  matchProbabilityMovement: (id: string) =>
    get<{ data: ProbabilityMovementPayload }>(`/matches/${id}/probability-movement`),
  matchStats: (id: string) => get<{ data: MatchStatsPayload }>(`/matches/${id}/stats`),
  matchRecap: (id: string) => get<{ data: MatchRecapPayload }>(`/matches/${id}/recap`),
  matchStaff: (id: string) => get<{ data: MatchStaffPayload }>(`/matches/${id}/staff`),
  historicalTournaments: () => get<{ data: HistoricalTournament[] }>('/tournaments'),
  leagues: () => get<{ data: LeagueCatalogPayload }>('/leagues'),
  league: (slug: string) => get<{ data: LeagueHubPayload }>('/leagues/' + slug),
  teams: () => get<{ data: TeamSummary[] }>('/teams'),
  team: (id: string) => get<{ data: TeamSummary }>(`/teams/${id}`),
  teamWcH2h: (id: string) =>
    get<{
      data: {
        teamId: string;
        totalMeetings: number;
        opponents: TeamWcOpponentRecord[];
      };
    }>(`/teams/${id}/wc-h2h`),
  teamSquad: (id: string) =>
    get<{
      data: SquadPlayer[];
    }>(`/teams/${id}/squad`),
  players: () => get<{ data: PlayerSummary[] }>('/players'),
  player: (id: string) => get<{ data: PlayerSummary }>(`/players/${encodeURIComponent(id)}`),
  comparisonPlayers: (slug: string) =>
    get<{ data: PlayerOption[] }>(`/players/compare-options?league=${encodeURIComponent(slug)}`),
  playerForm: (id: string) => get<{ data: PlayerForm }>(`/players/${encodeURIComponent(id)}/form`),
  playerStats: (slug: string) => get<{ data: PlayerLeaders }>(`/leagues/${encodeURIComponent(slug)}/player-stats`),
  search: (q: string) => get<{ data: Record<string, unknown[]> }>(`/search?q=${encodeURIComponent(q)}`),
  tournamentStandings: (year = 2026) =>
    get<{ data: GroupStandingsPayload }>(`/tournaments/${year}/standings`),
  tournamentMatchProbabilities: (year = 2026) =>
    get<{
      data: Record<string, { homeWin: number; draw: number; awayWin: number; mostLikelyScore?: string; extraTimeProb?: number; penaltyProb?: number }>;
    }>(`/tournaments/${year}/match-probabilities`),
  tournamentBracket: (year = 2026) =>
    get<{ data: BracketPayload }>(`/tournaments/${year}/bracket`),
  tournamentChampionOdds: (year = 2026) =>
    get<{ data: ChampionOddsPayload }>(`/tournaments/${year}/champion-odds`),
  tournamentPredictionAccuracy: (year = 2026) =>
    get<{ data: PredictionAccuracyReport }>(`/tournaments/${year}/prediction-accuracy`),
  tournamentUpcomingProbabilityVerification: (year = 2026, refresh = false) =>
    get<{ data: UpcomingProbabilityVerification }>(
      `/tournaments/${year}/upcoming-probability-verification${refresh ? '?refresh=1' : ''}`,
    ),
  matchAnalysis: (id: string) =>
    get<{ data: MultiVariableAnalysis | null; meta?: { gatewayConfigured?: boolean } }>(
      `/analysis/${id}`,
    ),
  aiConfig: () => get<{ data: { gatewayEnabled: boolean; routing: unknown[] } }>('/analysis/config'),
};

export type HistoryMatch = {
  id: string;
  home_team_id?: string;
  away_team_id?: string;
  kickoff_utc: string;
  kickoff_tbd?: number;
  stage: string | null;
  home_name: string;
  away_name: string;
  home_short?: string | null;
  away_short?: string | null;
  home_score: number;
  away_score: number;
  tournament_year?: number;
};

export type H2HSummary = {
  totalMatches: number;
  homeTeamWins: number;
  awayTeamWins: number;
  draws: number;
  avgGoalsHome: number;
  avgGoalsAway: number;
  recentFormHome: string;
  recentFormAway: string;
};

export type TeamWcOpponentRecord = {
  opponentId: string;
  opponentName: string;
  opponentShort: string | null;
  meetings: HistoryMatch[];
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
};

export type TeamRecentWcMatch = HistoryMatch & {
  opponentId: string;
  opponentName: string;
  opponentShort?: string | null;
  teamScore: number;
  opponentScore: number;
  result: 'W' | 'D' | 'L';
  isHome: boolean;
};

export type ProbabilityHint = {
  id: string;
  vi: string;
  en: string;
  type: string;
};

export type MultiVariableAnalysis = {
  executiveSummary: string;
  variableInsights: {
    variable: string;
    impact: string;
    direction: string;
    explanation: string;
  }[];
  tacticalRecommendations: string[];
  riskFactors: string[];
  confidence: number;
  modelsUsed?: string[];
};

export type DashboardData = {
  featuredMatch: (ScheduleMatch & { probability?: ProbabilityData | null }) | null;
  matchCount: number;
  lastDataRefresh: string | null;
  lastNewsCrawl: string | null;
  refreshIntervalSec: number;
  newsCrawlIntervalSec: number;
  tournamentStartUtc?: string;
  expectedMatches?: number;
  hostCountries?: string[];
  teamsCount?: number;
  groupCount?: number;
  statusCounts?: Record<string, number>;
};

export type MatchScoreDetail = {
  ht?: { home: number; away: number };
  secondHalf?: { home: number; away: number };
  ft90?: { home: number; away: number };
  extraTime?: { home: number; away: number };
  extraTime1?: { home: number; away: number };
  extraTime2?: { home: number; away: number };
  penalties?: { home: number; away: number };
  stoppage?: {
    firstHalf?: number;
    secondHalf?: number;
    extraTimeFirst?: number;
    extraTimeSecond?: number;
  };
};

export type ScheduleMatch = {
  id: string;
  slug?: string;
  kickoff_utc: string;
  kickoff_tbd?: number;
  status: string;
  stage?: string;
  group_code?: string;
  home_team_id?: string;
  away_team_id?: string;
  home_score: number;
  away_score: number;
  minute?: number;
  home_name: string;
  away_name: string;
  home_short?: string;
  away_short?: string;
  home_country_code?: string;
  away_country_code?: string;
  match_date?: string;
  scoreDetail?: MatchScoreDetail | null;
};

export type SquadPlayer = {
  player_id: string;
  name: string;
  position: string | null;
  shirt_number: number | null;
  listed_position: string | null;
  status: string | null;
};

export type StandingRow = {
  teamId: string;
  teamName: string;
  shortName: string | null;
  countryCode?: string | null;
  rank: number;
  played: number;
  points: number;
  gf: number;
  ga: number;
  gd: number;
  isThirdPlaceCandidate?: boolean;
};

export type GroupStandingsPayload = {
  tournamentId: string;
  groups: Record<string, { complete: boolean; rows: StandingRow[] }>;
  thirdPlaceRanking: Array<StandingRow & { group: string }>;
};

export type ChampionOddsEntry = {
  teamId: string;
  teamName: string;
  countryCode: string | null;
  probability: number;
  rank: number;
};

export type ChampionOddsPayload = {
  generatedAt: string;
  simulations: number;
  modelVersion?: string;
  phase?: 'group' | 'knockout' | 'final' | 'final_live' | 'decided';
  finalMatchId?: string;
  top: ChampionOddsEntry[];
  all: ChampionOddsEntry[];
};

export type TopScorerEntry = {
  photoUrl?: string;
  rank: number;
  playerId: string;
  playerName: string;
  teamId: string;
  teamName: string;
  countryCode: string | null;
  goals: number;
};

export type TopScorersPayload = {
  tournamentId: string;
  updatedAt: string;
  scorers: TopScorerEntry[];
};

export type PredictionOutcome = 'home' | 'draw' | 'away';

export type MatchPredictionEvaluation = {
  matchId: string;
  kickoffUtc: string;
  homeName: string;
  awayName: string;
  actualScore: string;
  predictedOutcome: PredictionOutcome;
  actualOutcome: PredictionOutcome;
  favoriteHit: boolean;
  predictedScore: string | null;
  scorelineHit: boolean;
  scorelineTop3Hit: boolean;
  actualScoreProb: number;
  brierScore: number;
  modelVersion: string;
  predictedProbs: { home: number; draw: number; away: number };
};

export type PredictionAccuracyReport = {
  tournamentYear: 2026;
  evaluatedAt: string;
  completedTotal: number;
  completedWithSnapshot: number;
  favoriteHits: number;
  favoriteHitRate: number | null;
  drawPredictions: number;
  drawHits: number;
  scorelineHits: number;
  scorelineHitRate: number | null;
  scorelineTop3Hits: number;
  scorelineTop3HitRate: number | null;
  avgBrier: number | null;
  avgActualScoreProb: number | null;
  modelVersions: Record<string, number>;
  recent: MatchPredictionEvaluation[];
};

export type UpcomingMatchProbability = {
  matchId: string;
  kickoffUtc: string;
  homeName: string;
  awayName: string;
  status: string;
  hasProbability: boolean;
  homeWin?: number;
  draw?: number;
  awayWin?: number;
  modelVersion?: string;
  snapshotAt?: string;
};

export type UpcomingProbabilityVerification = {
  verifiedAt: string;
  upcomingTotal: number;
  withProbability: number;
  missing: number;
  refreshed: number;
  matches: UpcomingMatchProbability[];
};

export type BracketMatchNode = {
  id: string;
  slug: string;
  stage: string | null;
  kickoffUtc: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  homeScore: number;
  awayScore: number;
};

export type BracketPayload = {
  tournamentId: string;
  rounds: { stage: string; matches: BracketMatchNode[] }[];
};

export type NewsArticle = {
  id: string;
  title: string;
  titleVi?: string;
  titleEn?: string;
  source_url: string;
  summary: string;
  summaryVi?: string;
  summaryEn?: string;
  published_at: string;
  reliability_score: number;
  source_name?: string;
  thumbnail_url?: string | null;
  hot_score?: number;
  translated?: boolean;
  impact_level?: 'none' | 'low' | 'medium' | 'high' | null;
  impact_summary_vi?: string | null;
  affected_match_ids?: string[];
};

export type MatchSummary = {
  id: string;
  slug?: string;
  home_team_id: string;
  away_team_id: string;
  home_name?: string;
  away_name?: string;
  home_short?: string | null;
  away_short?: string | null;
  home_country_code?: string | null;
  away_country_code?: string | null;
  status: string;
  home_score: number;
  away_score: number;
  minute?: number;
  kickoff_utc?: string;
  kickoff_tbd?: number;
  stage?: string;
  scoreDetail?: MatchScoreDetail | null;
};

export type TeamSummary = {
  id: string;
  name: string;
  short_name?: string;
  country_code?: string | null;
  fifa_ranking?: number;
  elo_rating?: number;
  coach?: CoachSummary | null;
};

export type PlayerSummary = {
  id: string;
  name: string;
  position?: string;
  club?: string;
};

export type ProbabilityData = {
  formImpact?: import('../../src/models/probability/rosterForm').FormImpact;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  mostLikelyScore?: string;
  scorelineDistribution?: Record<string, number>;
  intervalDistribution?: Record<string, { homeWinProb: number; drawProb: number; awayWinProb: number }>;
  confidence?: number;
  modelVersion?: string;
  updatedAt?: string | null;
  topScorelines?: { score: string; prob: number }[];
  drivers?: string[];
};

export type MatchStatsPayload = {
  matchId: string;
  slug: string;
  status: string;
  minute: number | null;
  homeScore: number;
  awayScore: number;
  updatedAt: string | null;
  dataSource: 'recorded' | 'unavailable' | 'fifa_live';
  home: {
    teamId: string;
    teamName: string;
    possession: number | null;
    shots: number | null;
    shotsOnTarget: number | null;
    xg: number | null;
    passes: number | null;
    passAccuracy: number | null;
  };
  away: {
    teamId: string;
    teamName: string;
    possession: number | null;
    shots: number | null;
    shotsOnTarget: number | null;
    xg: number | null;
    passes: number | null;
    passAccuracy: number | null;
  };
  events: {
    goals: number;
    yellowCards: number;
    redCards: number;
    substitutions: number;
  };
  xgEstimateNote: string;
  dataSourceLabel?: string;
};

export type MatchRecapPayload = {
  matchId: string;
  slug: string;
  summaryVi: string;
  summaryEn: string;
  sourceId: string | null;
  updatedAt: string | null;
  commentary: Array<{
    id: string;
    minute: number | null;
    period: string | null;
    textVi: string;
    textEn: string;
    eventType: string | null;
  }>;
  playerStats: Array<{
    playerId: string;
    playerName: string;
    teamId: string;
    shirtNumber: number | null;
    minutesPlayed: number;
    goals: number;
    assists: number;
    shots: number;
    shotsOnTarget: number;
    xg: number;
    yellowCards: number;
    redCards: number;
  }>;
};

export type CoachSummary = {
  id: string;
  name: string;
  nationality: string | null;
  wcAppearances: number;
  tenureYears: number;
};

export type MatchStaffPayload = {
  matchId: string;
  slug: string;
  homeCoach: {
    coachId: string;
    name: string;
    nationality: string | null;
    wcAppearances: number;
    tenureYears: number;
    tacticalRating: number;
    disciplineIndex: number;
  } | null;
  awayCoach: MatchStaffPayload['homeCoach'];
  officials: Array<{
    role: string;
    name: string;
    nationality: string | null;
    fifaCategory: string | null;
    strictness: number | null;
  }>;
  referee: MatchStaffPayload['officials'][number] | null;
};

export type LineupPlayerRow = {
  shirtNumber: number | null;
  name: string;
  position: string;
  positionGroup?: 'GK' | 'DEF' | 'MID' | 'FWD';
  isStarter?: boolean;
};

export type LineupGrouped = Record<'GK' | 'DEF' | 'MID' | 'FWD', LineupPlayerRow[]>;

export type MatchLineupSide = {
  teamId: string;
  teamName: string;
  formation: string | null;
  players: string[];
  lineupPlayers?: LineupPlayerRow[];
  starters?: LineupPlayerRow[];
  substitutes?: LineupPlayerRow[];
  grouped?: LineupGrouped;
  hasAccurateLineup?: boolean;
  hasLineup?: boolean;
  source: string;
  sourceType?: string | null;
  confidence?: number | null;
};

export type MatchLineupsPayload = {
  matchId: string;
  slug?: string;
  home: MatchLineupSide;
  away: MatchLineupSide;
  records?: unknown[];
};

export type PitchMapPlayer = {
  playerId: string;
  name: string;
  shirtNumber: number | null;
  position: string;
  x: number;
  y: number;
  isOnPitch: boolean;
  isStarter: boolean;
  subMinute: number | null;
  subType: 'in' | 'out' | null;
  rating: number | null;
  movement: { dx: number; dy: number; magnitude: number } | null;
};

export type PitchMapSide = {
  teamId: string;
  teamName: string;
  formation: string | null;
  source: string;
  players: PitchMapPlayer[];
  bench: PitchMapPlayer[];
};

export type PitchMapPayload = {
  matchId: string;
  slug: string;
  status: string;
  minute: number | null;
  home: PitchMapSide;
  away: PitchMapSide;
  events: Array<{
    id: string;
    x: number;
    y: number;
    endX?: number | null;
    endY?: number | null;
    eventType: string;
    teamId: string | null;
    playerId: string | null;
    minute: number | null;
  }>;
  showRatings: boolean;
  updatedAt: string | null;
};

export type MatchPreviewSidePreview = {
  teamId: string;
  teamName: string;
  shortName?: string | null;
  elo: number | null;
  fifaRanking: number | null;
  collectiveStrength: number | null;
  formation: string | null;
  lineupSource: string;
  hasAccurateLineup?: boolean;
  lineupPlayers?: LineupPlayerRow[];
  keyPlayers: string[];
  fullLineup: string[];
  recentForm: string;
  formMatches?: number;
};

export type MatchPreviewAnalysis = {
  matchId: string;
  generatedAt: string;
  matchLabel: LocalizedString;
  stage: string | null;
  groupCode: string | null;
  kickoffUtc: string;
  kickoffTbd?: boolean;
  home: MatchPreviewSidePreview;
  away: MatchPreviewSidePreview;
  summary: LocalizedString;
  sections: {
    context: LocalizedString;
    strength: LocalizedString;
    lineup: LocalizedString;
    form: LocalizedString;
    tactical: LocalizedString;
  };
  insights: LocalizedString[];
  probabilityNote: LocalizedString | null;
  scorelineTop3: { score: string; prob: number }[];
  dataSources: string[];
  dataHash?: string;
};

export type TacticalBriefing = {
  summary: LocalizedString;
  probabilityExplanation: LocalizedString[];
  uncertaintyNotes: LocalizedString[];
  citations: { sourceName: string; title?: string }[];
  tacticalThemes?: {
    title: LocalizedString;
    detail: LocalizedString;
    confidence: number;
  }[];
};

export type TeamSystemSide = {
  teamId: string;
  tacticalIdentity: string;
  primaryFormation: string;
  collectiveStrengthScore: number;
  formationStabilityScore: number;
  pressingScore: number;
  defensiveCompactnessScore: number;
  transitionScore: number;
  setPieceScore: number;
  benchDepthScore: number;
  lineupCohesionScore: number;
  possessionControlScore: number;
  tempoScore: number;
  explanationFactors?: string[];
  confidence?: number;
  modelVersion?: string;
};

export type TeamSystemPayload = {
  matchId: string;
  home: TeamSystemSide | null;
  away: TeamSystemSide | null;
  disclaimer: string;
};

export type ScenarioItem = {
  scenarioType: string;
  probability: number;
  confidence: number;
  explanationFactors: string[];
  modelVersion?: string;
  createdAt?: string;
};

export type ScenariosPayload = {
  matchId: string;
  scenarios: ScenarioItem[];
  disclaimer: string;
};

export type MatchPredictionScenario = {
  id: string;
  matchId: string;
  scenarioType: string;
  scenarioName: string;
  scenarioRank: number;
  isBaseline: boolean;
  initialConditions: Array<{
    condition: string;
    value: string | number | boolean;
    confidence: number;
    source?: string;
  }>;
  triggerConditions: Array<{
    condition: string;
    threshold: string | number;
    currentValue?: string | number;
    status: 'not_triggered' | 'partially_triggered' | 'triggered';
  }>;
  invalidationConditions: Array<{
    condition: string;
    threshold: string | number;
    currentValue?: string | number;
    status: 'valid' | 'at_risk' | 'invalidated';
  }>;
  scenarioProbability: number;
  scenarioConfidence: number;
  homeWinProb: number;
  drawProb: number;
  awayWinProb: number;
  expectedHomeGoals: number;
  expectedAwayGoals: number;
  mostLikelyScore: string;
  scorelineDistribution: Record<string, number>;
  keyDrivers: string[];
  riskFactors: string[];
  modelVersion: string;
  inputHash: string;
  status: string;
  updatedAt: string;
};

export type MatchScenarioSet = {
  matchId: string;
  generatedAt: string;
  updatedAt: string;
  scenarios: MatchPredictionScenario[];
  comparison: {
    primaryScenarioId: string;
    alternativeScenarioId: string;
    probabilityGap: number;
    confidenceGap: number;
    summary: string;
    keyDifferences: string[];
    homeWinDelta: number;
    drawDelta: number;
    awayWinDelta: number;
    xgHomeDelta: number;
    xgAwayDelta: number;
  };
  sourceConfidence: {
    overall: number;
    notes: string[];
  };
};

export type ModelVsMarketData = {
  matchId: string;
  model: { home: number; draw: number; away: number };
  market: { home: number; draw: number; away: number };
  edge: { home: number; draw: number; away: number };
  volatilityScore: number;
  sourceId?: string;
  sourceName?: string;
  sourceReliability?: number;
  retrievedAt?: string | null;
  updatedAt?: string;
  disclaimer: string;
};

export type MarketSignalsPayload = {
  signals: ModelVsMarketData | null;
  oddsSnapshots: unknown[];
  disclaimer: string;
};

export type ProbabilityMovementPayload = {
  matchId: string;
  events: {
    label: string;
    timestamp: string;
    minute?: number;
    homeWinBefore: number;
    homeWinAfter: number;
    drawBefore: number;
    drawAfter: number;
    awayBefore: number;
    awayAfter: number;
    deltaHome: number;
    reasonCode: 'baseline' | 'live' | 'recalc';
  }[];
  modelVersion: string | null;
};

export type HistoricalTournament = {
  id: string;
  year: number;
  name: string;
  host_countries_json?: string | null;
  teams_count?: number | null;
  status?: string | null;
};

export type LeagueCatalogCard = {
  check?: LeagueCheck;
  id: string;
  slug: string;
  name: string;
  nameVi: string;
  shortName: string;
  shortNameVi: string;
  region: 'vietnam' | 'asean' | 'japan' | 'europe' | 'africa' | 'world';
  countryCode: string | null;
  format: string;
  season: string;
  year: number;
  accent: 'cyan' | 'magenta' | 'green' | 'yellow' | 'danger';
  regionLabel: { vi: string; en: string };
  liveCount: number;
  upcomingCount: number;
  completedCount: number;
  href: string;
};

export type LeagueCatalogPayload = {
  featured: LeagueCatalogCard;
  regions: { region: LeagueCatalogCard['region']; label: { vi: string; en: string }; leagues: LeagueCatalogCard[] }[];
  leagues: LeagueCatalogCard[];
};

export type LeagueStandingView = {
  groupCode: string;
  rank: number;
  teamId: string;
  teamName: string;
  shortName: string | null;
  countryCode: string | null;
  crestUrl: string | null;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
};

export type LeagueHubPayload = {
  check?: LeagueCheck;
  league: LeagueCatalogCard;
  regionLabel: { vi: string; en: string };
  standings: Record<string, LeagueStandingView[]>;
  live: ScheduleMatch[];
  upcoming: ScheduleMatch[];
  results: ScheduleMatch[];
  matchProbabilities: Record<string, { homeWin: number; draw: number; awayWin: number; mostLikelyScore?: string }>;
  news: NewsArticle[];
  topScorers: {
    photoUrl?: string | null;
    rank: number;
    playerId: string;
    playerName: string;
    teamId: string | null;
    teamName: string | null;
    goals: number;
  }[];
  teams: { id: string; name: string; shortName: string | null; countryCode: string | null }[];
  feeds?: Partial<Record<'matches' | 'standings' | 'scorers', { source: string; updatedAt: string }>>;
  lastSync: string | null;
};
