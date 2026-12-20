-- Synthetic years follow 0039. Actual seasons are in the season column.
INSERT INTO tournaments (id, year, name, slug, region, competition_type, season, espn_slug, country_code, teams_count, status)
VALUES
  ('t-epl', 26106, 'Premier League', 'premier-league', 'europe', 'domestic_league', '2026-2027', 'eng.1', 'GB', 20, 'live'),
  ('t-bundesliga', 26107, 'Bundesliga', 'bundesliga', 'europe', 'domestic_league', '2026-2027', 'ger.1', 'DE', 18, 'live'),
  ('t-serie-a', 26108, 'Serie A', 'serie-a', 'europe', 'domestic_league', '2026-2027', 'ita.1', 'IT', 20, 'live'),
  ('t-ligue-1', 26109, 'Ligue 1', 'ligue-1', 'europe', 'domestic_league', '2026-2027', 'fra.1', 'FR', 18, 'live'),
  ('t-ucl', 26110, 'UEFA Champions League', 'champions-league', 'europe', 'continental_cup', '2026-2027', 'uefa.champions', null, 36, 'live');

ALTER TABLE league_scorers ADD COLUMN photo_url TEXT;
CREATE TABLE league_checks (
  tournament_id TEXT NOT NULL REFERENCES tournaments(id),
  season TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  report TEXT NOT NULL CHECK(json_valid(report)),
  PRIMARY KEY(tournament_id, season)
);

-- Providers may use placeholder timestamps for future rounds.
ALTER TABLE matches ADD COLUMN kickoff_tbd INTEGER NOT NULL DEFAULT 0 CHECK(kickoff_tbd IN (0,1));
