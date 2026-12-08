'use strict';
const assert = require('assert');
require('./helpers/databaseIsolation');
require('../src/Global');

const Database = invoke('Database');
const ServerResponse = invoke('GameServer/Network/Response');
const CharacterWriteQueue = invoke('GameServer/Persistence/CharacterWriteQueue');
const ClanWarehouse = invoke('GameServer/Warehouse/ClanWarehouse');
const SendMat = invoke('GameServer/Warehouse/SendMatCommands');
const Item = invoke('GameServer/Item/Item');
const Speak = invoke('GameServer/Network/Request/Speak');

// --- fixtures -------------------------------------------------------------

function material(id, selfId, amount, extra = {}) {
    return new Item(id, {
        selfId, name: `Mat ${selfId}`, kind: 'Other.Material', stackable: true,
        class1: 4, class2: 0, mass: 1, price: 10, amount,
        equipped: false, slot: 0, ...extra
    });
}

function fakeBackpack(items) {
    return {
        items,
        fetchItems() { return this.items; },
        fetchItem(id, callback) {
            const item = this.items.find(entry => Number(entry.fetchId()) === Number(id));
            if (item) callback(item);
        },
        updateAmount(id, amount) {
            const item = this.items.find(entry => Number(entry.fetchId()) === Number(id));
            if (item) item.setAmount(amount);
        },
        onInventoryChange() {}
    };
}

function fakeActor(id, clanId, items) {
    return {
        fetchId: () => id,
        fetchName: () => `Actor${id}`,
        fetchClanId: () => clanId,
        backpack: fakeBackpack(items)
    };
}

function fakeSession(accountId, actorId, clanId, items) {
    const sent = [];
    const session = {
        accountId,
        actor: fakeActor(actorId, clanId, items),
        dataSendToMe(packet) { sent.push(packet); },
        dataSendToMeAndOthers(packet) { sent.push(packet); }
    };
    return { session, sent };
}

function botSession(id, clanId, items) {
    const sent = [];
    return {
        sent,
        dataSendToMe(packet) { sent.push(packet); },
        actor: fakeActor(id, clanId, items)
    };
}

const replies = sent => sent.filter(entry => entry?.speak !== undefined).map(entry => entry.speak);
const itemLists = sent => sent.filter(entry => Array.isArray(entry?.itemsList)).map(entry => entry.itemsList);

// The database layer under these commands has its own tests; here the
// transfer entry points are stubbed so the command glue, its bag updates and
// its chat replies stay under test without a live SQLite connection.
const stubs = [];
function stub(object, name, replacement) {
    stubs.push([object, name, object[name]]);
    object[name] = replacement;
}
function restoreAll() {
    while (stubs.length) {
        const [object, name, original] = stubs.pop();
        object[name] = original;
    }
}

// --- the sendable filter ----------------------------------------------------

