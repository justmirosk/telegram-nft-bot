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

  function prune({ completedRehearsalDb } = {}) {
    try {
      const rehearsal = completedRehearsalDb ? path.resolve(completedRehearsalDb) : null
      const rehearsalFolder = rehearsal && path.join(path.dirname(rehearsal), 'boss-raid-artwork')
      if (rehearsal && (!databases.includes(rehearsal) || databases.length < 2 ||
        databases.some(file => file !== rehearsal && (!fs.existsSync(file) || path.dirname(file) === path.dirname(rehearsal))))) {
        throw new Error('Cannot safely distinguish rehearsal and live artwork')
      }
      const knownRehearsal = new Set()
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
              OR (? = 1 AND r.rowid = (SELECT max(other.rowid) FROM raids other WHERE other.chat = r.chat AND other.topic = r.topic))
          `).all(now() - 300000, file === rehearsal ? 0 : 1)) remember(row)
          if (file === rehearsal) {
            for (const display of db.prepare('SELECT attacking, wounded, defeated FROM raid_display').all()) {
              for (const name of pathsIn(display)) knownRehearsal.add(name)
            }
          }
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
      const retained = { protectedFiles: 0, protectedBytes: 0, unclassifiedFiles: 0, unclassifiedBytes: 0 }
      for (const folder of folders) {
        if ((rehearsal && folder !== rehearsalFolder) || !fs.existsSync(folder) || fs.realpathSync(folder) !== folder) continue
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
          if (!entry.isFile()) continue
          const name = path.join(folder, entry.name)
          const isProtected = keep.has(name)
          const isManaged = uploadPng.test(entry.name) || (rehearsal && /\.png$/i.test(entry.name) && knownRehearsal.has(name))
          if (isProtected || !isManaged) {
            if (rehearsal) {
              const kind = isProtected ? 'protected' : 'unclassified'
              retained[kind + 'Files']++
              retained[kind + 'Bytes'] += fs.lstatSync(name).size
            }
            continue
          }
          const size = fs.lstatSync(name).size
          fs.unlinkSync(name)
          files++
          bytes += size
        }
      }
      if (files) console.info('Old raid artwork removed:', JSON.stringify({ files, bytes }))
      return rehearsal ? { files, bytes, ...retained } : { files, bytes }
    } catch (error) {
      // Cleanup must never change the outcome of an already accepted raid setup.
      onError('Raid artwork cleanup skipped or incomplete:', error?.code || error?.name)
      return null
    }
  }
  return { hold, prune }
}
module.exports = { createRaidArtworkRetention }
