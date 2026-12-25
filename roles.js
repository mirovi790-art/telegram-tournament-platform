export function getUserRole(userId, { ownerId, banned = [], globalAdmins = [], tournaments = [] }) {
  const id = Number(userId)
  if (id === Number(ownerId)) return 'owner'
  if (banned.includes(id)) return 'banned'
  if (globalAdmins.includes(id)) return 'admin'
  if (tournaments.some((t) => !t.archivedAt && Array.isArray(t.admins) && t.admins.includes(id))) return 'tournament_admin'
  return 'participant'
}

export function canCreateTournament(userId, ownerId, globalAdmins = []) {
  const id = Number(userId)
  return id === Number(ownerId) || globalAdmins.includes(id)
}
