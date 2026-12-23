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
  joined?: boolean
  canManage?: boolean
  isOwner?: boolean
}

const STATUS_LABELS: Record<Tournament['status'], string> = {
  draft: 'Черновик',
  scheduled: 'Запланирован',
  open: 'Открыт для участия',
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

function App() {
  const [me, setMe] = useState<MeResponse | null>(null)
  const [tournaments, setTournaments] = useState<Tournament[]>([])
  const [tab, setTab] = useState<'home' | 'tournaments' | 'profile' | 'owner'>('home')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newType, setNewType] = useState<'wheel' | 'poker'>('wheel')
  const [newDesc, setNewDesc] = useState('')
  const [newRules, setNewRules] = useState('')
  const [newStartAt, setNewStartAt] = useState('')
  const [newStatus, setNewStatus] = useState<Tournament['status']>('open')

  const loadData = useCallback(async () => {
    try {
      setError(null)
      const meData = await apiFetch<MeResponse>('/api/me')
      setMe(meData)
      if (meData.authenticated && meData.role !== 'banned') {
        const listData = await apiFetch<{ tournaments: Tournament[] }>('/api/tournaments')
        setTournaments(listData.tournaments)
      }
    } catch (e: any) {
      setError(e.message || 'Не удалось загрузить данные')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const showTempNotice = (text: string) => {
    setNotice(text)
    setTimeout(() => setNotice(null), 3000)
  }

  const handleJoin = async (id: string) => {
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/join`, { method: 'POST' })
      showTempNotice('Вы записаны на турнир')
      await loadData()
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleLeave = async (id: string) => {
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/leave`, { method: 'POST' })
      showTempNotice('Вы вышли из турнира')
      await loadData()
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleStatusChange = async (id: string, status: Tournament['status']) => {
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      })
      showTempNotice('Статус обновлён')
      await loadData()
    } catch (e: any) {
      setError(e.message)
    }
  }

  const handleDelete = async (id: string) => {
    const confirmed = window.confirm('Удалить турнир без возможности восстановления?')
    if (!confirmed) return
    try {
      await apiFetch(`/api/tournaments/${encodeURIComponent(id)}`, { method: 'DELETE' })
      showTempNotice('Турнир удалён')
      await loadData()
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
      await apiFetch('/api/tournaments', {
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
      await loadData()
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
        <p>Загрузка...</p>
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
          <h1>Привет, {displayName}! 👋</h1>
          <p className="hint">{roleLabel}</p>

          <div className="card">
            <p><strong>Актуальные турниры:</strong> {activeTournaments.length}</p>
            <p className="hint">Выберите раздел внизу экрана.</p>
          </div>

          {activeTournaments.length > 0 ? (
            <div className="card">
              <p><strong>Ближайший турнир:</strong></p>
              <p>{activeTournaments[0].title}</p>
              <p className="hint">
                {GAME_LABELS[activeTournaments[0].gameType]} · {STATUS_LABELS[activeTournaments[0].status]} · {formatDate(activeTournaments[0].startAt)}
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
              <button className="primary-btn small" onClick={() => setShowCreate((v) => !v)}>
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
            <div key={t.id} className="card">
              <div className="row-between">
                <strong>{t.title}</strong>
                <span className={`badge status-${t.status}`}>{STATUS_LABELS[t.status]}</span>
              </div>
              <p className="hint">
                {GAME_LABELS[t.gameType]} · Старт: {formatDate(t.startAt)} · Участников: {t.participantsCount ?? t.participants.length}
              </p>
              {t.description && <p>{t.description}</p>}
              {t.rules && <p className="hint">Правила: {t.rules}</p>}

              {me?.authenticated && me.role !== 'banned' && (
                <div className="row-gap" style={{ marginTop: 10 }}>
                  {t.status === 'open' || t.status === 'scheduled' ? (
                    t.joined ? (
                      <button className="secondary-btn" onClick={() => handleLeave(t.id)}>
                        Выйти из турнира
                      </button>
                    ) : (
                      <button className="primary-btn" onClick={() => handleJoin(t.id)}>
                        Вступить
                      </button>
                    )
                  ) : (
                    <span className="hint">
                      {t.status === 'live' ? 'Турнир уже идёт' : t.status === 'finished' ? 'Турнир завершён' : 'Запись закрыта'}
                    </span>
                  )}
                </div>
              )}

              {t.canManage && (
                <div className="manage-box">
                  <p className="hint"><strong>Управление (владелец/админ):</strong></p>
                  <div className="row-gap wrap">
                    {t.status !== 'open' && (
                      <button className="small-btn" onClick={() => handleStatusChange(t.id, 'open')}>Открыть запись</button>
                    )}
                    {t.status !== 'live' && t.status !== 'finished' && (
                      <button className="small-btn" onClick={() => handleStatusChange(t.id, 'live')}>Запустить</button>
                    )}
                    {t.status !== 'finished' && (
                      <button className="small-btn" onClick={() => handleStatusChange(t.id, 'finished')}>Завершить</button>
                    )}
                    {t.status !== 'cancelled' && (
                      <button className="small-btn" onClick={() => handleStatusChange(t.id, 'cancelled')}>Отменить</button>
                    )}
                    {me?.isOwner && (
                      <button className="small-btn danger" onClick={() => handleDelete(t.id)}>Удалить</button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </>
      )}

      {/* ==== ПРОФИЛЬ ==== */}
      {tab === 'profile' && (
        <>
          <h1>Профиль</h1>
          <div className="card">
            <p><strong>Имя:</strong> {displayName}</p>
            <p><strong>Telegram ID:</strong> {me?.user?.id ?? WebApp.initDataUnsafe?.user?.id ?? '—'}</p>
            <p><strong>Username:</strong> {me?.user?.username ? '@' + me.user.username : '—'}</p>
            <p><strong>Роль:</strong> {roleLabel}</p>
            <p><strong>Владелец платформы ID:</strong> {me?.ownerId}</p>
          </div>
          <button className="secondary-btn" onClick={loadData}>Обновить данные</button>
        </>
      )}

      {/* ==== ПАНЕЛЬ ВЛАДЕЛЬЦА ==== */}
      {tab === 'owner' && me?.isOwner && (
        <>
          <h1>Панель владельца</h1>
          <div className="card">
            <p>Вы вошли как владелец <strong>@{OWNER_USERNAME_FALLBACK}</strong> (ID {me.ownerId}).</p>
            <p className="hint">Здесь позже появятся управление доступом, жалобами, объявлениями и журналом аудита.</p>
          </div>
          <div className="card">
            <p><strong>Всего турниров:</strong> {tournaments.length}</p>
            <button className="primary-btn" onClick={() => { setTab('tournaments'); setShowCreate(true) }}>
              + Создать турнир
            </button>
          </div>
        </>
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

const OWNER_USERNAME_FALLBACK = 'Dimo0nchik'

export default App
