const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {registerBeastCardChallenge}=require('./beastCardChallenge')
const {registerBeastCards}=require('./beastCards')

function setup(t, respond, linked=async()=> '0x'+'1'.repeat(40)) {
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'cardduel-'))
 t.after(()=>fs.rmSync(folder,{recursive:true,force:true}))
 const target={chat:'-100111',thread:55,mode:'live',key:'card'.repeat(10)}
 const env={PUBLISH_ENABLED:'true',PUBLISH_STATE_DIR:folder,PUBLISH_API_KEY:'pub'.repeat(20)}
 const answers=[],posts=[],calls=[]
 const bot={
  on:()=>{},
  answerCallbackQuery:async (_id,options)=>answers.push(options),
  sendMessage:async (...params)=>posts.push(params),
 }
 const ctx=registerBeastCardChallenge(bot,{env,target,linkedWallet:linked,fetcher:async(url,request)=>{
  assert.equal(url,'https://beaniscrolls.site/api/beast-arena/telegram-duel')
  assert.equal(request.redirect,'error')
  assert.equal(request.headers.Authorization,'Bearer '+env.PUBLISH_API_KEY)
  calls.push(JSON.parse(request.body))
  return respond ? respond() : new Response(JSON.stringify({status:'pending'}))
 }})
 const query=(changes={}, m={})=>{
  const button=ctx.button('16')
  return {id:'callback',from:{id:123},data:button.callback_data,message:{
    chat:{id:-100111,type:'supergroup'},message_thread_id:1,message_id:7,from:{is_bot:true},photo:[{file_id:'fixture'}],reply_markup:{inline_keyboard:[[button]]},...m,
  },...changes}
 }
 return {ctx,bot,env,target,answers,posts,calls,query}
}

test('the Challenge callback is signed and points to the exact Beast; General routes to Arena',async t=>{
 const h=setup(t)
 const q=h.query()
 assert.equal(Buffer.byteLength(q.data),63)
 assert.equal(Buffer.byteLength(h.ctx.button(String((1n<<256n)-1n)).callback_data),63)
 await h.ctx.handler(q)
 assert.equal(h.calls[0].opponentTokenId,'16')
 assert.equal(h.calls[0].telegramUserId,'123')
 assert.ok(!Object.hasOwn(h.calls[0],'opponentWallet'))
 assert.equal(h.posts[0][0],'-100111')
 assert.equal(h.posts[0][2].message_thread_id,55)
 assert.ok(!Object.hasOwn(h.posts[0][2],'reply_to_message_id'))
 assert.match(h.posts[0][1],/Waiting for/)
 await h.ctx.handler({...q,id:'second'})
 assert.equal(h.calls.length,1)
 assert.equal(h.posts.length,1)
})
test('Arena click replies to the card, and automatic battles use the saved replay link',async t=>{
 const battle='12345678-9abc-4def-8123-456789abcdef'
 const h=setup(t,()=>new Response(JSON.stringify({status:'accepted',battleId:battle})))
 await h.ctx.handler(h.query({},{message_thread_id:55}))
 assert.equal(h.posts[0][2].reply_to_message_id,7)
 assert.ok(h.posts[0][2].reply_markup.inline_keyboard[0][0].url.endsWith('?battle='+battle))
})
test('Challenge from a card in another group topic still posts only in Beasts Arena',async t=>{
 const h=setup(t)
 await h.ctx.handler(h.query({},{message_thread_id:56}))
 assert.equal(h.calls[0].opponentTokenId,'16')
 assert.equal(h.posts.length,1)
 assert.equal(h.posts[0][2].message_thread_id,55)
 assert.ok(!Object.hasOwn(h.posts[0][2],'reply_to_message_id'))
})

test('wrong chats, absent markup, and changed signed data never call duel',async t=>{
 const h=setup(t)
 await h.ctx.handler(h.query({},{chat:{id:-199999,type:'supergroup'}}))
 await h.ctx.handler(h.query({},{reply_markup:undefined}))
 const bad=h.query()
 bad.data=bad.data.slice(0,-1)+(bad.data.endsWith('A')?'B':'A')
 bad.message.reply_markup.inline_keyboard[0][0].callback_data=bad.data
 await h.ctx.handler(bad)
 const newline=h.query()
 newline.data+='\n'; newline.message.reply_markup.inline_keyboard[0][0].callback_data=newline.data
 await h.ctx.handler(newline)
 assert.equal(h.calls.length,0)
 assert.equal(h.posts.length,0)
 assert.equal(h.answers.length,4)
})
test('numbered production card gets a callback while private Preview keeps the web link',async t=>{
  const h=setup(t)
  const buttons=[]
  let receive
  const bot={...h.bot,onText:(regex,handler)=>{receive=(msg)=>handler(msg,regex.exec(msg.text))},sendPhoto:async (...args)=>buttons.push(args[2].reply_markup.inline_keyboard[0])}
  const env={...h.env,BEAST_CARD_TELEGRAM_LIVE_ENABLED:'true',BEAST_CARD_TELEGRAM_LIVE_KEY:h.target.key,BEAST_ARENA_CHAT_ID:'-100111',BEAST_ARENA_TOPIC_ID:'55',
    BEAST_CARD_TELEGRAM_TEST_ENABLED:'true',BEAST_CARD_TELEGRAM_TEST_KEY:'test'.repeat(10),
    PUBLISH_DESTINATIONS:JSON.stringify({'beaniscrolls-test':{chat_id:'-100222',message_thread_id:7}})}
  registerBeastCards(bot,{env,linkedWallet:async()=>null,capture:async()=>Buffer.from('fixture')})
  const m={chat:{id:-100111,type:'supergroup'},from:{id:1},message_thread_id:1,message_id:11,text:'/bwid16'}
  await receive(m)
  await receive({...m,chat:{id:-100222,type:'supergroup'},message_thread_id:7})
  assert.equal(buttons[0][0].url,'https://beaniscrolls.site/sanctuary/bestiary?beast=16')
  assert.ok(buttons[0][1].callback_data.startsWith('bc:'))
  assert.ok(!Object.hasOwn(buttons[0][1],'url'))
  assert.equal(buttons[1][1].url,'https://gems-testnet.beaniscrolls.site/sanctuary/arena?opponent=16')
})
test('not linked does not start a fight and own-Beast error is readable',async t=>{
 const h=setup(t,undefined,async()=>null)
 await h.ctx.handler(h.query())
 assert.equal(h.calls.length,0)
 assert.match(h.posts[0][1],/Link your Telegram/)
 const self=setup(t,()=>new Response(JSON.stringify({code:'SAME_OWNER'}),{status:409}))
 await self.ctx.handler(self.query())
 assert.match(self.posts[0][1],/can’t challenge your own Beast/)
})
