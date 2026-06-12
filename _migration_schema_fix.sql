-- Schema fix: add columns the API expects but earlier migrations failed to add
-- (they used MariaDB-only "ADD COLUMN IF NOT EXISTS" which MySQL 8 rejects).
-- Uses information_schema-conditional ALTERs — safe to re-run.

-- chats.topic
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='chats' AND COLUMN_NAME='topic');
SET @sql = IF(@x=0, 'ALTER TABLE chats ADD COLUMN topic VARCHAR(255) NOT NULL DEFAULT ''''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- chats.icon
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='chats' AND COLUMN_NAME='icon');
SET @sql = IF(@x=0, 'ALTER TABLE chats ADD COLUMN icon VARCHAR(255) NOT NULL DEFAULT ''''', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- chats.users (live user count)
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='chats' AND COLUMN_NAME='users');
SET @sql = IF(@x=0, 'ALTER TABLE chats ADD COLUMN users INT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- chats.featured (was _migration_featured.sql)
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='chats' AND COLUMN_NAME='featured');
SET @sql = IF(@x=0, 'ALTER TABLE chats ADD COLUMN featured TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
UPDATE chats SET featured = 1 WHERE id = 1;

-- store_powers.icon
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='store_powers' AND COLUMN_NAME='icon');
SET @sql = IF(@x=0, 'ALTER TABLE store_powers ADD COLUMN icon VARCHAR(255) NULL DEFAULT NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- users.banned (was _migration_admin.sql)
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='banned');
SET @sql = IF(@x=0, 'ALTER TABLE users ADD COLUMN banned TINYINT(1) NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- users.last_daily (was _migration_daily.sql)
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='last_daily');
SET @sql = IF(@x=0, 'ALTER TABLE users ADD COLUMN last_daily TIMESTAMP NULL DEFAULT NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
