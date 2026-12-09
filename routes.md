# routes.md — navigation map

Paths to the main files and systems of this L2Solo branch, so future lookups start
here instead of a full-tree search. Relative to the repo root.

## Run & configure

| What | Where |
|---|---|
| npm scripts (`start`, `NodeL2`, `test`, `check`, `geodata`, `wipe:bots`) | `package.json` |
| Server entry | `scripts/start.js`, `scripts/run-server.js` |
| Local config (`General.*` switches read by the engine) | `config/local.ini` (example: `config/local.example.ini`, defaults: `config/default.ini`) |
| Desktop launcher app | `launcher/` (main/renderer/docs inside) |
| Tests | `tests/e2e`, `tests/fixtures`, `tests/helpers`, runner `scripts/run-tests.js` |
| DB schema | `database/sql/sqlite.sql`, `history.sql`, `market-store-history.sql`, `market-store-outbox.sql` |

## Top-level src

| What | Where |
|---|---|
| Server bootstrap / main loop | `src/Server.js`, `src/NodeL2.js` |
| All persistence | `src/Database.js` (+ `DatabaseItemInstances.js`, `DatabasePlayerWarehouse.js`, `DatabaseCheckpoint*.js`, `DatabaseRestore.js`, `DatabaseStatements.js`) |
| Failures / globals | `src/FailureLog.js`, `src/Global.js` |
| Economy journals & market overviews | `src/EconomyJournal.js`, `src/MarketEconomyOverview.js`, `src/MarketTradeOverview*.js` |
| History subsystem | `src/HistoryDatabase.js`, `src/HistoryStore.js`, `src/HistoryWorker.js` |
| Login server | `src/AuthenticationServer/` |
| Packet definitions | `src/Packet/` |
| Performance tooling | `src/Perf/` |
| Web observer / admin UI backend | `src/WorldObserver/` |

## GameServer subsystems (`src/GameServer/`)

| Folder | What lives there |
|---|---|
| `DataCache.js` | Loads every datapack below into memory (items, npcs, skills, spawns...) — start here when data looks wrong |
| `World/` | World systems: `World.js`, `TownRespawn.js`, `DayNightSpawnManager.js`, `WorldAreaCatalog.js`, `Generics/SpawnNpcs.js`, `Generics/NpcShopBuyLists.js`; town specials: `GiranMammon.js`, `GiranArena.js`, `GiranCrystallizationStation.js`, `C4GatekeeperTeleports.js`, `C4LateTownGatekeepers.js` |
| `Npc/` | NPC runtime: `NpcSkills.js`, `SocialAggro.js` |
| `Items/` | Item rules & services: `C4RecipeItems.js` (recipes.csv parser), `C4EnchantRules.js`, `C4WeaponSA.js`, `C4Unseal.js`, `CrystallizationStationService.js`, `MammonUnsealService.js`, `WeaponSAService.js`, `ItemAcquisitionCatalog.js`, `LuxuryShopService.js`, `NpcSellRules.js`, `SoulCrystalProgression.js` |
| `Item/` | Item model: `Item.js`, `ItemTemplateIndex.js` (catalog lookups) |
| `Inventory/` | Bag/stack rules: `ShotStock.js`, capacity rules |
| `Crafting/` | Crafting engine: `RecipeCrafting.js` (player self-craft), `ManufactureShop.js` (private manufacture shops / public craft stations), `CraftMaterials.js`, `StationRecipe.js`, `CommonCraftSkills.js` |
| `Bot/` | Bot population & economy — see the table below |
| `Skills/` | `C4SkillRules.js` (skill table expansion) |
| `Quest/` | Quests: `quests/` (`Q*.js` per quest) + registry |
| `Clan/`, `ClanHall/` | Clan logic, clan halls, clan warehouses |
| `Siege/` | Castle siege runtime |
| `RaidBoss/` | Raid/grand boss rules (`GrandBossRules.js`) |
| `Geodata/` | `GeodataEngine.js`, collision, `VirtualObstacles/` (per-town) |
| `Network/` | Client responses: `Response.js`, `Opcodes.js`, `Shared.js`, `DoorPackets.js`, `MerchantPurchaseItems.js` |
| `Persistence/` | Write queues (`CharacterWriteQueue.js`) |
| `Combat/`, `Effects/`, `Pets/`, `Manor/`, `Warehouse/`, `Progression/` (`ProgressionCap.js`), `Social/`, `AfkTrade/`, `PlayerAutopilot/`, `Recommendations/`, `Henna/`, `Knowledge/`, `Model/`, `Actor/` | Supporting systems |

## Bot subsystem (`src/GameServer/Bot/`)

