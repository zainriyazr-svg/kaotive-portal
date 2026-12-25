-- Projects that finish themselves, and tasks that stand alone.

-- Every deliverable needs a project for its client. Tasks that stand alone share one hidden holder per client.
ALTER TABLE projects ADD COLUMN single INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX projects_single ON projects(client_id) WHERE single = 1;

-- A project is complete once everything in it is delivered, and opens again when there is more to do.
-- Retainer cycles never complete by themselves, because more work can still come that month.
CREATE TRIGGER deliverables_added AFTER INSERT ON deliverables
WHEN NEW.cancelled_at IS NULL AND NEW.stage != 'delivered'
BEGIN UPDATE projects SET status = 'active' WHERE id = NEW.project_id AND status != 'active'; END;

CREATE TRIGGER deliverables_moved AFTER UPDATE OF stage, cancelled_at, project_id ON deliverables
WHEN NEW.stage IS NOT OLD.stage OR NEW.cancelled_at IS NOT OLD.cancelled_at OR NEW.project_id IS NOT OLD.project_id
BEGIN
  UPDATE projects SET status = CASE
    WHEN EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = projects.id AND d.cancelled_at IS NULL AND d.stage != 'delivered') THEN 'active'
    WHEN kind = 'project' AND single = 0 AND EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = projects.id AND d.cancelled_at IS NULL) THEN 'completed'
    ELSE status END
  WHERE id IN (NEW.project_id, OLD.project_id);
END;

UPDATE projects SET status = 'completed' WHERE kind = 'project'
  AND EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = projects.id AND d.cancelled_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM deliverables d WHERE d.project_id = projects.id AND d.cancelled_at IS NULL AND d.stage != 'delivered');
