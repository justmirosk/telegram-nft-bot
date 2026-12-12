const assert = require('node:assert/strict')
const { test } = require('node:test')
const fs = require('node:fs')
const { join, dirname } = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { openBossRaid } = require('./bossRaid')
const { openRaidSchedule } = require('./raidSchedule')
const { createRaidArtworkRetention } = require('./raidArtworkRetention')

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'raid-art-retention-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const rehearsal = join(root, 'test.sqlite')
  const publisher = join(root, 'publisher')
  fs.mkdirSync(publisher)
  const live = join(publisher, 'live.sqlite')
  const now = () => 1_000_000
  const engine = openBossRaid(live, { live: true, now })
  const testEngine = openBossRaid(rehearsal, { now })
  const queue = openRaidSchedule(live, { now })
  t.after(() => { engine.close(); testEngine.close(); queue.close() })
  function art(file = live) {
    const dir = join(dirname(file), 'boss-raid-artwork')
    fs.mkdirSync(dir, { recursive: true })
    const image = join(dir, randomUUID() + '.png')
    fs.writeFileSync(image, 'pic')
    return image
  }
  function draft(image) {
    return { name: 'Beast', attacking: image, wounded: image, defeated: image }
  }
  function post(db, image, message, topic = '0') {
    const id = randomUUID()
    db.launch({ id, chat: '-1001', topic, post: message, openingBlock: '1',
      closes: now() + 30_000, hp: 100, beast: '1', lumens: 200, display: draft(image) })
    return id
  }
  const retention = createRaidArtworkRetention([live, rehearsal], { now })
  return { root, publisher, live, rehearsal, engine, testEngine, queue, now, art, draft, post, retention }
}

test('removes only obsolete uploaded PNGs across both raid databases', t => {
  const f = fixture(t)
  const old = f.art()
  const expiredRehearsalArtwork = f.art(f.rehearsal)
  const live = f.art()
  const scheduled = f.art()
  const review = f.art()
  const cancelled = f.art()
  const oldId = f.post(f.engine, old, '100')
  f.engine.cancel(oldId)
  f.post(f.engine, live, '101')
  const testCurrent = f.art(f.rehearsal)
  // Rehearsal may reference a file in the other folder. All references are
  // collected before either directory is touched.
  const crossMode = f.art()
  f.post(f.testEngine, crossMode, '200')
  f.post(f.testEngine, testCurrent, '201', '2')
  f.queue.save(randomUUID(), f.draft(scheduled), f.now() + 300_000, null)
  const reviewId = randomUUID()
  f.queue.save(reviewId, f.draft(review), f.now() + 300_000, null)
  const sql = new DatabaseSync(f.live)
  sql.prepare("UPDATE raid_schedule SET launch='review' WHERE id=?").run(reviewId)
  sql.close()
  const cancelledId = randomUUID()
  f.queue.save(cancelledId, f.draft(cancelled), f.now() + 300_000, null)
  f.queue.cancel(cancelledId)
  const receipt = join(f.publisher, 'receipt.json')
  const unknown = join(dirname(old), 'manual-artwork.png')
  const link = join(dirname(old), randomUUID() + '.png')
  fs.writeFileSync(receipt, '{}')
  fs.writeFileSync(unknown, 'keep')
  fs.symlinkSync(unknown, link)
  const release = f.retention.hold(f.draft(old))
  assert.deepEqual(f.retention.prune(), { files: 2, bytes: 6 })
  assert.ok(fs.existsSync(old))
  release()
  assert.deepEqual(f.retention.prune(), { files: 1, bytes: 3 })
  for (const file of [old, cancelled, expiredRehearsalArtwork]) assert.equal(fs.existsSync(file), false)
  for (const file of [live, scheduled, review, testCurrent, crossMode, receipt, unknown, link]) assert.ok(fs.existsSync(file))
  assert.equal(f.engine.getRaid(oldId).state, 'cancelled')
})

