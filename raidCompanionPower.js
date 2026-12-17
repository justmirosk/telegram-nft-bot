'use strict'

// Only consume a stage from authenticated, current ownership evidence.
// null means no eligible companion; undefined means evidence is missing.
function companionPower(stage) {
  if (stage === null) return 0
  if (!Number.isInteger(stage) || stage < 0 || stage > 4) {
    throw new RangeError('Invalid companion stage evidence')
  }
  return (stage + 1) * 5
}

function raidDamage(base, armor, hp, stage) {
  const bonus = companionPower(stage)
  return { bonus, damage: Math.min(hp, Math.max(0, base - armor + bonus)) }
}

module.exports = { companionPower, raidDamage }
