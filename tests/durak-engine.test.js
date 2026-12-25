import test from 'node:test'
import assert from 'node:assert/strict'
import { createDurakGame, getDurakPublicState, playDurakCard, finishDurakRound } from '../durak-engine.js'

test('creates a 36-card game and hides opponents hands', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  assert.equal(game.players.length, 2)
  assert.equal(game.players[0].hand.length, 6)
  assert.equal(game.players[1].hand.length, 6)
  assert.equal(game.deck.length, 23)
  const state = getDurakPublicState(game, 11)
  assert.equal(state.players[0].hand.length, 6)
  assert.equal(state.players[1].hand, undefined)
})

test('rejects invalid player counts and out-of-turn actions', () => {
  assert.throws(() => createDurakGame([1]))
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const card = attacker.hand[0]
  assert.throws(() => playDurakCard(game, game.players[game.defenderIndex].id, card.id))
})

test('defender can cover a card with a higher same-suit card or trump', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const defender = game.players[game.defenderIndex]
  const attack = attacker.hand[0]
  const defense = defender.hand.find((c) => c.suit === attack.suit && ['6','7','8','9','10','J','Q','K','A'].indexOf(c.rank) > ['6','7','8','9','10','J','Q','K','A'].indexOf(attack.rank))
    || defender.hand.find((c) => c.suit === game.trumpSuit && attack.suit !== game.trumpSuit)
  if (!defense) return
  playDurakCard(game, attacker.id, attack.id)
  playDurakCard(game, defender.id, defense.id, 0)
  assert.ok(game.table[0].defense)
})

test('round decision is restricted to defender and valid choices', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  game.phase = 'round_end'
  assert.throws(() => finishDurakRound(game, game.players[game.attackerIndex].id, 'beat'))
  assert.throws(() => finishDurakRound(game, game.players[game.defenderIndex].id, 'invalid'))
})
