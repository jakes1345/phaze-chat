-- Add featured flag to chats table
ALTER TABLE chats ADD COLUMN IF NOT EXISTS featured TINYINT(1) NOT NULL DEFAULT 0;

-- Feature room 1 (Lobby) by default if it exists
UPDATE chats SET featured = 1 WHERE id = 1;
