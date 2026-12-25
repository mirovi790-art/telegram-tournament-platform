import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_POKER_PLAYERS,
  applyPokerAction,
  finishShowdown,
  maybeAutoStartPoker,
  recoverPrematurelyFinishedTournament,
  startPokerHand,
} from '../poker-engine.js'

function makeTournament({ participants = [11, 22], startingStack = 1000 } = {}) {
  return {
    id: 'test-tournament',
    gameType: 'poker',
    status: 'live',
    participants,
    pokerConfig: { startingStack, smallBlind: 10, bigBlind: 20 },
    pokerStacks: null,
    gameState: null,
    finalStandings: null,
  }
}

test('first live tick initializes stacks and starts a hand instead of finalizing', () => {
  const tournament = makeTournament()
  const started = maybeAutoStartPoker(tournament, () => true, 1, 100000)
  assert.equal(started, true)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.finalStandings, null)
  assert.equal(tournament.gameState.phase, 'preflop')
  assert.equal(tournament.gameState.handNumber, 1)
  assert.equal(Object.keys(tournament.gameState.players).length, 2)
  assert.deepEqual(Object.values(tournament.pokerStacks).sort((a, b) => a - b), [980, 990])
})

test('a tournament with fewer than two players waits instead of producing results', () => {
  const tournament = makeTournament({ participants: [11] })
  const started = maybeAutoStartPoker(tournament, () => true, 1, 100000)
  assert.equal(started, false)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.finalStandings, null)
  assert.equal(tournament.gameState, null)
})

test('heads-up dealer posts the small blind and acts first preflop', () => {
  const tournament = makeTournament()
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  assert.equal(game.sbId, game.dealerId)
  assert.equal(game.currentPlayerId, game.dealerId)
  assert.equal(game.players[game.sbId].bet, 10)
  assert.equal(game.players[game.bbId].bet, 20)
})

test('folding awards the pot and completes the hand without ending tournament', () => {
  const tournament = makeTournament()
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  const foldingPlayer = game.currentPlayerId
  const otherPlayer = foldingPlayer === game.dealerId ? game.bbId : game.dealerId
  applyPokerAction(tournament, foldingPlayer, 'fold', undefined, 100001)
  assert.equal(game.phase, 'finished')
  assert.deepEqual(game.winners, [otherPlayer])
  assert.equal(game.pot, 0)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.finalStandings, null)
  assert.equal(Object.values(tournament.pokerStacks).reduce((a, b) => a + b, 0), 2000)
})

test('all-in calls run out the board automatically and settle the pot', () => {
  const tournament = makeTournament({ startingStack: 30 })
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  const first = game.currentPlayerId
  const second = first === game.dealerId ? game.bbId : game.dealerId
  applyPokerAction(tournament, first, 'allin', undefined, 100001)
  assert.equal(game.currentPlayerId, second)
  applyPokerAction(tournament, second, 'call', undefined, 100002)
  assert.equal(game.phase, 'finished')
  assert.equal(game.communityCards.length, 5)
  assert.equal(game.pot, 0)
  assert.equal(Object.values(tournament.pokerStacks).reduce((a, b) => a + b, 0), 60)
})

test('a finished hand starts another hand after the delay when at least two players remain', () => {
  const tournament = makeTournament()
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  applyPokerAction(tournament, game.currentPlayerId, 'fold', undefined, 100001)
  const firstHand = tournament.gameState.handNumber
  const advanced = maybeAutoStartPoker(tournament, () => true, 1, 106000)
  assert.equal(advanced, true)
  assert.equal(tournament.gameState.handNumber, firstHand + 1)
  assert.notEqual(tournament.gameState.phase, 'finished')
})

test('single-table tournament rejects more than eight players', () => {
  const tournament = makeTournament({ participants: Array.from({ length: MAX_POKER_PLAYERS + 1 }, (_, i) => i + 1) })
  assert.throws(() => startPokerHand(tournament, () => true), /не более 8 игроков/)
})


