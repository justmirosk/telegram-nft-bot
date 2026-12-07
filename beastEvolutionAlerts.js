const site = 'https://beaniscrolls.site';
const endpoint = site + '/api/beast-arena/evolution-alerts';

function startEvolutionAlerts(bot, env) {
  const key = env.PUBLISH_API_KEY;
  const admin = env.BEAST_EVOLUTION_ADMIN_ID || env.BOSS_RAID_ADMIN_ID;
  if (env.PUBLISH_ENABLED !== 'true' || !key || key.length < 32) return;
  async function request(body) {
    const response = await fetch(endpoint, {method:'POST', redirect:'error', signal:AbortSignal.timeout(55000),
      headers:{Authorization:'Bearer ' + key, 'Content-Type':'application/json'}, body:JSON.stringify(body)});
    if (!response.ok) throw new Error('Evolution service returned ' + response.status);
    return response.json();
  }
  async function poll() {
    try {
      const { alert } = await request({action:'claim'});
      if (!alert) return;
      const isAdmin = alert.audience === 'admin';
      const chat = isAdmin ? admin : alert.recipient;
      let status = 'queued';
      if (/^[1-9]\d{0,15}$/.test(String(chat))) {
        const url = isAdmin ? site + '/admin?evolve=' + alert.token_id + '#admin-beastMetadata' : site + '/sanctuary';
        try {
          await bot.sendMessage(chat, alert.text, {reply_markup:{inline_keyboard:[[{text:isAdmin?'Update Beast':'Open Sanctuary',url}]]}});
          status = 'sent';
        } catch (error) {
          const code = error.response?.body?.error_code;
          // Retry explicit rate limits. An ambiguous timeout may already have delivered a DM.
          status = code === 429 ? 'queued' : code === 403 || code === 400 ? (isAdmin?'queued':'skipped') : 'uncertain';
        }
      }
      await request({action:'receipt',token_id:alert.token_id,stage:alert.stage,audience:alert.audience,status});
    } catch (error) {
      console.warn('Evolution alert poll deferred:',error.name);
    } finally {
      setTimeout(poll,60000).unref();
    }
  }
  setTimeout(poll,5000).unref();
}
module.exports = { startEvolutionAlerts };
