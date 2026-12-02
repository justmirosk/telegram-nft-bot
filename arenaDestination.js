// Shared routing for every production Arena post, including website battles.
function liveArenaDestination(env = process.env) {
  const chat_id = env.BEAST_ARENA_CHAT_ID || '-1001116461252';
  const message_thread_id = Number(env.BEAST_ARENA_TOPIC_ID || '197420');
  if (!/^-\d+$/.test(chat_id) || !Number.isSafeInteger(message_thread_id) || message_thread_id < 1) throw new Error('Invalid Beast Arena destination');
  return { chat_id, message_thread_id };
}
module.exports = { liveArenaDestination };
