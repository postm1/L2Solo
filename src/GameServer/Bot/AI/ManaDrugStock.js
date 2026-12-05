'use strict';

// Owner: the Mana Drug (726) a bot drinks to top its MP up, hot only. The
// drug is a resource top-up, not a survival drink: every bot drinks one
// whenever its mana falls under the use line (USE_MP_RATIO) and no dose runs
// (skill 2003's manaHot is one sixty-second dose, 5 MP a second), in the
// fight (BotAI, after the HP potion's own rules) and seated (RestingState, to
// end the MP wait sooner than sitting does). The town visit keeps the stock:
// ShoppingState's restock buys the missing doses at the grocer's quote from
// the money its queue holds for nothing (a side purchase, ScrollStock's rule
// for a stock with no money-queue row). The cold population does not model it.
const C4ItemSkills = invoke('GameServer/Items/C4ItemSkills');
const EffectStore = invoke('GameServer/Effects/EffectStore');

const MANA_DRUG = Object.freeze({ selfId: 726, name: 'Mana Drug', effect: 'mana_drug', mana: 300 });
const MANA_DRUG_ID = MANA_DRUG.selfId;
// The mana share under which a bot drinks: 80% of the bar. A dose runs a
// minute (60 ticks x 5 MP, C4SkillRules 2003), so the line leaves the fight
// a minute of casting before the sit.
const USE_MP_RATIO = 0.8;
// The doses a bot keeps in its bag: ten (3000 MP, a mass the bag carries).
const STOCK_TARGET = 10;

function actorAmount(actor, selfId) {
    return Math.max(0, Number(actor?.backpack?.fetchItemFromSelfId?.(selfId)?.fetchAmount?.() || 0));
}

// How many of a drug the bot holds: from its inventory (keyed or rows) or its
// actor's bag, as HealingPotionStock.heldAmount reads a potion.
function heldAmount(value, inventory, selfId = MANA_DRUG_ID) {
    if (!inventory) return actorAmount(value, selfId);
    const rows = Array.isArray(inventory) ? inventory : Object.values(inventory || {});
    return Math.max(0, Number(rows.find((item) => Number(item?.selfId) === Number(selfId))?.amount || 0));
}

// Is a dose running? The sixty-second manaHot blocks the next one.
function activeDrug(actor) {
    return EffectStore.list(actor).some((effect) => effect.key === MANA_DRUG.effect);
}

// What the next town visit buys: the doses missing from the stock. The money
// is the side purchase's: only what no funded wish holds (PurchaseFunding's
// side rule, as the cold scroll restock uses it); a broke bot walks without.
function restockPlan(value, options = {}) {
    const targetAmount = Math.max(0, Number(options.targetAmount ?? STOCK_TARGET) || 0);
    const currentAmount = heldAmount(value, options.inventory);
    const amount = Math.max(0, targetAmount - currentAmount);
    return {
        selfId: MANA_DRUG_ID,
        name: MANA_DRUG.name,
        targetAmount,
        currentAmount,
        amount,
        funding: { side: Number.MAX_SAFE_INTEGER }
    };
}

function actorInventory(actor) {
    return (actor?.backpack?.fetchItems?.() || []).map((item) => ({
        selfId: Number(item.fetchSelfId?.() || 0),
        amount: Number(item.fetchAmount?.() || 0),
        objectId: Number(item.fetchId?.() || 0),
        source: item
    }));
}

// The hot act of drinking: the drug from the bag, by the item's own skill
// (2003's reuse). False when the bot cannot drink it now: dead, casting, at
// or above the use line, a dose already running, none in the bag.
function tryUse(session, actor, options = {}) {
    if (!session || !actor) return false;
    if (typeof actor.isDead === 'function' && actor.isDead()) return false;
    if (actor.state?.fetchDead?.()) return false;
    if (actor.state?.fetchCasts?.()) return false;
    const mp = Number(actor.fetchMp?.() || 0);
    const maxMp = Number(actor.fetchMaxMp?.() || 0);
    if (!(maxMp > 0) || mp / maxMp >= USE_MP_RATIO) return false;
    if (activeDrug(actor)) return false;
    const inventory = options.inventory || actorInventory(actor);
    const item = inventory.find((entry) => entry.selfId === MANA_DRUG_ID && entry.amount > 0);
    if (!item?.objectId) return false;
    const itemSkill = C4ItemSkills.resolve(MANA_DRUG_ID);
    const skill = itemSkill && actor.backpack?.buildItemSkill?.(itemSkill);
    if (!skill || actor.canUseSkill?.(skill) === false) return false;
    actor.backpack.useItem(session, item.objectId);
    session.lastCombatDecision = {
        action: 'use_mana_drug',
        reason: options.reason || 'low_mana',
        itemId: MANA_DRUG_ID,
        itemName: MANA_DRUG.name,
        mp,
        maxMp,
        targetId: null,
        at: Date.now()
    };
    return true;
}

module.exports = {
    MANA_DRUG,
    MANA_DRUG_ID,
    STOCK_TARGET,
    USE_MP_RATIO,
    activeDrug,
    actorInventory,
    heldAmount,
    restockPlan,
    tryUse
};
