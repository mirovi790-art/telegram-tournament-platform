import { useCallback, useEffect, useMemo, useState } from 'react'
import WebApp from '@twa-dev/sdk'

type Role = 'owner' | 'admin' | 'participant' | 'banned' | 'guest'

interface TgUser {
  id: number
  firstName?: string
  lastName?: string
  username?: string
  photoUrl?: string
}

interface MeResponse {
  authenticated: boolean
  role: Role
  isOwner: boolean
  ownerId: number
  user: TgUser | null
}

interface ParticipantInfo {
  id: number
  firstName: string
  username: string
}

interface Tournament {
  id: string
  title: string
  description: string
  rules: string
  gameType: 'wheel' | 'poker'
  status: 'draft' | 'scheduled' | 'open' | 'live' | 'finished' | 'cancelled'
  startAt: string
  endAt: string | null
  createdBy: number
  admins: number[]
  participants: number[]
  createdAt: string
  participantsCount?: number
  participantsInfo?: ParticipantInfo[]
  joined?: boolean
  canManage?: boolean
}

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик',
  scheduled: 'Запланирован',
  open: 'Открыт',
  live: 'Идёт',
  finished: 'Завершён',
  cancelled: 'Отменён',
}

const GAME_LABELS: Record<Tournament['gameType'], string> = {
  wheel: 'Колесо',
  poker: 'Покер',
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = WebApp.initData || ''
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(initData ? { 'X-Telegram-Init-Data': initData } : {}),
      ...(options.headers || {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(data?.error || `Ошибка запроса (${res.status})`)
  }
  return data as T
}

function formatDate(iso: string | null) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return iso
  }
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}

