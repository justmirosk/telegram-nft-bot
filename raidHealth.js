const { setTimeout: sleep } = require('node:timers/promises')

// Only fixed messages and numeric HTTP statuses leave this module.
function reason(error) {
  const status = Number(error?.response?.body?.error_code || error?.response?.statusCode ||
    error?.response?.status || /^BeaniScrolls lookup HTTP (\d{3})$/.exec(error?.message)?.[1])
  if (Number.isInteger(status) && status >= 400 && status < 600) {
    return { detail: 'HTTP ' + status, retry: status === 408 || status >= 500 ||
      (status === 429 && error?.response?.body?.parameters?.retry_after === 1) }
  }
  if (error?.name === 'TimeoutError' || error?.code === 'ETIMEDOUT') return { detail: 'Timed out', retry: true }
  if (error?.message === 'BNB finalized block unavailable') return { detail: 'Wrong network or missing finalized block', retry: true }
  if (error?.code === 'CALL_EXCEPTION' || /revert/i.test(error?.message || '')) return { detail: 'Contract call reverted', retry: false }
  return { detail: 'Read failed', retry: true }
}

// Two sequential reads at most per branch. Stay within the admin proxy's 25s limit.
function createRaidHealth({ bot, chat, admin, nft, evidence, timeout = 4800, pause = sleep }) {
  let pending
  async function run() {
    const rows = new Map()
    async function check(label, read, invalid) {
      for (let attempts = 1; attempts <= 2; attempts++) {
        let timer
        try {
          const value = await Promise.race([read(), new Promise((_, reject) => {
            timer = setTimeout(() => reject(new DOMException('timeout', 'TimeoutError')), timeout)
          })])
          const detail = invalid(value)
          rows.set(label, { label, status: detail ? 'failed' : 'passed', attempts, detail: detail || '' })
          return detail ? null : value
        } catch (error) {
          const { detail, retry } = reason(error)
          if (attempts === 2 || !retry) {
            rows.set(label, { label, status: 'failed', attempts, detail })
            return null
          }
          console.warn('Boss Raid retry:', label, detail)
        } finally { clearTimeout(timer) }
        await pause(1000)
      }
    }
    const skip = (label, detail) => rows.set(label, { label, status: 'skipped', attempts: 0, detail })
    const names = ['Telegram bot', 'Telegram group', 'Bot membership and posting rights',
      'BNB finalized block', 'MiniBeany ownership lookup', 'BeaniScrolls admin link']
    const [identity, group, rights, chain, owner, account] = names
    async function telegram() {
      const [me, room] = await Promise.all([
        check(identity, () => bot.getMe(), m => !m?.id && 'Bot identity unavailable'),
        check(group, () => bot.getChat(chat), g => (String(g?.id) !== chat || g.type !== 'supergroup') && 'Unexpected group')
      ])
      if (!me || !room) return skip(rights, 'Requires bot and group access')
      await check(rights, () => bot.getChatMember(chat, me.id), member => {
        if (['administrator', 'creator'].includes(member?.status)) return ''
        if (member?.status !== 'member') return 'Bot is absent or restricted'
        const p = room.permissions
        if (!p) return 'Cannot verify group permissions'
        if (!p.can_send_messages || !(p.can_send_photos ?? p.can_send_media_messages)) return 'Text or photo posting disabled'
        return ''
      })
    }
    async function blockchain() {
      const block = await check(chain, () => nft.getFinalizedMiniBeanyBlock(), b => !/^\d+$/.test(b) && 'Invalid block')
      if (block == null) return skip(owner, 'Requires a finalized block')
      await check(owner, () => nft.getHolderAtBlock('0', block), address =>
        (!/^0x[0-9a-f]{40}$/i.test(address) || /^0x0+$/.test(address)) && 'Invalid owner response')
    }
    await Promise.all([telegram(), blockchain(),
      check(account, () => evidence.linkedWallet(admin), wallet => !wallet && 'Admin is not linked')])
    const checks = names.map(name => rows.get(name))
    const ok = checks.every(row => row.status === 'passed')
    console.log('Boss Raid live preflight ' + (ok ? 'passed' : 'failed'), JSON.stringify(checks))
    return { ok, checkedAt: new Date().toISOString(), checks }
  }
  return () => pending ??= run().finally(() => { pending = undefined })
}

module.exports = { createRaidHealth }
