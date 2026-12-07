'use strict';
// General.monsterSpawnSpeed (local.ini): how many times faster ordinary
// Monster-kind mobs come back after death (2 = twice the retail speed).
// Super bosses (kind Boss), raid bosses, epic grand bosses and grand-boss
// encounter minions keep their own respawn windows.
const assert = require('node:assert/strict');
require('../src/Global');
const { useGeneral } = require('./helpers/progressionRate');
const DataCache = invoke('GameServer/DataCache');
const Spawns = invoke('GameServer/World/Generics/SpawnNpcs');
const { RESPAWN_DELAY_MS } = require('../src/GameServer/RaidBoss/RespawnPolicy');
DataCache.init();

const original = { speed: options.default.General.monsterSpawnSpeed };
const mid = () => 0.5; // the bias midpoint, so the delay is deterministic

const ordinary = { npc: { selfId: 9901, template: { kind: 'Monster' } }, spawn: { respawn: 60, bias: 0 } };
const superBoss = { npc: { selfId: 9902, template: { kind: 'Boss' } }, spawn: { respawn: 60, bias: 0 } };
const raidBoss = { npc: { selfId: 9903, template: { kind: 'Boss', raidBoss: true } }, spawn: { respawn: 60, bias: 0 } };

try {
    // --- the parser: unset, malformed and non-positive keep the retail speed ---
    useGeneral({ monsterSpawnSpeed: undefined });
    assert.equal(Spawns.monsterSpawnSpeed(), 1, 'unset keeps the retail speed');
    useGeneral({ monsterSpawnSpeed: 'abc' });
    assert.equal(Spawns.monsterSpawnSpeed(), 1, 'a malformed value keeps the retail speed');
    useGeneral({ monsterSpawnSpeed: 0 });
    assert.equal(Spawns.monsterSpawnSpeed(), 1, 'zero keeps the retail speed');
    useGeneral({ monsterSpawnSpeed: -2 });
    assert.equal(Spawns.monsterSpawnSpeed(), 1, 'a negative value keeps the retail speed');
    useGeneral({ monsterSpawnSpeed: 2 });
    assert.equal(Spawns.monsterSpawnSpeed(), 2, 'a float speed reads as is');
    useGeneral({ monsterSpawnSpeed: 2.5 });
    assert.equal(Spawns.monsterSpawnSpeed(), 2.5);
    useGeneral({ monsterSpawnSpeed: '1.5' });
    assert.equal(Spawns.monsterSpawnSpeed(), 1.5, 'the quoted ini form parses too');

    // --- ordinary monsters quicken ---
    useGeneral({ monsterSpawnSpeed: undefined });
    assert.equal(Spawns.respawnDelayForDefinitionMs(ordinary, mid), 60000, 'unset: the datapack 60 s');
    useGeneral({ monsterSpawnSpeed: 2 });
    assert.equal(Spawns.respawnDelayForDefinitionMs(ordinary, mid), 30000, 'speed 2 halves the delay');
    useGeneral({ monsterSpawnSpeed: 0.5 });
    assert.equal(Spawns.respawnDelayForDefinitionMs(ordinary, mid), 120000, 'speed 0.5 doubles the delay');
    useGeneral({ monsterSpawnSpeed: 2.5 });
    assert.equal(Spawns.respawnDelayForDefinitionMs(ordinary, mid), 24000, 'a fractional speed rounds to whole ms');
    // The bias spread keeps its retail shape under the speed: (60 - 10 + 0.5 * 20) s = 60 s, halved.
    const biased = { npc: { selfId: 9904, template: { kind: 'Monster' } }, spawn: { respawn: 60, bias: 10 } };
    useGeneral({ monsterSpawnSpeed: 2 });
    assert.equal(Spawns.respawnDelayForDefinitionMs(biased, mid), 30000, 'the bias spread quickens too');

    // --- super bosses and raid bosses keep their windows ---
    assert.equal(Spawns.respawnDelayForDefinitionMs(superBoss, mid), 60000,
        'a kind Boss super boss keeps its datapack respawn');
    assert.equal(Spawns.respawnDelayForDefinitionMs(raidBoss, mid), RESPAWN_DELAY_MS,
        'a raid boss keeps the fixed 5 h window');

    // --- epic grand bosses keep the respawnHours window (Queen Ant 12001) ---
    const epicDefinition = { npc: DataCache.npcRow(12001), spawn: { respawn: 60, bias: 0 } };
    const epicDelay = Spawns.respawnDelayForDefinitionMs(epicDefinition, () => 0.5);
    assert.ok(epicDelay >= 19 * 3600000 && epicDelay <= 53 * 3600000, 'the epic window is hours, not seconds');
    assert.equal(Spawns.respawnDelayForDefinitionMs(epicDefinition, () => 0.5), epicDelay,
        'the epic window does not quicken');

    // --- grand-boss encounter minions keep the datapack respawn: Guard Ant
    // 12004 is a Monster-kind minion of Queen Ant (c4_grand_bosses.json) ---
    const guardAnt = DataCache.npcRow(12004);
    assert.equal(guardAnt.template.kind, 'Monster', 'the fixture is a Monster-kind encounter minion');
    const guardDefinition = { npc: guardAnt, spawn: { respawn: 60, bias: 0 } };
    assert.equal(Spawns.respawnDelayForDefinitionMs(guardDefinition, mid), 60000,
        'an encounter minion does not quicken');

    // --- a real datapack monster quickens end to end (Raider of Pastureland 1443) ---
    const raider = DataCache.npcRow(1443);
    assert.equal(raider.template.kind, 'Monster');
    const raiderDefinition = { npc: raider, spawn: { respawn: 120, bias: 0 } };
    useGeneral({ monsterSpawnSpeed: undefined });
    assert.equal(Spawns.respawnDelayForDefinitionMs(raiderDefinition, mid), 120000);
    useGeneral({ monsterSpawnSpeed: 2 });
    assert.equal(Spawns.respawnDelayForDefinitionMs(raiderDefinition, mid), 60000,
        'a real datapack monster definition quickens');

    console.log('test_monster_spawn_speed passed');
} finally {
    useGeneral({ monsterSpawnSpeed: original.speed });
}
