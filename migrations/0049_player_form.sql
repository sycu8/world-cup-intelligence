-- Public scorer IDs can come from a different provider than the match roster.
ALTER TABLE league_scorers ADD COLUMN appearance_id TEXT;
CREATE INDEX IF NOT EXISTS league_scorer_form ON league_scorers(appearance_id);
CREATE INDEX IF NOT EXISTS league_scorer_player ON league_scorers(player_id);

CREATE TABLE IF NOT EXISTS league_game_reports (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  season TEXT NOT NULL, home_score INTEGER, away_score INTEGER, source_url TEXT,
  fetched_at TEXT, retry_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS league_appearances (
  match_id TEXT NOT NULL REFERENCES league_game_reports(match_id) ON DELETE CASCADE,
  player_id TEXT NOT NULL REFERENCES players(id), team_id TEXT NOT NULL,
  position TEXT, starter INTEGER NOT NULL, minutes INTEGER, goals INTEGER,
  assists INTEGER, yellow INTEGER, red INTEGER, clean_sheet INTEGER,
  PRIMARY KEY(match_id,player_id)
);
CREATE INDEX IF NOT EXISTS appearance_player_games ON league_appearances(player_id, match_id);
CREATE INDEX IF NOT EXISTS tournament_game_status ON matches(tournament_id,status,kickoff_utc);