test('cannot prune either folder if the other database cannot be read', t => {
  const f = fixture(t)
  const artwork = f.art()
  const broken = join(f.root, 'broken.sqlite')
  fs.writeFileSync(broken, 'not a database')
  const retention = createRaidArtworkRetention([f.live, broken], { onError: () => {} })
  assert.equal(retention.prune(), null)
  assert.ok(fs.existsSync(artwork))
})

test('Admin setup does not prune on startup or a rejected schedule, then prunes after a valid save', async t => {
  const { register } = require('./raidTelegram')
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ linked: false }) }))
  const f = fixture(t)
  const obsolete = f.art(f.rehearsal)
  const bot = { on() {}, onText() {} }
  const route = register(bot, { contractAddress: '0x' + '1'.repeat(40) }, {
    PUBLISH_STATE_DIR: f.publisher,
    PUBLISH_API_KEY: 'test'.repeat(8),
    BOSS_RAID_REHEARSAL_ENABLED: 'true',
    BOSS_RAID_USE_PROFILE: 'true',
    BOSS_RAID_TEST_CHAT_ID: '-1001',
    BOSS_RAID_ADMIN_ID: '99',
    BOSS_RAID_PREVIEW_LINK_SECRET: 'test'.repeat(8),
    BOSS_RAID_DB_FILE: f.rehearsal,
    BOSS_RAID_BNB_RPC_URL: 'http://127.0.0.1:1',
    BOSS_RAID_BNB_CHAIN_ID: '56',
    BOSS_RAID_MINIBEANY_CONTRACT: '0x' + '1'.repeat(40),
    BOSS_RAID_TEST_TEMPLATE: JSON.stringify({ ...f.draft('asset:attacking'), beast: '8', hp: 100, durationMinutes: 5, lumens: 200 }),
  }, false, f.retention)
  const reply = (code, body) => ({ code, body })
  assert.ok(fs.existsSync(obsolete))
  const invalid = await route({ action: 'schedule', id: randomUUID(), name: 'Boss', beast: '8', hp: 500, durationMinutes: 10, starts: 0 }, reply)
  assert.equal(invalid.code, 400)
  assert.ok(fs.existsSync(obsolete))
  const png = Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64')
  const uploaded = await route({ action: 'stage-artwork', image: png }, reply)
  assert.equal(uploaded.code, 200)
  const id = uploaded.body.upload_id
  const next = await route({ action: 'schedule', id: randomUUID(), name: 'Boss', beast: '19', hp: 500, durationMinutes: 10,
    starts: Date.now() + 300_000, live: id, defeated: id }, reply)
  assert.equal(next.code, 200)
  assert.equal(next.body.status, 'scheduled')
  assert.equal(fs.existsSync(obsolete), false)
  assert.ok(fs.existsSync(join(dirname(obsolete), id + '.png')))
})

test('one-time rehearsal mode discards even its latest completed art, but not live or scheduled art', t => {
  const f = fixture(t)
  const old = join(dirname(f.art(f.rehearsal)), 'legacy-rehearsal.png')
  fs.writeFileSync(old, 'pic')
  f.testEngine.cancel(f.post(f.testEngine, old, '100'))
  const active = f.art(f.rehearsal)
  f.post(f.testEngine, active, '101', '1')
  const liveProtected = f.art(f.rehearsal)
  f.post(f.engine, liveProtected, '102')
  const future = f.art(f.rehearsal)
  const queue = openRaidSchedule(f.rehearsal, { now: f.now })
  t.after(() => queue.close())
  queue.save(randomUUID(), f.draft(future), f.now() + 300_000, null)
  const unusedLiveFile = f.art()
  const plan = f.retention.prune({ completedRehearsalDb: f.rehearsal })
  assert.equal(plan.files, 2)
  assert.equal(plan.protectedFiles, 3)
  assert.equal(fs.existsSync(old), false)
  for (const file of [active, future, unusedLiveFile, liveProtected]) assert.ok(fs.existsSync(file))
})
