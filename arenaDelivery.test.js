const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startArenaDelivery } = require('./arenaDelivery');
test('disabled publisher never polls', () => assert.equal(startArenaDelivery({}, () => { throw Error('unexpected'); }), null));
test('does not publish or poll at startup; polls only fixed authenticated app endpoints', async () => {
  const calls = [];
  const worker = startArenaDelivery({ PUBLISH_ENABLED: 'true', PUBLISH_API_KEY: 'a'.repeat(40) }, async (...args) => { calls.push(args); });
  assert.equal(calls.length, 0);
  await worker.poll(); worker.stop();
  assert.deepEqual(calls.map(x => x[0]), ['https://beaniscrolls.site/api/beast-arena/notifications', 'https://gems-testnet.beaniscrolls.site/api/beast-arena/notifications']);
  assert.equal(calls[0][1].headers.Authorization, 'Bearer ' + 'a'.repeat(40));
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
