-- Assign real power_num values to badge powers so PhazePowers.hasPower() works
-- Safe to re-run

UPDATE store_powers SET power_num=500 WHERE name='verified' AND power_num=0;
UPDATE store_powers SET power_num=501 WHERE name='og'       AND power_num=0;
UPDATE store_powers SET power_num=502 WHERE name='dev'      AND power_num=0;

-- Smiley packs don't need a power_num (unlocks are checked by name, not bitmask)
-- but give them unique slots so hasPower() can still gate them
UPDATE store_powers SET power_num=510 WHERE name='hype'  AND power_num=0;
UPDATE store_powers SET power_num=511 WHERE name='space' AND power_num=0;
UPDATE store_powers SET power_num=512 WHERE name='rage'  AND power_num=0;
UPDATE store_powers SET power_num=513 WHERE name='vibe'  AND power_num=0;
