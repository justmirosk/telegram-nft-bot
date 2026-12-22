const {test} = require('node:test')
const assert = require('node:assert/strict')
const {startEvolutionDelivery} = require('./evolutionDelivery')
const env={PUBLISH_ENABLED:'true',EVOLUTION_ALERTS_ENABLED:'true',BOSS_RAID_ADMIN_ID:'123',PUBLISH_API_KEY:'x'.repeat(32)}
test('requires explicit enablement and a private destination',()=>{
  assert.equal(startEvolutionDelivery({}, {...env,EVOLUTION_ALERTS_ENABLED:''}),null)
  assert.equal(startEvolutionDelivery({}, {...env,BOSS_RAID_ADMIN_ID:'-123'}),null)
})
for (const outcome of ['sent','uncertain','queued','owner','empty']) test(outcome,async()=>{
  const sends=[], calls=[]
  const worker=startEvolutionDelivery({async sendMessage(...args){
    sends.push(args)
    if(outcome==='uncertain') throw Error()
    if(outcome==='queued') throw {response:{body:{error_code:429}}}
  }},env,async(url,init)=>{
    calls.push(JSON.parse(init.body))
    return {ok:true,json:async()=>({alert:outcome==='empty'?null:{token_id:'9',stage:1,text:'Awakened',audience:outcome==='owner'?'owner':'admin'}})}
  })
  worker.stop()
  assert.equal(calls.length,0)
  await Promise.all([worker.poll(),worker.poll()])
  if(['owner','empty'].includes(outcome)) {assert.equal(sends.length,0);return}
  assert.equal(sends.length,1)
  assert.equal(sends[0][0],'123')
  assert.match(sends[0][2].reply_markup.inline_keyboard[0][0].url,/admin\?evolve=9#admin-beastMetadata$/)
  assert.equal(calls[1].status,outcome)
})
