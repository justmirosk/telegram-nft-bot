require('dotenv').config();
const { join } = require('node:path');
const TelegramBot = require('node-telegram-bot-api');
const NFTService = require('./nftService');
const { getTribeLine, detailUrl } = require('./tribeService');

const tribeFlagsPath = join(__dirname, 'assets', 'tribe-lumen-flags.jpg');

const token = process.env.TELEGRAM_BOT_TOKEN;
const contractAddress = process.env.NFT_CONTRACT_ADDRESS;
const rpcUrl = process.env.BNB_RPC_URL;
const maxSupply = parseInt(process.env.NFT_TOTAL_SUPPLY) || 10000;

if (!token || token === 'your_telegram_bot_token_here') {
  console.error('ERROR: Please set your TELEGRAM_BOT_TOKEN in the .env file');
  process.exit(1);
}

if (!contractAddress || contractAddress === '0x_your_nft_contract_address_here') {
  console.error('ERROR: Please set your NFT_CONTRACT_ADDRESS in the .env file');
  process.exit(1);
}

const bot = new TelegramBot(token, { polling: true, request: { timeout: 30000 } });
const nftService = new NFTService(rpcUrl, contractAddress);

// Opt-in community game; disabled by default.
require('./lumenHunt').register(bot);
require('./telegramLink').register(bot);
require('./citizenCard').register(bot);

 // Private Arena beta: fixed Telegram IDs, never usernames or group chats.
 const arenaBetaIds = new Set([2046546971, 5210064048, 5696664237]);
 const arenaBetaPending = new Set();
 const arenaBetaPinned = new Set();
 const arenaBetaFs = require('node:fs/promises');
 async function pinArenaBeta(id) {
   if (!arenaBetaIds.has(id) || arenaBetaPending.has(id) || arenaBetaPinned.has(id)) return;
   arenaBetaPending.add(id);
   try {
     const dir = process.env.PUBLISH_STATE_DIR;
     const marker = dir ? join(dir, 'arena-beta-pin-' + id + '.json') : null;
     let messageId;
     if (marker) {
       try { messageId = JSON.parse(await arenaBetaFs.readFile(marker, 'utf8')).messageId; }
       catch (e) { if (e.code !== 'ENOENT') throw e; }
     }
     if (!Number.isSafeInteger(messageId)) {
       const sent = await bot.sendMessage(id, '⚔️ BeaniWorld Beast Arena — Private Beta\n\nOpen Arena to enter the Mini App. Practice mode only until live access is enabled.', {
         reply_markup: { inline_keyboard: [[{ text: 'Open Arena', web_app: { url: 'https://arena-test.beaniscrolls.site' } }]] }
       });
       messageId = sent.message_id;
       if (marker) await arenaBetaFs.writeFile(marker, JSON.stringify({messageId}), {mode:0o600});
     }
     await bot.pinChatMessage(id, messageId, {disable_notification:true});
     arenaBetaPinned.add(id);
   } catch (e) { console.warn('Arena beta pin failed', e.code || e.name); }
   finally { arenaBetaPending.delete(id); }
 }
 bot.on('message', msg => {
   if (msg.chat?.type === 'private' && msg.from?.id === msg.chat.id && arenaBetaIds.has(msg.from.id)) void pinArenaBeta(msg.from.id);
 });
 for (const id of arenaBetaIds) void pinArenaBeta(id);

