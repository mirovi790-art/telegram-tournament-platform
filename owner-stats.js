export function buildOwnerStatistics(db, generatedAt = new Date().toISOString()) {
  const tournaments = Array.isArray(db?.tournaments) ? db.tournaments : []
  const archived = tournaments.filter((t) => !!t.archivedAt)
  const active = tournaments.filter((t) => !t.archivedAt)
  const byGame = { poker: 0, durak: 0, wheel: 0 }
  const byStatus = { draft: 0, scheduled: 0, open: 0, live: 0, finished: 0, cancelled: 0 }
  const participantIds = new Set()
  let registrations = 0

  for (const tournament of active) {
    if (Object.hasOwn(byGame, tournament.gameType)) byGame[tournament.gameType]++
    if (Object.hasOwn(byStatus, tournament.status)) byStatus[tournament.status]++
    const participants = Array.isArray(tournament.participants) ? tournament.participants : []
    registrations += participants.length
    for (const id of participants) participantIds.add(Number(id))
  }

  return {
    generatedAt,
    usersCount: Object.keys(db?.users || {}).length,
    bannedUsersCount: Array.isArray(db?.banned) ? db.banned.length : 0,
    globalAdminsCount: Array.isArray(db?.globalAdmins) ? db.globalAdmins.length : 0,
    announcementsCount: Array.isArray(db?.announcements) ? db.announcements.length : 0,
    tournaments: {
      total: tournaments.length,
      active: active.length,
      archived: archived.length,
      byStatus
    },
    byGame,
    registrations,
    uniqueParticipants: participantIds.size
  }
}
