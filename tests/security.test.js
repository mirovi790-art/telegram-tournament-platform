import test from 'node:test'
import assert from 'node:assert/strict'
import { canViewTournament } from '../security.js'

const ownerId = 100
const privateTournament = {
  visibility: 'private',
  createdBy: 200,
  admins: [300],
  participants: [400],
  joinRequests: [{ userId: 500 }],
}

test('public tournament is visible to any authenticated user', () => {
  assert.equal(canViewTournament({ visibility: 'public' }, 999, ownerId), true)
})

test('private tournament is visible to owner, creator, staff, participants and applicants', () => {
  for (const id of [ownerId, 200, 300, 400, 500]) {
    assert.equal(canViewTournament(privateTournament, id, ownerId), true, String(id))
  }
})

test('private tournament is hidden from unrelated users', () => {
  assert.equal(canViewTournament(privateTournament, 999, ownerId), false)
})

test('missing participant/request arrays do not throw or grant access', () => {
  assert.equal(canViewTournament({ visibility: 'private' }, 999, ownerId), false)
})

test('archived tournaments are hidden even from the owner', () => {
  const archivedPublic = { visibility: 'public', archivedAt: '2026-12-25T12:00:00.000Z' }
  const archivedPrivate = { ...privateTournament, archivedAt: '2026-12-25T12:00:00.000Z' }
  for (const id of [ownerId, 200, 300, 400, 500, 999]) {
    assert.equal(canViewTournament(archivedPublic, id, ownerId), false, `public archived: ${id}`)
    assert.equal(canViewTournament(archivedPrivate, id, ownerId), false, `private archived: ${id}`)
  }
})
