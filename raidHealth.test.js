const { test } = require('node:test')
const assert = require('node:assert/strict')
const { createRaidHealth } = require('./raidHealth')
function setup() {
  return {
    chat: '-100123', admin: '1', pause: async () => {},
    bot: {
      getMe: async () => ({ id: 2 }),
      getChat: async () => ({ id: -100123, type: 'supergroup' }),
      getChatMember: async () => ({ status: 'administrator' })
    },
    nft: {
      getFinalizedMiniBeanyBlock: async () => '555',
      getHolderAtBlock: async (id, block) => {
        assert.equal(id, '0')
        assert.equal(block, '555')
        return '0x' + 'a'.repeat(40)
      }
    },
    evidence: { linkedWallet: async () => 'private-wallet' }
  }
}
test('coalesces overlapping reads, refreshes on next request, excludes private data', async () => {
  const check = createRaidHealth(setup())
  const first = check()
  assert.equal(first, check())
  const report = await first
  assert.ok(report.ok)
  assert.equal(report.checks.length, 6)
  assert.doesNotMatch(JSON.stringify(report), /private-wallet|0xaaaa|-100123/)
  assert.notEqual(await check(), report)
})
test('retries only the failed read', async () => {
  const x = setup()
  let calls = 0
  x.nft.getFinalizedMiniBeanyBlock = async () => {
    if (!calls++) throw new Error('RPC unavailable')
    return '555'
  }
  const r = await createRaidHealth(x)()
  assert.ok(r.ok)
  assert.deepEqual(r.checks.map(c => c.attempts), [1,1,1,2,1,1])
})
test('permanent denial is not retried, dependencies are skipped, errors are sanitized', async () => {
  const x = setup()
  x.bot.getChat = async () => { throw Object.assign(new Error('secret'), { response: { statusCode: 403 } }) }
  x.nft.getFinalizedMiniBeanyBlock = async () => { throw new Error('secret') }
  const r = await createRaidHealth(x)()
  assert.equal(r.ok, false)
  assert.deepEqual(r.checks.map(c => c.attempts), [1,1,0,2,0,1])
  assert.equal(r.checks[1].detail, 'HTTP 403')
  assert.equal(r.checks[4].status, 'skipped')
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})
test('bounds stalled reads and catches disabled photos and unlinked account', async () => {
  const x = setup()
  x.timeout = 10
  x.bot.getChatMember = async () => ({ status: 'member' })
  x.bot.getChat = async () => ({ id: -100123, type: 'supergroup', permissions: { can_send_messages: true, can_send_photos: false } })
  x.nft.getHolderAtBlock = () => new Promise(() => {})
  x.evidence.linkedWallet = async () => null
  const report = await createRaidHealth(x)()
  assert.equal(report.ok, false)
  assert.equal(report.checks[4].detail, 'Timed out')
  assert.deepEqual(report.checks.map(c => c.status), ['passed','passed','failed','passed','failed','failed'])
})
