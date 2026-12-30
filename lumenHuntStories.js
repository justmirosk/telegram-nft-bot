const { randomInt } = require('node:crypto');

const encounters = {
  "shrine": {
    "0": [
      "Vowrend asked for your darkest secret. Before you could answer, his axe announced how much you’d spent on NFTs.",
      "JokerBeany sold you a guaranteed Molarwick repellent. It was toothpaste.",
      "You rang the shrine bell for luck. Sluicejaw heard the chain scraping. The bell is halfway down the river."
    ],
    "10": [
      "You put a coin in the offering bowl. Molarwick bit it in half. The keeper gave you change for the bit he could still read.",
      "You lit all forty shrine candles with one stick from Cindermaw’s trail. The keeper paid you to take the stick outside.",
      "You confessed to eating the last biscuit. Vowrend’s axe added, in your voice, ‘And the emergency ones.’ The monks paid you for the hiding place."
    ],
    "25": [
      "Ashquill landed on the shrine roof. A handful of Lumens fell from the ceiling. The caretaker handed you a broom.",
      "The keeper paid you to salt the steps after spotting Gravetread. You had enough left for your chips.",
      "You pressed warm wax into a carving and recognised Mireprong’s crest. The keeper bought your copy. Your thumbprint is now part of the exhibition."
    ],
    "50": [
      "You offered Spindlehart a handmade woollen scarf. He backed away very slowly, leaving a pouch of Lumens behind.",
      "The keeper offered a reward for getting the swollen oak doors open. Rendsire managed it in one go. Apparently ‘still attached’ was implied.",
      "Kilnwarden held four offering bowls while you counted the donations. The keeper paid you double for finishing early. You gave him four high fives."
    ]
  },
  "forest": {
    "0": [
      "You spotted something shiny hanging from Spindlehart’s antlers. It was your belt. You should probably check your trousers.",
      "You followed Gravetread’s tracks for an hour. Then you passed your own ‘START HERE’ sign for the third time.",
      "You found a lovely flat stone for your picnic. Mireprong took it straight back to the bog gate. Your sandwich went with it."
    ],
    "10": [
      "You sold a passing baker directions to Cindermaw’s trail. He came back with six loaves and a very short wooden spoon.",
      "JokerBeany convinced you that Kilnwarden gives excellent massages. You got a small refund and a much longer neck.",
      "You found a lantern dangling over the river. Drownwake took it. The ferryman paid you for the bit you were still holding."
    ],
    "25": [
      "You found a small pile of Lumens beneath a tree. You also found three teeth. You decided against asking questions.",
      "A woodcutter paid you to find his missing gate. You found it wedged between two pines, with Rendsire still trying to get it through.",
      "Spindlehart wandered past with a washing line caught in his antlers. You earned a reward for rescuing six shirts and a very embarrassed pair of trousers."
    ],
    "50": [
      "You helped Mireprong return a carved stone to its rightful place. He rewarded you generously. Your boots, however, remain somewhere in the bog.",
      "You dragged a chain along the riverbank. Sluicejaw came charging over and cleared the logjam. The miller paid you once you came down from the tree.",
      "Ashquill settled on a branch above you. It bent low enough to pick the orchard’s prize apple. You collected the bounty. The branch collected JokerBeany."
    ],
    "100": [
      "Gravetread tipped up a paving stone and exposed a buried chest. You split the haul with the road crew. They’ve finally stopped complaining about that stretch.",
      "Vowrend’s axe repeated JokerBeany’s secret treasure directions. ‘Left at the big tree’ took a while, but the last tree paid off.",
      "You followed a trail of loose blue thread to a chest tangled in Spindlehart’s discarded laundry. Inside was a fortune. On top was the other sock."
    ]
  },
  "cave": {
    "0": [
      "You challenged Kilnwarden to an arm-wrestling competition. You hadn’t considered how many arms he had.",
      "A single eye blinked in the underground pool. You blinked back. Drownwake took your lantern. In hindsight, that was the whole plan.",
      "You whispered ‘I’m a little scared.’ Vowrend’s axe repeated it. The cave echoed it seven times. Someone near the entrance shouted ‘We know!’"
    ],
    "10": [
      "You woke from a nap with Lumens under your head. You spotted Molarwick and counted your teeth twice. Then a third time.",
      "You dried a miner’s socks over Cindermaw’s footprints. He paid you anyway. His youngest might fit them.",
      "You sold JokerBeany a map of Gravetread’s tunnels. By the time he unfolded it, you owed him a free update."
    ],
    "25": [
      "You found three bronze buckles circling an eye in the water. The harbour watch paid for your sketch of Drownwake. They particularly liked the shaky lines.",
      "You caught a pouch falling through a hole in the cave roof. Ashquill’s beak came through next. You caught the next cart home.",
      "A mason paid you to copy Mireprong’s crest in wax. You carried it out on your forehead. Both hands were busy climbing."
    ],
    "50": [
      "Kilnwarden punched through a clay wall and uncovered a stash of Lumens. You brought four little sticking plasters. It seemed polite.",
      "The miners hired you to open a jammed gate. You pointed out the Rendsire-shaped gap beside it. They paid you to keep quiet.",
      "You reeled in a gold crown on a length of floss. The Binarai dentist paid a handsome reward. Molarwick followed you all the way home."
    ],
    "100": [
      "Sluicejaw pulled an iron grate from the cave wall, revealing a hidden treasure chamber. You collected the Lumens before he realised what he’d done.",
      "Cindermaw’s glowing tracks lit up a warning carved in the floor. ‘DO NOT DIG HERE.’ You dug there. Whoever buried that fortune was very trusting.",
      "You lowered a lantern into the pool. Drownwake grabbed it and lit up a sunken treasure chest. Best lantern you ever lost."
    ]
  }
};

// Outcome is already fixed. Keep only the last five lines per player, newest first.
function pickStory(state, userId, path, lumens, classics, draw = randomInt) {
  const pool = draw(100) < 30 ? encounters[path][lumens] : classics;
  const history = state.recentStories ??= {};
  const recent = history[userId] ?? [];
  const fresh = pool.filter(line => !recent.includes(line));
  // If the whole pool appeared recently, use its least recent entry.
  const story = fresh.length ? fresh[draw(fresh.length)] : recent.findLast(line => pool.includes(line));
  history[userId] = [story, ...recent.filter(line => line !== story)].slice(0, 5);
  return story;
}

module.exports = { encounters, pickStory };
