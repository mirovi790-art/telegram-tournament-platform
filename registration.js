export function tournamentCapacity(tournament, pokerMax = 100) {
  return tournament.gameType === 'poker' ? pokerMax : Math.max(1, Number(tournament.maxPlayers) || 50)
}

export function addToWaitlist(tournament, userId, createdAt = new Date().toISOString()) {
  tournament.waitlist = Array.isArray(tournament.waitlist) ? tournament.waitlist : []
  const id = Number(userId)
  if (tournament.waitlist.some((entry) => Number(entry.userId) === id)) {
    return { added: false, position: tournament.waitlist.findIndex((entry) => Number(entry.userId) === id) + 1 }
  }
  tournament.waitlist.push({ userId: id, createdAt })
  return { added: true, position: tournament.waitlist.length }
}

export function removeFromWaitlist(tournament, userId) {
  const waitlist = Array.isArray(tournament.waitlist) ? tournament.waitlist : []
  const before = waitlist.length
  tournament.waitlist = waitlist.filter((entry) => Number(entry.userId) !== Number(userId))
  return before !== tournament.waitlist.length
}

export function promoteFromWaitlist(tournament, { pokerMax = 100, eligible = () => true, canPromote = () => true } = {}) {
  if (!tournament || !['open', 'scheduled'].includes(tournament.status) || tournament.visibility === 'private' || !canPromote(tournament)) return null
  tournament.waitlist = Array.isArray(tournament.waitlist) ? tournament.waitlist : []
  tournament.participants = Array.isArray(tournament.participants) ? tournament.participants : []
  const capacity = tournamentCapacity(tournament, pokerMax)
  while (tournament.participants.length < capacity && tournament.waitlist.length) {
    const next = tournament.waitlist.shift()
    const userId = Number(next.userId)
    if (!Number.isSafeInteger(userId) || userId <= 0 || tournament.participants.includes(userId) || !eligible(userId)) continue
    tournament.participants.push(userId)
    return userId
  }
  return null
}
