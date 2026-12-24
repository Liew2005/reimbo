-- Receipt scanning: what the AI read is cached per receipt, so nothing is read (or counted) twice.
ALTER TABLE receipts ADD COLUMN scan TEXT;
-- NULL = not reviewed yet, 'logged' = added to the service log, 'skipped' = dismissed by the user.
ALTER TABLE expenses ADD COLUMN service_state TEXT;
