-- Add banned flag to users table (platform-level ban)
ALTER TABLE users ADD COLUMN IF NOT EXISTS banned TINYINT(1) NOT NULL DEFAULT 0;
