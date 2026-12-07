*** Main changes of our local branch ***

- Never change README.md file, only read if you need it

Each completed item below ships as its own separate local commit.

- BUFF_LIMIT - character buff slots (EffectStore), 20 by default, 30 by our change
- RAID_LEVEL_MAX_DIFFERENCE - raid boss curse var, 8 by default, 20 by our change
- admin-full-buff-party - admin panel bypass added: full buff every party member (own class profile) and their servitors with one click
- ADMIN_BUFF_DURATION_MS - admin full buff duration, 20 minutes by default, 1 hour by our change
- autoloot (NpcRewards) - real player NPC drops go straight to inventory through native pickup (works in party too, the ini General.autoloot switch now has an engine consumer)
- bAllLootForLeader - all party loot (items and Adena whole) to the real-player leader; boss_loot_leader_only - raid-boss item drops to the player leader only; both apply to player parties only (never bot-led ones)
- bLootPenaltyLevel - the deep-blue drop penalty level gap (was hardcoded 9) now reads local.ini General.bLootPenaltyLevel (25); missing or bad value falls back to retail 9
- admin-raid-bosses - new admin panel section: raid boss list sorted by level (13 per page, Prev/Next/Last paging, Back to menu in the header), level colored green when live and red when dead, [TP] button per row teleports to the boss spawn, opens on the page nearest the hero level
- expBossRate - raid boss experience multiplier (0.5 = half) for everyone sharing the kill, but only when a real player lands the kill or stands in the party; bot-only parties, ordinary monsters and SP are untouched, missing key means 1
- baseSlotsLimit - inventory base slots (InventoryLimits.capacity) raised from retail 80/100 to 120 for ordinary races and 150 for dwarves (race 4); Expand Inventory (1372) +6 a level up to level 8 unchanged
- bIgnoreWeightLimit - General switch, real players only: their pickups ignore the carrying weight limit (PickupCapacity), so overweight drops are taken and the weight-limit message is never sent; bot bodies, cold rounds and servitors keep the retail weight rule, slots stay checked for everyone, unset keeps the retail rule
- mana-drug (726) - Mana Drug joins the grocer sale lists (the Magic Shop: where Soul Ore and healing potions sell, every town); its effect is now 5 MP per second for 60 seconds, 300 MP per dose (skill 2003 manaHot 4x1.5/5s -> 60x5/1s, buff 20s -> 60s so the dose outlives its ticks); every bot buys a stock of 10 doses on town visits (side purchase at the grocer's quote, only money no funded wish holds) and drinks one whenever mana drops below 80% (in combat after the HP potion's rules, and seated during rest); hot bots only, the cold simulation does not model it yet
- bAllowPureLootChance - General switch, unset keeps the retail flow: with true every item of an ordinary drop group rolls its own chance - the group overall times the item share times dropChanceRate, Deep Blue penalty included - instead of one group roll picking a single winner, so one group can drop several items per kill; hot NPC drops (NpcRewards) and cold bot rounds (BackgroundDropResolver) follow the same switch, the group-gated path stays untouched for false
- monsterSpawnSpeed - General float, how many times faster ordinary monsters come back after death (2 = twice the retail speed, 0.5 = half as fast); unset, malformed or non-positive keeps the datapack respawn; only Monster-kind mobs quicken - super bosses (kind Boss: Queen Ant, Core, Death Knight, Orfen, Antharas and the rest), raid bosses, epic grand bosses and grand-boss encounter minions keep their own windows
- README.md - never touched by our commits; doc notes about our changes live only in this file
