-- Room promotion (ported from zatsite promote.php): pay to boost a room
SET @x = (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='chats' AND COLUMN_NAME='promoted_until');
SET @sql = IF(@x=0, 'ALTER TABLE chats ADD COLUMN promoted_until TIMESTAMP NULL DEFAULT NULL', 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
