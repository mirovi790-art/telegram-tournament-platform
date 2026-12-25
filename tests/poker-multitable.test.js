import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_POKER_PLAYERS,
  MAX_POKER_TOURNAMENT_PLAYERS,
  applyPokerAction,
  getPokerTableForPlayer,
  maybeAutoStartPoker,
  startPokerTournament,
} from '../poker-engine.js'

function makeTournament(count = 9) {
  return {
    id: 'multi-table-test',
    gameType: 'poker',
    status: 'live',
    participants: Array.from({ length: count }, (_, index) => index + 1),
    pokerConfig: { startingStack: 1000, smallBlind: 10, bigBlind: 20 },
    pokerStacks: null,
    gameState: null,
    finalStandings: null,
  }
}

function userInfo(id) {
  return { id, firstName: `Player ${id}`, username: '', photoUrl: '' }
}

test('distributes nine players evenly over two tables and assigns every player once', () => {
  const tournament = makeTournament(9)
  const result = startPokerTournament(tournament, () => true, 100000)

  assert.deepEqual(result, { multiTable: true, tableCount: 2 })
  assert.equal(tournament.pokerTables.tables.length, 2)
  assert.deepEqual(tournament.pokerTables.tables.map((table) => table.playerIds.length).sort(), [4, 5])
  assert.ok(tournament.pokerTables.tables.every((table) => table.playerIds.length <= MAX_POKER_PLAYERS))
  assert.equal(new Set(Object.keys(tournament.pokerTables.playerTable)).size, 9)
  for (const id of tournament.participants) {
    const table = getPokerTableForPlayer(tournament, id)
    assert.ok(table)
    assert.ok(table.playerIds.includes(id))
    assert.equal(table.gameState.phase, 'preflop')
  }
})

test('one hundred players are seated without exceeding eight seats per table', () => {
  const tournament = makeTournament(MAX_POKER_TOURNAMENT_PLAYERS)
  const result = startPokerTournament(tournament, () => true, 100000)

  assert.equal(result.multiTable, true)
  assert.equal(result.tableCount, 13)
  assert.equal(tournament.pokerTables.tables.reduce((sum, table) => sum + table.playerIds.length, 0), 100)
  assert.ok(tournament.pokerTables.tables.every((table) => table.playerIds.length >= 7 && table.playerIds.length <= 8))
})

test('tournament start rejects more than one hundred eligible players', () => {
  const tournament = makeTournament(MAX_POKER_TOURNAMENT_PLAYERS + 1)
  assert.throws(() => startPokerTournament(tournament, () => true, 100000), /не более 100 игроков/)
})

test('a player action changes only the state of their assigned table', () => {
  const tournament = makeTournament(9)
  startPokerTournament(tournament, () => true, 100000)
  const [first, second] = tournament.pokerTables.tables
  const actorId = first.gameState.currentPlayerId
  const untouchedHandNumber = second.gameState.handNumber
  const untouchedCurrentPlayer = second.gameState.currentPlayerId

  applyPokerAction(tournament, actorId, 'fold', undefined, 100001)

  assert.equal(first.gameState.players[actorId].folded, true)
  assert.equal(second.gameState.handNumber, untouchedHandNumber)
  assert.equal(second.gameState.currentPlayerId, untouchedCurrentPlayer)
})

test('when eight players remain, all tables merge into a single final table', () => {
  const tournament = makeTournament(9)
  startPokerTournament(tournament, () => true, 100000)
  const eliminatedId = tournament.pokerTables.tables[1].playerIds.at(-1)

  for (const table of tournament.pokerTables.tables) {
    table.gameState.phase = 'finished'
    table.gameState.finishedAt = 100000
    table.gameState.pot = 0
  }
  const eliminatedTable = tournament.pokerTables.tables.find((table) => table.playerIds.includes(eliminatedId))
  eliminatedTable.gameState.players[eliminatedId].stack = 0
  tournament.pokerStacks[eliminatedId] = 0

  const advanced = maybeAutoStartPoker(tournament, () => true, 1, 105000, userInfo)

  assert.equal(advanced, true)
  assert.equal(tournament.pokerTables.tables.length, 1)
  assert.equal(tournament.pokerTables.finalTable, true)
  assert.equal(tournament.pokerTables.tables[0].name, 'Финальный стол')
  assert.equal(tournament.pokerTables.tables[0].playerIds.length, 8)
  assert.ok(tournament.pokerTables.tables[0].gameState.phase === 'preflop')
})

test('multi-table tournament finalizes after only one player has chips', () => {
  const tournament = makeTournament(9)
  startPokerTournament(tournament, () => true, 100000)
  const winnerId = tournament.participants[0]

  for (const table of tournament.pokerTables.tables) {
    table.gameState.phase = 'finished'
    table.gameState.finishedAt = 100000
    table.gameState.pot = 0
    for (const player of Object.values(table.gameState.players)) player.stack = 0
  }
  const winnerTable = tournament.pokerTables.tables.find((table) => table.playerIds.includes(winnerId))
  winnerTable.gameState.players[winnerId].stack = 5000

  const advanced = maybeAutoStartPoker(tournament, () => true, 1, 105000, userInfo)

  assert.equal(advanced, true)
  assert.equal(tournament.status, 'finished')
  assert.equal(tournament.finalStandings[0].id, winnerId)
  assert.equal(tournament.finalStandings[0].stack, 5000)
  assert.equal(tournament.finalStandings.length, 9)
})
