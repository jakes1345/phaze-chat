-- 50/50 betting game (ported from zatsite 5050.php)
-- status: 0 = removed, 1 = open, 2 = taken/resolved
CREATE TABLE IF NOT EXISTS bets (
  id        INT UNSIGNED NOT NULL AUTO_INCREMENT,
  betby     INT UNSIGNED NOT NULL,
  amount    INT UNSIGNED NOT NULL,
  status    TINYINT      NOT NULL DEFAULT 1,
  takenby   INT UNSIGNED NULL DEFAULT NULL,
  winner    INT UNSIGNED NULL DEFAULT NULL,
  created_at TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TIMESTAMP  NULL DEFAULT NULL,
  PRIMARY KEY (id),
  INDEX idx_status (status),
  INDEX idx_betby (betby),
  INDEX idx_takenby (takenby)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
