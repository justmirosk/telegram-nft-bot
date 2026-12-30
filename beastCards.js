const { registerBeastCardChallenge } = require('./beastCardChallenge')
const { createRaidEvidence } = require('./raidEvidence')
const { liveArenaDestination } = require('./arenaDestination')
const PREVIEW = 'https://gems-testnet.beaniscrolls.site'
const PRODUCTION = 'https://beaniscrolls.site'
const COMMAND = /^\/bwid([0-9]{1,78})?(?:@([A-Za-z0-9_]{5,32}))?(?:[ \t]+([0-9]{1,78}))?\s*$/i
const MAX_ID = (1n << 256n) - 1n
function cardId(value) {
  if (typeof value !== 'string' || !/^\d{1,78}$/.test(value)) return null
  const n = BigInt(value)
  return n <= MAX_ID ? String(n) : null
}
class UnmintedBeast extends Error {}
const MAX_PNG = 5 * 1024 * 1024
const PNG = Buffer.from([137,80,78,71,13,10,26,10])

async function captureBeastCard({ key, id, origin = PREVIEW, chromium = require('playwright-core').chromium }) {
  if (![PREVIEW, PRODUCTION].includes(origin)) throw Error('Invalid Beast card origin')
  if (cardId(id) !== id) throw Error('Invalid Beast ID')
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1086, height: 1448 }, deviceScaleFactor: 1 })
    const endpoint = origin + '/api/beast-card/telegram?id=' + id
    let unminted = false
    await page.route(endpoint, async route => {
      // Fetch without redirects. Never forward the bearer to any other path or origin.
      const response = await route.fetch({
        headers: { ...route.request().headers(), authorization: 'Bearer ' + key },
        maxRedirects: 0, timeout: 42000,
      })
      if (response.status() === 200) return route.fulfill({ response })
      unminted = response.status() === 404
      return route.fulfill({ status: 503, body: 'Card unavailable' })
    })
    await page.goto(origin + '/telegram/beast-card?id=' + id, { waitUntil: 'domcontentloaded', timeout: 25000 })
    await page.locator('main[data-card-status="ready"], main[data-card-status="error"]').waitFor({ timeout: 45000 })
    const ready = page.locator('main[data-card-status="ready"] canvas')
    if (unminted) throw new UnmintedBeast()
    if (!await ready.count()) throw Error('Card unavailable')
    const image = await ready.evaluate(canvas => canvas.toDataURL('image/png').split(',')[1])
    const png = Buffer.from(image, 'base64')
    if (png.length < 24 || png.length > MAX_PNG || !png.subarray(0,8).equals(PNG) || png.readUInt32BE(16) !== 1086 || png.readUInt32BE(20) !== 1448) throw Error('Invalid card PNG')
    return png
  } finally { await browser.close() }
}

function testTarget(env) {
  const key = env.BEAST_CARD_TELEGRAM_TEST_KEY
  if (env.BEAST_CARD_TELEGRAM_TEST_ENABLED !== 'true' || typeof key !== 'string' || key.length < 32) return null
  let destinations
  try { destinations = JSON.parse(env.PUBLISH_DESTINATIONS || '{}') } catch { return null }
  const target = destinations?.['beaniscrolls-test']
  const chat = String(target?.chat_id || '')
  if (!/^-[1-9]\d*$/.test(chat)) return null
  if (Object.entries(destinations).some(([alias,item]) => alias !== 'beaniscrolls-test' && String(item?.chat_id || '') === chat)) return null
  let live
  try { live = liveArenaDestination(env).chat_id } catch { return null }
  if ([live, env.BOSS_RAID_LIVE_CHAT_ID].filter(Boolean).map(String).includes(chat)) return null
  const thread = target.message_thread_id == null ? null : Number(target.message_thread_id)
  if (thread !== null && (!Number.isSafeInteger(thread) || thread < 1)) return null
  return { chat, thread, key, origin: PREVIEW, mode:'private' }
}

function productionTarget(env) {
  const key = env.BEAST_CARD_TELEGRAM_LIVE_KEY
  if (env.BEAST_CARD_TELEGRAM_LIVE_ENABLED !== 'true' || typeof key !== 'string' || key.length < 32 || key === env.BEAST_CARD_TELEGRAM_TEST_KEY) return null
  try {
    const live = liveArenaDestination(env)
    const test = JSON.parse(env.PUBLISH_DESTINATIONS || '{}')?.['beaniscrolls-test']
    if (String(test?.chat_id || '') === live.chat_id) return null
    return { chat:live.chat_id, thread:live.message_thread_id, key, origin:PRODUCTION, mode:'live' }
  } catch { return null }
}

async function assignedCard(fetcher, linkedWallet, senderId, key) {
  const wallet = await linkedWallet(senderId)
  if (!wallet) return { code:'NOT_LINKED' }
  const response = await fetcher(PRODUCTION + '/api/beast-card/telegram', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(24000),
    headers:{authorization:'Bearer ' + key, 'content-type':'application/json'},
    body:JSON.stringify({wallet}),
  })
  const data = await response.json()
  if (response.status === 404 && data.code === 'NO_BEAST') return { code:'NO_BEAST' }
  if (response.status === 409 && data.code === 'CHOOSE_BEAST') return { code:'CHOOSE_BEAST' }
  if (!response.ok || cardId(data.tokenId) === null || cardId(data.tokenId) !== data.tokenId) throw Error('Beast card lookup failed')
  return data
}

