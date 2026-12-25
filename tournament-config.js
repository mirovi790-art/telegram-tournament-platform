const MAX_PLACE_REWARD_LENGTH = 100
const MAX_RULES_LENGTH = 5000
const MAX_DESCRIPTION_LENGTH = 2000

export function normalizePlaceRewards(input, gameType) {
  const maxPlace = gameType === 'poker' ? 100 : gameType === 'durak' ? 6 : 50
  const rewards = new Map()
  for (const raw of (Array.isArray(input) ? input.slice(0, 50) : [])) {
    const place = Number(raw?.place)
    const reward = String(raw?.reward || '').trim().slice(0, MAX_PLACE_REWARD_LENGTH)
    if (!Number.isSafeInteger(place) || place < 1 || place > maxPlace || !reward || rewards.has(place)) continue
    rewards.set(place, reward)
  }
  return [...rewards.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([place, reward]) => ({ place, reward }))
}

export function normalizeTournamentText(value, maxLength) {
  return String(value || '').trim().slice(0, maxLength)
}

export function normalizeTournamentDescription(value) {
  return normalizeTournamentText(value, MAX_DESCRIPTION_LENGTH)
}

export function normalizeTournamentRules(value) {
  return normalizeTournamentText(value, MAX_RULES_LENGTH)
}
