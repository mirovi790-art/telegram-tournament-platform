import { Bot, InlineKeyboard } from 'grammy'
import http from 'node:http'

// ⚠️ Сюда потом вставь ссылку с Vercel (вида https://....vercel.app)
// Пока можно оставить как есть — бот запустится, но кнопка откроет заглушку,
// пока не подставишь реальный HTTPS-адрес Mini App.
const WEBAPP_URL = process.env.WEBAPP_URL || 'https://telegram-tournament-platform.vercel.app'

const token = process.env.BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN

if (!token) {
  console.error('Ошибка: не найден BOT_TOKEN в переменных окружения')
  process.exit(1)
}

const bot = new Bot(token)

bot.command('start', async (ctx) => {
  const firstName = ctx.from?.first_name || 'друг'

  const keyboard = new InlineKeyboard().webApp('🎮 Заходи в игру', WEBAPP_URL)

  await ctx.reply(
    `Привет, ${firstName}! 👋\n\nТурниры уже ждут. Нажми кнопку ниже, чтобы открыть приложение.`,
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

// Простой HTTP-сервер на порту 3000 (нужен для Bothost / проверки работы)
const PORT = Number(process.env.PORT) || 3000
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Bot is running')
})

server.listen(PORT, () => {
  console.log(`HTTP сервер слушает порт ${PORT}`)
})

// Запуск бота (long polling)
bot.start({
  onStart: (botInfo) => {
    console.log(`Бот @${botInfo.username} запущен!`)
  },
})