// The recipe graph's multi-product ingredients are the ordinary resources;
// single-product ones are dedicated equipment parts (their products are never
// consumed as materials), except the intermediate links of the material
// chains (Charcoal -> Cokes, Stone of Purity -> Varnish of Purity, Metallic
// Thread -> Durable Metal Plate), whose products are themselves materials.
// The Other.Material kind filter in the predicate keeps non-material
// ingredients (crystals, shots, recipes) out of the send.
assert.strictEqual(SendMat.isSendable(material(1, 1864, 10)), true, 'Stem: a multi-product material is a general resource');
assert.strictEqual(SendMat.isSendable(material(2, 1869, 10)), true, 'Iron Ore: a multi-product material is a general resource');
assert.strictEqual(SendMat.isSendable(material(23, 1871, 10)), true, 'Charcoal: a chain intermediate moves');
assert.strictEqual(SendMat.isSendable(material(24, 1875, 10)), true, 'Stone of Purity: a chain intermediate moves');
assert.strictEqual(SendMat.isSendable(material(25, 5549, 10)), true, 'Metallic Thread: a chain intermediate moves');
assert.strictEqual(SendMat.isSendable(material(26, 1879, 10)), true, 'Cokes: the chain product is a multi-product material');
assert.strictEqual(SendMat.isSendable(material(27, 1887, 10)), true, 'Varnish of Purity: the chain product is a multi-product material');
assert.strictEqual(SendMat.isSendable(material(28, 5550, 10)), true, 'Durable Metal Plate: the chain product is a multi-product material');
assert.strictEqual(SendMat.isSendable(material(3, 57, 500)), false, 'Adena is currency, not a material');
assert.strictEqual(SendMat.isSendable(material(4, 627, 1, { stackable: false, kind: 'Armor.Shield' })), false, 'equipment is not a material');
assert.strictEqual(SendMat.isSendable(material(5, 1864, 5, { equipped: true })), false, 'equipped stacks stay in the bag');
assert.strictEqual(SendMat.isSendable(material(6, 1252, 1, { kind: 'Other.Quest' })), false, 'quest items never move');
assert.strictEqual(SendMat.isSendable(material(7, 6840, 1)), false, 'regalia never move');
assert.strictEqual(SendMat.isSendable(material(8, 1864, 1, { class2: 3 })), false, 'class 2 type 3 items never move');
assert.strictEqual(SendMat.isSendable(material(9, 726, 10, { kind: 'Other.Potion', consumable: true })), false, 'mana drugs are consumables');
assert.strictEqual(SendMat.isSendable(material(10, 727, 2, { kind: 'Other.Potion' })), false, 'healing potions are consumables');
assert.strictEqual(SendMat.isSendable(material(11, 736, 3, { kind: 'Other.Scroll', consumable: true })), false, 'enchant and escape scrolls are consumables');
assert.strictEqual(SendMat.isSendable(material(12, 4629, 5, { kind: 'Other.Scroll' })), false, 'soul crystals stay even without the consumable flag');
assert.strictEqual(SendMat.isSendable(material(13, 1463, 500, { kind: 'Other.Shot' })), false, 'soulshots are consumables even without the flag');
assert.strictEqual(SendMat.isSendable(material(14, 7, 300, { kind: 'Other.Arrow' })), false, 'arrows are consumables');
assert.strictEqual(SendMat.isSendable(material(15, 3032, 1, { kind: 'Other.Recipe' })), false, 'recipes never move');
assert.strictEqual(SendMat.isSendable(material(16, 2005, 4)), false, 'a single-product sword blade stays for crafting');
assert.strictEqual(SendMat.isSendable(material(17, 1901, 4)), false, "a single-product earring stone stays for crafting");
assert.strictEqual(SendMat.isSendable(material(18, 999, 4)), false, 'a material no committed recipe consumes never moves');
assert.strictEqual(SendMat.isSendable(material(19, 4445, 2, { kind: 'Other.Tattoo' })), true, 'a dye moves');
assert.strictEqual(SendMat.isSendable(material(20, 1458, 100, { kind: 'Other.None' })), true, 'a D-grade crystal moves');
assert.strictEqual(SendMat.isSendable(material(21, 1462, 100, { kind: 'Other.None' })), true, 'an S-grade crystal moves');
assert.strictEqual(SendMat.isSendable(material(29, 6360, 10, { kind: 'Other' })), true, 'a Blue Seal Stone moves');
assert.strictEqual(SendMat.isSendable(material(30, 6361, 10, { kind: 'Other' })), true, 'a Green Seal Stone moves');
assert.strictEqual(SendMat.isSendable(material(31, 6362, 10, { kind: 'Other' })), true, 'a Red Seal Stone moves');
assert.strictEqual(SendMat.isSendable(material(32, 6668, 10, { kind: 'Other' })), false, 'the other stackable Other-kind items (Deluxe Chest Keys) stay');
assert.strictEqual(SendMat.isSendable(material(22, 5575, 1, { kind: 'Other.None' })), false, 'uncategorized items never move');

// --- the resource set builds once ---------------------------------------------

// The filter above already triggered the one build from the frozen recipe
// source; from here on no lookup may touch the recipe source again - the
// cached id set has to answer every later item.
function resourceSetBuildsOnce() {
    const originalInvoke = global.invoke;
    let touches = 0;
    global.invoke = (module) => {
        if (module === 'GameServer/Items/C4RecipeItems') touches += 1;
        return originalInvoke(module);
    };
    try {
        for (let index = 0; index < 25; index += 1) {
            assert.strictEqual(SendMat.isSendable(material(100 + index, 1864, 1)), true,
                'a cached general resource keeps answering');
            assert.strictEqual(SendMat.isSendable(material(200 + index, 2005, 1)), false,
                'a cached part keeps staying');
        }
    } finally {
        global.invoke = originalInvoke;
    }
    assert.strictEqual(touches, 0, 'the cached resource set never re-reads the recipe source');
}

