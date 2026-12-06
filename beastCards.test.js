const test = require('node:test')
const assert = require('node:assert/strict')
const { registerBeastCards } = require('./beastCards')

const config = {
  BEAST_CARD_TELEGRAM_TEST_ENABLED: 'true',
  BEAST_CARD_TELEGRAM_TEST_KEY: 'test'.repeat(10),
  BEAST_ARENA_CHAT_ID: '-100111',
  PUBLISH_DESTINATIONS: JSON.stringify({ 'beaniscrolls-test': {chat_id: '-100222', message_thread_id: 7}, 'beasts-arena-main': {chat_id: '-100111'} }),
}

function harness(env = config, capture = async () => Buffer.from('mock PNG')) {
  const sent = [], registrations = []
  const bot = {
    onText: (regex, callback) => registrations.push({regex, callback}),
    getMe: async () => ({username: 'PreviewBot'}),
    sendPhoto: async (...args) => sent.push(['photo', ...args]),
    sendMessage: async (...args) => sent.push(['message', ...args]),
  }
  const result = registerBeastCards(bot, {env,capture})
  const receive = async (text, props = {}) => {
    const m = {chat:{id:-100222,type:'supergroup'},message_thread_id:7,message_id:9,from:{id:5},text,...props}
    for (const {regex,callback} of registrations) {
      const match = regex.exec(text)
      if (match) await callback(m,match)
    }
  }
  return {result,sent,receive}
}

test('one photo replies to /bwid16 in the private test topic', async () => {
  const h = harness()
  await h.receive('/bwid16')
  await h.receive('/bwid16')
  assert.equal(h.sent.length,1)
  const [type,chat,photo,options,file] = h.sent[0]
  assert.equal(type,'photo')
  assert.equal(chat,'-100222')
  assert.equal(options.message_thread_id,7)
  assert.equal(options.reply_to_message_id,9)
  assert.equal(Object.hasOwn(options, 'caption'), false)
  assert.deepEqual(options.reply_markup.inline_keyboard, [[
    {text:'Bestiary', url:'https://gems-testnet.beaniscrolls.site/sanctuary/bestiary?beast=16'},
    {text:'Challenge', url:'https://gems-testnet.beaniscrolls.site/sanctuary/arena?opponent=16'},
  ]])
  assert.equal(file.contentType,'image/png')
})

test('other commands, chats, topics, bot suffixes and bot messages cannot send', async () => {
  const h = harness()
  for (const text of ['/bwid','/bwid-13','/bwid16 anything','/bwid16@OtherBot']) await h.receive(text)
  await h.receive('/bwid16', {chat:{id:-100111,type:'supergroup'}})
  await h.receive('/bwid16', {message_thread_id:8})
  await h.receive('/bwid16', {from:{id:5,is_bot:true}})
  assert.equal(h.sent.length,0)
  await h.receive('/bwid16@PreviewBot')
  assert.equal(h.sent.length,1)
})

test('fail closed when disabled or the test alias is in the main Arena chat', () => {
  assert.equal(harness({...config,BEAST_CARD_TELEGRAM_TEST_ENABLED:'false'}).result,null)
  assert.equal(harness({...config,PUBLISH_DESTINATIONS:JSON.stringify({'beaniscrolls-test':{chat_id:'-100111'}})}).result,null)
})

test('a failed render replies only to the same test topic', async () => {
  const h = harness(config,async()=>{throw Error('offline')})
  await h.receive('/bwid16')
  assert.equal(h.sent[0][0],'message')
  assert.equal(h.sent[0][1],'-100222')
  assert.equal(h.sent[0][3].message_thread_id,7)
})

test('other IDs use their own photo, filename and links; leading zeros normalize', async () => {
  const captured = []
  const h = harness(config, async ({id}) => { captured.push(id); return Buffer.from('mock PNG') })
  await h.receive('/bwid013', {message_id:10})
  await h.receive('/bwid7@PreviewBot', {message_id:11})
  await h.receive('/bwid' + (1n << 256n), {message_id:12})
  assert.deepEqual(captured,['13','7'])
  assert.deepEqual(h.sent.map(x=>x[4].filename),['beast-13.png','beast-7.png'])
  assert.deepEqual(h.sent.map(x=>x[3].reply_markup.inline_keyboard[0].map(y=>y.url.split('=').at(-1))),[['13','13'],['7','7']])
})