const liveRaidDb = process.env.PUBLISH_STATE_DIR ? join(process.env.PUBLISH_STATE_DIR, 'boss-raid-live.sqlite') : ''
const raidArtworkRetention = require('./raidArtworkRetention').createRaidArtworkRetention([
  process.env.BOSS_RAID_DB_FILE, liveRaidDb,
])
let handleRaid;
try {
  const env = process.env;
  const realProfiles = env.BEANISCROLLS_TELEGRAM_LINK_URL && env.TELEGRAM_LINK_API_SECRET && env.BOSS_RAID_LIVE_RPC_URL;
  handleRaid = require('./raidTelegram').register(bot, nftService, realProfiles ? {
    ...env,
    BOSS_RAID_BNB_RPC_URL: env.BOSS_RAID_LIVE_RPC_URL,
    BOSS_RAID_BNB_CHAIN_ID: '56',
    BOSS_RAID_MINIBEANY_CONTRACT: contractAddress,
  } : env, false, raidArtworkRetention);
} catch (error) {
  console.error('Boss Raid rehearsal initialization failed:', error.name);
}
let handleLiveRaid;
if (process.env.BOSS_RAID_LIVE_ENABLED === 'true') {
  try {
    const env = process.env;
    handleLiveRaid = require('./raidTelegram').register(bot, nftService, {
      ...env,
      BOSS_RAID_REHEARSAL_ENABLED: 'true',
      BOSS_RAID_USE_PROFILE: 'true',
      BOSS_RAID_AUTO_LAUNCH_ID: env.BOSS_RAID_LIVE_AUTO_LAUNCH_ID || '',
      BOSS_RAID_TEST_CHAT_ID: env.BOSS_RAID_LIVE_CHAT_ID,
      BOSS_RAID_TEST_TOPIC_ID: env.BOSS_RAID_LIVE_TOPIC_ID || '',
      BOSS_RAID_DB_FILE: liveRaidDb,
      BOSS_RAID_BNB_RPC_URL: env.BOSS_RAID_LIVE_RPC_URL,
      BOSS_RAID_BNB_CHAIN_ID: '56',
      BOSS_RAID_MINIBEANY_CONTRACT: contractAddress,
      BOSS_RAID_TEST_TEMPLATE: JSON.stringify({ name: 'Cindermaw', beast: '8', hp: Number(env.BOSS_RAID_LIVE_START_HP || 1200), lumens: 200,
        durationMinutes: Number(env.BOSS_RAID_LIVE_DURATION_MINUTES || 60), attacking: 'asset:cindermaw-live', defeated: 'asset:cindermaw-defeated' }),
    }, true, raidArtworkRetention);
  } catch (error) {
    console.error('Boss Raid live initialization failed:', error.name);
  }
}
// One-time volume maintenance requested on 2026-12-12. Remove this block in the next routine release.
if (process.env.RAILWAY_ENVIRONMENT_ID === 'ec8ab2b1-147d-4986-9b91-ab090c117964'
  && process.env.RAILWAY_SERVICE_ID === '9d9725f8-11af-4358-bfae-5edbf8fe36ee') {
  if (handleRaid && handleLiveRaid && process.env.PUBLISH_STATE_DIR && process.env.BOSS_RAID_DB_FILE) {
    try {
      // The volume marker prevents any later restart from running this job twice.
      require('node:fs').writeFileSync(join(process.env.PUBLISH_STATE_DIR, '.rehearsal-artwork-cleanup-20261212'), '', { flag: 'wx', mode: 0o600 });
      const cleaned = raidArtworkRetention.prune({ completedRehearsalDb: process.env.BOSS_RAID_DB_FILE });
      console.info('One-time rehearsal artwork cleanup:', JSON.stringify(cleaned ?? { completed: false }));
    } catch (error) {
      if (error?.code !== 'EEXIST') console.warn('One-time rehearsal artwork cleanup failed:', error?.code || error?.name);
    }
  } else console.warn('One-time rehearsal artwork cleanup skipped: both raid stores must be ready');
}

require('./publisher').startPublisher(bot, process.env, handleRaid, handleLiveRaid);

console.log('Telegram NFT Bot is running...');

bot.onText(/^\/tribelumens(?:@\w+)?\s*$/i, async (msg) => {
  const tribes = [
    ['avira', '🔴 Avarai'],
    ['polaris', '🟣 Polarim'],
    ['binara', '🟡 Binarai'],
    ['solara', '🟢 Solarim'],
  ];
  const baseUrl = process.env.BEANISCROLLS_URL || 'https://beaniscrolls.com';
  let message;

  try {
    const response = await fetch(new URL('/api/tribes/lumens', baseUrl), {
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Tribe Lumens request failed');

    const { totals, monthly } = await response.json();
    const balances = tribes.map(([id, name]) => {
      const total = totals?.[id];
      const month = monthly?.[id];
      if (!Number.isSafeInteger(total) || !Number.isSafeInteger(month)) throw new Error('Invalid Tribe Lumen balance');
      return name + ' — ' + month.toLocaleString('en-IE') + ' / ' + total.toLocaleString('en-IE');
    });
    message = ['✨ Tribe Lumen Balances', 'Monthly / All-time', '', ...balances].join('\n');
  } catch {
    message = 'Tribe Lumen balances are temporarily unavailable. Please try again later.';
  }

  try {
    await bot.sendPhoto(msg.chat.id, tribeFlagsPath, { caption: message });
    return;
  } catch (error) {
    console.error('Error attaching Tribe flags:', error.message);
  }

  try {
    await bot.sendMessage(msg.chat.id, message);
  } catch (error) {
    console.error('Error replying to /tribelumens:', error.message);
  }
});

bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;

  try {
    const collectionName = await nftService.getCollectionName();

    bot.sendMessage(
      chatId,
      `Welcome to the ${collectionName} NFT Bot!\n\n` +
      `Available commands:\n` +
      `/tribelumens - Show all four Tribe Lumen balances\n` +
      `/random - Show a random NFT from the collection\n` +
      `/showID <number> - Show a specific NFT by ID\n\n` +
      `Contract: ${contractAddress}`
    );
  } catch (error) {
    console.error('Error in /start command:', error);
    bot.sendMessage(chatId, `Error: ${error.message}`);
  }
});