// --- .send_pl_mat_private --------------------------------------------------

async function personalHappyPath() {
    const weapon = material(30, 627, 1, { stackable: false, kind: 'Armor.Shield' });
    const bladePart = material(12, 2005, 3); // Broadsword Blade: feeds one product
    const dye = material(13, 4445, 2, { kind: 'Other.Tattoo' });
    const crystal = material(14, 1460, 9, { kind: 'Other.None' }); // Crystal: B-Grade
    const { session, sent } = fakeSession('player_priv', 101, 0,
        [material(10, 1864, 5), weapon, material(11, 1869, 7), bladePart, dye, crystal]);
    const calls = [];
    let flushes = 0;
    stub(Database, 'transferPlayerWarehouseBatch', (characterId, accountId, lines, mode, validate) => {
        calls.push({ characterId, accountId, lines, mode });
        validate();
        return Promise.resolve(lines.map(line => ({
            sourceItemId: line.id, warehouseId: 500, warehouseAmount: line.amount, inventoryAmount: 0
        })));
    });
    stub(CharacterWriteQueue, 'flushCharacter', () => { flushes += 1; return Promise.resolve(); });

    await SendMat.dispatch(session, '.send_pl_mat_private');

    assert.strictEqual(calls.length, 1, 'one warehouse transaction for a small bag');
    assert.deepStrictEqual(calls[0], {
        characterId: 101, accountId: 'player_priv', mode: 'deposit',
        lines: [
            { id: 10, selfId: 1864, amount: 5, stackable: true },
            { id: 11, selfId: 1869, amount: 7, stackable: true },
            { id: 13, selfId: 4445, amount: 2, stackable: true },
            { id: 14, selfId: 1460, amount: 9, stackable: true }
        ]
    }, 'general materials, the dye and the crystal go; the single-product part and equipment do not');
    assert.strictEqual(flushes, 1, 'the live bag is flushed before the transfer');
    assert.deepStrictEqual(session.actor.backpack.items.map(item => item.fetchId()), [30, 12], 'the equipment and the craft part stay');
    assert.deepStrictEqual(replies(sent), ['Sent 4 stacks (23 items) to your personal warehouse.']);
    assert.deepStrictEqual(itemLists(sent), [[30, 12]], 'the client bag refresh follows the deposit');
}

async function personalEmpty() {
    const { session, sent } = fakeSession('player_priv2', 102, 0, [material(40, 627, 1, { stackable: false })]);
    let calls = 0;
    stub(Database, 'transferPlayerWarehouseBatch', () => { calls += 1; return Promise.resolve([]); });
    await SendMat.dispatch(session, '.send_pl_mat_private');
    assert.strictEqual(calls, 0, 'an empty run never touches the database');
    assert.deepStrictEqual(replies(sent), ['There are no stackable materials to send.']);
}

async function personalChunkedFull() {
    const items = [];
    for (let index = 0; index < 150; index += 1) items.push(material(1000 + index, 1864, 1));
    const { session, sent } = fakeSession('player_priv3', 103, 0, items);
    const sizes = [];
    stub(Database, 'transferPlayerWarehouseBatch', (_characterId, _accountId, lines) => {
        sizes.push(lines.length);
        if (sizes.length === 2) return Promise.reject(Error('personal warehouse is full'));
        return Promise.resolve(lines.map(line => ({
            sourceItemId: line.id, warehouseId: 500, warehouseAmount: line.amount, inventoryAmount: 0
        })));
    });
    stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());

    await SendMat.dispatch(session, '.send_pl_mat_private');

    assert.deepStrictEqual(sizes, [100, 50], 'the run works in 100-line warehouse transactions');
    assert.strictEqual(session.actor.backpack.items.length, 50, 'the rejected remainder stays in the bag');
    assert.deepStrictEqual(replies(sent), [
        'Your personal warehouse is full: 100 stacks (100 items) went in, 50 stayed in your inventory.'
    ], 'committed stacks are reported as stored, the rest as kept');
}

async function personalFullyFull() {
    const { session, sent } = fakeSession('player_priv4', 104, 0, [material(50, 1864, 3)]);
    stub(Database, 'transferPlayerWarehouseBatch', () => Promise.reject(Error('personal warehouse is full')));
    stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());
    await SendMat.dispatch(session, '.send_pl_mat_private');
    assert.strictEqual(session.actor.backpack.items.length, 1, 'the stack stays when nothing fits');
    assert.deepStrictEqual(replies(sent), ['Your personal warehouse is full.']);
}

