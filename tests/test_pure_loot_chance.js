'use strict';
// bAllowPureLootChance (local.ini General): with the switch on, every item of
// an ordinary drop group rolls its own chance instead of one group roll
// picking a single winner. The old group-gated path stays untouched for the
// false/unset case.
const assert = require('node:assert/strict');
require('../src/Global');
const { useRate, useGeneral } = require('./helpers/progressionRate');
const DataCache = invoke('GameServer/DataCache');
const Rates = invoke('GameServer/ProgressionRates');
const NpcRewards = invoke('GameServer/World/Generics/NpcRewards');
const Drops = invoke('GameServer/Bot/Population/BackgroundDropResolver');
const BotLootEtiquette = invoke('GameServer/Bot/AI/BotLootEtiquette');
const PartyCompanionService = invoke('GameServer/Bot/AI/PartyCompanionService');
DataCache.init();

const original = {
    rate: process.env.L2NODE_PROGRESSION_RATE,
    general: {
        bAllowPureLootChance: options.default.General.bAllowPureLootChance,
        dropChanceRate: options.default.General.dropChanceRate,
        adenaRate: options.default.General.adenaRate,
        bLootPenaltyLevel: options.default.General.bLootPenaltyLevel
    },
    npcs: DataCache.npcs,
    rewards: DataCache.npcRewards,
    random: Math.random,
    fetchRewards: DataCache.fetchNpcRewardsFromSelfId,
    fetchItem: DataCache.fetchItemFromSelfId,
    observeDrop: BotLootEtiquette.observeDrop,
    queuePickup: PartyCompanionService.queueRandomGroundPickup
};

