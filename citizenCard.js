const { captureCitizenCard } = require('./citizenCardCapture')
// Read-only Citizen Profile lookup for verified Telegram accounts.
// Does not grant privileges or expose wallet-private fields.
function register(bot, capture = captureCitizenCard) {
  bot.onText(/^\/citizen(?:@\w+)?\s*$/i, async (msg) => {
    const chatId = msg.chat.id
    // Group cards contain only public profile data for the requesting Telegram user.
    // Never accept a wallet or another Telegram ID from a group command.
    const base = process.env.BEANISCROLLS_TELEGRAM_LINK_URL
    const secret = process.env.TELEGRAM_LINK_API_SECRET
    if (!base || !secret) {
      await bot.sendMessage(chatId, 'Citizen Cards are not available yet. Please try later.')
      return
    }
    try {
      const url = new URL(base)
      url.pathname = '/api/connected-accounts/telegram/citizen'
      url.search = new URLSearchParams({ telegramUserId: String(msg.from.id) }).toString()
      const response = await fetch(url, {
        headers: { Authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(12000),
      })
      if (!response.ok) throw new Error('Citizen lookup failed')
      const citizen = await response.json()
      if (!citizen.linked) {
        await bot.sendMessage(chatId, 'Your Telegram account is not linked yet. Connect it in BeaniScrolls → Edit Profile → Connected Accounts, then try /citizen again.', {
          reply_markup: { inline_keyboard: [[{ text: 'BeaniScrolls', url: 'https://beaniscrolls.com' }]] },
        })
        return
      }
      const name = String(citizen.name || 'BeaniWorld Citizen').slice(0, 80)
      const wallet = String(citizen.wallet || '')
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet)) throw new Error('Invalid Citizen Profile')
      const profileUrl = 'https://www.beaniscrolls.com/citizens/' + wallet
      const keyboard = { inline_keyboard: [[{ text: 'View Citizen Profile', url: profileUrl }]] }
      try {
        // Capture the real React card. The renderer base may target Preview during testing;
        // default to the existing BeaniScrolls site when released.
        const renderBase = process.env.CITIZEN_CARD_RENDER_BASE_URL || base
        const image = await capture(renderBase, wallet)
        await bot.sendPhoto(chatId, image, {
          caption: '🫘 BeaniWorld Citizen Card — ' + name,
          reply_markup: keyboard,
        }, { filename: 'BeaniWorld-Citizen.png', contentType: 'image/png' })
        return
      } catch (imageError) {
        console.warn('Citizen Card image unavailable:', imageError?.message || 'unknown error')
      }
      await bot.sendMessage(chatId, '🫘 BeaniWorld Citizen\n\n' + name + '\nWallet: ' + wallet.slice(0, 6) + '…' + wallet.slice(-4) + '\n\nYour card could not be generated right now. You can still open your public Citizen Profile below.', {
        reply_markup: keyboard,
        disable_web_page_preview: true,
      })
    } catch (error) {
      console.error('Citizen lookup failed:', error?.message || 'unknown error')
      await bot.sendMessage(chatId, 'Could not load your Citizen Profile right now. Please try again later.')
    }
  })
}
module.exports = { register }