// --- .send_pl_mat_guild ----------------------------------------------------

async function clanHappyPath() {
    const { session, sent } = fakeSession('player_clan', 201, 7, [material(60, 1864, 4), material(61, 1869, 2)]);
    const calls = [];
    stub(ClanWarehouse, 'clanFor', () => ({ id: 7, level: 3 }));
    stub(Database, 'transferPlayerInventoryBatchToClanWarehouse', (request) => {
        calls.push(request);
        return Promise.resolve(request.transfers.map(transfer => ({
            sourceItemId: transfer.item.id, warehouseId: 9, warehouseAmount: transfer.amount, inventoryAmount: 0
        })));
    });
    stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());

    await SendMat.dispatch(session, '.send_pl_mat_guild');

    assert.strictEqual(calls.length, 1, 'one clan transaction for the whole bag');
    const request = calls[0];
    assert.strictEqual(request.clanId, 7);
    assert.strictEqual(request.characterId, 201);
    assert.strictEqual(request.transfers.length, 2);
    const keys = new Set(request.transfers.map(transfer => transfer.resolveKey));
    assert.strictEqual(keys.size, 2, 'every ledger line carries its own resolve key');
    assert.ok(request.transfers.every(transfer => transfer.item.stackable === true && transfer.amount > 0),
        'whole stacks of materials go in');
    request.validate();
    assert.deepStrictEqual(session.actor.backpack.items, [], 'the bag empties after the deposit');
    assert.deepStrictEqual(replies(sent), ['Sent 2 stacks (6 items) to your clan warehouse.']);
}

async function clanWithoutClan() {
    const { session, sent } = fakeSession('player_clan2', 202, 0, [material(70, 1864, 1)]);
    let calls = 0;
    stub(ClanWarehouse, 'clanFor', () => { throw Error('a level 1 clan is required'); });
    stub(Database, 'transferPlayerInventoryBatchToClanWarehouse', () => { calls += 1; return Promise.resolve([]); });
    await SendMat.dispatch(session, '.send_pl_mat_guild');
    assert.strictEqual(calls, 0, 'no clan means no transfer');
    assert.deepStrictEqual(replies(sent), ['a level 1 clan is required']);
}

// --- .send_party_mat_guild -------------------------------------------------

function stubParty(members) {
    const originalInvoke = global.invoke;
    global.invoke = (module) => {
        switch (module) {
            case 'GameServer/Bot/AI/PartyCompanionService':
                return { membersForLeader: () => members };
            case 'GameServer/Bot/Population/BotLifeState':
                return { acceptNewerLifecycleRow() {} };
            default:
                return originalInvoke(module);
        }
    };
    return () => { global.invoke = originalInvoke; };
}

async function partyHappyPath() {
    const withClan = botSession(301, 7, [material(80, 1864, 3)]);
    const withoutClan = botSession(302, 0, [material(81, 1864, 2)]);
    const { session, sent } = fakeSession('player_party', 401, 7, []);
    const calls = [];
    stub(Database, 'transferInventoryToClanWarehouse', (request) => {
        calls.push(request);
        return Promise.resolve({ ok: true, code: 'warehouse_deposit_applied', amount: request.amount, state: { characterId: request.characterId } });
    });
    stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());
    const restoreParty = stubParty([withClan, withoutClan]);

    try {
        await SendMat.dispatch(session, '.send_party_mat_guild');
    } finally {
        restoreParty();
    }

    assert.strictEqual(calls.length, 1, 'only the claned bot transfers');
    assert.strictEqual(calls[0].clanId, 7);
    assert.strictEqual(calls[0].characterId, 301);
    assert.strictEqual(calls[0].expectedPhase, 'hot', 'party bots ride the hot supplies path');
    assert.strictEqual(calls[0].allowParty, true, 'a bot party id never blocks the deposit');
    assert.strictEqual(calls[0].item.stackable, true);
    calls[0].validateLive();
    assert.strictEqual(withClan.actor.backpack.items.length, 0, 'the bot bag empties');
    assert.strictEqual(withoutClan.actor.backpack.items.length, 1, 'the clanless bot keeps its stack');
    assert.strictEqual(itemLists(withClan.sent).length, 1, 'the bot client gets its bag refresh');
    assert.deepStrictEqual(replies(sent), [
        'Sent 1 stacks (3 items) from 1 party bot to clan warehouses. Skipped 1 (Actor302: no clan).'
    ]);
}

