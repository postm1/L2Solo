const assert = require('assert');

require('../src/Global');

const DataCache = invoke('GameServer/DataCache');
const C4ItemSkills = invoke('GameServer/Items/C4ItemSkills');
const C4SkillRules = invoke('GameServer/Skills/C4SkillRules');
const ManaDrugStock = invoke('GameServer/Bot/AI/ManaDrugStock');
const NpcShopBuyLists = invoke('GameServer/World/Generics/NpcShopBuyLists');

DataCache.init();

// The item's own skill: 726 casts 2003 and the drug is consumed by the cast.
const itemSkill = C4ItemSkills.resolve(ManaDrugStock.MANA_DRUG_ID);
assert(itemSkill && itemSkill.skillId === 2003 && itemSkill.consume === true,
    'the Mana Drug must cast skill 2003 and be consumed');

// One dose: 60 one-second ticks of 5 MP — 300 MP over the minute-long buff.
const semantic = C4SkillRules.resolve({ selfId: 2003, name: 'Mana drug' });
assert.strictEqual(semantic.skillType, C4SkillRules.MANA_HOT, 'the Mana Drug casts a mana HoT');
assert.deepStrictEqual(semantic.manaHot, { count: 60, intervalMs: 1000, heal: 5 },
    'the dose must run 5 MP a second for 60 seconds');
assert.strictEqual(semantic.manaHot.count * semantic.manaHot.heal, 300,
    'a dose must carry 300 MP in total');
assert.strictEqual(semantic.manaHot.count * semantic.manaHot.intervalMs, 60000,
    'a dose must run for a minute');

// The grocers (the Magic Shop: Soul Ore and the healing potions) sell it.
const grocers = [
    [7063, 'the Gludio grocer'],
    [7004, 'the Talking Island grocer'],
    [7519, 'the Dwarven Village grocer'],
    [7081, 'the Giran grocer'],
    [7834, 'Cema\'s grocer'],
    [7839, 'the Aden grocer']
];
for (const [npcSelfId, label] of grocers) {
    const rows = NpcShopBuyLists.fetchForNpc(npcSelfId);
    const row = rows.find(entry => Number(entry.selfId) === ManaDrugStock.MANA_DRUG_ID);
    assert(row && row.price > 0, `${label} must sell the Mana Drug at a price`);
}
const grocery = NpcShopBuyLists.fetchFallback('grocer');
assert(grocery.some(entry => Number(entry.selfId) === ManaDrugStock.MANA_DRUG_ID),
    'the grocer fallback list must carry the Mana Drug');

// The hot act of drinking.
function item(selfId, amount, objectId) {
    return { fetchSelfId: () => selfId, fetchAmount: () => amount, fetchId: () => objectId };
}
const used = [];
const session = { lastCombatDecision: null };
function actorWith({ mp = 50, maxMp = 100, drugs = [[726, 3]], casts = false, dead = false, canUse = true } = {}) {
    return {
        effects: {},
        fetchMp: () => mp,
        fetchMaxMp: () => maxMp,
        state: { fetchDead: () => dead, fetchCasts: () => casts },
        canUseSkill: () => canUse,
        backpack: {
            fetchItems: () => drugs.map(([selfId, amount]) => item(selfId, amount, selfId + 900000)),
            buildItemSkill: () => ({ fetchSelfId: () => 2003 }),
            useItem: (_session, objectId) => used.push(objectId)
        }
    };
}
function expectUse(actor, expected, label) {
    const before = used.length;
    assert.strictEqual(ManaDrugStock.tryUse(session, actor), expected, label);
    assert.strictEqual(used.length, before + (expected ? 1 : 0), `${label}: the bag debits only on a drink`);
}

const drinker = actorWith();
expectUse(drinker, true, 'a bot below the mana line with a drug in its bag drinks');
assert.strictEqual(session.lastCombatDecision.action, 'use_mana_drug',
    'the drink is recorded as the bot\'s decision');
assert.strictEqual(session.lastCombatDecision.itemId, 726,
    'the decision names the Mana Drug');

drinker.effects.mana_drug = { key: 'mana_drug', id: 2003, type: 'buff', expiresAt: Date.now() + 60000 };
expectUse(drinker, false, 'a running dose blocks the next one');
delete drinker.effects.mana_drug;

expectUse(actorWith({ mp: 80, maxMp: 100 }), false, 'mana at the 80% line is not below it');
expectUse(actorWith({ mp: 79, maxMp: 100 }), true, 'mana one point below the line drinks');
expectUse(actorWith({ drugs: [] }), false, 'an empty bag cannot drink');
expectUse(actorWith({ casts: true }), false, 'a casting bot does not drink');
expectUse(actorWith({ dead: true }), false, 'a dead bot does not drink');
expectUse(actorWith({ maxMp: 0 }), false, 'a bot without a mana bar does not drink');
expectUse(actorWith({ canUse: false }), false, 'a bot whose skill is not ready does not drink');

// The town visit's stock: the missing doses, bought from the side money.
const emptyBag = { backpack: { fetchItemFromSelfId: () => null } };
const plan = ManaDrugStock.restockPlan(emptyBag);
assert.strictEqual(plan.selfId, 726);
assert.strictEqual(plan.targetAmount, ManaDrugStock.STOCK_TARGET);
assert.strictEqual(plan.currentAmount, 0);
assert.strictEqual(plan.amount, ManaDrugStock.STOCK_TARGET, 'an empty bag restocks the whole stock');
assert.deepStrictEqual(plan.funding, { side: Number.MAX_SAFE_INTEGER },
    'the stock is bought from the money no funded wish holds');

const stocked = { backpack: { fetchItemFromSelfId: id => (id === 726 ? { fetchAmount: () => 4 } : null) } };
assert.strictEqual(ManaDrugStock.restockPlan(stocked).amount, ManaDrugStock.STOCK_TARGET - 4,
    'a partly stocked bag buys only the missing doses');
const full = { backpack: { fetchItemFromSelfId: id => (id === 726 ? { fetchAmount: () => 99 } : null) } };
assert.strictEqual(ManaDrugStock.restockPlan(full).amount, 0, 'a full stock buys nothing');

// The keyed and rowed inventory reads (a cold state's bag, a hot actor's rows).
assert.strictEqual(ManaDrugStock.restockPlan({}, { inventory: { '726': { selfId: 726, amount: 3 } } }).amount,
    ManaDrugStock.STOCK_TARGET - 3, 'a keyed inventory reads the held doses');
assert.strictEqual(ManaDrugStock.restockPlan({}, { inventory: [{ selfId: 726, amount: 10 }] }).amount, 0,
    'a rowed inventory reads the held doses');
assert.strictEqual(ManaDrugStock.heldAmount({}, [{ selfId: 726, amount: 5 }]), 5);

console.log('Mana drug tests passed');
