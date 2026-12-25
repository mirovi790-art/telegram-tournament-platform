import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyPokerAction,
  forceFoldPlayer,
  startPokerHand,
  startPokerTournament,
} from '../poker-engine.js'

function makeTournament(participants = [11, 22], startingStack = 1000) {
  return {
    id: 'history-tournament',
    gameType: 'poker',
    status: 'live',
    participants,
    pokerConfig: { startingStack, smallBlind: 10, bigBlind: 20 },
    pokerStacks: null,
    gameState: null,
    finalStandings: null,
  }
}

test('folded hand is recorded with actions, pot, winners, and hidden hole cards', () => {
  const tournament = makeTournament()
  startPokerHand(tournament, () => true, 100000)
  const game = tournament.gameState
  const foldingPlayer = game.currentPlayerId
  const winnerId = foldingPlayer === game.dealerId ? game.bbId : game.dealerId

  applyPokerAction(tournament, foldingPlayer, 'fold', undefined, 100001)

  assert.equal(tournament.pokerHistory.length, 1)
  const hand = tournament.pokerHistory[0]
  assert.equal(hand.handNumber, 1)
  assert.equal(hand.tableId, 'table-1')
  assert.equal(hand.totalPot, 30)
  assert.deepEqual(hand.winners, [winnerId])
  assert.equal(hand.actions.length, 3)
  assert.equal(hand.actions[0].type, 'small_blind')
  assert.equal(hand.actions[1].type, 'big_blind')
  assert.equal(hand.actions[2].playerId, foldingPlayer)
  assert.equal(hand.actions[2].type, 'fold')
  assert.ok(hand.players.every((player) => player.cards === null))
  assert.equal(game.historySaved, true)
})

test('showdown hand history reveals only cards that were shown at showdown', () => {
  const tournament = makeTournament([11, 22], 30)
  startPokerHand(tournament, () => true, 200000)
  const game = tournament.gameState
  const first = game.currentPlayerId
  const second = first === game.dealerId ? game.bbId : game.dealerId

  game.players[first].cards = ['As', 'Ad']
  game.players[second].cards = ['Ks', 'Kd']
  game.deck = ['9c', 'Qs', '8s', 'Jh', '7h', '3d', '2c', 'Qd']

  applyPokerAction(tournament, first, 'allin', undefined, 200001)
  applyPokerAction(tournament, second, 'call', undefined, 200002)

  assert.equal(tournament.pokerHistory.length, 1)
  const hand = tournament.pokerHistory[0]
  assert.equal(hand.communityCards.length, 5)
  assert.ok(hand.totalPot > 0)
  assert.ok(hand.players.every((player) => Array.isArray(player.cards) && player.cards.length === 2))
  assert.ok(hand.players.every((player) => typeof player.handName === 'string'))
  assert.ok(hand.actions.some((action) => action.allIn))
  assert.equal(hand.players.reduce((sum, player) => sum + player.endingStack, 0), 60)
})

test('a multi-table hand history keeps its originating table and moderation actions', () => {
  const tournament = makeTournament(Array.from({ length: 9 }, (_, index) => index + 1))
  startPokerTournament(tournament, () => true, 300000)
  const table = tournament.pokerTables.tables[0]
  const eliminatedPlayers = table.playerIds.slice(0, -1)

  eliminatedPlayers.forEach((id, index) => {
    forceFoldPlayer(tournament, id, 300001 + index, true)
  })

  assert.equal(tournament.pokerHistory.length, 1)
  const hand = tournament.pokerHistory[0]
  assert.equal(hand.tableId, table.id)
  assert.equal(hand.tableName, table.name)
  assert.equal(hand.players.length, table.playerIds.length)
  assert.equal(hand.actions.filter((action) => action.kicked === true).length, eliminatedPlayers.length)
  assert.ok(hand.actions.some((action) => action.type === 'small_blind'))
  assert.equal(hand.winners.length, 1)
})
