import test from 'node:test'
import assert from 'node:assert/strict'
import { canCreateTournament, getUserRole } from '../roles.js'

const context = {
  ownerId: 1,
  banned: [9],
  globalAdmins: [2],
  tournaments: [{ id: 'one', admins: [3] }]
}

test('global roles remain distinct from tournament-scoped administrators', () => {
  assert.equal(getUserRole(1, context), 'owner')
  assert.equal(getUserRole(2, context), 'admin')
  assert.equal(getUserRole(3, context), 'tournament_admin')
  assert.equal(getUserRole(4, context), 'participant')
  assert.equal(getUserRole(9, context), 'banned')
})

test('only owner and appointed global administrators can create tournaments', () => {
  assert.equal(canCreateTournament(1, context.ownerId, context.globalAdmins), true)
  assert.equal(canCreateTournament(2, context.ownerId, context.globalAdmins), true)
  assert.equal(canCreateTournament(3, context.ownerId, context.globalAdmins), false)
  assert.equal(canCreateTournament(4, context.ownerId, context.globalAdmins), false)
})

test('archived tournaments do not grant scoped administrator roles', () => {
  const archivedContext = { ...context, tournaments: [{ id: 'old', admins: [77], archivedAt: '2026-12-25T12:00:00.000Z' }] }
  assert.equal(getUserRole(77, archivedContext), 'participant')
})
