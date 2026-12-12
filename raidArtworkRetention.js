const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

const stages = ['attacking', 'wounded', 'defeated']
const uploadPng = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.png$/i
const pathsIn = display => stages.flatMap(stage => {
  const name = display?.[stage]
  return typeof name === 'string' && path.isAbsolute(name) ? [path.resolve(name)] : []
})

function createRaidArtworkRetention(filenames, { now = Date.now, onError = console.warn } = {}) {
  const databases = [...new Set(filenames.filter(Boolean).map(name => path.resolve(name)))]
  const held = new Map()
  function hold(display) {
    const paths = pathsIn(display)
    for (const name of paths) held.set(name, (held.get(name) || 0) + 1)
    return () => {
      for (const name of paths) {
        const count = held.get(name)
        if (count > 1) held.set(name, count - 1)
        else held.delete(name)
      }
    }
  }

  function prune() {
    try {
      const keep = new Set(held.keys())
      const remember = display => pathsIn(display).forEach(name => keep.add(name))
      const folders = new Set()
      for (const file of databases) {
        if (!fs.existsSync(file)) continue
        const db = new DatabaseSync(file, { readOnly: true })
        try {
          // Keep the most recent posted raid per topic, all active raids, and any
          // recently expired raid whose escape announcement could still be sent.
          for (const row of db.prepare(`
            SELECT d.attacking, d.wounded, d.defeated
            FROM raid_display d JOIN raids r ON d.raid = r.id
            WHERE r.state = 'active' OR (r.state = 'expired' AND r.closes >= ?)
              OR r.rowid = (SELECT max(other.rowid) FROM raids other WHERE other.chat = r.chat AND other.topic = r.topic)
          `).all(now() - 300000)) remember(row)
          if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='raid_schedule'").get()) {
            for (const row of db.prepare("SELECT template FROM raid_schedule WHERE cancelled = 0 AND launch != 'sent'").all()) {
              const display = JSON.parse(row.template)
              if (!display || !stages.every(stage => typeof display[stage] === 'string')) throw new Error('Invalid saved raid artwork reference')
              remember(display)
            }
          }
        } finally { db.close() }
        folders.add(path.join(path.dirname(file), 'boss-raid-artwork'))
      }
      // Finish reading and validating both databases before unlinking anything.
      let files = 0
      let bytes = 0
      for (const folder of folders) {
        if (!fs.existsSync(folder) || fs.realpathSync(folder) !== folder) continue
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isFile() || !uploadPng.test(entry.name)) continue
          const name = path.join(folder, entry.name)
          if (keep.has(name)) continue
          const size = fs.lstatSync(name).size
          fs.unlinkSync(name)
          files++
          bytes += size
        }
      }
      if (files) console.info('Old raid artwork removed:', JSON.stringify({ files, bytes }))
      return { files, bytes }
    } catch (error) {
      // Cleanup must never change the outcome of an already accepted raid setup.
      onError('Raid artwork cleanup skipped or incomplete:', error?.code || error?.name)
      return null
    }
  }
  return { hold, prune }
}
module.exports = { createRaidArtworkRetention }