test('side pots are awarded only among players eligible for each pot', () => {
  const tournament = makeTournament({ participants: [1, 2, 3] })
  tournament.pokerStacks = { 1: 0, 2: 0, 3: 0 }
  tournament.gameState = {
    phase: 'river',
    deck: [],
    communityCards: ['2c', '3d', '4h', '5s', '9c'],
    pot: 250,
    currentBet: 0,
    currentPlayerId: null,
    turnStartedAt: 100000,
    dealerId: 1,
    handNumber: 1,
    finishedAt: null,
    winners: [],
    winAmounts: {},
    players: {
      1: { id: 1, cards: ['Ts', 'Td'], stack: 0, bet: 0, totalContribution: 100, folded: false, allIn: true },
      2: { id: 2, cards: ['As', 'Ad'], stack: 0, bet: 0, totalContribution: 50, folded: false, allIn: true },
      3: { id: 3, cards: ['8s', '8d'], stack: 0, bet: 0, totalContribution: 100, folded: false, allIn: true },
    },
  }
  finishShowdown(tournament, 100001)
  assert.equal(tournament.gameState.phase, 'finished')
  assert.equal(tournament.gameState.winAmounts['2'], 150)
  assert.equal(tournament.gameState.winAmounts['1'], 100)
  assert.equal(tournament.pokerStacks['1'], 100)
  assert.equal(tournament.pokerStacks['2'], 150)
  assert.equal(tournament.pokerStacks['3'], 0)
})


test('a short all-in does not reopen raising for a player who already acted', () => {
  const tournament = makeTournament({ participants: [11, 22] })
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  const dealerId = game.dealerId
  const bbId = game.bbId
  // Model a short big blind stack while preserving the blind already posted.
  game.players[dealerId].stack = 90
  game.players[bbId].stack = 5
  assert.equal(game.players[dealerId].canRaise, true)
  applyPokerAction(tournament, dealerId, 'call', undefined, 100001)
  assert.equal(game.players[dealerId].canRaise, false)
  assert.equal(game.currentPlayerId, bbId)
  applyPokerAction(tournament, bbId, 'allin', undefined, 100002)
  assert.equal(game.currentPlayerId, dealerId)
  assert.equal(game.players[dealerId].canRaise, false)
  assert.throws(() => applyPokerAction(tournament, dealerId, 'raise', 50, 100003), /Повторный рейз недоступен/)
  assert.equal(game.players[dealerId].stack, 80)
})


test('tournament is finalized only after the last hand has settled and one player remains', () => {
  const tournament = makeTournament({ startingStack: 30 })
  startPokerHand(tournament, () => true, 200000)
  const game = tournament.gameState
  const first = game.currentPlayerId
  const second = first === game.dealerId ? game.bbId : game.dealerId
  // Fix the cards and runout so this test always has a single winner.
  game.players[first].cards = ['As', 'Ad']
  game.players[second].cards = ['Ks', 'Kd']
  game.deck = ['9c', 'Qs', '8s', 'Jh', '7h', '3d', '2c', 'Qd']
  applyPokerAction(tournament, first, 'allin', undefined, 200001)
  applyPokerAction(tournament, second, 'call', undefined, 200002)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.finalStandings, null)
  const finalized = maybeAutoStartPoker(tournament, () => true, 1, 206000)
  assert.equal(finalized, true)
  assert.equal(tournament.status, 'finished')
  assert.equal(tournament.finalStandings.length, 2)
  assert.equal(tournament.finalStandings[0].stack, 60)
  assert.equal(tournament.finalStandings[1].stack, 0)
})


test('legacy tournament closed before first hand is restored to registration', () => {
  const tournament = {
    gameType: 'poker', status: 'finished', participants: [11, 22], pokerStacks: null,
    gameState: null, finalStandings: [{ id: 11, stack: 0, place: 1 }, { id: 22, stack: 0, place: 2 }],
    endAt: '2026-01-01T00:00:00.000Z',
  }
  assert.equal(recoverPrematurelyFinishedTournament(tournament), true)
  assert.equal(tournament.status, 'open')
  assert.equal(tournament.finalStandings, null)
  assert.equal(tournament.endAt, null)
  assert.equal(tournament.gameState, null)
})

test('legacy tournament with a real dealt hand is never automatically restored', () => {
  const tournament = {
    gameType: 'poker', status: 'finished', participants: [11, 22], pokerStacks: { 11: 0, 22: 0 },
    gameState: { handNumber: 3, phase: 'finished' }, finalStandings: [{ id: 11, stack: 0, place: 1 }],
  }
  assert.equal(recoverPrematurelyFinishedTournament(tournament), false)
  assert.equal(tournament.status, 'finished')
})


test('legacy finished hand without timestamp receives a timestamp before next-hand delay', () => {
  const tournament = makeTournament()
  startPokerHand(tournament, () => true, 500000)
  const game = tournament.gameState
  applyPokerAction(tournament, game.currentPlayerId, 'fold', undefined, 500001)
  game.finishedAt = null
  assert.equal(maybeAutoStartPoker(tournament, () => true, 1, 600000), false)
  assert.equal(game.finishedAt, 600000)
  assert.equal(maybeAutoStartPoker(tournament, () => true, 1, 604001), true)
  assert.equal(tournament.gameState.handNumber, 2)
})
