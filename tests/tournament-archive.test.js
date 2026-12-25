import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveTournament, restoreTournament, permanentlyDeleteArchivedTournament } from '../tournament-archive.js'

function sample(overrides = {}) {
  return { id: 't-1', title: 'Cup', status: 'finished', participants: [11, 22], finalStandings: [{ id: 11, place: 1 }], ...overrides }
}

test('archive preserves results and records who archived the tournament', () => {
  const tournament = sample()
  const originalResults = structuredClone(tournament.finalStandings)
  const result = archiveTournament(tournament, 99, '2026-12-25T12:00:00.000Z')
  assert.deepEqual(result, { ok: true })
  assert.equal(tournament.archivedBy, 99)
  assert.equal(tournament.archivedAt, '2026-12-25T12:00:00.000Z')
  assert.deepEqual(tournament.finalStandings, originalResults)
})

test('cannot archive an active or already archived tournament', () => {
  assert.equal(archiveTournament(sample({ status: 'live' }), 99).code, 'active')
  assert.equal(archiveTournament(sample({ archivedAt: '2026-12-25T00:00:00Z' }), 99).code, 'already_archived')
})

test('restore only clears archive metadata and keeps tournament data', () => {
  const tournament = sample({ archivedAt: '2026-12-25T00:00:00Z', archivedBy: 99 })
  const results = structuredClone(tournament.finalStandings)
  assert.deepEqual(restoreTournament(tournament), { ok: true })
  assert.equal('archivedAt' in tournament, false)
  assert.equal('archivedBy' in tournament, false)
  assert.deepEqual(tournament.finalStandings, results)
  assert.equal(tournament.status, 'finished')
})

test('permanent deletion is restricted to archived tournament records', () => {
  const active = sample({ id: 'active', status: 'open' })
  const archived = sample({ id: 'archived', archivedAt: '2026-12-25T00:00:00Z' })
  const list = [active, archived]
  assert.equal(permanentlyDeleteArchivedTournament(list, 'active').code, 'not_archived')
  assert.equal(list.length, 2)
  const deleted = permanentlyDeleteArchivedTournament(list, 'archived')
  assert.equal(deleted.ok, true)
  assert.deepEqual(list, [active])
  assert.equal(deleted.tournament.id, 'archived')
})

test('missing archive targets return a safe error', () => {
  assert.equal(restoreTournament(null).code, 'not_found')
  assert.equal(permanentlyDeleteArchivedTournament([], 'missing').code, 'not_found')
})
