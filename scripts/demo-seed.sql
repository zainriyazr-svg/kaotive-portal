-- Demo data for the preview deploy only. Demo emails end in @example.com,
-- which (with PREVIEW_CODES=true) show their login code on screen.
INSERT OR IGNORE INTO users (id, email, name, role) VALUES ('u_demo_team', 'team@example.com', 'Demo Team', 'owner');
INSERT OR IGNORE INTO clients (id, name, contact_name, phone, onboarding, stage) VALUES
  ('c_demo_cafe', 'Reef Cafe (demo)', 'Aisha', '+960 700 0000', 'standard', 'onboarding'),
  ('c_demo_shop', 'Island Threads (demo)', 'Hassan', '+960 711 1111', 'light', 'active');
INSERT OR IGNORE INTO onboarding (client_id) VALUES ('c_demo_cafe'), ('c_demo_shop');
INSERT OR IGNORE INTO users (id, email, name, role, client_id) VALUES
  ('u_demo_client', 'client@example.com', 'Aisha (demo client)', 'client', 'c_demo_cafe');
INSERT OR IGNORE INTO social_accounts (id, client_id, platform, handle, url, access) VALUES
  ('s_demo_1', 'c_demo_shop', 'instagram', '@islandthreads', NULL, 'partner');
INSERT OR IGNORE INTO users (id, email, name, role) VALUES
  ('u_demo_partner', 'partner@example.com', 'Demo Partner', 'team'),
  ('u_demo_reviewer', 'reviewer@example.com', 'Demo Reviewer', 'reviewer'),
  ('u_demo_freelancer', 'freelancer@example.com', 'Demo Freelancer', 'freelancer');
INSERT OR IGNORE INTO projects (id, client_id, name, kind, due_on) VALUES
  ('p_demo_cafe', 'c_demo_cafe', 'January retainer', 'retainer', date('now', '+30 days')),
  ('p_demo_shop', 'c_demo_shop', 'Brand refresh', 'project', date('now', '+45 days'));
INSERT OR IGNORE INTO deliverables (id, project_id, title, type, brief, stage, assignee_id, external_name, due_on) VALUES
  ('d_demo_1', 'p_demo_cafe', 'Sunset menu launch post', 'static', 'Announce the new sunset menu. Warm light, one hero dish, price visible.', 'todo', 'u_demo_team', NULL, date('now', '+2 days')),
  ('d_demo_2', 'p_demo_cafe', 'Weekend brunch reel', 'reel', '15 seconds, vertical. Open on the coffee pour.', 'todo', 'u_demo_freelancer', NULL, date('now', '+5 days')),
  ('d_demo_3', 'p_demo_cafe', 'New Year story set', 'story', NULL, 'todo', NULL, NULL, date('now', '+6 days')),
  ('d_demo_4', 'p_demo_shop', 'Logo refinement', 'branding', NULL, 'todo', 'u_demo_partner', NULL, date('now', '+12 days')),
  ('d_demo_5', 'p_demo_shop', 'Hang tag design', 'print', NULL, 'todo', NULL, 'Ibrahim', date('now', '+20 days'));
INSERT OR IGNORE INTO tasks (id, deliverable_id, title, note, assignee_id, external_name, due_on, done_at) VALUES
  ('t_demo_1', 'd_demo_1', 'Write the caption', 'Short and warm. Mention 5pm.', 'u_demo_partner', NULL, date('now'), NULL),
  ('t_demo_2', 'd_demo_1', 'Pick the hero photo', NULL, 'u_demo_team', NULL, date('now', '-1 day'), unixepoch()),
  ('t_demo_3', 'd_demo_1', 'Resize for stories', NULL, NULL, NULL, date('now', '+2 days'), NULL),
  ('t_demo_4', 'd_demo_4', 'Vector clean-up', NULL, 'u_demo_freelancer', NULL, date('now', '+8 days'), NULL),
  ('t_demo_5', NULL, 'Update the studio showreel', NULL, 'u_demo_team', NULL, date('now', '-1 day'), NULL);
INSERT OR IGNORE INTO projects (id, client_id, name, kind, single) VALUES ('p_demo_single', 'c_demo_shop', 'Individual tasks', 'project', 1);
INSERT OR IGNORE INTO deliverables (id, project_id, title, type, stage, assignee_id, due_on) VALUES
  ('d_demo_6', 'p_demo_single', 'Eid closing hours post', 'static', 'todo', 'u_demo_team', date('now', '+3 days'));
