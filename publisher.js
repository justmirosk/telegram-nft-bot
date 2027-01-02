const { liveArenaDestination } = require('./arenaDestination');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { formatAnnouncement } = require('./announcementFormatting');

function startPublisher(bot, env = process.env, handleRaid, handleLiveRaid) {
  if (env.PUBLISH_ENABLED !== 'true') return null;
  const key = env.PUBLISH_API_KEY || '';
  const destinations = JSON.parse(env.PUBLISH_DESTINATIONS || '{}');
  // Both website and Telegram battle cards use the dedicated Arena topic.
  if (env.BOSS_RAID_LIVE_CHAT_ID || env.BEAST_ARENA_CHAT_ID) destinations['beasts-arena-main'] = liveArenaDestination(env);
  const dir = env.PUBLISH_STATE_DIR;
  if (key.length < 32 || !dir || !Object.keys(destinations).length) {
    throw new Error('Publisher requires a 32+ character key, destinations and persistent state directory');
  }
  for (const dest of Object.values(destinations)) {
    if (!dest || !/^-\d+$/.test(String(dest.chat_id)) ||
        (dest.message_thread_id !== undefined && (!Number.isSafeInteger(dest.message_thread_id) || dest.message_thread_id < 1))) {
      throw new Error('Invalid publisher destination');
    }
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const secretHash = crypto.createHash('sha256').update(`Bearer ${key}`).digest();
  const uploads = require('./imageUploads').createImageUploads(dir);
  const cleanUploads = () => { try { uploads.cleanup(); } catch (e) { console.warn('Upload housekeeping:', e.code || e.name); } };
  function storageReport() {
    try {
      const root = path.resolve(dir);
      const mount = root === '/data' || root.startsWith('/data/') ? '/data' : root;
      const stat = fs.statfsSync(mount);
      const total = stat.blocks * stat.bsize;
      const used = total - stat.bavail * stat.bsize;
      function bytes(p) {
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink()) return 0;
        if (!st.isDirectory()) return st.size;
        return fs.readdirSync(p).reduce((n, entry) => n + bytes(path.join(p, entry)), 0);
      }
      const categories = {};
      const directories = [];
      for (const entry of fs.readdirSync(mount)) {
        const category = /\.sqlite|\.db(?:-|$)/i.test(entry) ? 'database' : entry.endsWith('.json') ? 'receipts' : entry === 'image-uploads' || entry === 'boss-raid-artwork' ? entry : 'other';
        const location = path.join(mount, entry);
        const size = bytes(location);
        categories[category] = (categories[category] || 0) + size;
        if (fs.lstatSync(location).isDirectory()) directories.push({ directory: entry, bytes: size, children: fs.readdirSync(location).filter(n => fs.lstatSync(path.join(location,n)).isDirectory()).map(n => ({ directory: n, bytes: bytes(path.join(location,n)) })).sort((a,b)=>b.bytes-a.bytes).slice(0,8) });
      }
      console.info('Storage inventory:', JSON.stringify({ total, used, categories, directories }));
      if (total && used / total >= 0.8) console.warn('Persistent storage above 80 percent');
    } catch (e) { console.warn('Storage inventory unavailable:', e.code || e.name); }
  }
  cleanUploads();
  storageReport();
  setInterval(() => { cleanUploads(); storageReport(); }, 3600000).unref();
  const publish = async (input, reply) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return reply(400, { error: 'Invalid request' });
  const stagedImageId = input.image_upload_id;
  if (input.image_upload_id !== undefined) {
    if (input.image_base64 !== undefined) return reply(400, { error: 'Choose one image source' });
    try {
      const { image_upload_id, ...rest } = input;
      input = { ...rest, image_base64: uploads.read(image_upload_id).toString('base64') };
    } catch (error) { return reply(400, { error: error.message }); }
  }
  const { request_id: id, destination, text, image_base64: encoded, arena_challenge: arena } = input;
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(id) ||
      typeof destination !== 'string' || !Object.hasOwn(destinations, destination) ||
      typeof text !== 'string' || !text.trim() ||
      Object.keys(input).some(k => !['request_id', 'destination', 'text', 'image_base64', 'arena_challenge'].includes(k))) {
    return reply(400, { error: 'Invalid request, destination or text length' });
  }
  if (arena !== undefined && (!arena || typeof arena !== 'object' || Array.isArray(arena) || Object.keys(arena).some(k => !['id','environment'].includes(k)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(arena.id) || !['preview','live'].includes(arena.environment) || destination !== (arena.environment === 'live' ? 'beasts-arena-main' : 'beaniscrolls-test') || !encoded || !id.startsWith('arena-'))) return reply(400, { error:'Invalid Arena challenge' });
  // Arena navigation belongs in the keyboard, keeping photo captions compact.
  const arenaPost = id.startsWith('arena-') && ['beasts-arena-main', 'beaniscrolls-test'].includes(destination);
  const arenaLink = arenaPost ? /\n(https:\/\/(?:gems-testnet\.beaniscrolls\.site|beaniscrolls\.site)\/sanctuary\/arena(?:\?[^\s]+)?)\s*$/.exec(text) : null;
  const caption = arenaLink ? text.slice(0, arenaLink.index) : text;
  const formatted = formatAnnouncement(caption);
  if (!formatted.plainText.trim() || [...formatted.plainText].length > (encoded ? 1024 : 4096)) {
    return reply(400, { error: 'Rendered text must contain content and fit the Telegram text or caption limit' });
  }
  let image;
  let mime;
  if (encoded !== undefined) {
    if (typeof encoded !== 'string' || !encoded.length || (encoded.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(encoded) || Buffer.from(encoded, 'base64').toString('base64') !== encoded)) return reply(400, { error: 'Invalid base64' });
    image = Buffer.from(encoded, 'base64');
    mime = image.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' : image[0] === 255 && image[1] === 216 && image[2] === 255 ? 'image/jpeg' : null;
    if (!mime || image.length > 5 * 1024 * 1024) return reply(400, { error: 'Use PNG or JPEG up to 5 MiB' });
  }
  const file = path.join(dir, `${id}.json`);
  const hash = crypto.createHash('sha256').update(JSON.stringify({ request_id: id, destination, text, ...(encoded !== undefined ? { image_base64: encoded } : {}), ...(arena ? { arena_challenge: arena } : {}) })).digest('hex');
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ hash, status: 'pending' })); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const prior = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (prior.hash !== hash) return reply(409, { error: 'Request ID already used for different content' });
    return reply(prior.status === 'sent' ? 200 : 409, prior);
  }
  const target = destinations[destination];
  const options = target.message_thread_id ? { message_thread_id: target.message_thread_id } : {};
  if (arena) options.reply_markup = { inline_keyboard: [[{text:'⚔️ Accept battle',callback_data:`arena:${arena.environment === 'live' ? 'l' : 'p'}:a:${arena.id}`},{text:'✋ Refuse',callback_data:`arena:${arena.environment === 'live' ? 'l' : 'p'}:r:${arena.id}`}]] };
  if (arenaLink) {
    const button = { text: arena ? '🏟 Open Arena' : '▶️ Watch battle', url: arenaLink[1] };
    options.reply_markup = { inline_keyboard: [...(options.reply_markup?.inline_keyboard || []), [button]] };
  }
  console.info(JSON.stringify({ event: 'publish_started', request_id: id, destination, image_bytes: image?.length || 0 }));
  let sent;
  try {
    sent = image
      ? await bot.sendPhoto(target.chat_id, image, { ...options, ...formatted.options, caption: formatted.text }, { filename: mime === 'image/png' ? 'announcement.png' : 'announcement.jpg', contentType: mime })
      : await bot.sendMessage(target.chat_id, formatted.text, { ...options, ...formatted.options });
  } catch (error) {
    console.warn(JSON.stringify({ event: 'publish_delivery_uncertain', request_id: id, code: String(error.code || 'UNKNOWN'), telegram_error_code: error.response?.body?.error_code }));
    // Keep pending: Telegram may have accepted a request before a network timeout.
    return reply(502, { request_id: id, status: 'pending', error: 'Delivery uncertain; check Telegram before retrying with a new ID' });
  }
  const receipt = { hash, status: 'sent', request_id: id, chat_id: sent.chat.id, message_id: sent.message_id, date: sent.date };
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(receipt), { mode: 0o600 });
  fs.renameSync(temp, file);
  if (arena) {
    const index = path.join(dir, `arena-challenge-${arena.environment}-${arena.id}.json`);
    fs.writeFileSync(index + '.tmp', JSON.stringify({ ...arena, chat_id:sent.chat.id, message_id:sent.message_id, text:caption, status:'pending' }), {mode:0o600});
    fs.renameSync(index + '.tmp', index);
  }
  if (stagedImageId !== undefined) { try { uploads.remove(stagedImageId); } catch (e) { console.warn('Delivered upload cleanup:', e.code || e.name); } }
  console.info(JSON.stringify({ event: 'publish_sent', request_id: id, message_id: receipt.message_id }));
  return reply(200, receipt);
  };
  const handleMcp = require('./publishingMcp').createMcpHandler({ destinations, dir, publish, uploads, env });
  const oauth = require('./publishingOAuth').createPublishingOAuth(env, destinations);
  const server = http.createServer(async (req, res) => {
    const reply = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true });
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (oauth && (pathname.startsWith('/.well-known/') || ['/authorize', '/token', '/revoke', '/oauth/github/callback', '/oauth/consent'].includes(pathname))) {
      return oauth.app(req, res, () => reply(404, { error: 'Not found' }));
    }
    const supplied = crypto.createHash('sha256').update(req.headers.authorization || '').digest();
    if (oauth && pathname === '/mcp') {
      try {
        const bearer = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
        if (!bearer) throw Error();
        await oauth.provider.verifyAccessToken(bearer[1]);
      } catch {
        res.setHeader('WWW-Authenticate', `Bearer resource_metadata="${oauth.metadataUrl}", scope="publish:telegram"${req.headers.authorization ? ', error="invalid_token"' : ''}`);
        return reply(401, { error: 'OAuth authorization required' });
      }
     } else if (pathname === '/arena-miniapp-verify') {
      const linkKey = env.TELEGRAM_LINK_API_SECRET || '';
      if (linkKey.length < 32 || !crypto.timingSafeEqual(crypto.createHash('sha256').update('Bearer '+linkKey).digest(), supplied)) return reply(401,{error:'Unauthorized'});
    } else if (!crypto.timingSafeEqual(secretHash, supplied)) return reply(401, { error: 'Unauthorized' });
    if (req.url === '/mcp' && req.headers.origin &&
        !String(env.PUBLISH_ALLOWED_ORIGINS || '').split(',').includes(req.headers.origin)) return reply(403, { error: 'Origin not allowed' });
    if (req.url === '/mcp' && req.method !== 'POST') return handleMcp(req, res);
    const raidHandler = req.url === '/boss-raid' ? handleRaid : req.url === '/boss-raid-live' ? handleLiveRaid : null;
    const raidRequest = Boolean(raidHandler);
    if (req.method !== 'POST' || (!raidRequest && !['/publish', '/mcp', '/arena-miniapp-verify'].includes(req.url))) return reply(404, { error: 'Not found' });
    if (!(req.headers['content-type'] || '').startsWith('application/json')) return reply(415, { error: 'Use application/json' });
    let bytes = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > (req.url === '/arena-miniapp-verify' ? 12000 : raidRequest ? 5_601_024 : 8 * 1024 * 1024)) { reply(413, { error: 'Request too large' }); req.destroy(); return; }
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return reply(400, { error: 'Invalid JSON' }); }
      if (req.url === '/arena-miniapp-verify') {
        const raw = input?.initData;
        if (typeof raw !== 'string' || !raw || raw.length > 8192 || !env.TELEGRAM_BOT_TOKEN) return reply(401, {error:'Invalid login'});
        const params = new URLSearchParams(raw);
        if (new Set(params.keys()).size !== Array.from(params.keys()).length) return reply(401,{error:'Invalid login'});
        const hash = params.get('hash') || '';
        if (!/^[a-f0-9]{64}$/i.test(hash)) return reply(401,{error:'Invalid login'});
        params.delete('hash');
        const check = Array.from(params.entries()).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
        const secret = crypto.createHmac('sha256','WebAppData').update(env.TELEGRAM_BOT_TOKEN).digest();
        if (!crypto.timingSafeEqual(crypto.createHmac('sha256',secret).update(check).digest(),Buffer.from(hash,'hex'))) return reply(401,{error:'Invalid login'});
        const date = params.get('auth_date') || '';
        const age = Math.floor(Date.now()/1000)-Number(date);
        if (!/^\d{1,12}$/.test(date) || age < -30 || age > 300) return reply(401,{error:'Invalid login'});
        let user; try {user=JSON.parse(params.get('user')||'null')} catch {return reply(401,{error:'Invalid login'})}
        if (![2046546971,5210064048,5696664237].includes(user?.id)) return reply(403,{error:'Beta access required'});
        return reply(200,{telegramUserId:String(user.id)});
      }
      if (raidRequest) { try { return await raidHandler(input, reply); } catch (error) { console.error('Raid request exception:', ['schedule','list-scheduled','cancel-scheduled','stage-artwork','launch'].includes(input?.action) ? input.action : 'other', error?.name, error?.code || '', String(error?.stack || '').split('\n').slice(1,4).join('\n')); if (!res.headersSent) return reply(500, { error: 'Raid server exception; check scheduled raids before retrying.' }); return; } }
      if (req.url === '/mcp') return await handleMcp(req, res, input);
      return await publish(input, reply);
    } catch {
      if (!res.headersSent) reply(500, { error: 'Publisher error; check delivery before resubmitting' });
    }
  });
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.listen(Number(env.PORT || 3000), '0.0.0.0');
  return server;
}
module.exports = { startPublisher };