| Folder | What lives there |
|---|---|
| `Population/` | Seeding & lifecycle: `GeneratedColdSeeder.js` (creates population + `ensureCraftServices()` = the `bot_craft_NN` Giran craft stations), `BotLifeState.js`, `PopulationConfig.js`, `PopulationSeedPlanner.js`, `Cold*` (cold simulation), `Party*`/`ColdParty*` (bot parties), `BotNameGenerator.js` |
| `Economy/` | Markets & crafting economy: `CraftShopService.js` (Giran station catalogue `STATION_LAYOUT`, prices), `CraftEligibility.js`, `CraftWorkshopService.js`, `ShopPlaces.js` (town plazas incl. Giran), `MarketPricing.js`, `StaticMerchantPricing.js`, `BotMerchantStoreService.js`, `Cold*/Hot*` services |
| `AI/` | Bot decisions: `BotBrain.js`, `BotMammonUnseal.js`, `GearAcquisitionPlanner.js`, `PersonalGearProgression.js`, service identity rules |
| `Travel/` | Routes & town navigation: `TravelRoutes.js`, `TownWays.js` |
| `Goals/` | Goal system |

### Crafting quick route (how a craft station works)

1. Station catalogue (grade/category/title/recipes): `src/GameServer/Bot/Economy/CraftShopService.js` → `STATION_LAYOUT`
2. Station accounts (`bot_craft_01..35`) & seeding: `src/GameServer/Bot/Population/GeneratedColdSeeder.js` → `ensureCraftServices()`
3. Stall positions on the Giran plaza: `CraftShopService.js` (`perimeterStalls`, `ShopPlaces.PLAZAS.Giran`)
4. Craft shop packet handling (private store type MANUFACTURE=5): `src/GameServer/Crafting/ManufactureShop.js`
5. Recipe table: `data/Recipes/recipes.csv`, parsed by `src/GameServer/Items/C4RecipeItems.js`
6. Eligibility (craft level vs recipe level): `src/GameServer/Bot/Economy/CraftEligibility.js`

## Datapack (`data/`)

| Folder | What lives there |
|---|---|
| `Npcs/npcs.json` | NPC/monster templates (~2226 entries, `template.kind`: Monster/Citizen/Merchant/...) |
| `Npcs/Spawns/` | Spawn groups: `spawns.json` + `c4_*` zone files |
| `Npcs/Rewards/` | Mob loot tables: `rewards.json` + `c4_*` (rewards/spoils per mob) |
| `Npcs/` (zone files) | Per-zone NPC sets: `c4_<zone>.json`, `c4_*_shops.json`, `summons.json`, `ai.json`, `aggro-ranges.json`, `wander-exclusions.json` |
| `Items/` | Item catalogues: `Armors/`, `Weapons/`, `Others/others.json` + `c4_*`; `weapon_sa.json`, `c4_unseal.json`, `soul_crystals.json`, `dimensional_diamond_exchanges.json` |
| `Recipes/recipes.csv` | Native craft recipes (columns: type;name;recipeId;scrollId;level;materials;productId;count;npcFee;mp;success) |
| `Skills/` | `Active/active`, `Passive/passive`, `Switch/switch` |
| `Templates/` | Base templates incl. `Templates/Items/items` (newbie items) |
| `World/` | `c4_town_zones.json`, `c4_castle_services.json`, `c4_castle_sieges.json`, siege roads/routes |
| `Bots/` | Bot world data: `town-ways.json`, `hunt/spots.json`, `hunt/sources.json`, `spot-table.json`, `spot-reward-npcs.json` |
| `RaidBoss/`, `Pets/`, `KnowledgeBase/`, `Henna/`, `Html/`, `Admin/`, `ClanHalls/`, `ExtractableItems/`, `crests/`, `Geodata/` | Supporting datapacks |

## Generators & checks (`scripts/`)

| What | Where |
|---|---|
| Datapack generators | `scripts/generate-c4-*.js` (zones, spawns, loot), `generate-c4-*-quests`, `generate-town-ways.js`, `generate-spot-*.js`, `generate-knowledge-base.js`, `generate-clan-halls.js` |
| Syntax/table checks | `scripts/check-syntax.js`, `scripts/check-tables.js` |
| Geodata | `scripts/ensure-geodata.js`, `scripts/geodata-release.json` |
| Wipe / lab tools | `scripts/wipe-bots.js`, `scripts/siege-lab.js`, `scripts/trace.js`, `scripts/perf.js` |

## Conventions

- `my_changes.md` — the log of local-branch changes; every completed item ships as its own commit. **README.md is never edited** (read-only).
- Docs about local changes live only in `my_changes.md`; this file (`routes.md`) is the lookup map.
