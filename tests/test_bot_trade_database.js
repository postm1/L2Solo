const assert = require('assert');
const fs = require('fs');
const path = require('path');

require('../src/Global');

const Database = invoke('Database');
const Backpack = invoke('GameServer/Actor/Backpack');
const BotTradeService = invoke('GameServer/Bot/BotTradeService');
const addTradeItem = invoke('GameServer/Network/Request/AddTradeItem');
const ENCHANT_SCROLL_ID = 955;

async function scrollSession(id, accountId, name) {
    const packets = [];
    return {
        accountId, packets, dataSendToMe: packet => packets.push(packet),
        actor: {
            fetchId: () => id, fetchName: () => name, fetchIsOnline: () => true,
            fetchLocX: () => 0, fetchLocY: () => 0, fetchLocZ: () => 0,
            backpack: new Backpack({ id, paperdoll: {},
                items: (await Database.fetchItems(id)).filter(row => row.selfId === ENCHANT_SCROLL_ID) })
        }
    };
}

async function checkEnchantScrollTrade(playerId, botId) {
    invoke('GameServer/DataCache').init({ validate: false });
    const selfId = ENCHANT_SCROLL_ID;
    // Stackable scrolls: five awarded scrolls land in one row, and the trade
    // moves the whole stack as a single line instead of five objects.
    await Database.setItemInstances(playerId, { selfId, name: 'Scroll: Enchant Weapon (Grade D)', amount: 5 });
    const player = await scrollSession(playerId, 'trade_db_player', 'TradeDbPlayer');
    const bot = await scrollSession(botId, 'bot_trade_db', 'TradeDbBot');
    bot.partyCompanion = true;
    bot.followPlayerSession = player;

    const scrolls = session => session.actor.backpack.fetchItems().filter(item => item.fetchSelfId() === selfId);
    const addScroll = (item, count) => {
        const packet = Buffer.alloc(13);
        packet[0] = 0x16;
        packet.writeInt32LE(item.fetchId(), 5);
        packet.writeInt32LE(count, 9);
        addTradeItem(player, packet);
        return player.packets.at(-1);
    };
    const checkInventory = async (session, expected) => {
        const rows = (await Database.fetchItems(session.actor.fetchId())).filter(row => row.selfId === selfId);
        assert.deepStrictEqual(rows.map(row => row.amount), expected > 0 ? [expected] : []);
        assert.deepStrictEqual(scrolls(session).map(item => item.fetchAmount()), expected > 0 ? [expected] : []);
    };

    assert.strictEqual(scrolls(player).length, 1, 'the awarded scrolls must stack into one row');
    assert.strictEqual(scrolls(player)[0].fetchAmount(), 5);

    assert(BotTradeService.startPlayerTrade(player, bot).ok);
    const stack = scrolls(player)[0];
    const offered = addScroll(stack, 5);
    assert.strictEqual(offered[0], 0x20);
    assert.strictEqual(offered.readInt32LE(5), stack.fetchId());
    assert.strictEqual(offered.readInt32LE(13), 5, 'one trade line must carry the whole stack');
    assert.strictEqual(player.activeTrade.playerItems.size, 1);
    addScroll(stack, 3);
    assert.strictEqual(player.activeTrade.playerItems.get(stack.fetchId()).count, 5,
        'an over-offer must clamp to the stack instead of exceeding it');
    assert((await BotTradeService.commit(player)).ok);
    await checkInventory(player, 0);
    await checkInventory(bot, 5);

    const packetsBefore = player.packets.length;
    const objectId = scrolls(bot)[0].fetchId();
    const shortOffer = BotTradeService.startBotTradeWithOffer(bot, player, objectId, 6);
    assert(shortOffer.ok, 'a short bot offer must clamp to the stack it holds');
    assert.strictEqual(shortOffer.count, 5);
    const packets = player.packets.slice(packetsBefore).filter(packet => packet[0] === 0x21);
    assert.deepStrictEqual(packets.map(packet => packet.readInt32LE(5)), [objectId],
        'one offer of the stack must display the single object');
    assert(packets.every(packet => packet.readInt32LE(13) === 5));
    assert((await BotTradeService.commit(player)).ok);
    await checkInventory(bot, 0);
    await checkInventory(player, 5);
}

async function main() {
    const databasePath = path.join(process.cwd(), 'tmp', 'test-bot-trade.sqlite');
    fs.rmSync(databasePath, { force: true });
    options.default.Database.path = path.relative(process.cwd(), databasePath);
    Database.init();

    await Database.createAccount('trade_db_player', 'secret');
    await Database.createAccount('trade_db_bot', 'secret');
    await Database.createCharacter('trade_db_player', {
        name: 'TradeDbPlayer', race: 0, classId: 0, maxHp: 50, maxMp: 25,
        sex: 0, face: 0, hair: 0, hairColor: 0, locX: 0, locY: 0, locZ: 0
    });
    await Database.createCharacter('trade_db_bot', {
        name: 'TradeDbBot', race: 0, classId: 0, maxHp: 50, maxMp: 25,
        sex: 0, face: 0, hair: 0, hairColor: 0, locX: 0, locY: 0, locZ: 0
    });

    const playerId = Number((await Database.fetchCharacterName('TradeDbPlayer'))[0].id);
    const botId = Number((await Database.fetchCharacterName('TradeDbBot'))[0].id);
    const playerItemId = Number((await Database.setItem(playerId, {
        selfId: 7001, name: 'Player Token', amount: 2, enchant: 7, equipped: false, slot: 0
    })).insertId);
    const botItemId = Number((await Database.setItem(botId, {
        selfId: 7002, name: 'Bot Token', amount: 3, enchant: 5, equipped: false, slot: 0
    })).insertId);

    const moved = await Database.transferInventoryBetweenCharacters([
        { fromCharacterId: playerId, toCharacterId: botId, sourceItemId: playerItemId, selfId: 7001, amount: 1, stackable: true, name: 'Player Token' },
        { fromCharacterId: botId, toCharacterId: playerId, sourceItemId: botItemId, selfId: 7002, amount: 2, stackable: true, name: 'Bot Token' }
    ]);
    assert.strictEqual(moved.length, 2);
    assert.strictEqual((await Database.fetchItems(playerId)).find((item) => Number(item.selfId) === 7001).amount, 1);
    assert.strictEqual((await Database.fetchItems(playerId)).find((item) => Number(item.selfId) === 7002).amount, 2);
    assert.strictEqual((await Database.fetchItems(botId)).find((item) => Number(item.selfId) === 7001).amount, 1);
    assert.strictEqual((await Database.fetchItems(botId)).find((item) => Number(item.selfId) === 7002).amount, 1);
    assert.strictEqual((await Database.fetchItems(playerId)).find((item) => Number(item.selfId) === 7002).enchant, 5);
    assert.strictEqual((await Database.fetchItems(botId)).find((item) => Number(item.selfId) === 7001).enchant, 7);

    await assert.rejects(
        Database.transferInventoryBetweenCharacters([
            { fromCharacterId: playerId, toCharacterId: botId, sourceItemId: playerItemId, selfId: 7001, amount: 1, stackable: true },
            { fromCharacterId: botId, toCharacterId: playerId, sourceItemId: 999999, selfId: 7002, amount: 1, stackable: true }
        ]),
        /inventory item changed/
    );
    assert.strictEqual((await Database.fetchItems(playerId)).find((item) => Number(item.selfId) === 7001).amount, 1, 'failed transfer must roll back the first side');
    await checkEnchantScrollTrade(playerId, botId);
    console.log('Bot trade database checks passed');
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
