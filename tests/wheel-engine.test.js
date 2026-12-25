import test from 'node:test'
import assert from 'node:assert/strict'
import { createWheelGame, getWheelStandings, getWheelPublicState, spinWheel, WHEEL_SEGMENTS } from '../wheel-engine.js'

test('creates a no-stakes points wheel for 2 to 50 participants', () => {
  const game = createWheelGame([11, 22], { randomInt: () => 0 })
  assert.equal(game.phase, 'active')
  assert.equal(game.currentPlayerId, 11)
  assert.equal(game.players.length, 2)
  assert.deepEqual(WHEEL_SEGMENTS, [0, 10, 20, 50, 100, 150, 200, 300, 500, 1000])
  assert.throws(() => createWheelGame([11]))
  assert.throws(() => createWheelGame(Array.from({ length: 51 }, (_, i) => i + 1)))
})

test('only the current player can spin and each participant spins once', () => {
  const randomValues = [0, 3, 0]
  const randomInt = () => randomValues.shift() ?? 0
  const game = createWheelGame([11, 22], { randomInt })
  assert.throws(() => spinWheel(game, 22, { randomInt }))
  const first = spinWheel(game, 11, { randomInt, now: 1000 })
  assert.equal(first.points, 50)
  assert.equal(game.currentPlayerId, 22)
  const second = spinWheel(game, 22, { randomInt, now: 2000 })
  assert.equal(second.points, 0)
  assert.equal(game.phase, 'finished')
  assert.equal(game.currentPlayerId, null)
  assert.throws(() => spinWheel(game, 11, { randomInt }))
})

test('public state contains results and deterministic tied standings', () => {
  const randomValues = [0, 3, 0, 3]
  const randomInt = () => randomValues.shift() ?? 0
  const game = createWheelGame([11, 22, 33], { randomInt })
  spinWheel(game, 11, { randomInt })
  spinWheel(game, 22, { randomInt })
  spinWheel(game, 33, { randomInt })
  const standings = getWheelStandings(game)
  assert.equal(standings[0].points, 50)
  assert.equal(standings[0].place, 1)
  assert.equal(standings[1].points, 50)
  assert.equal(standings[1].place, 1)
  assert.equal(standings[2].points, 0)
  assert.equal(standings[2].place, 3)
  const state = getWheelPublicState(game)
  assert.equal(state.history.length, 3)
  assert.equal(state.phase, 'finished')
  assert.equal(state.lastSpin.points, 50)
})
