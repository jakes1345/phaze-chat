-- Player-to-player power marketplace
CREATE TABLE IF NOT EXISTS market_listings (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  seller_id  INT UNSIGNED NOT NULL,
  power_id   INT UNSIGNED NOT NULL,
  price      INT UNSIGNED NOT NULL,
  status     ENUM('active','sold','cancelled') NOT NULL DEFAULT 'active',
  buyer_id   INT UNSIGNED NULL DEFAULT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sold_at    TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (id),
  INDEX idx_status (status),
  INDEX idx_seller (seller_id),
  INDEX idx_power  (power_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
