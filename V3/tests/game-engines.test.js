import test from 'node:test'
import assert from 'node:assert/strict'
import { createDurakGame, durakPlayAttack, durakDefend, durakTake, durakPass, publicDurakState } from '../games/durak-engine.js'
import { createWheelConfig, spinWheel } from '../games/wheel-engine.js'

test('Durak initializes legal game and hides opponents cards',()=>{
 const g=createDurakGame([1,2],()=>0.5)
 assert.equal(g.deck.length,24); assert.equal(g.players[1].hand.length,6)
 const view=publicDurakState(g,1); assert.equal(view.players[2].hand,undefined); assert.equal(view.players[2].handCount,6)
})
test('Durak rejects illegal player action',()=>{
 const g=createDurakGame([1,2],()=>0.5)
 assert.throws(()=>durakPlayAttack(g,999,g.players[1].hand[0].id),/ход/)
})
test('Durak attack removes card from hand',()=>{
 const g=createDurakGame([1,2],()=>0.5), id=g.attackerId, card=g.players[id].hand[0]
 durakPlayAttack(g,id,card.id); assert.equal(g.table.length,1); assert.equal(g.players[id].hand.length,5)
})
test('Durak take collects table cards',()=>{
 const g=createDurakGame([1,2],()=>0.5), id=g.attackerId, card=g.players[id].hand[0]
 durakPlayAttack(g,id,card.id); const defender=g.defenderId, before=g.players[defender].hand.length
 durakTake(g,defender); assert.equal(g.players[defender].hand.length,before+1); assert.equal(g.table.length,0)
})
test('wheel validates configuration',()=>{
 assert.throws(()=>createWheelConfig([{label:'Only one'}]),/от 2/)
 assert.throws(()=>createWheelConfig([{label:'A',weight:0},{label:'B'}]),/положительный/)
})
test('wheel returns one configured winner',()=>{
 const items=[{id:'a',label:'Приз A',weight:1},{id:'b',label:'Приз B',weight:1}]
 const result=spinWheel(items,()=>Buffer.from([0,0,0,0]))
 assert.ok(['a','b'].includes(result.winnerId)); assert.ok(result.proof); assert.ok(result.label)
})