function App() {
  const [me, setMe] = useState<MeResponse | null>(null)
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tab, setTab] = useState<'home' | 'tournaments' | 'profile' | 'owner'>('home')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newRules, setNewRules] = useState('')
  const [newStartAt, setNewStartAt] = useState('')
  const [newStatus, setNewStatus] = useState<Tournament['status']>('open')

  useEffect(() => {
    try {
      WebApp.setHeaderColor('#160F26')
      WebApp.setBackgroundColor('#160F26')
    } catch {}
  }, [])

  const loadData = useCallback(async (silent = false) => {
    try {
      if (!silent) setError(null)
      const meData = await apiFetch<MeResponse>('/api/me')
      setMe(meData)
      if (meData.authenticated && meData.role !== 'banned') {
        const listData = await apiFetch<{ tournaments: Tournament[] }>('/api/tournaments')
        setTournaments(listData.tournaments)
      } else {
        setTournaments([])
      }
    } catch (e: any) {
      if (!silent) setError(e.message || 'Не удалось загрузить данные')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData(false)

    const es = new EventSource('/api/events')
    es.addEventListener('update', () => {
      loadData(true)
    })

    const timer = setInterval(() => {
      loadData(true)
    }, 2000)

    return () => {
      es.close()
      clearInterval(timer)
    }
  }, [loadData])

  const showTempNotice = (text: string) => {
    setNotice(text)
    setTimeout(() => setNotice(null), 2500)
  }

  const selectedTournament = useMemo(
    () => tournaments.find((t) => t.id === selectedId) || null,
    [tournaments, selectedId]
  )

  const handleJoin = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/join`, { method: 'POST' })
      showTempNotice('Вы вступили в турнир')
      setSelectedId(id)
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleLeave = async (id: string) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' })
      showTempNotice('Вы вышли из турнира')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleStatusChange = async (id: string, status: Tournament['status']) => {
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      showTempNotice('Статус обновлён')
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = window.confirm('Удалить турнир без возможности восстановления?')
    if (!confirmed) return
    try {
      setError(null)
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' })
      showTempNotice('Турнир удалён')
      if (selectedId === id) setSelectedId(null)
      await loadData(true)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTitle.trim()) {
      setError('Введите название турнира')
      return
    }
    try {
      setError(null)
      const res = await apiFetch<{ tournament: Tournament }>('/api/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          gameType: newType,
          description: newDesc.trim(),
          rules: newRules.trim(),
          status: newStatus,
          startAt: newStartAt ? new Date(newStartAt).toISOString() : undefined,
        }),
      })
      setNewTitle('')
      setNewDesc('')
      setNewRules('')
      setNewStartAt('')
      setNewStatus('open')
      setShowCreate(false)
      showTempNotice('Турнир создан')
      setTab('tournaments')
      await loadData(true)
      if (res?.tournament?.id) setSelectedId(res.tournament.id)
    } catch (e: any) {
      setError(e.message)
    }
  }

  const activeTournaments = useMemo(
    () => tournaments.filter((t) => t.status === 'open' || t.status === 'live' || t.status === 'scheduled'),
    [tournaments]
  )

  if (loading) {
    return (
      <div className="app">
        <div className="card">
          <p>Загрузка турниров...</p>
        </div>
      </div>
    )
  }

  const displayName = me?.user?.firstName || WebApp.initDataUnsafe?.user?.first_name || 'гость'
  const roleLabel =
    me?.role === 'owner'
      ? 'Владелец платформы'
      : me?.role === 'admin'
      ? 'Администратор'
      : me?.role === 'banned'
      ? 'Доступ ограничен'
      : me?.authenticated
      ? 'Участник'
      : 'Гость (открыто вне Telegram)'

  return (
    <div className="app">
      {notice && <div className="toast">{notice}</div>}

      {error && (
        <div className="error-box">
          <span>{error}</span>
          <button onClick={() => setError(null)}>×</button>
        </div>
      )}

      {/* ==== ГЛАВНАЯ ==== */}
      {tab === 'home' && (
        <>
          <div className="hero-card">
            <h1>Привет, {displayName}! 👋</h1>
            <p className="role-pill">{roleLabel}</p>
          </div>

          <div className="card">
            <p><strong>Актуальные турниры:</strong> {activeTournaments.length}</p>
            <p className="hint">Список обновляется в реальном времени.</p>
          </div>

          {activeTournaments.length > 0 ? (
            <div className="card highlight-card">
              <p><strong>Ближайший турнир:</strong></p>
              <p className="tournament-title">{activeTournaments[0].title}</p>
              <p className="hint">
                {GAME_LABELS[activeTournaments[0].gameType]} · {STATUS_LABELS[activeTournaments[0].status]} · Участников: {activeTournaments[0].participantsCount ?? 0}
              </p>
              <button className="primary-btn" onClick={() => setTab('tournaments')}>
                Перейти к турнирам
              </button>
            </div>
          ) : (
            <div className="card">
              <p>Пока нет активных турниров.</p>
            </div>
          )}
        </>
      )}

      {/* ==== ТУРНИРЫ ==== */}
      {tab === 'tournaments' && (
        <>
          <div className="row-between">
            <h1>Турниры</h1>
            {me?.isOwner && (
              <button className="orange-btn small" onClick={() => setShowCreate((v) => !v)}>
                + Создать
              </button>
            )}
          </div>

          {me?.role === 'banned' && (
            <div className="card">
              <p>Ваш доступ к платформе ограничен владельцем.</p>
            </div>
          )}

          {!me?.authenticated && (
            <div className="card">
              <p>Откройте приложение через кнопку в Telegram-боте, чтобы участвовать в турнирах.</p>
            </div>
          )}

          {showCreate && me?.isOwner && (
            <form className="card form" onSubmit={handleCreate}>
              <h2>Новый турнир</h2>
              <label>
                Название
                <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="Например: Колесо удачи" />
              </label>
              <label>
                Игра
                <select value={newType} onChange={(e) => setNewType(e.target.value as 'wheel' | 'poker')}>
                  <option value="wheel">Колесо</option>
                  <option value="poker">Покер</option>
                </select>
              </label>
              <label>
                Описание
                <textarea value={newDesc} onChange={(e) => setNewDesc(e.target.value)} rows={2} />
              </label>
              <label>
                Правила
                <textarea value={newRules} onChange={(e) => setNewRules(e.target.value)} rows={2} />
              </label>
              <label>
                Время начала
                <input type="datetime-local" value={newStartAt} onChange={(e) => setNewStartAt(e.target.value)} />
              </label>
              <label>
                Статус при создании
                <select value={newStatus} onChange={(e) => setNewStatus(e.target.value as Tournament['status'])}>
                  <option value="draft">Черновик</option>
                  <option value="scheduled">Запланирован</option>
                  <option value="open">Открыт для участия</option>
                </select>
              </label>
              <div className="row-gap">
                <button type="submit" className="primary-btn">Создать</button>
                <button type="button" className="secondary-btn" onClick={() => setShowCreate(false)}>Отмена</button>
              </div>
            </form>
          )}

          {tournaments.length === 0 && me?.authenticated && (
            <div className="card">
              <p>Турниров пока нет.</p>
            </div>
          )}

          {tournaments.map((t) => (
            <div key={t.id} className="card tournament-card">
              <div className="row-between">
                <strong className="tournament-title">{t.title}</strong>
                <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
              </div>

              <p className="hint">
                {GAME_LABELS[t.gameType]} · Старт: {formatDate(t.startAt)} · Участников: <strong>{t.participantsCount ?? t.participants.length}</strong>
              </p>

              {t.description && <p className="desc">{t.description}</p>}

              {/* Мини-список участников */}
              {t.participantsInfo && t.participantsInfo.length > 0 && (
                <div className="participants-row">
                  {t.participantsInfo.slice(0, 5).map((p) => (
                    <div key={p.id} className="participant-chip" title={p.username ? '@' + p.username : p.firstName}>
                      <span className="avatar">{initials(p.firstName)}</span>
                      <span className="pname">{p.firstName}</span>
                    </div>
                  ))}
                  {t.participantsInfo.length > 5 && (
                    <span className="more-participants">+{t.participantsInfo.length - 5}</span>
                  )}
                </div>
              )}

              <div className="row-gap wrap" style={{ marginTop: 10 }}>
                <button className="secondary-btn small-flex" onClick={() => setSelectedId(t.id)}>
                  Открыть комнату
                </button>

                {me?.authenticated && me.role !== 'banned' && (t.status === 'open' || t.status === 'scheduled') && (
                  t.joined ? (
                    <button className="warning-btn small-flex" onClick={() => handleLeave(t.id)}>
                      Выйти
                    </button>
                  ) : (
                    <button className="green-btn small-flex" onClick={() => handleJoin(t.id)}>
                      Вступить
                    </button>
                  )
                )}
              </div>
            </div>
          ))}
        </>
      )}

      {/* ==== ПРОФИЛЬ ==== */}
      {tab === 'profile' && (
        <>
          <h1>Профиль</h1>
          <div className="card profile-card">
            <div className="profile-header">
              <span className="avatar big">{initials(displayName)}</span>
              <div>
                <p><strong>{displayName}</strong></p>
                <p className="hint">{roleLabel}</p>
              </div>
            </div>
            <p><strong>Telegram ID:</strong> {me?.user?.id ?? WebApp.initDataUnsafe?.user?.id ?? '—'}</p>
            <p><strong>Username:</strong> {me?.user?.username ? '@' + me.user.username : '—'}</p>
            <p><strong>ID владельца:</strong> {me?.ownerId}</p>
          </div>
          <button className="secondary-btn" onClick={() => loadData(false)}>Обновить данные</button>
        </>
      )}

      {/* ==== ПАНЕЛЬ ВЛАДЕЛЬЦА ==== */}
      {tab === 'owner' && me?.isOwner && (
        <>
          <h1>Панель владельца</h1>
          <div className="card highlight-card">
            <p>Владелец: <strong>@Dimo0nchik</strong> (ID {me.ownerId})</p>
            <p className="hint">Здесь дальше появятся администраторы, жалобы, объявления и журнал действий.</p>
          </div>
          <div className="card">
            <p><strong>Всего турниров:</strong> {tournaments.length}</p>
            <button className="orange-btn" onClick={() => { setTab('tournaments'); setShowCreate(true) }}>
              + Создать турнир
            </button>
          </div>
        </>
      )}

      {/* ==== КОМНАТА ТУРНИРА (МОДАЛКА) ==== */}
      {selectedTournament && (
        <div className="modal-backdrop" onClick={() => setSelectedId(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <h2>{selectedTournament.title}</h2>
              <button className="close-btn" onClick={() => setSelectedId(null)}>×</button>
            </div>

            <div className="row-gap wrap" style={{ marginBottom: 10 }}>
              <span className={`badge status-${selectedTournament.status}`}>
                {STATUS_LABELS[selectedTournament.status]}
              </span>
              <span className="badge badge-purple">
                {GAME_LABELS[selectedTournament.gameType]}
              </span>
            </div>

            <p className="hint">Старт: {formatDate(selectedTournament.startAt)}</p>
            {selectedTournament.description && (
              <p className="desc">{selectedTournament.description}</p>
            )}
            {selectedTournament.rules && (
              <div className="rules-box">
                <strong>Правила:</strong>
                <p>{selectedTournament.rules}</p>
              </div>
            )}

            <div className="participants-box">
              <p><strong>Участники ({selectedTournament.participantsInfo?.length ?? 0}):</strong></p>
              {selectedTournament.participantsInfo && selectedTournament.participantsInfo.length > 0 ? (
                <div className="participants-list">
                  {selectedTournament.participantsInfo.map((p) => (
                    <div key={p.id} className="participant-row">
                      <span className="avatar">{initials(p.firstName)}</span>
                      <span>{p.firstName}</span>
                      {p.username && <span className="hint">@{p.username}</span>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="hint">Пока никто не вступил. Будьте первым!</p>
              )}
            </div>

            {me?.authenticated && me.role !== 'banned' && (selectedTournament.status === 'open' || selectedTournament.status === 'scheduled') && (
              <div style={{ marginTop: 12 }}>
                {selectedTournament.joined ? (
                  <button className="warning-btn" onClick={() => handleLeave(selectedTournament.id)}>
                    Выйти из турнира
                  </button>
                ) : (
                  <button className="green-btn" onClick={() => handleJoin(selectedTournament.id)}>
                    Вступить в турнир
                  </button>
                )}
              </div>
            )}

            {/* Управление для владельца/админа */}
            {selectedTournament.canManage && (
              <div className="manage-box">
                <p className="hint"><strong>Управление турниром:</strong></p>
                <div className="row-gap wrap">
                  {selectedTournament.status !== 'open' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'open')}>Открыть запись</button>
                  )}
                  {selectedTournament.status !== 'live' && selectedTournament.status !== 'finished' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'live')}>Запустить</button>
                  )}
                  {selectedTournament.status !== 'finished' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'finished')}>Завершить</button>
                  )}
                  {selectedTournament.status !== 'cancelled' && (
                    <button className="small-btn" onClick={() => handleStatusChange(selectedTournament.id, 'cancelled')}>Отменить</button>
                  )}
                  {me?.isOwner && (
                    <button className="small-btn danger" onClick={() => handleDelete(selectedTournament.id)}>Удалить</button>
                  )}
                </div>
              </div>
            )}

            <div className="game-placeholder">
              🎮 Игровой экран ({GAME_LABELS[selectedTournament.gameType]}) появится здесь после утверждения правил игры.
            </div>
          </div>
        </div>
      )}

      {/* ==== НИЖНЯЯ НАВИГАЦИЯ ==== */}
      <nav className="bottom-nav">
        <button className={tab === 'home' ? 'active' : ''} onClick={() => setTab('home')}>Главная</button>
        <button className={tab === 'tournaments' ? 'active' : ''} onClick={() => setTab('tournaments')}>Турниры</button>
        <button className={tab === 'profile' ? 'active' : ''} onClick={() => setTab('profile')}>Профиль</button>
        {me?.isOwner && (
          <button className={tab === 'owner' ? 'active' : ''} onClick={() => setTab('owner')}>Владелец</button>
        )}
      </nav>
    </div>
  )
}

export default App
