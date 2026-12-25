import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizePlaceRewards, normalizeTournamentDescription, normalizeTournamentRules } from '../tournament-config.js'

test('place rewards are normalized, sorted and limited by game mode', () => {
  const rewards = normalizePlaceRewards([
    { place: 2, reward: ' Silver medal ' },
    { place: 1, reward: 'Champion title' },
    { place: 2, reward: 'Duplicate should be ignored' },
    { place: 9, reward: 'Not possible at one poker table' },
    { place: 0, reward: 'Invalid place' },
    { place: 3, reward: '   ' }
  ], 'poker')
  assert.deepEqual(rewards, [
    { place: 1, reward: 'Champion title' },
    { place: 2, reward: 'Silver medal' }
  ])
})

test('Durak and wheel allow only place ranges supported by their player caps', () => {
  assert.deepEqual(normalizePlaceRewards([{ place: 7, reward: 'Reward' }], 'durak'), [])
  assert.deepEqual(normalizePlaceRewards([{ place: 50, reward: 'Top-50 badge' }], 'wheel'), [
    { place: 50, reward: 'Top-50 badge' }
  ])
})

test('place reward labels are capped and only text labels are returned', () => {
  const reward = 'x'.repeat(150)
  const [item] = normalizePlaceRewards([{ place: 1, reward, amount: 1000 }], 'wheel')
  assert.equal(item.reward.length, 100)
  assert.equal('amount' in item, false)
})

test('rules and descriptions are trimmed and size-limited', () => {
  assert.equal(normalizeTournamentDescription('  hello  '), 'hello')
  assert.equal(normalizeTournamentDescription('a'.repeat(2100)).length, 2000)
  assert.equal(normalizeTournamentRules(' rules '), 'rules')
  assert.equal(normalizeTournamentRules('x'.repeat(6000)).length, 5000)
})
