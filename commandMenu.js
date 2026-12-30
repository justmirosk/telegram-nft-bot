// Native Telegram command discovery. Scopes are not authorization.
const cmd = (command, description) => ({ command, description });
const common = [
  cmd('citizen', 'Display your Citizen card'),
  cmd('tribelumens', 'Show Tribe Lumen balances'),
  cmd('random', 'Discover a random MiniBeany'),
  cmd('showid', 'Find a MiniBeany by ID'),
  cmd('start', 'Get started with MiniBeany Bot'),
];
function commandScopes(env = process.env, { beastCardChats = [], duelChats = [] } = {}) {
  const groups = new Map();
  const ids = value => [...new Set(String(value || '').split(',').map(x => x.trim()).filter(x => /^-?[1-9]\d*$/.test(x)))];
  const privateMenu = [cmd('link', 'Link your BeaniScrolls account privately'), ...common];
  const addGroup = (id, commands) => groups.set(id, [...(groups.get(id) || []), ...commands]);
  if (env.LUMEN_HUNT_ENABLED === 'true') {
    for (const id of ids(env.LUMEN_HUNT_GROUP_ID)) addGroup(id, [
      cmd('bwhunt', 'Start your daily Lumen Hunt'), cmd('lboard', 'View weekly Lumen leaderboard'),
      cmd('myscore', 'Check your weekly Lumen score'), cmd('huntstats', 'View Lumen Hunt statistics'),
    ]);
  }
  if (env.BOSS_RAID_LIVE_ENABLED === 'true') {
    for (const id of ids(env.BOSS_RAID_LIVE_CHAT_ID)) addGroup(id, [
      cmd('raid', 'Display current Boss Raid in raid topic'), cmd('attack', 'Reply to boss post to attack'),
    ]);
  }
  for (const id of beastCardChats) addGroup(id, [cmd('bwid', 'Show a Beast card by ID')]);
  for (const id of duelChats) addGroup(id, [cmd('bwduel', 'Reply to challenge another Beast')]);
  const scopes = [
    [{type:'default'}, common],
    [{type:'all_group_chats'}, common],
    [{type:'all_private_chats'}, privateMenu],
    ...[...groups].map(([chat_id, commands]) => [{type:'chat',chat_id}, [...commands,...common]]),
  ];
  if (env.LUMEN_HUNT_ENABLED === 'true') {
    const admins = ids(env.LUMEN_HUNT_ADMIN_IDS).filter(x => !x.startsWith('-'));
    const owner = ids(env.BW_REWARD_OWNER_ID).filter(x => !x.startsWith('-'))[0];
    for (const chat_id of new Set([...admins, ...(owner ? [owner] : [])])) {
      const extra = [];
      if (chat_id === owner) extra.push(cmd('bwreward', 'Award tournament Lumens'));
      if (admins.includes(chat_id)) extra.push(cmd('sync', 'Synchronise Lumen rewards'),cmd('huntadmin', 'View weekly reward reports'),cmd('huntpaid', 'Mark closed-week reward credited'));
      scopes.push([{type:'chat',chat_id}, [...privateMenu,...extra]]);
    }
  }
  return scopes;
}
async function registerCommandMenu(bot, env = process.env, destinations) {
  for (const [scope, commands] of commandScopes(env, destinations)) {
    try { await bot.setMyCommands(commands, {scope}); }
    catch (error) { console.warn('Telegram command menu registration failed:', scope.type, error?.code || error?.name); }
  }
}
module.exports = {commandScopes, registerCommandMenu};