try {
    // Pin every key the assertions read: the developer's local.ini must not
    // change this contract underneath (bLootPenaltyLevel back to retail 9).
    useGeneral({ bAllowPureLootChance: undefined, dropChanceRate: 1, adenaRate: 1, bLootPenaltyLevel: 9 });
    useRate('x1');

    // --- the switch itself ---
    assert.equal(Rates.pureLootChanceEnabled(), false, 'unset keeps the group-gated path');
    useGeneral({ bAllowPureLootChance: true });
    assert.equal(Rates.pureLootChanceEnabled(), true, 'boolean true enables pure loot');
    useGeneral({ bAllowPureLootChance: 'true' });
    assert.equal(Rates.pureLootChanceEnabled(), true, 'the ini string form enables it too');
    useGeneral({ bAllowPureLootChance: 'false' });
    assert.equal(Rates.pureLootChanceEnabled(), false, 'false keeps the group-gated path');
    useGeneral({ bAllowPureLootChance: true });

    // --- per-item rolls ---
    const half = { overall: 100, items: [
        { selfId: 1864, name: 'Stem', min: 1, max: 1, chance: 50 },
        { selfId: 1866, name: 'Suede', min: 1, max: 1, chance: 50 }
    ] };
    assert.deepEqual(Rates.rollPureDropGroup(half, 'drop', {}, () => 0.25).map((row) => row.item.selfId), [1864, 1866],
        'pure mode lands both items: each carries its own 50% roll');
    const draws = [0.25, 0, 0.75];
    let draw = 0;
    assert.deepEqual(Rates.rollPureDropGroup(half, 'drop', {}, () => draws[draw++] ?? 0)
        .map((row) => row.item.selfId), [1864],
        'the second item misses on its own roll instead of inheriting the first');

    // dropChanceRate scales each item's chance: 10 x 100% x 5 = 50%.
    useGeneral({ dropChanceRate: 5 });
    const scaled = { overall: 10, items: [{ selfId: 1864, min: 1, max: 1, chance: 100 }] };
    assert.equal(Rates.rollPureDropGroup(scaled, 'drop', {}, () => 0.49).length, 1, '49 of 50 lands');
    assert.equal(Rates.rollPureDropGroup(scaled, 'drop', {}, () => 0.51).length, 0, '51 of 50 misses');
    useGeneral({ dropChanceRate: 0 });
    assert.deepEqual(Rates.rollPureDropGroup(scaled, 'drop', {}, () => 0), [], 'a zero drop rate lands nothing');
    useGeneral({ dropChanceRate: 1 });

    // The chance caps at 100 while the quantity keeps the old overflow rule.
    const full = { overall: 100, items: [{ selfId: 1864, min: 1, max: 1, chance: 100 }] };
    useRate('x10');
    assert.equal(Rates.rollPureDropGroup(full, 'drop', {}, () => 0)[0].amount, 10,
        'x10 turns one 100% roll into ten items, like the old path');
    useRate('x1');

    // Deep Blue scales every item roll: gap 9 costs 9%, so the rate is 0.91/3.
    const blue = { npcLevel: 20, killerLevel: 29 };
    assert.equal(Rates.rollPureDropGroup(full, 'drop', blue, () => 0.30).length, 1, '30 of 30.33 lands');
    assert.equal(Rates.rollPureDropGroup(full, 'drop', blue, () => 0.31).length, 0, '31 of 30.33 misses');
    assert.equal(Rates.rollPureDropGroup(full, 'drop', { npcLevel: 20, killerLevel: 40 }, () => 0).length, 1,
        'a full Deep Blue penalty still retains the minimum chance');

    // The Adena group split mirrors rewardGroupRoll: the Deep Blue penalty
    // divides the drop rate out before the Adena rate applies, while the
    // quantity stays on the base rate.
    useGeneral({ dropChanceRate: 5, adenaRate: 10 });
    const adenaGroup = { overall: 50, items: [{ selfId: 57, name: 'Adena', min: 100, max: 100, chance: 100 }] };
    assert.deepEqual(Rates.rollPureDropGroup(adenaGroup, 'drop', blue, () => 0.30)
        .map((row) => row.amount), [500], '50% x (10 x 0.91/3) / 5 lands 5 repeats of 100');
    assert.equal(Rates.rollPureDropGroup(adenaGroup, 'drop', blue, () => 0.31).length, 0);
    useGeneral({ dropChanceRate: 1, adenaRate: 1 });

    // --- hot path: NpcRewards ---
    let servedRewards = [{ overall: 100, items: [
        { selfId: 1864, name: 'Stem', min: 1, max: 1, chance: 100 },
        { selfId: 1866, name: 'Suede', min: 1, max: 1, chance: 100 }
    ] }];
    DataCache.fetchNpcRewardsFromSelfId = (_selfId, callback) => callback({ rewards: servedRewards });
    DataCache.fetchItemFromSelfId = (selfId, callback) => callback({
        selfId, template: { kind: 'Other.Material', name: `Item ${selfId}` }, etc: { stackable: true }
    });
    BotLootEtiquette.observeDrop = () => {};
    PartyCompanionService.queueRandomGroundPickup = () => null;
    Math.random = () => 0;
    const groundDrops = [];
    const world = {
        spawnItem(_session, selfId, amount, _coords, onSpawn) {
            groundDrops.push({ selfId, amount });
            onSpawn?.({ fetchId: () => 800001 });
        }
    };
    const npc = { fetchSelfId: () => 20001, fetchLevel: () => 20, fetchLocX: () => 100, fetchLocY: () => 200, fetchLocZ: () => -300 };
    const session = { accountId: 'player', actor: { fetchId: () => 1, fetchLevel: () => 20 } };

    NpcRewards.call(world, session, npc);
    assert.deepEqual(groundDrops, [{ selfId: 1864, amount: 1 }, { selfId: 1866, amount: 1 }],
        'pure loot drops both items of one group from a single kill');
    groundDrops.length = 0;
    useGeneral({ bAllowPureLootChance: false });
    NpcRewards.call(world, session, npc);
    assert.equal(groundDrops.length, 1, 'the flag off keeps the group-gated single-winner drop');
    useGeneral({ bAllowPureLootChance: true });

    // --- cold path: bot background rounds ---
    const probeId = 990892;
    DataCache.npcs = [...DataCache.npcs, { selfId: probeId, template: { level: 20, kind: 'Monster', name: 'Pure Loot Probe' } }];
    const shared = { overall: 100, items: [
        { selfId: 57, name: 'Adena', min: 100, max: 100, chance: 100 },
        { selfId: 1864, name: 'Stem', min: 1, max: 1, chance: 100 }
    ] };
    DataCache.npcRewards = [...DataCache.npcRewards, { selfId: probeId, rewards: [shared], spoils: [] }];
    const spot = { id: 'pure-loot-probe', avgLevel: 20, npcEntries: [{ selfId: probeId, count: 1 }] };
    const cold = Drops.rollRewardsForFight({ spot, npcSelfId: probeId, killerLevel: 20, rng: () => 0 });
    assert.equal(cold.adena, 100, 'the cold Adena group lands');
    assert.deepEqual(cold.items.map((row) => [row.selfId, row.amount]), [[1864, 1]],
        'the cold round lands the item beside the Adena instead of gating it');

    // Hot and cold agree on the same group with the switch on.
    servedRewards = [shared];
    groundDrops.length = 0;
    NpcRewards.call(world, session, npc);
    const hotAdena = groundDrops.filter((drop) => Number(drop.selfId) === 57).reduce((sum, drop) => sum + drop.amount, 0);
    const hotItems = groundDrops.filter((drop) => Number(drop.selfId) !== 57).map((drop) => [drop.selfId, drop.amount]);
    assert.equal(hotAdena, cold.adena, 'hot and cold Adena agree');
    assert.deepEqual(hotItems, cold.items.map((row) => [row.selfId, row.amount]), 'hot and cold items agree');

    // The flag off restores the gated cold loop: one winner per group.
    useGeneral({ bAllowPureLootChance: false });
    const gated = Drops.rollRewardsForFight({ spot, npcSelfId: probeId, killerLevel: 20, rng: () => 0 });
    assert.equal(gated.adena, 100);
    assert.deepEqual(gated.items, [], 'the flag off keeps one winner per group: Adena takes the group');

    console.log('PASS pure loot chance: independent item rolls, rates, Deep Blue, hot/cold parity');
} finally {
    DataCache.fetchNpcRewardsFromSelfId = original.fetchRewards;
    DataCache.fetchItemFromSelfId = original.fetchItem;
    BotLootEtiquette.observeDrop = original.observeDrop;
    PartyCompanionService.queueRandomGroundPickup = original.queuePickup;
    DataCache.npcs = original.npcs;
    DataCache.npcRewards = original.rewards;
    Math.random = original.random;
    useGeneral(original.general);
    useRate(original.rate);
}
