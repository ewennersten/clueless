-- Tasks are trashed instead of archived. A task with deleted_at set is in the trash;
-- existing archived tasks become trashed. Boards and properties keep archived_at.
ALTER TABLE tasks RENAME COLUMN archived_at TO deleted_at;
