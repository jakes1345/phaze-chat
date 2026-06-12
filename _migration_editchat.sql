-- Per-room ban table
CREATE TABLE IF NOT EXISTS room_bans (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    room_id     INT NOT NULL,
    uid         BIGINT NOT NULL,
    banned_by   BIGINT NOT NULL,
    reason      VARCHAR(500) DEFAULT '',
    expires_at  DATETIME DEFAULT NULL,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_room_uid (room_id, uid),
    INDEX idx_expires (expires_at)
);

-- Room stats table
CREATE TABLE IF NOT EXISTS room_stats (
    id              BIGINT AUTO_INCREMENT PRIMARY KEY,
    room_id         INT NOT NULL,
    stat_date       DATE NOT NULL,
    messages        INT DEFAULT 0,
    peak_users      INT DEFAULT 0,
    unique_visitors INT DEFAULT 0,
    UNIQUE KEY uq_room_date (room_id, stat_date)
);

-- Set owner_uid for existing rooms to the first user (if not already set)
UPDATE chats SET owner_uid = 1 WHERE owner_uid = 0;
