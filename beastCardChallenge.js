const { createHmac, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { duelRequestKey } = require('./arenaDuels')
const PRODUCTION = 'https://beaniscrolls.site'
const MAX_TOKEN = (1n << 256n) - 1n

function buttonFor(tokenId, key, chat) {
  if (typeof tokenId !== 'string' || !/^(0|[1-9]\d{0,77})$/.test(tokenId) || BigInt(tokenId) > MAX_TOKEN) return null
  const token = Buffer.from(BigInt(tokenId).toString(16).padStart(64,'0'), 'hex').toString('base64url')
  const signature = createHmac('sha256',key).update('beast-card-challenge:v1:' + chat + ':' + token).digest().subarray(0,12).toString('base64url')
  return { text:'Challenge', callback_data:'bc:' + token + ':' + signature }
}

function readButton(data, key, chat) {
  if (data.length !== 63) return null
  const match = /^bc:([\w-]{43}):([\w-]{16})$/.exec(data)
  if (!match) return null
  const token = Buffer.from(match[1],'base64url')
  if (token.length !== 32) return null
  const id = BigInt('0x' + token.toString('hex')).toString()
  const expected = buttonFor(id,key,chat).callback_data
  if (!timingSafeEqual(Buffer.from(data),Buffer.from(expected))) return null
  return id
}

function registerBeastCardChallenge(bot, { env, target, linkedWallet, fetcher = fetch }) {
  if (!target || target.mode !== 'live' || !linkedWallet || env.PUBLISH_ENABLED !== 'true' ||
      !env.PUBLISH_STATE_DIR || typeof env.PUBLISH_API_KEY !== 'string' || env.PUBLISH_API_KEY.length < 32) return null
  const busy = new Set()
  const handler = async query => {
    if (typeof query?.data !== 'string' || !query.data.startsWith('bc:')) return
    const answer = (text,show_alert=false) => bot.answerCallbackQuery(query.id,{text,show_alert}).catch(()=>{})
    const msg = query.message
    const originTopic = msg?.message_thread_id
    const player = String(query.from?.id || '')
    if (String(msg?.chat?.id) !== target.chat || !['group','supergroup'].includes(msg?.chat?.type) ||
        (originTopic != null && originTopic !== 1 && originTopic !== target.thread) ||
        !msg?.from?.is_bot || !msg.photo?.length || !Number.isSafeInteger(msg.message_id) || msg.message_id < 1 ||
        query.from?.is_bot || !/^[1-9][0-9]{0,18}$/.test(player) ||
        !msg.reply_markup?.inline_keyboard?.some(row => row.some(button => button.callback_data === query.data))) {
      return answer('Use the original Beast card in this group.',true)
    }
    const tokenId = readButton(query.data,target.key,target.chat)
    if (tokenId === null) return answer('This card button is no longer valid. Ask for a new Beast card.',true)
    const requestKey = duelRequestKey(target.chat, msg.message_id + ':' + player + ':' + tokenId, 'live-card')
    const receipt = path.join(env.PUBLISH_STATE_DIR,'arena-card-duel-' + requestKey + '.done')
    if (busy.has(requestKey) || fs.existsSync(receipt)) return answer('You already challenged from this card. Use a fresh card to challenge again.',true)
    if (busy.size >= 8) return answer('The Arena is busy. Please try again shortly.',true)
    busy.add(requestKey)
    const tell = async (text, battleId) => {
      const url = PRODUCTION + '/sanctuary/arena' + (battleId ? '?battle=' + battleId : '')
      await bot.sendMessage(target.chat, text, {
        ...(originTopic === target.thread ? {reply_to_message_id:msg.message_id} : {}),
        message_thread_id:target.thread,
        reply_markup:{inline_keyboard:[[{text:battleId?'▶️ Watch battle':'🏟 Open Arena',url}]]},
      })
    }
    try {
      await answer('Checking your Beast. Follow the duel in Beasts Arena.')
      const wallet = await linkedWallet(player)
      if (!wallet) {
        await tell('Link your Telegram in BeaniScrolls to enter the Arena.').catch(()=>{})
        return
      }
      const response = await fetcher(PRODUCTION + '/api/beast-arena/telegram-duel',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
        headers:{Authorization:'Bearer ' + env.PUBLISH_API_KEY,'Content-Type':'application/json'},
        body:JSON.stringify({telegramUserId:player,wallet,opponentTokenId:tokenId,requestKey}),
      })
      const data = await response.json()
      if (!response.ok) {
        const message = data.code === 'REGISTRATION_REQUIRED' ? 'The Beast on this card is not available in the Arena.' :
          data.code === 'SAME_OWNER' ? 'You can’t challenge your own Beast.' :
          typeof data.error === 'string' ? data.error : 'The Arena is temporarily unavailable.'
        await tell(message).catch(()=>{})
        return
      }
      const accepted = data.status === 'accepted' && /^[0-9a-f-]{36}$/i.test(data.battleId)
      if (!accepted && data.status !== 'pending') throw Error('Unexpected Arena response')
      // Record the result before attempting notification. Never resend a possibly delivered notice.
      try {
        fs.mkdirSync(env.PUBLISH_STATE_DIR,{recursive:true,mode:0o700})
        fs.writeFileSync(receipt,'sent',{mode:0o600})
      } catch {
        console.warn('[beast-card] card duel receipt not saved; server deduplication still applies')
      }
      await tell(accepted ? '⚔️ Automatic battle complete. Watch the fight below.' : '⚔️ Challenge sent! Waiting for the other Beast’s owner.', accepted ? data.battleId : null).catch(()=>{})
    } catch {
      await tell('Could not confirm the challenge. Check Beasts Arena before trying again.').catch(()=>{})
    } finally { busy.delete(requestKey) }
  }
  bot.on('callback_query',handler)
  console.info('[beast-card] live Challenge button enabled in General and Beasts Arena')
  return { handler, button: id => buttonFor(id,target.key,target.chat) }
}
module.exports={registerBeastCardChallenge}
