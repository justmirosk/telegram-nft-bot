const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startArenaDelivery } = require('./arenaDelivery');
test('disabled publisher never polls', () => assert.equal(startArenaDelivery({}, () => { throw Error('unexpected'); }), null));
const auth = { PUBLISH_ENABLED: 'true', PUBLISH_API_KEY: 'a'.repeat(40) };
const live = 'https://beaniscrolls.site/api/beast-arena/notifications';
const preview = 'https://gems-testnet.beaniscrolls.site/api/beast-arena/notifications';
test('no startup poll; only Production is polled by default on successive ticks', async () => {
  const calls = [];
  const worker = startArenaDelivery(auth, async (...args) => { calls.push(args); });
  try {
    assert.equal(calls.length, 0);
    await worker.poll();
    await worker.poll();
    assert.deepEqual(calls.map(x => x[0]), [live, live]);
    for (const [, options] of calls) {
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer ' + auth.PUBLISH_API_KEY);
    }
  } finally { worker.stop(); }
});
test('Preview notifications require an explicit true opt-in', async () => {
  for (const value of ['false', '', '1', 'TRUE', 'true']) {
    const calls = [];
    const worker = startArenaDelivery({ ...auth, ARENA_PREVIEW_NOTIFICATION_POLLING: value }, async (url) => { calls.push(url); });
    try {
      await worker.poll();
      assert.deepEqual(calls, value === 'true' ? [live, preview] : [live]);
    } finally { worker.stop(); }
  }
});
test('Preview opt-in does not bypass publisher authentication', () => {
  assert.equal(startArenaDelivery({ ARENA_PREVIEW_NOTIFICATION_POLLING: 'true' }), null);
  assert.equal(startArenaDelivery({ ...auth, PUBLISH_API_KEY: 'short', ARENA_PREVIEW_NOTIFICATION_POLLING: 'true' }), null);
});
test('Production delivery continues after a failed poll without overlapping requests', async () => {
  const calls = [];
  let rejectFirst;
  const worker = startArenaDelivery(auth, async (url) => {
    calls.push(url);
    if (calls.length === 1) await new Promise((resolve, reject) => { rejectFirst = reject; });
  });
  try {
    const first = worker.poll();
    await worker.poll();
    assert.deepEqual(calls, [live]);
    rejectFirst(new Error('simulated unavailable'));
    await first;
    await worker.poll();
    assert.deepEqual(calls, [live, live]);
  } finally { worker.stop(); }
});
test('Arena main destination uses the existing BeaniWorld group in the dedicated Arena topic', async () => {
  const { once } = require('node:events'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const { startPublisher } = require('./publisher'); const calls = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-destination-'));
  const server = startPublisher({ sendMessage: async (...args) => { calls.push(args); return { chat: { id: -123 }, message_id: 12 }; } }, { PORT:'0', PUBLISH_ENABLED:'true', PUBLISH_API_KEY:'a'.repeat(40), PUBLISH_STATE_DIR:dir, BEAST_ARENA_CHAT_ID:'-123', PUBLISH_DESTINATIONS:JSON.stringify({ 'beaniscrolls-test':{chat_id:'-456',message_thread_id:99} }) });
  try {
    if (!server.listening) await once(server,'listening');
    const response = await fetch(`http://127.0.0.1:${server.address().port}/publish`, {method:'POST',headers:{Authorization:'Bearer '+'a'.repeat(40),'Content-Type':'application/json'},body:JSON.stringify({request_id:'arena-test-main-001',destination:'beasts-arena-main',text:'Arena test fixture'})});
    assert.equal(response.status,200); assert.equal(calls[0][0],'-123');assert.equal(calls[0][2].message_thread_id,197420);
  } finally { await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true}); }
});
test('website challenge, start and result photos all use the Arena topic and retain decision buttons', async () => {
  const { once } = require('node:events'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
  const { startPublisher } = require('./publisher'); const calls=[];
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'arena-topic-photo-'));
  const server=startPublisher({sendPhoto:async (...args)=>{calls.push(args);return {chat:{id:-1001116461252},message_id:calls.length};}},{PORT:'0',PUBLISH_ENABLED:'true',PUBLISH_API_KEY:'a'.repeat(40),PUBLISH_STATE_DIR:dir,BEAST_ARENA_CHAT_ID:'-1001116461252',PUBLISH_DESTINATIONS:'{}'});
  try {if(!server.listening)await once(server,'listening');for(const kind of ['challenge','start','result']){
    const response=await fetch(`http://127.0.0.1:${server.address().port}/publish`,{method:'POST',headers:{Authorization:'Bearer '+'a'.repeat(40),'Content-Type':'application/json'},body:JSON.stringify({request_id:'arena-topic-'+kind,destination:'beasts-arena-main',text:'Arena '+kind,image_base64:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64'),...(kind==='challenge'?{arena_challenge:{id:'ae84d9be-0000-4000-8000-000000000009',environment:'live'}}:{})})});assert.equal(response.status,200);
  }assert.equal(calls.length,3);for(const call of calls){assert.equal(call[0],'-1001116461252');assert.equal(call[2].message_thread_id,197420)}assert.equal(calls[0][2].reply_markup.inline_keyboard[0].length,2);
  }finally{await new Promise(r=>server.close(r));fs.rmSync(dir,{recursive:true})}
});
