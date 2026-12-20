-- Cache the evidence for a completed score separately from leaderboard totals.
CREATE TABLE league_goal_history (
  match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  home_id TEXT NOT NULL, away_id TEXT NOT NULL,
  home_score INTEGER NOT NULL, away_score INTEGER NOT NULL,
  goals TEXT NOT NULL CHECK (json_valid(goals))
);
