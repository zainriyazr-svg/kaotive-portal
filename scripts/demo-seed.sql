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
