const { test } = require('node:test')
const assert = require('node:assert/strict')
const { companionPower, raidDamage } = require('./raidCompanionPower')

test('all six companion cases preserve base damage and armor', () => {
  for (const [stage, bonus] of [[null,0],[0,5],[1,10],[2,15],[3,20],[4,25]]) {
    assert.equal(companionPower(stage), bonus)
    assert.deepEqual(raidDamage(35,10,100,stage), { bonus, damage:25+bonus })
  }
})
test('final hit cannot exceed remaining HP', () => {
  assert.deepEqual(raidDamage(55,0,3,4), { bonus:25, damage:3 })
})
test('missing or invalid evidence cannot grant power', () => {
  for (const stage of [undefined,-1,5,1.5,'4',NaN]) {
    assert.throws(() => companionPower(stage), RangeError)
  }
})