function cardHandler(bot, capture, { chat, thread, key, origin, mode }, linkedWallet, fetcher, challenge) {
  let lastAttempts = new Map(), active = false
  const handler = async (msg, match) => {
    if (!match || (match[1] && match[3])) return
    const general = msg.message_thread_id == null || msg.message_thread_id === 1
    if (!['group','supergroup'].includes(msg.chat?.type) || String(msg.chat.id) !== chat ||
      msg.from?.is_bot || msg.sender_chat || !Number.isSafeInteger(msg.message_id) || msg.message_id < 1) return
    const raw = match[1] ?? match[3]
    let id = cardId(raw)
    if ((raw != null && id === null) || (raw == null && mode !== 'live')) return
    // Public, numbered lookups can run in any topic of the configured live group.
    // Keep assigned lookups and the private test route in their existing topics.
    if (thread !== null && msg.message_thread_id !== thread && !(mode === 'live' && (general || id !== null))) return
    const suffix = match?.[2]
    if (suffix) {
      try { if ((await bot.getMe()).username?.toLowerCase() !== suffix.toLowerCase()) return } catch { return }
    }
    if (active || lastAttempts.has(msg.message_id)) return
    lastAttempts.set(msg.message_id, true)
    if (lastAttempts.size > 256) lastAttempts.delete(lastAttempts.keys().next().value)
    active = true
    const options = { reply_to_message_id: msg.message_id, ...(!general ? { message_thread_id: msg.message_thread_id } : {}) }
    const reply = (text) => bot.sendMessage(chat, text, options).catch(() => {})
    try {
      if (id === null) {
        const requested = msg.reply_to_message || msg
        const someoneElse = Boolean(msg.reply_to_message && requested.from?.id !== msg.from?.id)
        if (!requested.from || requested.from.is_bot || requested.sender_chat ||
            !/^[1-9][0-9]{0,18}$/.test(String(requested.from.id))) {
          await reply('Reply to a player’s message to see their Beast card.')
          return
        }
        let selection
        try {
          if (!linkedWallet) throw Error('Unavailable')
          selection = await assignedCard(fetcher, linkedWallet, String(requested.from.id), key)
        } catch {
          await reply('Could not look up the Beast card right now. Try /bwid again in a new message.')
          return
        }
        if (!selection.tokenId) {
          const message = someoneElse
            ? 'That player doesn’t have a Beast set up for Telegram Arena.'
            : selection.code === 'NOT_LINKED'
              ? 'Link your Telegram in BeaniScrolls → Profile → Connected Accounts to show your Beast.'
              : selection.code === 'CHOOSE_BEAST'
                ? 'Choose your Telegram Beast in BeaniScrolls → Beasts Arena, then try /bwid again.'
                : 'You don’t have a Beast registered in the Arena yet. Register one in BeaniScrolls, then try /bwid again.'
          await reply(message)
          return
        }
        id = selection.tokenId
      }
      let photo
      try { photo = await capture({ key, id, origin }) } catch (error) {
        const message = error instanceof UnmintedBeast ? `Beast #${id} has not been minted.` : `Could not render Beast #${id}’s card. Try /bwid${id} again in a new message.`
        await reply(message)
        return
      }
      // Do not retry an uncertain photo delivery.
      const buttons = { inline_keyboard: [[
        { text: 'Bestiary', url: origin + '/sanctuary/bestiary?beast=' + id },
        challenge?.button(id) ?? { text: 'Challenge', url: origin + '/sanctuary/arena?opponent=' + id },
      ]] }
      await bot.sendPhoto(chat, photo, { ...options, reply_markup: buttons }, { filename: `beast-${id}.png`, contentType: 'image/png' }).then(() => console.info(`[beast-card] ${mode} Beast #${id} card photo delivered`), () => console.warn(`[beast-card] ${mode} photo delivery was not confirmed`))
    } finally { active = false }
  }
  return handler
}

function registerBeastCards(bot, { env = process.env, capture = captureBeastCard, linkedWallet, fetcher = fetch } = {}) {
  const targets = [testTarget(env), productionTarget(env)].filter(Boolean)
  if (!targets.length) return null
  if (!linkedWallet && targets.some(target => target.mode === 'live') && env.BEANISCROLLS_TELEGRAM_LINK_URL && env.TELEGRAM_LINK_API_SECRET) {
    try {
      linkedWallet = createRaidEvidence({ secret:env.TELEGRAM_LINK_API_SECRET, accountLookup:{
        url:env.BEANISCROLLS_TELEGRAM_LINK_URL, secret:env.TELEGRAM_LINK_API_SECRET,
      }, fetcher }).linkedWallet
    } catch { /* Numbered /bwid commands remain available. */ }
  }
  const challenge = registerBeastCardChallenge(bot,{ env, target:targets.find(t => t.mode === 'live'), linkedWallet, fetcher })
  const routes = new Map(targets.map(target => [target.chat, cardHandler(bot, capture, target, linkedWallet, fetcher, target.mode === 'live' ? challenge : null)]))
  const handler = (msg, match) => routes.get(String(msg.chat?.id))?.(msg, match)
  bot.onText(COMMAND, handler)
  for (const target of targets) console.info(`[beast-card] ${target.mode} /bwid <ID> and /bwid<ID> enabled for all minted Beasts`)
  if (targets.some(target => target.mode === 'live')) console.info(`[beast-card] live numbered cards enabled in all group topics; General/Arena assigned Beast lookup ${linkedWallet ? 'enabled' : 'unavailable'}`)
  return { handler, chatIds: [...routes.keys()] }
}
module.exports = { registerBeastCards, captureBeastCard }
