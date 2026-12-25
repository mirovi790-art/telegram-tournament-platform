import test from 'node:test'
import assert from 'node:assert/strict'
import { addToWaitlist, promoteFromWaitlist, removeFromWaitlist, tournamentCapacity } from '../registration.js'

function tournament(overrides = {}) {
  return { gameType: 'wheel', status: 'open', visibility: 'public', maxPlayers: 2, participants: [11, 22], waitlist: [], ...overrides }
}

test('capacity respects game-specific configured limits', () => {
  assert.equal(tournamentCapacity(tournament()), 2)
  assert.equal(tournamentCapacity(tournament({ gameType: 'poker', maxPlayers: 100 }), 8), 8)
})

test('waitlist keeps FIFO order and prevents duplicate entries', () => {
  const t = tournament()
  assert.deepEqual(addToWaitlist(t, 33, '2026-01-01T00:00:00.000Z'), { added: true, position: 1 })
  assert.deepEqual(addToWaitlist(t, 44), { added: true, position: 2 })
  assert.deepEqual(addToWaitlist(t, 33), { added: false, position: 1 })
  assert.deepEqual(t.waitlist.map((entry) => entry.userId), [33, 44])
})

test('promotion fills an open seat with the first eligible queued player', () => {
  const t = tournament({ participants: [11], waitlist: [{ userId: 22 }, { userId: 33 }] })
  assert.equal(promoteFromWaitlist(t), 22)
  assert.deepEqual(t.participants, [11, 22])
  assert.deepEqual(t.waitlist.map((entry) => entry.userId), [33])
})

test('promotion skips invalid, duplicate, and banned queue entries', () => {
  const t = tournament({
    participants: [11],
    waitlist: [{ userId: 0 }, { userId: 11 }, { userId: 22 }, { userId: 33 }]
  })
  assert.equal(promoteFromWaitlist(t, { eligible: (id) => id !== 22 }), 33)
  assert.deepEqual(t.participants, [11, 33])
  assert.deepEqual(t.waitlist, [])
})

test('waitlist is not promoted after registration closes or for private tournaments', () => {
  const closed = tournament({ status: 'live', participants: [11], waitlist: [{ userId: 22 }] })
  assert.equal(promoteFromWaitlist(closed), null)
  const privateTournament = tournament({ visibility: 'private', participants: [11], waitlist: [{ userId: 22 }] })
  assert.equal(promoteFromWaitlist(privateTournament), null)
})

test('waitlist remains intact when promotion is temporarily disabled', () => {
  const t = tournament({ participants: [11], waitlist: [{ userId: 22 }, { userId: 33 }] })
  assert.equal(promoteFromWaitlist(t, { canPromote: () => false }), null)
  assert.deepEqual(t.waitlist.map((entry) => entry.userId), [22, 33])
  assert.deepEqual(t.participants, [11])
})