async function partyRejectedStack() {
    const bot = botSession(303, 7, [material(90, 1864, 2)]);
    const { session, sent } = fakeSession('player_party2', 402, 7, []);
    stub(Database, 'transferInventoryToClanWarehouse', () => Promise.resolve({ ok: false, code: 'stale_snapshot' }));
    stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());
    const restoreParty = stubParty([bot]);
    try {
        await SendMat.dispatch(session, '.send_party_mat_guild');
    } finally {
        restoreParty();
    }
    assert.strictEqual(bot.actor.backpack.items.length, 1, 'a rejected stack stays in the bot bag');
    assert.deepStrictEqual(replies(sent), ['No party materials were sent. Skipped 1 (Actor303: stale_snapshot).']);
}

async function partyWithoutBots() {
    const { session, sent } = fakeSession('player_party3', 403, 7, []);
    const restoreParty = stubParty([]);
    try {
        await SendMat.dispatch(session, '.send_party_mat_guild');
    } finally {
        restoreParty();
    }
    assert.deepStrictEqual(replies(sent), ['No bots are following you.']);
}

// --- chat dispatch ----------------------------------------------------------

async function chatDispatch() {
    const dispatched = [];
    const originalInvoke = global.invoke;
    global.invoke = (module) => {
        if (module === 'GameServer/Warehouse/SendMatCommands') {
            return { dispatch: (target, command) => { dispatched.push([target, command]); return Promise.resolve(); } };
        }
        if (module === 'GameServer/Bot/BotManager') return { handlePlayerSpeak() {} };
        return originalInvoke(module);
    };
    const { session } = fakeSession('player_chat', 501, 7, []);
    try {
        Speak.consume(session, { kind: 0, text: '.send_pl_mat_private' });
        Speak.consume(session, { kind: 0, text: '.send_pl_mat_guild' });
        Speak.consume(session, { kind: 0, text: '.SEND_PARTY_MAT_GUILD' });
        Speak.consume(session, { kind: 0, text: '.send_pl_mat_private now' });
    } finally {
        global.invoke = originalInvoke;
    }
    assert.deepStrictEqual(dispatched, [
        [session, '.send_pl_mat_private'],
        [session, '.send_pl_mat_guild'],
        [session, '.send_party_mat_guild']
    ], 'the three commands are consumed case-insensitively; near-misses stay chat');
}

// --- run --------------------------------------------------------------------

ServerResponse.speak = (actor, data) => ({ speak: data.text });
ServerResponse.itemsList = items => ({ itemsList: items.map(item => Number(item.fetchId())) });
stub(Database, 'transferPlayerWarehouseBatch', () => Promise.resolve([]));
stub(Database, 'transferPlayerInventoryBatchToClanWarehouse', () => Promise.resolve([]));
stub(Database, 'transferInventoryToClanWarehouse', () => Promise.resolve({ ok: false, code: 'unused' }));
stub(CharacterWriteQueue, 'flushCharacter', () => Promise.resolve());
stub(ClanWarehouse, 'clanFor', () => { throw Error('unused'); });

(async () => {
    resourceSetBuildsOnce();
    console.log('PASS the resource set builds once from the recipe source and answers from cache');
    await personalHappyPath();
    console.log('PASS .send_pl_mat_private moves whole material stacks');
    await personalEmpty();
    await personalChunkedFull();
    await personalFullyFull();
    console.log('PASS .send_pl_mat_private chunks at 100 lines and reports a full warehouse');
    await clanHappyPath();
    await clanWithoutClan();
    console.log('PASS .send_pl_mat_guild deposits into the clan warehouse and explains a missing clan');
    await partyHappyPath();
    await partyRejectedStack();
    await partyWithoutBots();
    console.log('PASS .send_party_mat_guild empties the party bots through the hot supplies path');
    await chatDispatch();
    console.log('PASS the three chat commands are wired into local chat dispatch');
})().then(() => {
    restoreAll();
    console.log('Send material command checks passed');
}).catch((error) => {
    restoreAll();
    console.error(error);
    process.exitCode = 1;
});