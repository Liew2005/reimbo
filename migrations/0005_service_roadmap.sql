-- Service roadmap: car profile used for schedules and usage prediction.
ALTER TABLE cars ADD COLUMN model_key TEXT;
ALTER TABLE cars ADD COLUMN year INTEGER;
ALTER TABLE cars ADD COLUMN registered TEXT;
ALTER TABLE cars ADD COLUMN monthly_km INTEGER;
ALTER TABLE cars ADD COLUMN heavy_use INTEGER NOT NULL DEFAULT 0;

-- template_key links a reminder to a schedule item; first_km is a longer first interval (e.g. coolant).
ALTER TABLE service_reminders ADD COLUMN template_key TEXT;
ALTER TABLE service_reminders ADD COLUMN first_km INTEGER;
