const test = require('node:test');
const assert = require('node:assert/strict');
const { PATHS } = require('./lumenHunt');
const { encounters, pickStory } = require('./lumenHuntStories');

test('every outcome has unique encounters and the 30/70 split', () => {
  const seen = new Set();
  for (const [path, { weights }] of Object.entries(PATHS)) {
    for (const [amount] of weights) {
      const pool = encounters[path][amount];
      assert.ok(pool.length >= 3);
      for (const line of pool) {
        assert.ok(line.trim() && !seen.has(line));
        seen.add(line);
      }
      for (let i=0; i<100; i++) {
        const story = pickStory({}, '1', path, amount, ['classic'], n => n === 100 ? i : 0);
        assert.equal(story, i < 30 ? pool[0] : 'classic');
      }
    }
  }
});

test('recent lines persist separately per player and cycle on exhaustion', () => {
  let state = { hunts: {} };
  const pick = id => pickStory(state, id, 'forest', 0, ['classic'], () => 0);
  const pool = encounters.forest[0];
  assert.equal(pick('1'), pool[0]);
  state = JSON.parse(JSON.stringify(state));
  assert.equal(pick('2'), pool[0]);
  for (const line of pool.slice(1)) assert.equal(pick('1'), line);
  assert.equal(pick('1'), pool[0]);
  for (let i=0; i<8; i++) pickStory(state, '1', 'forest', 0, [String(i)], n => n-1);
  assert.deepEqual(state.recentStories['1'], ['7','6','5','4','3']);
  assert.deepEqual(state.hunts, {});
});
