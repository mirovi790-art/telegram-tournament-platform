import test from 'node:test'
import assert from 'node:assert/strict'
import { createBackupId, isValidBackupId, parseBackup, selectBackupIds, serializeBackup } from '../backup-manager.js'

const state = {
  users: { 11: { id: 11, firstName: 'Player' } },
  tournaments: [{ id: 'cup', status: 'finished', finalStandings: [{ id: 11, place: 1 }] }],
  banned: [22],
  globalAdmins: [33],
  muted: [],
  announcements: [{ id: 'a', text: 'Hello' }],
  auditLog: [{ id: 'event-1', action: 'tournament.finish' }],
  settings: { enabledGames: { poker: true, durak: false, wheel: true } }
}

test('serializes a versioned backup with checksum and restores all data', () => {
  const serialized = serializeBackup(state, '2026-12-25T13:00:00.000Z')
  const restored = parseBackup(serialized)
  assert.equal(restored.createdAt, '2026-12-25T13:00:00.000Z')
  assert.deepEqual(restored.state, state)
})

test('checksum detects backup modifications', () => {
  const serialized = serializeBackup(state)
  const changed = serialized.replace('Player', 'Attacker')
  assert.throws(() => parseBackup(changed), /checksum/)
})

test('rejects invalid and unsupported backup documents', () => {
  assert.throws(() => parseBackup('not json'), /JSON/)
  assert.throws(() => parseBackup(JSON.stringify({ format: 'other', schemaVersion: 1 })), /Unsupported/)
  assert.throws(() => serializeBackup({ users: {}, tournaments: 'bad' }), /tournaments/)
})

test('backup identifiers are safe and timestamped', () => {
  const id = createBackupId(new Date('2026-12-25T13:14:15.000Z'), 'a1b2c3d4')
  assert.equal(id, 'global-games-20261225T131415Z-a1b2c3d4.json')
  assert.equal(isValidBackupId(id), true)
  assert.equal(isValidBackupId('../../data.json'), false)
  assert.equal(isValidBackupId('global-games-20261225T131415Z-xyz.json'), false)
})

test('retention keeps only the newest 20 valid backup identifiers', () => {
  const ids = Array.from({ length: 22 }, (_, index) =>
    createBackupId(new Date(Date.UTC(2026, 11, 25, 0, index, 0)), index.toString(16).padStart(8, '0'))
  )
  const result = selectBackupIds([...ids, 'malicious.json'])
  assert.equal(result.keep.length, 20)
  assert.equal(result.remove.length, 2)
  assert.equal(result.keep[0], ids[21])
  assert.equal(result.remove[0], ids[1])
})
