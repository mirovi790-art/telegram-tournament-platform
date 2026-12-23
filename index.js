import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

// ==== ДАННЫЕ ВЛАДЕЛЬЦА И ПРОЕКТА ====
const OWNER_ID = 7883953756
const OWNER_USERNAME = 'Dimo0nchik'
const WEBAPP_URL = 'https://bot-1798009298-9261-bart0s.bothost.tech'
const BOT_TOKEN = '9110688511:AAF7MPwR6joRu6732IrBuG8hPD0ZwEQ8fvQ'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DIST_DIR = path.join(__dirname, 'dist')

// Если Mini App ещё не собран — собираем прямо при запуске
if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  console.log('Mini App не собран. Запускаю сборку (npm run build)...')
  try {
    execSync('npm run build', { cwd: __dirname, stdio: 'inherit' })
    console.log('Сборка Mini App завершена успешно.')
  } catch (err) {
    console.error('Ошибка сборки Mini App:', err)
  }
}

// ==== БОТ ====
const bot = new Bot(BOT_TOKEN)

bot.command('start', async (ctx) => {
  const firstName = ctx.from?.first_name || 'друг'
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)

  await ctx.reply(
    `Привет, ${firstName}! 👋\n\n` +
    `Добро пожаловать на платформу турниров.\n` +
    `Нажми кнопку ниже, чтобы открыть Mini App и посмотреть доступные турниры.`,
    { reply_markup: keyboard }
  )
})

bot.on('message', async (ctx) => {
  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)
  await ctx.reply('Нажми кнопку ниже, чтобы открыть приложение 👇', {
    reply_markup: keyboard,
  })
})

bot.catch((err) => {
  console.error('Ошибка бота:', err)
})

// ==== HTTP-СЕРВЕР ДЛЯ MINI APP ====
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0])
    let filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath)

    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html')
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<h1>Mini App ещё не собран</h1>')
      return
    }

    const ext = path.extname(filePath).toLowerCase()
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': contentType })
    fs.createReadStream(filePath).pipe(res)
  } catch (err) {
    console.error('HTTP error:', err)
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Internal Server Error')
  }
})

const PORT = Number(process.env.PORT) || 3000
server.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server started on port ${PORT}`)
  console.log(`Владелец: ${OWNER_USERNAME} (${OWNER_ID})`)
  console.log(`Mini App URL: ${WEBAPP_URL}`)
})

// ==== ЗАПУСК БОТА ====
bot.start({
  onStart: (botInfo) => {
    console.log(`Бот @${botInfo.username} запущен!`)
  },
})
