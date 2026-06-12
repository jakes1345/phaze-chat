-- Powers economy migration
-- Safe to re-run: uses IF NOT EXISTS / IGNORE

-- ── Currency on users table ─────────────────────────────────────────────
-- Add phaze column if missing (MySQL 8 compatible — no IF NOT EXISTS on ALTER)
SET @col_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='phaze');
SET @sql = IF(@col_exists=0,
  'ALTER TABLE users ADD COLUMN phaze INT UNSIGNED NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @col2_exists = (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='phaze_days');
SET @sql2 = IF(@col2_exists=0,
  'ALTER TABLE users ADD COLUMN phaze_days INT UNSIGNED NOT NULL DEFAULT 0',
  'SELECT 1');
PREPARE stmt2 FROM @sql2; EXECUTE stmt2; DEALLOCATE PREPARE stmt2;

-- ── Store powers catalog ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS store_powers (
  id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  name          VARCHAR(64)   NOT NULL UNIQUE,
  display_name  VARCHAR(128)  NOT NULL,
  description   TEXT,
  type          ENUM('effect','smiley','hat','badge','namecolor','aura') NOT NULL DEFAULT 'effect',
  price         INT UNSIGNED  NOT NULL DEFAULT 100,
  power_num     INT UNSIGNED  NOT NULL DEFAULT 0,
  effect_data   JSON,
  smiley_codes  JSON,
  asset_path    VARCHAR(255),
  active        TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order    INT           NOT NULL DEFAULT 0,
  created_at    TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_active (active),
  INDEX idx_type   (type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── User power ownership ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_powers (
  id           INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id      INT UNSIGNED  NOT NULL,
  power_id     INT UNSIGNED  NOT NULL,
  purchased_at TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   TIMESTAMP     NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_power (user_id, power_id),
  INDEX idx_user  (user_id),
  INDEX idx_power (power_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── Phaze transaction ledger ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS phaze_tx (
  id         INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id    INT UNSIGNED  NOT NULL,
  delta      INT           NOT NULL,
  reason     VARCHAR(128)  NOT NULL,
  ref_id     INT UNSIGNED  NULL,
  created_at TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ── Seed store_powers ─────────────────────────────────────────────────
INSERT IGNORE INTO store_powers (name, display_name, description, type, price, power_num, effect_data, smiley_codes, sort_order) VALUES
('nameglow','NameGlow','Your username glows in the user list and messages','effect',150,26,'{"effect":"glow","default_color":"#00ff88"}',NULL,10),
('rainbow','Rainbow','Animated rainbow gradient on your username','effect',200,48,'{"effect":"rainbow"}',NULL,20),
('namecolor','NameColor','Set a custom gradient color for your username','effect',100,21,'{"effect":"namecolor"}',NULL,30),
('cycle','Cycle','Your avatar cycles through rainbow colors','effect',120,49,'{"effect":"cycle"}',NULL,40),
('fade','Fade','Your avatar pulses with a fading effect','effect',80,50,'{"effect":"fade"}',NULL,50),
('animate','Animate','Pulsing glow animation on your name','effect',130,64,'{"effect":"animate"}',NULL,60),
('pglow','PawnGlow','Glowing aura around your avatar','effect',175,303,'{"effect":"pglow","default_color":"#7c3aed"}',NULL,70),
('hype','Hype Pack','Fire, lit, and hype smileys','smiley',250,0,NULL,'["fire","lit","hype","lowkey","bussin","no_cap","slay"]',100),
('space','Space Pack','Cosmic space smileys','smiley',200,0,NULL,'["rocket","planet","ufo","alien2","blackhole","comet","star2"]',110),
('rage','Rage Pack','Angry and frustrated reaction smileys','smiley',150,0,NULL,'["raging","facepalm","nogood","triggered","oof","bruh","deadass"]',120),
('vibe','Vibe Pack','Chill and positive vibes smileys','smiley',150,0,NULL,'["vibing","chill","goated","based","valid","frfr","gz"]',130),
('verified','Verified','Gold verified checkmark badge next to your name','badge',500,0,'{"badge":"✓","color":"#f59e0b"}',NULL,200),
('og','OG','Purple OG badge - for original members','badge',1000,0,'{"badge":"OG","color":"#7c3aed"}',NULL,210),
('dev','Dev','Green dev badge - admin only','badge',0,0,'{"badge":"DEV","color":"#10b981"}',NULL,220);
