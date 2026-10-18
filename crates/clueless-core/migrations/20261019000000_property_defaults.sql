-- Phase 1B: an optional default value per property (JSON in the property's value
-- shape), applied to tasks created on a board that shows the property.
ALTER TABLE property_defs ADD COLUMN default_json TEXT;
