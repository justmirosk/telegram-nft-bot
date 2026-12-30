const fs = require('node:fs');
const { join } = require('node:path');

// Production-only private delivery. A claimed alert is never sent twice, including
// after a crash between Telegram's acceptance and the receipt being recorded.
// Persist an uncertainty marker *before* attempting delivery; do not retry an
// ambiguous Telegram send. The website can surface uncertain results for review.
const origin = 'https://beaniscrolls.site';
const prefix = 'beast-evolution-';
const markerName = /^(\d{1,15})-([1-4])(?:-r([1-9]\d*))?\.uncertain$/;

function validAlert(item) {
  return item && item.audience === 'admin'
    && typeof item.token_id === 'string' && /^[0-9]{1,15}$/.test(item.token_id)
    && [1, 2, 3, 4].includes(item.stage)
    && (item.cycle === undefined || (Number.isSafeInteger(item.cycle) && item.cycle >= 0))
    && typeof item.text === 'string' && item.text.length > 0 && item.text.length <= 4096;
}

function startEvolutionDelivery(bot, env = process.env, fetcher = fetch, filesystem = fs) {
  const key = env.PUBLISH_API_KEY;
  const admin = env.BOSS_RAID_ADMIN_ID;
  if (env.PUBLISH_ENABLED !== 'true' || !key || key.length < 32
    || typeof admin !== 'string' || !/^[1-9][0-9]{0,15}$/.test(admin) || !env.PUBLISH_STATE_DIR) return null;
  const dir = join(env.PUBLISH_STATE_DIR, 'beast-evolution-receipts');
  try { filesystem.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  catch { return null; }

  function makeMarker(file) {
    let fd;
    try {
      fd = filesystem.openSync(join(dir, file), 'wx', 0o600);
      filesystem.fsyncSync(fd);
    } catch (error) {
      if (error?.code === 'EEXIST') return false;
      throw error;
    } finally { if (fd !== undefined) filesystem.closeSync(fd); }
    // Ensure the directory entry is committed before the Telegram request.
    const directory = filesystem.openSync(dir, 'r');
    try { filesystem.fsyncSync(directory); }
    finally { filesystem.closeSync(directory); }
    return true;
  }
  const exists = file => filesystem.existsSync(join(dir, file));
  const request = async body => {
    const response = await fetcher(origin + '/api/beast-arena/evolution-alerts', {
      method: 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(50000),
    });
    if (!response.ok) throw new Error('Evolution endpoint unavailable');
    return await response.json();
  };
  const id = item => prefix + item.token_id + '-' + item.stage + (item.cycle > 0 ? '-r' + item.cycle : '');
  async function settle(item) {
    const base = id(item);
    const status = exists(base + '.sent') ? 'sent' : 'uncertain';
    const result = await request({ action: 'receipt', token_id: item.token_id, stage: item.stage, audience: 'admin', status, ...(item.cycle > 0 ? {cycle:item.cycle} : {}) });
    if (result?.ok !== true) throw new Error('Evolution receipt unconfirmed');
    makeMarker(base + '.ack');
  }
  let busy = false;
  const poll = async () => {
    if (busy) return;
    busy = true;
    try {
      // Retry only receipts, not Telegram sends, after temporary network failures.
      for (const file of filesystem.readdirSync(dir)) {
        const match = file.startsWith(prefix) && markerName.exec(file.slice(prefix.length));
        if (!match) continue;
        const item = { token_id: match[1], stage: Number(match[2]), ...(match[3] ? {cycle:Number(match[3])} : {}), audience: 'admin' };
        if (!exists(id(item) + '.ack')) await settle(item);
      }
      const { alert } = await request({ action: 'claim' });
      if (!validAlert(alert)) return;
      const base = id(alert);
      if (makeMarker(base + '.uncertain')) {
        try {
          // No chat ID, topic, parse mode or URL is accepted from the website.
          await bot.sendMessage(admin, alert.text, { disable_web_page_preview: true });
          makeMarker(base + '.sent');
        } catch { /* Leave uncertain: delivery may have happened. */ }
      }
      await settle(alert);
    } catch { /* Do not log request errors or credentials; retry receipts next minute. */ }
    finally { busy = false; }
  };
  const timer = setInterval(poll, 60000);
  timer.unref();
  return { stop: () => clearInterval(timer), poll };
}
module.exports = { startEvolutionDelivery };