test('browser fetch pins the bearer and card renderer to the requested ID', async () => {
  const {captureBeastCard} = require('./beastCards')
  const png = Buffer.alloc(24)
  Buffer.from([137,80,78,71,13,10,26,10]).copy(png)
  png.writeUInt32BE(1086,16); png.writeUInt32BE(1448,20)
  const base = 'https://gems-testnet.beaniscrolls.site'
  let routeHandler, closed = false, redirects = null
  const key = 'fixture-token'
  const page = {
    route: async (url, callback) => {
      assert.equal(url, base + '/api/beast-card/telegram?id=13'); routeHandler=callback
    },
    goto: async (url) => {
      assert.equal(url, base + '/telegram/beast-card?id=13')
      await routeHandler({
        request: () => ({headers:()=>({accept:'*/*'})}),
        fetch: async (opts) => {
          assert.equal(opts.headers.authorization, 'Bearer ' + key)
          redirects = opts.maxRedirects
          return {status:()=>200}
        },
        fulfill: async (opts) => assert.equal(opts.response.status(), 200),
      })
    },
    locator: () => ({waitFor:async()=>{},count:async()=>1,evaluate:async()=>png.toString('base64')}),
  }
  const found = await captureBeastCard({id:'13',key,chromium:{launch:async()=>({newPage:async()=>page,close:async()=>{closed=true}})}})
  assert.deepEqual(found,png)
  assert.equal(redirects,0)
  assert.equal(closed,true)
})

test('live requests are restricted to the configured Beasts Arena topic', async () => {
  const called=[]
  const h=harness({...config, BEAST_CARD_TELEGRAM_LIVE_ENABLED:'true',BEAST_CARD_TELEGRAM_LIVE_KEY:'live'.repeat(10),BEAST_ARENA_TOPIC_ID:'55'},
    async (opts)=>{called.push(opts);return Buffer.from('mock PNG')})
  const live={chat:{id:-100111,type:'supergroup'},message_thread_id:55}
  await h.receive('/bwid13', {...live,message_thread_id:56,message_id:101})
  await h.receive('/bwid13', {...live,chat:{id:-100999,type:'supergroup'},message_id:102})
  assert.equal(h.sent.length,0)
  await h.receive('/bwid13', {...live,message_id:103})
  await h.receive('/bwid17', {message_id:103})
  assert.deepEqual(called.map(x=>[x.origin,x.id,x.key.slice(0,4)]),[
    ['https://beaniscrolls.site','13','live'],
    ['https://gems-testnet.beaniscrolls.site','17','test'],
  ])
  assert.equal(h.sent[0][1],'-100111')
  assert.equal(h.sent[0][3].message_thread_id,55)
  assert.deepEqual(h.sent[0][3].reply_markup.inline_keyboard[0].map(x=>x.url),[
    'https://beaniscrolls.site/sanctuary/bestiary?beast=13','https://beaniscrolls.site/sanctuary/arena?opponent=13',
  ])
})
test('overlapping test/live destinations and credentials fail closed', async () => {
  const env={...config,BEAST_CARD_TELEGRAM_LIVE_ENABLED:'true',BEAST_CARD_TELEGRAM_LIVE_KEY:'live'.repeat(10)}
  assert.equal(harness({...env,PUBLISH_DESTINATIONS:JSON.stringify({'beaniscrolls-test':{chat_id:'-100111'}})}).result,null)
  const h=harness({...env,BEAST_CARD_TELEGRAM_LIVE_KEY:config.BEAST_CARD_TELEGRAM_TEST_KEY})
  await h.receive('/bwid13',{chat:{id:-100111,type:'supergroup'},message_thread_id:197420})
  assert.equal(h.sent.length,0)
})
