const {test} = require('node:test');
const assert = require('node:assert/strict');
const {commandScopes,registerCommandMenu} = require('./commandMenu');
const env = {LUMEN_HUNT_ENABLED:'true',LUMEN_HUNT_GROUP_ID:'-1001',BOSS_RAID_LIVE_ENABLED:'true',BOSS_RAID_LIVE_CHAT_ID:'-1001',LUMEN_HUNT_ADMIN_IDS:'123,456',BW_REWARD_OWNER_ID:'123'};
test('scopes preserve private permissions and combine group features',()=>{
 const scopes=commandScopes(env, { beastCardChats: ['-1001', '-1002'], duelChats: ['-1001', '-1003'] });
 const get=(type,id)=>scopes.find(([s])=>s.type===type && s.chat_id===id)[1].map(c=>c.command);
 const group=get('chat','-1001');
 for(const c of ['bwhunt','raid','attack','bwid','bwduel','showid']) assert.ok(group.includes(c));
 for(const c of ['link','sync','bwreward']) assert.ok(!group.includes(c));
 assert.ok(get('chat','123').includes('bwreward'));
 assert.ok(!get('chat','456').includes('bwreward'));
 assert.ok(get('chat','456').includes('sync'));
 assert.ok(get('all_private_chats').includes('link'));
 for (const scope of ['default', 'all_group_chats', 'all_private_chats']) {
   for (const c of ['bwid', 'bwduel', 'sync', 'huntadmin', 'huntpaid', 'bwreward']) assert.ok(!get(scope).includes(c));
 }
 assert.ok(get('chat', '-1002').includes('bwid'));
 assert.ok(!get('chat', '-1002').includes('bwduel'));
 assert.ok(!get('chat', '-1003').includes('bwid'));
 assert.ok(get('chat', '-1003').includes('bwduel'));
 for(const [scope,commands] of scopes) {
   assert.equal(new Set(commands.map(c=>c.command)).size,commands.length);
   for(const c of commands) assert.match(c.command,/^[a-z0-9_]{1,32}$/);
 }
});
test('disabled features are omitted and failures do not stop registration',async()=>{
 const calls=[];
 await registerCommandMenu({async setMyCommands(commands,options){calls.push([commands,options]);if(calls.length===1)throw new Error('test');}}, {});
 assert.equal(calls.length,3);
 assert.ok(calls.every(([commands])=>!commands.some(c=>['bwhunt','raid','sync'].includes(c.command))));
});