bot.onText(/\/random/, async (msg) => {
  const chatId = msg.chat.id;

  try {
    await bot.sendMessage(chatId, 'Fetching a random NFT...');

    const nft = await nftService.getRandomNFT(maxSupply);
    const explorerUrl = nftService.getExplorerUrl(nft.tokenId);
    const displayNumber = nft.tokenId + 1;
    const holder = await nftService.getHolderAddress(nft.tokenId);
    const shortHolder = holder ? nftService.getShortAddress(holder) : 'Unknown';

    let message = `*${nft.name}*\n\n`;
    if (nft.description) {
      message += `${nft.description}\n\n`;
    }
    message += `NFT #${displayNumber}\n`;
    message += `Token ID: ${nft.tokenId}\n`;
    message += `Holder: ${shortHolder}\n`;
    message += `${await getTribeLine(nft.tokenId)}\n\n`;

    const publicTraits = nft.attributes.filter(attr => !/^(?:(?:gem\s+)?affinity|tribe|allegiance)$/i.test(String(attr.trait_type || attr.name || '').trim()));
    const traits = nftService.formatTraits(publicTraits);
    if (traits !== 'Not available') {
      message += `*Properties:*\n${traits}\n\n`;
    }

    message += `[View on BscScan](${explorerUrl})`;

    const options = {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'View on BeaniScrolls', url: detailUrl(nft.tokenId) }],
          [
            {
              text: 'OKX',
              url: 'https://web3.okx.com/nft/collection/bsc/minibeanys'
            },
            {
              text: 'Bit5',
              url: 'https://bit5.com/collection/0x38/minibeanys'
            }
          ]
        ]
      }
    };

    if (nft.image) {
      try {
        await bot.sendPhoto(chatId, nft.image, {
          caption: message,
          parse_mode: 'Markdown',
          reply_markup: options.reply_markup
        });
      } catch (photoError) {
        console.error('Error sending photo, falling back to text:', photoError.message);
        await bot.sendMessage(chatId, message, options);
      }
    } else {
      await bot.sendMessage(chatId, message, options);
    }
  } catch (error) {
    console.error('Error in /random command:', error);
    bot.sendMessage(chatId, `Error: ${error.message}`);
  }
});

bot.onText(/^\/showid(?:@\w+)?\s+(.+)$/i, async (msg, match) => {
  const chatId = msg.chat.id;
  const nftNumber = match[1].trim();

  if (!/^\d+$/.test(nftNumber)) {
    return bot.sendMessage(chatId, 'Please provide a valid numeric NFT number.\nExample: /showID 123');
  }

  try {
    const userInput = parseInt(nftNumber);
    const tokenId = userInput - 1;

    if (tokenId < 0) {
      return bot.sendMessage(chatId, 'NFT numbers start from 1. Please provide a number >= 1.\nExample: /showID 1');
    }

    await bot.sendMessage(chatId, `Fetching NFT #${userInput}...`);

    const nft = await nftService.getNFTById(tokenId);
    const explorerUrl = nftService.getExplorerUrl(nft.tokenId);
    const holder = await nftService.getHolderAddress(nft.tokenId);
    const shortHolder = holder ? nftService.getShortAddress(holder) : 'Unknown';

    let message = `*${nft.name}*\n\n`;
    if (nft.description) {
      message += `${nft.description}\n\n`;
    }
    message += `NFT #${userInput}\n`;
    message += `Token ID: ${nft.tokenId}\n`;
    message += `Holder: ${shortHolder}\n`;
    message += `${await getTribeLine(nft.tokenId)}\n\n`;

    const publicTraits = nft.attributes.filter(attr => !/^(?:(?:gem\s+)?affinity|tribe|allegiance)$/i.test(String(attr.trait_type || attr.name || '').trim()));
    const traits = nftService.formatTraits(publicTraits);
    if (traits !== 'Not available') {
      message += `*Properties:*\n${traits}\n\n`;
    }

    message += `[View on BscScan](${explorerUrl})`;

    const options = {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'View on BeaniScrolls', url: detailUrl(nft.tokenId) }],
          [
            {
              text: 'OKX',
              url: 'https://web3.okx.com/nft/collection/bsc/minibeanys'
            },
            {
              text: 'Bit5',
              url: 'https://bit5.com/collection/0x38/minibeanys'
            }
          ]
        ]
      }
    };

    if (nft.image) {
      try {
        await bot.sendPhoto(chatId, nft.image, {
          caption: message,
          parse_mode: 'Markdown',
          reply_markup: options.reply_markup
        });
      } catch (photoError) {
        console.error('Error sending photo, falling back to text:', photoError.message);
        await bot.sendMessage(chatId, message, options);
      }
    } else {
      await bot.sendMessage(chatId, message, options);
    }
  } catch (error) {
    console.error(`Error in /showID command for NFT ${nftNumber}:`, error);
    bot.sendMessage(chatId, `Error: ${error.message}`);
  }
});

bot.on('polling_error', (error) => {
  console.error('Polling error:', error);
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled rejection at:', promise, 'reason:', reason);
});

require('./arenaDelivery').startArenaDelivery(process.env);
require('./evolutionDelivery').startEvolutionDelivery(bot, process.env);
require('./arenaCallbacks').registerArenaCallbacks(bot);
const arenaDuels = require('./arenaDuels').registerArenaDuels(bot);
const beastCards = require('./beastCards').registerBeastCards(bot);
void require('./commandMenu').registerCommandMenu(bot, process.env, {
  beastCardChats: beastCards?.chatIds,
  duelChats: arenaDuels?.chatIds,
});

