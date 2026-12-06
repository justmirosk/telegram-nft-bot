const { liveArenaDestination } = require('./arenaDestination')
const PREVIEW = 'https://gems-testnet.beaniscrolls.site'
const COMMAND = /^\/bwid16(?:@([A-Za-z0-9_]{5,32}))?\s*$/i
const MAX_PNG = 5 * 1024 * 1024
const PNG = Buffer.from([137,80,78,71,13,10,26,10])

async function captureBeastCard({ key, chromium = require('playwright-core').chromium }) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1086, height: 1448 }, deviceScaleFactor: 1 })
    const endpoint = PREVIEW + '/api/beast-card/telegram?id=16'
    await page.route(endpoint, async route => {
      // Fetch without redirects. Never forward the bearer to any other path or origin.
      const response = await route.fetch({
        headers: { ...route.request().headers(), authorization: 'Bearer ' + key },
        maxRedirects: 0, timeout: 42000,
      })
      if (response.status() === 200) return route.fulfill({ response })
      return route.fulfill({ status: 503, body: 'Card unavailable' })
    })
    await page.goto(PREVIEW + '/telegram/beast-card', { waitUntil: 'domcontentloaded', timeout: 25000 })
    await page.locator('main[data-card-status="ready"], main[data-card-status="error"]').waitFor({ timeout: 45000 })
    const ready = page.locator('main[data-card-status="ready"] canvas')
    if (!await ready.count()) throw Error('Card unavailable')
    const image = await ready.evaluate(canvas => canvas.toDataURL('image/png').split(',')[1])
    const png = Buffer.from(image, 'base64')
    if (png.length < 24 || png.length > MAX_PNG || !png.subarray(0,8).equals(PNG) || png.readUInt32BE(16) !== 1086 || png.readUInt32BE(20) !== 1448) throw Error('Invalid card PNG')
    return png
  } finally { await browser.close() }
}

function registerBeastCards(bot, { env = process.env, capture = captureBeastCard } = {}) {
  const key = env.BEAST_CARD_TELEGRAM_TEST_KEY
  if (env.BEAST_CARD_TELEGRAM_TEST_ENABLED !== 'true' || typeof key !== 'string' || key.length < 32) return null
  let destinations
  try { destinations = JSON.parse(env.PUBLISH_DESTINATIONS || '{}') } catch { return null }
  const target = destinations?.['beaniscrolls-test']
  const chat = String(target?.chat_id || '')
  if (!/^-[1-9]\d*$/.test(chat)) return null
  // Fail closed if there is any evidence the test alias shares a live chat.
  if (Object.entries(destinations).some(([alias,item]) => alias !== 'beaniscrolls-test' && String(item?.chat_id || '') === chat)) return null
  let live
  try { live = liveArenaDestination(env).chat_id } catch { return null }
  if ([live, env.BOSS_RAID_LIVE_CHAT_ID].filter(Boolean).map(String).includes(chat)) return null
  const thread = target.message_thread_id == null ? null : Number(target.message_thread_id)
  if (thread !== null && (!Number.isSafeInteger(thread) || thread < 1)) return null
  let lastAttempts = new Map(), active = false
  const handler = async (msg, match) => {
    if (!['group','supergroup'].includes(msg.chat?.type) || String(msg.chat.id) !== chat ||
      (thread !== null && msg.message_thread_id !== thread) || msg.from?.is_bot || msg.sender_chat ||
      !Number.isSafeInteger(msg.message_id) || msg.message_id < 1) return
    const suffix = match?.[1]
    if (suffix) {
      try { if ((await bot.getMe()).username?.toLowerCase() !== suffix.toLowerCase()) return } catch { return }
    }
    if (active || lastAttempts.has(msg.message_id)) return
    lastAttempts.set(msg.message_id, true)
    if (lastAttempts.size > 256) lastAttempts.delete(lastAttempts.keys().next().value)
    active = true
    const options = { reply_to_message_id: msg.message_id, ...(msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}) }
    try {
      let photo
      try { photo = await capture({ key }) } catch {
        await bot.sendMessage(chat, 'Could not render Spindlehart’s test card. Try /bwid16 again in a new message.', options).catch(() => {})
        return
      }
      // Do not retry an uncertain photo delivery.
      const buttons = { inline_keyboard: [[
        { text: 'View Bestiary', url: PREVIEW + '/sanctuary/bestiary?beast=16' },
        { text: 'Challenge Beast', url: PREVIEW + '/sanctuary/arena?opponent=16' },
      ]] }
      await bot.sendPhoto(chat, photo, { ...options, reply_markup: buttons }, { filename: 'beast-16.png', contentType: 'image/png' }).then(() => console.info('[beast-card-pilot] private /bwid16 photo delivered'), () => console.warn('[beast-card-pilot] private photo delivery was not confirmed'))
    } finally { active = false }
  }
  bot.onText(COMMAND, handler)
  console.info('[beast-card-pilot] private /bwid16 enabled')
  return { handler }
}
module.exports = { registerBeastCards, captureBeastCard }
