export const GAME_TYPES = ['poker', 'durak', 'wheel']

export function defaultPlatformSettings() {
  return {
    enabledGames: { poker: true, durak: true, wheel: true }
  }
}

export function normalizePlatformSettings(input) {
  const defaults = defaultPlatformSettings()
  const provided = input?.enabledGames && typeof input.enabledGames === 'object'
    ? input.enabledGames
    : {}
  return {
    enabledGames: Object.fromEntries(
      GAME_TYPES.map((game) => [
        game,
        typeof provided[game] === 'boolean' ? provided[game] : defaults.enabledGames[game]
      ])
    )
  }
}

export function updateGameAvailability(settings, gameType, enabled) {
  if (!GAME_TYPES.includes(gameType)) return { ok: false, error: 'Неизвестный игровой режим' }
  if (typeof enabled !== 'boolean') return { ok: false, error: 'Ожидалось логическое значение' }
  const normalized = normalizePlatformSettings(settings)
  normalized.enabledGames[gameType] = enabled
  return { ok: true, settings: normalized }
}

export function isGameEnabled(settings, gameType) {
  if (!GAME_TYPES.includes(gameType)) return false
  return normalizePlatformSettings(settings).enabledGames[gameType]
}
