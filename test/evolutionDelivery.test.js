const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { startEvolutionDelivery } = require('../evolutionDelivery');

test('only private production evolution notices; retry receipts without duplicate sends after restart', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'evolution-delivery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = {
    PUBLISH_ENABLED: 'true', PUBLISH_API_KEY: 'test'.repeat(10),
    BOSS_RAID_ADMIN_ID: '123456789', PUBLISH_STATE_DIR: dir,
  };
  const alert = { token_id: '14', stage: 1, audience: 'admin', text: 'Pending Upgrade' };
  const alerts = [alert], sent = [], receipts = [];
  let receiptFails = true;
  const fetcher = async (url, opts) => {
    assert.equal(url, 'https://beaniscrolls.site/api/beast-arena/evolution-alerts');
    assert.equal(opts.headers.Authorization, 'Bearer ' + env.PUBLISH_API_KEY);
    assert.equal(opts.redirect, 'error');
    const body = JSON.parse(opts.body);
    if (body.action === 'claim') return { ok: true, json: async () => ({ alert: alerts.shift() || null }) };
    if (receiptFails) { receiptFails = false; throw new Error('test network failure'); }
    receipts.push(body);
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const bot = { sendMessage: async (...args) => { sent.push(args); } };
  const pollOnce = async () => {
    const poller = startEvolutionDelivery(bot, env, fetcher);
    await poller.poll(); poller.stop();
  };
  assert.equal(startEvolutionDelivery(bot, { ...env, BOSS_RAID_ADMIN_ID: '-123456789' }, fetcher), null);
  assert.equal(startEvolutionDelivery(bot, { ...env, PUBLISH_STATE_DIR: undefined }, fetcher), null);
  await pollOnce();
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], env.BOSS_RAID_ADMIN_ID);
  assert.equal(receipts.length, 0);
  // New process: resend pending receipt, not the Telegram message.
  await pollOnce();
  assert.deepEqual(receipts[0], { action: 'receipt', token_id: '14', stage: 1, audience: 'admin', status: 'sent' });
  alerts.push(alert);
  await pollOnce();
  assert.equal(sent.length, 1);
  assert.equal(receipts.at(-1).status, 'sent');
  alerts.push({ ...alert, token_id: '15', audience: 'group' });
  await pollOnce();
  assert.equal(sent.length, 1);
  // Crash/timeout before Telegram's completion has an unknown outcome.
  bot.sendMessage = async () => { throw new Error('simulated timeout'); };
  alerts.push({ ...alert, token_id: '16', stage: 2 });
  await pollOnce();
  assert.equal(receipts.at(-1).status, 'uncertain');
  bot.sendMessage = async (...args) => { sent.push(args); };
  alerts.push({ ...alert, token_id: '16', stage: 2 });
  await pollOnce();
  assert.equal(sent.length, 1);
  assert.equal(receipts.at(-1).status, 'uncertain');
});

test('requalified milestone uses a new receipt cycle without repeating old notices', async t => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'evolution-cycle-'));
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}));
  const env = {PUBLISH_ENABLED:'true',PUBLISH_API_KEY:'x'.repeat(40),BOSS_RAID_ADMIN_ID:'123456789',PUBLISH_STATE_DIR:dir};
  const alert = {token_id:'7',stage:2,audience:'admin',text:'Ascended',cycle:1};
  const queue = [{...alert,cycle:0},alert,alert], sent=[], receipts=[];
  const fetcher = async (_url, opts) => {
    const body=JSON.parse(opts.body);
    if(body.action==='claim') return {ok:true,json:async()=>({alert:queue.shift()})};
    receipts.push(body);return {ok:true,json:async()=>({ok:true})};
  };
  const bot={sendMessage:async(...a)=>sent.push(a)};
  const poller=startEvolutionDelivery(bot,env,fetcher);
  try { await poller.poll();await poller.poll();await poller.poll(); } finally {poller.stop();}
  assert.equal(sent.length,2);
  assert.equal(receipts[0].cycle,undefined);
  assert.equal(receipts[1].cycle,1);
  assert.equal(receipts[2].cycle,1);
});
