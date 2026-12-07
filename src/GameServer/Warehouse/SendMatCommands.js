'use strict';

// Chat commands that move stackable materials out of live inventories into
// storage without opening a warehouse window:
//   .send_pl_mat_private  - the hero's bag to his personal (account) warehouse
//   .send_pl_mat_guild    - the hero's bag to his clan warehouse
//   .send_party_mat_guild - the hero's party bots' bags to their clans' warehouses
// "Materials" is the item catalog's own materials category (the
// KnowledgeBaseService.itemCategory mapping): whole stacks of kind
// Other.Material that stack and deposit. Everything else stays in the bag -
// consumables (potions, mana drugs, scrolls incl. the soul crystals and
// enchant scrolls, soul/spirit shots, arrows), recipes, quest items,
// equipment, pets, regalia, dyes and Adena (currency, the clan treasury's
// stock).

const { canDeposit } = require('./WarehouseItemRules');
const ServerResponse = invoke('GameServer/Network/Response');
const Database = invoke('Database');
const CharacterWriteQueue = invoke('GameServer/Persistence/CharacterWriteQueue');
const ClanWarehouse = invoke('GameServer/Warehouse/ClanWarehouse');
const Limits = require('./PersonalWarehouseLimits');

const MAX_LINES = 100; // transferPlayerWarehouseBatch accepts at most 100 lines
const ADENA = 57;
let resolveSequence = 0;

function reply(session, text) {
    session.dataSendToMe(ServerResponse.speak(session.actor, { kind: 0, text }));
}

// Whole stacks of depositable Other.Material items: the materials these
// commands move (see the file header for what stays behind).
function isMaterial(item) {
    return Number(item.fetchSelfId?.()) !== ADENA
        && item.fetchStackable?.() === true
        && String(item.fetchKind?.() || '') === 'Other.Material'
        && canDeposit(item);
}

function materialsOf(session) {
    const backpack = session.actor?.backpack;
    return backpack ? backpack.fetchItems().filter(isMaterial) : [];
}

function unitsOf(items) {
    return items.reduce((sum, item) => sum + Number(item.fetchAmount?.() || 0), 0);
}

function resolveKey(clanId, characterId) {
    resolveSequence = (resolveSequence + 1) % Number.MAX_SAFE_INTEGER;
    return `send-mat:${clanId}:${characterId}:${Date.now()}:${resolveSequence}`;
}

// Mirror a committed transfer in the live bag (the Cargo.deposit pattern):
// drop emptied stacks, shrink the rest, then rebind and bump the revision.
function applyDeposited(backpack, sourceItemId, inventoryAmount) {
    const item = backpack.fetchItems().find(entry => Number(entry.fetchId?.()) === Number(sourceItemId));
    if (!item) return;
    if (Number(inventoryAmount) <= 0) backpack.items = backpack.items.filter(entry => entry !== item);
    else backpack.updateAmount(item.fetchId(), inventoryAmount);
    backpack.onInventoryChange?.(item.fetchSelfId?.());
}

function rebind(backpack) {
    invoke('GameServer/Item/Item').bindInventory(backpack);
    backpack.inventoryRevision = Number(backpack.inventoryRevision || 0) + 1;
}

// .send_pl_mat_private: the hero's bag to his personal warehouse, 100 lines
// per transaction. A full warehouse stops the run where it stands; stacks
// already committed stay stored, the rest stay in the bag.
async function sendPersonal(session) {
    const actor = session.actor;
    const backpack = actor.backpack;
    let items = materialsOf(session);
    if (!items.length) {
        reply(session, 'There are no stackable materials to send.');
        return;
    }
    const total = items.length;
    const units = unitsOf(items);
    let stacks = 0, sent = 0;
    await CharacterWriteQueue.flushCharacter(actor.fetchId());
    try {
        while (items.length) {
            const lines = items.slice(0, MAX_LINES);
            const results = await Database.transferPlayerWarehouseBatch(actor.fetchId(), session.accountId,
                lines.map(item => ({ id: Number(item.fetchId()), selfId: Number(item.fetchSelfId()),
                    amount: Number(item.fetchAmount()), stackable: true })), 'deposit', () => {
                if (session.actor !== actor) throw Error('session changed');
            });
            for (const result of results) applyDeposited(backpack, result.sourceItemId, result.inventoryAmount);
            rebind(backpack);
            stacks += lines.length;
            sent += unitsOf(lines);
            items = items.slice(lines.length);
        }
    } catch (error) {
        if (error.message !== 'personal warehouse is full') throw error;
    }
    session.dataSendToMe(ServerResponse.itemsList(backpack.fetchItems()));
    if (!sent) reply(session, 'Your personal warehouse is full.');
    else if (sent < units) reply(session, `Your personal warehouse is full: ${stacks} stacks (${sent} items) went in, ${total - stacks} stayed in your inventory.`);
    else reply(session, `Sent ${stacks} stacks (${units} items) to your personal warehouse.`);
}

