export function archiveTournament(tournament, userId, archivedAt = new Date().toISOString()) {
  if (!tournament) return { ok: false, error: 'Турнир не найден', code: 'not_found' }
  if (tournament.archivedAt) return { ok: false, error: 'Турнир уже находится в архиве', code: 'already_archived' }
  if (tournament.status === 'live') return { ok: false, error: 'Сначала завершите или отмените активный турнир', code: 'active' }
  tournament.archivedAt = archivedAt
  tournament.archivedBy = Number(userId)
  return { ok: true }
}

export function restoreTournament(tournament) {
  if (!tournament) return { ok: false, error: 'Турнир не найден', code: 'not_found' }
  if (!tournament.archivedAt) return { ok: false, error: 'Турнир не находится в архиве', code: 'not_archived' }
  delete tournament.archivedAt
  delete tournament.archivedBy
  return { ok: true }
}

export function permanentlyDeleteArchivedTournament(tournaments, tournamentId) {
  const index = tournaments.findIndex((t) => t.id === tournamentId)
  if (index < 0) return { ok: false, error: 'Турнир не найден', code: 'not_found' }
  if (!tournaments[index].archivedAt) return { ok: false, error: 'Сначала переместите турнир в архив', code: 'not_archived' }
  const [deleted] = tournaments.splice(index, 1)
  return { ok: true, tournament: deleted }
}
