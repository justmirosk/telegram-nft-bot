'use strict'
function startEvolutionDelivery(bot, env, fetcher = fetch) {
  const key = env.PUBLISH_API_KEY
  const admin = env.EVOLUTION_ADMIN_ID || env.BOSS_RAID_ADMIN_ID
  if (env.EVOLUTION_ALERTS_ENABLED !== 'true' || env.PUBLISH_ENABLED !== 'true' ||
      !key || key.length < 32 || !/^[1-9]\d{0,15}$/.test(admin)) return null
  const origin = 'https://beaniscrolls.site'
  async function post(data) {
    const response = await fetcher(origin+'/api/beast-arena/evolution-alerts',{
      method:'POST', redirect:'error', signal:AbortSignal.timeout(65000),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(data)
    })
    if (!response.ok) throw Error()
    return response.json()
  }
  let busy = false
  async function poll() {
    if (busy) return
    busy = true
    try {
      const {alert} = await post({action:'claim'})
      if (!alert || alert.audience!=='admin' || !/^[1-9]\d{0,77}$/.test(alert.token_id) ||
          ![1,2,3,4].includes(alert.stage) || typeof alert.text!=='string') return
      let status = 'uncertain'
      try {
        await bot.sendMessage(admin,alert.text,{disable_web_page_preview:true,
          reply_markup:{inline_keyboard:[[{text:'Update Beast NFT',url:origin+'/admin?evolve='+alert.token_id+'#admin-beastMetadata'}]]}})
        status = 'sent'
      } catch (error) {
        if (error?.response?.body?.error_code===429) status='queued'
      }
      const receipt = {action:'receipt',audience:'admin',stage:alert.stage,token_id:alert.token_id,status}
      await post(receipt).catch(()=>post(receipt))
      if (status==='uncertain') console.warn('Check private evolution delivery for Beast',alert.token_id)
    } catch { console.warn('Evolution claim or receipt unavailable') }
    finally { busy = false }
  }
  const timer = setInterval(poll,60000)
  timer.unref()
  return {poll,stop:()=>clearInterval(timer)}
}
module.exports = {startEvolutionDelivery}
