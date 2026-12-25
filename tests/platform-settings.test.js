import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultPlatformSettings, normalizePlatformSettings, updateGameAvailability, isGameEnabled } from '../platform-settings.js'

test('all games are enabled by default', () => {
  assert.deepEqual(defaultPlatformSettings(), {
    enabledGames: { poker: true, durak: true, wheel: true }
  })
})

test('normalizes missing and invalid settings safely', () => {
  assert.deepEqual(normalizePlatformSettings({ enabledGames: { poker: false, durak: 'false' } }), {
    enabledGames: { poker: false, durak: true, wheel: true }
  })
})

test('owner can change only known game availability values', () => {
  const settings = defaultPlatformSettings()
  const updated = updateGameAvailability(settings, 'durak', false)
  assert.equal(updated.ok, true)
  assert.equal(isGameEnabled(updated.settings, 'durak'), false)
  assert.equal(isGameEnabled(updated.settings, 'poker'), true)
  assert.equal(updateGameAvailability(settings, 'unlisted', false).ok, false)
  assert.equal(updateGameAvailability(settings, 'wheel', 'off').ok, false)
})

test('normalization does not mutate the supplied settings object', () => {
  const input = { enabledGames: { poker: true, durak: true, wheel: false } }
  const copy = structuredClone(input)
  updateGameAvailability(input, 'poker', false)
  assert.deepEqual(input, copy)
})
