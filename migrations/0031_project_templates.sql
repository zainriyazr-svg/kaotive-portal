-- The usual tasks for each kind of project, so starting one takes a few taps.
-- A project copies its tasks from here once. Editing a template never changes existing projects.
CREATE TABLE project_templates (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'project' CHECK (kind IN ('project','retainer')),
  tasks       TEXT NOT NULL,     -- JSON, in order: [{ "title": "...", "type": "web" }]
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO project_templates (id, name, kind, tasks) VALUES
  ('pt_website', 'Website', 'project', '[{"title":"Pages and copy","type":"web"},{"title":"Homepage design","type":"web"},{"title":"Images","type":"photo"},{"title":"Video","type":"reel"},{"title":"Framer setup","type":"web"},{"title":"Final checks and launch","type":"web"}]'),
  ('pt_branding', 'Branding', 'project', '[{"title":"Logo","type":"branding"},{"title":"Colours and fonts","type":"branding"},{"title":"Brand guidelines","type":"branding"},{"title":"Business card","type":"print"},{"title":"Social media profile set","type":"static"}]'),
  ('pt_campaign', 'Campaign', 'project', '[{"title":"Idea and copy","type":"other"},{"title":"Main visual","type":"static"},{"title":"Social posts","type":"carousel"},{"title":"Story set","type":"story"},{"title":"Video","type":"reel"}]'),
  ('pt_social', 'Social media month', 'retainer', '[{"title":"Content plan","type":"other"},{"title":"Static posts","type":"static"},{"title":"Carousel","type":"carousel"},{"title":"Reel","type":"reel"},{"title":"Story set","type":"story"}]');