// .send_pl_mat_guild: the hero's bag to his clan warehouse in one
// transaction; the clan must be at least level 1.
async function sendClan(session) {
    const actor = session.actor;
    const backpack = actor.backpack;
    let clan;
    try { clan = ClanWarehouse.clanFor(session); }
    catch (error) {
        reply(session, error.message || 'A clan warehouse needs a level 1 clan.');
        return;
    }
    const items = materialsOf(session);
    if (!items.length) {
        reply(session, 'There are no stackable materials to send.');
        return;
    }
    const units = unitsOf(items);
    await CharacterWriteQueue.flushCharacter(actor.fetchId());
    const transfers = items.map(item => ({
        item: {
            id: Number(item.fetchId()),
            selfId: Number(item.fetchSelfId()),
            name: item.fetchName?.(),
            kind: item.fetchKind?.(),
            stackable: true,
            petData: item.fetchPetData?.()
        },
        amount: Number(item.fetchAmount()),
        resolveKey: resolveKey(clan.id, actor.fetchId())
    }));
    const results = await Database.transferPlayerInventoryBatchToClanWarehouse({
        clanId: clan.id,
        characterId: actor.fetchId(),
        transfers,
        validate: () => {
            if (session.actor !== actor) throw Error('session changed');
        }
    });
    for (const result of results) applyDeposited(backpack, result.sourceItemId, result.inventoryAmount);
    rebind(backpack);
    session.dataSendToMe(ServerResponse.itemsList(backpack.fetchItems()));
    reply(session, `Sent ${results.length} stacks (${units} items) to your clan warehouse.`);
}

// .send_party_mat_guild: every bot following the hero deposits its whole
// material stacks into its own clan's warehouse, through the hot-member
// supplies path (ClanWarehouseService.depositHot). Bots without a clan are
// skipped; a rejected stack is counted, never fatal for the run.
async function sendParty(session) {
    const members = invoke('GameServer/Bot/AI/PartyCompanionService').membersForLeader(session);
    if (!members.length) {
        reply(session, 'No bots are following you.');
        return;
    }
    const LifeState = invoke('GameServer/Bot/Population/BotLifeState');
    let bots = 0, stacks = 0, units = 0;
    const skipped = [];
    for (const bot of members) {
        const actor = bot?.actor;
        const name = actor?.fetchName?.() || 'bot';
        const clanId = Number(actor?.fetchClanId?.() || 0);
        if (!actor?.backpack || !clanId) {
            skipped.push(`${name}: no clan`);
            continue;
        }
        const items = materialsOf(bot);
        if (!items.length) continue;
        await CharacterWriteQueue.flushCharacter(actor.fetchId());
        let moved = 0, movedUnits = 0;
        for (const item of items) {
            let result;
            try {
                result = await Database.transferInventoryToClanWarehouse({
                    clanId,
                    characterId: actor.fetchId(),
                    item: {
                        id: Number(item.fetchId()),
                        selfId: Number(item.fetchSelfId()),
                        name: item.fetchName?.(),
                        kind: item.fetchKind?.(),
                        stackable: true
                    },
                    amount: Number(item.fetchAmount()),
                    expectedPhase: 'hot',
                    allowParty: true,
                    validateLive: () => bot.actor === actor && !actor.isDead?.()
                        && !actor.state?.fetchHits?.() && !actor.state?.fetchCasts?.()
                        && !bot.activeTrade && !bot.trade && !bot.activeNegotiation
                        && !bot.botTradeReservations?.size && !actor.fetchPrivateStoreType?.()
                        && Number(actor.fetchClanId?.() || 0) === clanId,
                    resolveKey: resolveKey(clanId, actor.fetchId())
                });
            } catch (error) {
                skipped.push(`${name}: ${error?.message || 'transfer failed'}`);
                continue;
            }
            if (!result.ok) {
                skipped.push(`${name}: ${result.code}`);
                continue;
            }
            const remaining = Number(item.fetchAmount()) - Number(result.amount);
            if (remaining > 0) item.setAmount(remaining);
            else actor.backpack.items = actor.backpack.items.filter(entry => entry !== item);
            moved += 1;
            movedUnits += Number(result.amount);
            LifeState.acceptNewerLifecycleRow(result.state);
        }
        if (moved) {
            bots += 1;
            stacks += moved;
            units += movedUnits;
            rebind(actor.backpack);
            bot.dataSendToMe?.(ServerResponse.itemsList(actor.backpack.fetchItems()));
        }
    }
    const skips = describeSkips(skipped);
    if (!stacks) {
        reply(session, skips
            ? `No party materials were sent. ${skips}`
            : 'Your party bots have no stackable materials to send.');
        return;
    }
    reply(session, `Sent ${stacks} stacks (${units} items) from ${bots} party bot${bots === 1 ? '' : 's'} to clan warehouses.`
        + (skips ? ` ${skips}` : ''));
}

function describeSkips(skipped) {
    if (!skipped.length) return '';
    const shown = skipped.slice(0, 3).join('; ');
    return `Skipped ${skipped.length}${skipped.length > 3 ? ` (${shown}; ...)` : ` (${shown})`}.`;
}

// Real players only; a bot session can never reach a warehouse this way.
function dispatch(session, command) {
    if (!Limits.isPlayer(session) || !session?.actor?.backpack) return Promise.resolve();
    const run = command === '.send_pl_mat_private' ? sendPersonal(session)
        : command === '.send_pl_mat_guild' ? sendClan(session)
        : command === '.send_party_mat_guild' ? sendParty(session)
        : Promise.resolve();
    return Promise.resolve(run).catch((error) => {
        utils.infoWarn('SendMat', '%s failed: %s', command, error?.message || String(error));
        reply(session, 'The transfer failed.');
    });
}

module.exports = { dispatch, isMaterial };