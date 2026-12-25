import test from 'node:test'
import assert from 'node:assert/strict'
import { startScheduledTournament } from '../schedule.js'

function pokerTournament(overrides = {}) {
  return {
    id: 'scheduled-poker',
    gameType: 'poker',
    status: 'scheduled',
    startAt: '2026-12-25T10:00:00.000Z',
    participants: [11, 22],
    pokerConfig: { startingStack: 1000, smallBlind: 10, bigBlind: 20 },
    ...overrides
  }
}

test('does not start before the scheduled time', () => {
  const tournament = pokerTournament()
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T09:59:59.000Z') }), false)
  assert.equal(tournament.status, 'scheduled')
})

test('starts a poker tournament when the time has arrived and two users are eligible', () => {
  const tournament = pokerTournament()
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:00:00.000Z') }), true)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.gameState.phase, 'preflop')
  assert.equal(tournament.gameState.handNumber, 1)
  assert.equal(Object.keys(tournament.gameState.players).length, 2)
})

test('leaves scheduled poker open for registrations when fewer than two users are ready', () => {
  const tournament = pokerTournament({ participants: [11] })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:01:00.000Z') }), false)
  assert.equal(tournament.status, 'scheduled')
})

test('starts a Durak tournament at schedule time and initializes private hands', () => {
  const tournament = pokerTournament({ gameType: 'durak', participants: [11, 22] })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:00:00.000Z'), randomInt: () => 0 }), true)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.gameState.gameType, 'durak')
  assert.equal(tournament.gameState.players[0].hand.length, 6)
})

test('opens legacy poker tournament with more participants than a supported table', () => {
  const tournament = pokerTournament({ participants: Array.from({ length: 9 }, (_, i) => i + 1) })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:00:00.000Z') }), true)
  assert.equal(tournament.status, 'open')
  assert.equal(tournament.gameState, undefined)
})

test('starts a wheel tournament at the scheduled time with its registered players', () => {
  const tournament = pokerTournament({ gameType: 'wheel', participants: [11, 22] })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:00:00.000Z'), randomInt: () => 0 }), true)
  assert.equal(tournament.status, 'live')
  assert.equal(tournament.gameState.gameType, 'wheel')
  assert.equal(tournament.gameState.phase, 'active')
})

test('keeps scheduled wheel open when fewer than two players have joined', () => {
  const tournament = pokerTournament({ gameType: 'wheel', participants: [11] })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T10:00:00.000Z') }), false)
  assert.equal(tournament.status, 'scheduled')
})

test('archived scheduled tournaments do not auto-start', () => {
  const tournament = pokerTournament({ archivedAt: '2026-12-25T12:00:00.000Z' })
  assert.equal(startScheduledTournament(tournament, { now: Date.parse('2026-12-25T11:00:00.000Z') }), false)
  assert.equal(tournament.status, 'scheduled')
  assert.equal(tournament.gameState, undefined)
})

test('disabled game modes remain scheduled until re-enabled', () => {
  const tournament = pokerTournament()
  const disabled = { poker: false, durak: true, wheel: true }
  assert.equal(startScheduledTournament(tournament, {
    now: Date.parse('2026-12-25T10:01:00.000Z'),
    enabledGames: disabled
  }), false)
  assert.equal(tournament.status, 'scheduled')
  assert.equal(tournament.gameState, undefined)
  assert.equal(startScheduledTournament(tournament, {
    now: Date.parse('2026-12-25T10:01:00.000Z'),
    enabledGames: { ...disabled, poker: true }
  }), true)
  assert.equal(tournament.status, 'live')
})
