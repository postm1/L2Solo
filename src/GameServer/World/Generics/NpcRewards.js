const DataCache = invoke('GameServer/DataCache');
const SpeckMath = invoke('GameServer/SpeckMath');
const BotLootEtiquette = invoke('GameServer/Bot/AI/BotLootEtiquette');
const PartyCompanionService = invoke('GameServer/Bot/AI/PartyCompanionService');
const ProgressionRates = invoke('GameServer/ProgressionRates');
const GeodataEngine = invoke('GameServer/Geodata/GeodataEngine');
const GrandBossRules = invoke('GameServer/RaidBoss/GrandBossRules');
const Christmas = require('../../Events/Christmas');

function isBotSession(session) {
    return !!(session && (session.constructor.name === 'BotSession' || (session.accountId && session.accountId.startsWith('bot_'))));
}

// local.ini General.autoloot: a real player's NPC drops go straight through
// the native pickup path (party split and leader loot rules included), even
// when the player is in a party. false keeps the plain ground-drop flow.
function isAutoLootEnabled() {
    const flag = options.default?.General?.autoloot;
    return flag === true || flag === 'true';
}

function awardDrop(world, session, npc, selfId, amount) {
    DataCache.fetchItemFromSelfId(selfId, (itemDetails) => {
        const stackable = utils.crushOb(itemDetails).stackable === true;
        const instances = stackable ? 1 : amount;
        const instanceAmount = stackable ? amount : 1;
        for (let index = 0; index < instances; index++) {
            spawnGroundDrop(world, session, npc, selfId, instanceAmount);
        }
        if (!isBotSession(session)) {
            BotLootEtiquette.observeDrop(session, npc, selfId, amount);
        }
    });
}

function spawnGroundDrop(world, session, npc, selfId, amount) {
    const scattered = new SpeckMath.Circle(npc.fetchLocX(), npc.fetchLocY(), 50).createPointWithin().toCoords();
    // The drop lies where a straight walk from the corpse toward the scattered
    // point gets, on that walk's floor (C4: Lisvus L2ItemInstance.ItemDropTask
    // and Mobius Item.dropMe put it at the move check's result). It is never
    // inside a tree or behind a wall, where its collector could not stand.
    // The scatter itself is ours: a 50 circle (C4: a box of 70 each way).
    const landing = GeodataEngine.straightMoveEnd(npc.fetchLocX(), npc.fetchLocY(), npc.fetchLocZ(),
        Math.round(scattered.locX), Math.round(scattered.locY), npc.fetchLocZ());
    const lootOwner = PartyCompanionService.groundLootOwnerKey(session);
    // Provenance for the boss_loot_leader_only rule (local.ini): the same
    // raid-boss check NpcDied uses, stamped onto the drop so the loot
    // resolver sees it even when a companion later collects it from the ground.
    const raidBossLoot = npc.fetchIsRaidBoss?.() === true || GrandBossRules.isGrandBoss(npc);
    world.spawnItem(session, selfId, amount, {
        locX: landing.locX, locY: landing.locY, locZ: landing.locZ,
        // Ground items have no native owner metadata in this runtime. Keep a
        // lightweight provenance marker so an idle party never treats another
        // group's nearby drop as its own recovery work.
        partyLootLeaderId: PartyCompanionService.groundLootOwnerId(session),
        ...(raidBossLoot ? { raidBossLoot: true } : {}),
        ...(typeof lootOwner === 'string' ? { partyLootGroupKey: lootOwner } : {})
    }, (item) => {
        if (isAutoLootEnabled() && !isBotSession(session) && session?.actor && typeof world.pickupItem === 'function') {
            try {
                if (world.pickupItem(session, session.actor, item) === true) {
                    return;
                }
            } catch (error) {
                utils.infoWarn('GameServer', 'Auto loot: %s', error.message);
            }
        }
        PartyCompanionService.queueRandomGroundPickup(session, item);
    });
}

// bAllowPureLootChance (local.ini General): every item of every group rolls
// its own chance through ProgressionRates.rollPureDropGroup, so one group can
// drop several items from a single kill. The group-gated loop in npcRewards
// stays untouched for the flag's false/unset case.
function pureNpcRewards(world, session, npc, rewards, rewardContext) {
    rewards.forEach((reward) => {
        for (const { item, amount } of ProgressionRates.rollPureDropGroup(reward, 'drop', rewardContext)) {
            awardDrop(world, session, npc, item.selfId, amount);
        }
    });
}

function npcRewards(session, npc) {
    if (session?.actor && session.persistenceMode !== 'ephemeral') {
        for (const selfId of Christmas.rollDrops(npc, session.actor.fetchLevel?.())) awardDrop(this, session, npc, selfId, 1);
    }
    DataCache.fetchNpcRewardsFromSelfId(npc.fetchSelfId(), (result) => {
        const rewards = result.rewards ?? [];
        const dropState = npc.model ?? npc;
        const rewardContext = invoke('GameServer/RaidBoss/GrandBossRuntime').dropContext(npc, session?.actor) || {
            npcLevel: npc.fetchLevel?.() ?? npc.model?.level,
            killerLevel: dropState.dropLastAttackerLevel ?? session?.actor?.fetchLevel?.(),
            attackerLevels: dropState.dropAttackerLevels ?? []
        };

        if (ProgressionRates.pureLootChanceEnabled()) {
            pureNpcRewards(this, session, npc, rewards, rewardContext);
            return;
        }

        rewards.forEach((reward) => {
            const groupRoll = ProgressionRates.rewardGroupRoll(reward, 'drop', rewardContext);
            if (groupRoll.hit) {
                const item = ProgressionRates.selectDropItem(reward, groupRoll.itemRate);
                if (!item) return;
                const amount = ProgressionRates.rollDropAmount(reward, item, groupRoll.itemRate);
                awardDrop(this, session, npc, item.selfId, amount);
            }
        });
    });
}

module.exports = npcRewards;
