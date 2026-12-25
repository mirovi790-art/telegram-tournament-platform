import { MAX_POKER_PLAYERS, initializePokerStacks, normalizePokerConfig, startPokerHand } from './poker-engine.js'
import { createDurakGame } from './durak-engine.js'
import { createWheelGame } from './wheel-engine.js'

export function startScheduledTournament(tournament, {
  now = Date.now(),
  userExists = () => true,
  randomInt,
  enabledGames
} = {}) {
  if (!tournament || tournament.archivedAt || tournament.status !== 'scheduled') return false
  if (enabledGames?.[tournament.gameType] === false) return false
  const startsAt = Date.parse(tournament.startAt || '')
  if (!Number.isFinite(startsAt) || startsAt > now) return false

  const participants = Array.isArray(tournament.participants) ? tournament.participants : []
  if (tournament.gameType === 'poker') {
    const eligible = participants.filter((id) => userExists(id))
    if (eligible.length < 2) return false
    if (eligible.length > MAX_POKER_PLAYERS) {
      tournament.status = 'open'
      return true
    }
    normalizePokerConfig(tournament)
    initializePokerStacks(tournament)
    startPokerHand(tournament, userExists, now)
    tournament.status = 'live'
    return true
  }

  if (tournament.gameType === 'durak') {
    if (participants.length < 2) return false
    if (participants.length > 6) {
      tournament.status = 'open'
      return true
    }
    tournament.gameState = randomInt
      ? createDurakGame(participants, { randomInt })
      : createDurakGame(participants)
    tournament.status = 'live'
    return true
  }

  if (tournament.gameType === 'wheel') {
    if (participants.length < 2) return false
    tournament.gameState = randomInt
      ? createWheelGame(participants, { randomInt })
      : createWheelGame(participants)
    tournament.status = 'live'
    return true
  }

  return false
}
