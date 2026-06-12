-- Add last_daily timestamp for daily reward tracking
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_daily TIMESTAMP NULL DEFAULT NULL;
