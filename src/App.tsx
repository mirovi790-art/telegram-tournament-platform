import WebApp from '@twa-dev/sdk'

function App() {
  const user = WebApp.initDataUnsafe?.user
  const firstName = user?.first_name || 'гость'

  return (
    <div className="app">
      <h1>Привет, {firstName}! 👋</h1>
      <p>Это тестовый запуск Telegram Mini App для турниров.</p>

      <div className="card">
        <p><strong>Telegram ID:</strong> {user?.id ?? 'не определён'}</p>
        <p><strong>Username:</strong> {user?.username ? '@' + user.username : 'нет'}</p>
      </div>

      <p className="hint">
        Если ты видишь своё имя — приложение открылось в Telegram и данные пользователя прочитаны.
      </p>
    </div>
  )
}

export default App
