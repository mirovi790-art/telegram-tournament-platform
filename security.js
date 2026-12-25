/**
 * Shared access policy for tournament visibility.
 * Public tournaments can be discovered by authenticated users.
 * Private tournaments are visible only to the owner, tournament staff,
 * registered participants, and users with a pending join request.
 * Archived tournaments are hidden from every active API.
 */
export function canViewTournament(tournament, userId, ownerId) {
  if (!tournament || tournament.archivedAt) return false
  if (tournament.visibility !== 'private') return true
  if (Number(userId) === Number(ownerId)) return true
  if (Number(tournament.createdBy) === Number(userId)) return true
  if (Array.isArray(tournament.admins) && tournament.admins.some((id) => Number(id) === Number(userId))) return true
  if (Array.isArray(tournament.participants) && tournament.participants.some((id) => Number(id) === Number(userId))) return true
  return Array.isArray(tournament.joinRequests) &&
    tournament.joinRequests.some((request) => Number(request?.userId) === Number(userId))
}
