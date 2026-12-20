-- Retain old match IDs and their dependent history, but retire the demo and
-- partial SportsDB schedule. New events have an espn- or vpf- source prefix.
UPDATE matches SET status = 'archived'
WHERE tournament_id IN ('t-la-liga','t-vleague','t-j1','t-asean-champ','t-caf-cl')
  AND (source_event_id LIKE 'mock-%' OR id LIKE '%-mock-%'
       OR (length(source_event_id) = 7 AND source_event_id NOT GLOB '*[^0-9]*'));
DELETE FROM league_scorers WHERE player_id LIKE '%-mock-p-%';
DELETE FROM players WHERE id LIKE 'player-%-mock-p-%';
DELETE FROM league_table_rows
WHERE tournament_id IN ('t-la-liga','t-vleague','t-j1','t-asean-champ','t-caf-cl')
  AND (team_id LIKE 'team-caf-%' OR tournament_id IN
       (SELECT tournament_id FROM league_table_rows GROUP BY tournament_id HAVING COUNT(*) <= 5));
DELETE FROM source_documents WHERE tournament_id IN ('t-la-liga','t-vleague','t-j1','t-asean-champ','t-caf-cl')
  AND source_url LIKE 'https://example.com/%';

UPDATE tournaments SET season='2026-2027' WHERE id IN ('t-la-liga','t-vleague','t-j1','t-caf-cl');
UPDATE tournaments SET start_date='2026-08-01',end_date='2027-06-30' WHERE id='t-j1';
UPDATE tournaments SET season='2026', status='completed' WHERE id='t-asean-champ';
UPDATE tournaments SET espn_slug=NULL WHERE id='t-vleague';

CREATE TABLE IF NOT EXISTS league_sync_state (
  tournament_id TEXT NOT NULL,
  season TEXT NOT NULL,
  section TEXT NOT NULL,
  source TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(tournament_id, section)
);

-- FIFA Match Centre period 11 was imported as a goal in minute zero.
UPDATE match_events SET event_type='shootout_goal', period='PEN'
WHERE source_id='src-fifa' AND event_type='goal' AND minute=0
  AND match_id IN ('m-w26-r32-02','m-w26-r32-03','m-w26-r32-16','m-w26-r16-08');

-- These 14 own goals are credited to the opposing side and carry no attacking player.
UPDATE match_events SET event_type='own_goal'
WHERE source_id='src-fifa' AND match_id LIKE 'm-w26-%' AND event_type='goal' AND player_id IS NULL
  AND match_id IN (SELECT id FROM matches WHERE tournament_id='t-2026' AND status='completed');

-- FIFA 400021443. Restore missing opening-match goals only for the confirmed
-- fixture, players and score. UAT may not have imported the squads yet.
INSERT OR IGNORE INTO match_events (id, match_id, team_id, player_id, event_type, minute, period, source_id)
SELECT 'ev-fifa-' || m.id || '-' || g.seq, m.id, m.home_team_id, p.id, 'goal', g.minute, g.period, 'src-fifa'
FROM matches m JOIN (
  SELECT 1 AS seq,'p-fifa-429157' AS player,9 AS minute,'1H' AS period
  UNION ALL SELECT 2,'p-fifa-356731',67,'2H'
) g JOIN players p ON p.id=g.player AND p.primary_team_id=m.home_team_id
WHERE m.id='m-w26-ga-1v2' AND m.fifa_match_id='400021443' AND m.home_score=2 AND m.away_score=0
AND NOT EXISTS (SELECT 1 FROM match_events e WHERE e.match_id=m.id AND e.event_type='goal' AND e.minute=g.minute);
