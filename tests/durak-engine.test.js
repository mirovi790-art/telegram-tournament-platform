import test from 'node:test'
import assert from 'node:assert/strict'
import { createDurakGame, getDurakPublicState, playDurakCard, passDurakTurn, takeDurakCards } from '../durak-engine.js'

test('deals six cards per player and keeps the trump card in the stock', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  assert.equal(game.players.length, 2)
  assert.equal(game.players[0].hand.length, 6)
  assert.equal(game.players[1].hand.length, 6)
  assert.equal(game.deck.length, 24)
  assert.ok(game.deck.some((card) => card.id === game.trumpCard.id))
  const state = getDurakPublicState(game, 11)
  assert.equal(state.players.find((p) => p.id === 11).hand.length, 6)
  assert.equal(state.players.find((p) => p.id === 22).hand, undefined)
})

test('rejects invalid player counts and out-of-turn actions', () => {
  assert.throws(() => createDurakGame([1]))
  assert.throws(() => createDurakGame([1, 2, 3, 4, 5, 6, 7]))
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const card = attacker.hand[0]
  assert.throws(() => playDurakCard(game, game.players[game.defenderIndex].id, card.id))
})

test('defender can cover an attacking card with a higher card of the same suit', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const defender = game.players[game.defenderIndex]
  const attack = attacker.hand.find((a) => defender.hand.some((d) =>
    d.suit === a.suit && ['6','7','8','9','10','J','Q','K','A'].indexOf(d.rank) > ['6','7','8','9','10','J','Q','K','A'].indexOf(a.rank)
  ))
  if (!attack) return
  const defense = defender.hand.find((d) => d.suit === attack.suit && ['6','7','8','9','10','J','Q','K','A'].indexOf(d.rank) > ['6','7','8','9','10','J','Q','K','A'].indexOf(attack.rank))
  playDurakCard(game, attacker.id, attack.id)
  playDurakCard(game, defender.id, defense.id, 0)
  assert.equal(game.phase, 'throw')
  assert.equal(game.currentPlayerId, attacker.id)
})

test('allows rank-matched throw-ins and lets defender take the cards', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const defender = game.players[game.defenderIndex]
  attacker.hand = [{ id: '6♠', rank: '6', suit: '♠' }, { id: '6♥', rank: '6', suit: '♥' }, { id: '8♦', rank: '8', suit: '♦' }]
  defender.hand = [{ id: '7♠', rank: '7', suit: '♠' }, { id: '8♥', rank: '8', suit: '♥' }]
  game.deck = []
  game.table = []
  game.phase = 'attack'
  game.currentPlayerId = attacker.id
  game.maxAttackCards = 2

  playDurakCard(game, attacker.id, '6♠')
  playDurakCard(game, defender.id, '7♠', 0)
  assert.equal(game.phase, 'throw')
  playDurakCard(game, attacker.id, '6♥')
  assert.equal(game.phase, 'defend')
  takeDurakCards(game, defender.id)
  assert.equal(defender.hand.length, 4)
  assert.equal(game.phase, 'attack')
})

test('passing after all cards are defended closes the attack round', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const defender = game.players[game.defenderIndex]
  attacker.hand = [{ id: '6♠', rank: '6', suit: '♠' }, { id: '9♦', rank: '9', suit: '♦' }]
  defender.hand = [{ id: '7♠', rank: '7', suit: '♠' }, { id: '8♥', rank: '8', suit: '♥' }]
  game.deck = []
  game.table = []
  game.phase = 'attack'
  game.currentPlayerId = attacker.id
  game.maxAttackCards = 2
  playDurakCard(game, attacker.id, '6♠')
  playDurakCard(game, defender.id, '7♠', 0)
  assert.equal(game.phase, 'throw')
  passDurakTurn(game, attacker.id)
  assert.equal(game.phase, 'attack')
  assert.equal(game.table.length, 0)
})

test('take decision is restricted to the defender during defence', () => {
  const game = createDurakGame([11, 22], { randomInt: () => 0 })
  const attacker = game.players[game.attackerIndex]
  const defender = game.players[game.defenderIndex]
  const attack = attacker.hand[0]
  playDurakCard(game, attacker.id, attack.id)
  assert.throws(() => takeDurakCards(game, attacker.id))
  takeDurakCards(game, defender.id)
  assert.equal(defender.hand.length, 7)
  assert.equal(game.phase, 'attack')
})
