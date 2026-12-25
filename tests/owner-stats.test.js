import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOwnerStatistics } from '../owner-stats.js'

test('owner statistics separate archived tournaments from active metrics', () => {
  const stats = buildOwnerStatistics({
    users: { 1: {}, 2: {}, 3: {} },
    banned: [3],
    globalAdmins: [2],
    announcements: [{ id: 'a' }],
    tournaments: [
      { id: 'p', gameType: 'poker', status: 'live', participants: [1, 2] },
      { id: 'd', gameType: 'durak', status: 'finished', participants: [2, 3] },
      { id: 'w', gameType: 'wheel', status: 'scheduled', participants: [1, 3] },
      { id: 'archived', gameType: 'poker', status: 'finished', archivedAt: '2026-12-25T12:00:00Z', participants: [1] }
    ]
  }, '2026-12-25T13:00:00.000Z')

  assert.equal(stats.generatedAt, '2026-12-25T13:00:00.000Z')
  assert.equal(stats.usersCount, 3)
  assert.equal(stats.bannedUsersCount, 1)
  assert.equal(stats.globalAdminsCount, 1)
  assert.equal(stats.announcementsCount, 1)
  assert.equal(stats.tournaments.total, 4)
  assert.equal(stats.tournaments.active, 3)
  assert.equal(stats.tournaments.archived, 1)
  assert.equal(stats.tournaments.byStatus.live, 1)
  assert.equal(stats.tournaments.byStatus.finished, 1)
  assert.equal(stats.tournaments.byStatus.scheduled, 1)
  assert.deepEqual(stats.byGame, { poker: 1, durak: 1, wheel: 1 })
  assert.equal(stats.registrations, 6)
  assert.equal(stats.uniqueParticipants, 3)
})

test('empty database has stable zero-valued statistics', () => {
  assert.deepEqual(buildOwnerStatistics({}, 'now'), {
    generatedAt: 'now',
    usersCount: 0,
    bannedUsersCount: 0,
    globalAdminsCount: 0,
    announcementsCount: 0,
    tournaments: {
      total: 0,
      active: 0,
      archived: 0,
      byStatus: { draft: 0, scheduled: 0, open: 0, live: 0, finished: 0, cancelled: 0 }
    },
    byGame: { poker: 0, durak: 0, wheel: 0 },
    registrations: 0,
    uniqueParticipants: 0
  })
})
