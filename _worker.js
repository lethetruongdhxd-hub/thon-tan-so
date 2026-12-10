// TỆP SINH TỰ ĐỘNG bởi tools/build-cf-worker.mjs – không sửa tay.
// Cloudflare Pages (chế độ _worker.js): phục vụ /.netlify/functions/<tên> bằng D1 (binding "DB"),
// mọi đường dẫn khác trả về tệp tĩnh. Mã quản trị: biến môi trường GOPY_ADMIN_KEY.
let __env = {};
const process = { get env() { return __env; } };
let __ready = null;
const __init = db => __ready ||= db.prepare('CREATE TABLE IF NOT EXISTS kv (s TEXT NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (s, k))').run();
function getStore({ name }) {
  const db = __env.DB;
  return {
    async get(key) { const r = await db.prepare('SELECT v FROM kv WHERE s = ?1 AND k = ?2').bind(name, key).first(); return r ? JSON.parse(r.v) : null; },
    async setJSON(key, val) { await db.prepare('INSERT INTO kv (s, k, v) VALUES (?1, ?2, ?3) ON CONFLICT (s, k) DO UPDATE SET v = excluded.v').bind(name, key, JSON.stringify(val)).run(); },
    async delete(key) { await db.prepare('DELETE FROM kv WHERE s = ?1 AND k = ?2').bind(name, key).run(); },
    async list() { const { results } = await db.prepare('SELECT k FROM kv WHERE s = ?1').bind(name).all(); return { blobs: results.map(r => ({ key: r.k })) }; },
  };
}

// ===== gop-y =====
const fn_gop_y_mod = (() => {
// Hòm thư góp ý thôn Tân Sở – lưu trên Netlify Blobs.
// POST   /.netlify/functions/gop-y              {loai, ten, sdt, nd, web}  -> tạo góp ý mới (trạng thái "Đã tiếp nhận")
// GET    /.netlify/functions/gop-y              -> danh sách công khai (không có họ tên, số điện thoại)
// GET    /.netlify/functions/gop-y  + header x-admin-key  -> danh sách đầy đủ cho quản trị
// PATCH  /.netlify/functions/gop-y  + header x-admin-key  {id, status, reply}  -> cập nhật tiến trình xử lý

const STATUSES = ['Đã tiếp nhận', 'Đang xử lý', 'Hoàn thành'];
const LOAI = ['Góp ý cho thôn', 'Phản ánh đường sá, điện, vệ sinh môi trường', 'Phản ánh an ninh trật tự', 'Góp ý về trang thông tin', 'Việc khác'];
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const maskPhones = s => s.replace(/(\+?84|0)[\s.\-]?\d(?:[\s.\-]?\d){7,9}/g, '***');
const summary = nd => { const t = maskPhones(nd.replace(/\s+/g, ' ').trim()); return t.length > 160 ? t.slice(0, 157).replace(/\s+\S*$/, '') + '…' : t; };
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };
const vnDate = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(2, 10).replace(/-/g, '');
const vnTime = () => { const d = new Date(Date.now() + 7 * 3600e3); return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`; };

const notifyZalo = async (rec) => {
  const token = clean(process.env.ZALO_BOT_TOKEN, 160);
  if (!token) return;
  try {
    const zstore = getStore({ name: 'zalo-bot', consistency: 'strong' });
    const saved = (await zstore.get('targets', { type: 'json' })) || [];
    const envIds = clean(process.env.ZALO_CHAT_IDS, 400).split(',').map(s => s.trim()).filter(Boolean);
    const ids = [...new Set([...saved.map(x => x.id).filter(Boolean), ...envIds])];
    if (!ids.length) return;
    const lines = [
      '📩 GÓP Ý MỚI TỪ BÀ CON THÔN TÂN SỞ',
      `• Mã phiếu: ${rec.id} (${vnTime()})`,
      `• Phân loại: ${rec.loai}`,
      `• Người gửi: ${rec.ten || 'Không ghi'}${rec.sdt ? ' · SĐT: ' + rec.sdt : ''}`,
      `• Nội dung:\n${rec.nd.slice(0, 1400)}`,
      '👉 Xem & cập nhật xử lý: https://www.tanso.ap.vn/#gop-y',
    ];
    const text = lines.join('\n').slice(0, 1950);
    await Promise.allSettled(ids.map(chat_id => fetch(`https://bot-api.zaloplatforms.com/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ chat_id, text }),
    })));
  } catch (e) {}
};

const fn_gop_y = async (req) => {
  const store = getStore({ name: 'gop-y', consistency: 'strong' });
  const all = async () => { const { blobs } = await store.list(); const rs = await Promise.all(blobs.map(b => store.get(b.key, { type: 'json' }))); return rs.filter(Boolean).sort((a, b) => b.created.localeCompare(a.created)); };

  if (req.method === 'GET') {
    const rs = await all();
    if (isAdmin(req)) return json({ admin: true, items: rs });
    if (req.headers.get('x-admin-key')) return json({ error: 'Sai mã quản trị' }, 401);
    return json({ items: rs.slice(0, 100).map(r => ({ id: r.id, created: r.created, updated: r.updated, loai: r.loai, tomTat: r.tomTat, status: r.status, reply: r.reply || '' })) });
  }

  if (req.method === 'POST') {
    let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }
    if (d.web) return json({ ok: true, id: 'GY-0' }); // bẫy chống thư rác tự động
    const nd = clean(d.nd, 3000);
    if (nd.length < 10) return json({ error: 'Nội dung góp ý quá ngắn (tối thiểu 10 ký tự).' }, 400);
    const now = new Date().toISOString();
    const id = `GY-${vnDate()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const rec = { id, created: now, updated: now, loai: LOAI.includes(d.loai) ? d.loai : 'Việc khác', ten: clean(d.ten, 80), sdt: clean(d.sdt, 20), nd, tomTat: summary(nd), status: STATUSES[0], reply: '', history: [{ status: STATUSES[0], at: now }] };
    await store.setJSON(id, rec);
    await notifyZalo(rec);
    return json({ ok: true, id, status: rec.status, created: now });
  }

  if (req.method === 'PATCH') {
    if (!isAdmin(req)) return json({ error: process.env.GOPY_ADMIN_KEY ? 'Sai mã quản trị' : 'Chưa cài mã quản trị (GOPY_ADMIN_KEY) trên Netlify' }, 401);
    let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }
    const rec = await store.get(String(d.id || ''), { type: 'json' });
    if (!rec) return json({ error: 'Không tìm thấy góp ý' }, 404);
    const now = new Date().toISOString();
    if (d.status && STATUSES.includes(d.status) && d.status !== rec.status) { rec.status = d.status; rec.history.push({ status: d.status, at: now }); }
    if (typeof d.reply === 'string') rec.reply = clean(d.reply, 1500);
    if (typeof d.tomTat === 'string' && d.tomTat.trim()) rec.tomTat = clean(d.tomTat, 300);
    rec.updated = now;
    await store.setJSON(rec.id, rec);
    return json({ ok: true, item: rec });
  }
  if (req.method === 'DELETE') {
    if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
    const id = new URL(req.url).searchParams.get('id'); if (!id) return json({ error: 'Thiếu mã' }, 400);
    await store.delete(id); return json({ ok: true });
  }
  return json({ error: 'Phương thức không hỗ trợ' }, 405);
};

return fn_gop_y;
})();

// ===== luot-truy-cap =====
const fn_luot_truy_cap_mod = (() => {
// Bộ đếm truy cập thôn Tân Sở (Netlify Blobs, store "thong-ke").
// POST {sid, newVisit}  -> ghi nhận phiên đang xem; newVisit=true tăng lượt truy cập
// GET                    -> { online, today, total }
const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const vnDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const fn_luot_truy_cap = async (req) => {
  const store = getStore({ name: 'thong-ke', consistency: 'strong' });
  const st = (await store.get('dem', { type: 'json' })) || { total: 0, days: {}, online: {} };
  const now = Date.now(), day = vnDay();
  for (const [k, t] of Object.entries(st.online)) if (now - t > 5 * 60e3) delete st.online[k];
  if (req.method === 'POST') {
    let d = {}; try { d = await req.json(); } catch (e) {}
    const sid = String(d.sid || '').slice(0, 40);
    if (/^[a-z0-9]{6,40}$/i.test(sid)) {
      st.online[sid] = now;
      if (d.newVisit) { st.total += 1; st.days[day] = (st.days[day] || 0) + 1; }
      const keep = Object.keys(st.days).sort().slice(-60); st.days = Object.fromEntries(keep.map(k => [k, st.days[k]]));
      await store.setJSON('dem', st);
    }
  }
  return json({ online: Math.max(1, Object.keys(st.online).length), today: st.days[day] || 0, total: st.total });
};

return fn_luot_truy_cap;
})();

// ===== sao-luu =====
const fn_sao_luu_mod = (() => {
// Sao lưu / khôi phục toàn bộ dữ liệu động của trang thôn Tân Sở (Netlify Blobs).
// GET  + header x-admin-key  -> tệp JSON chứa đủ 3 kho: gop-y, tuong-tac, thong-ke
// POST + header x-admin-key  {format:'tanso-sao-luu', stores:{...}}  -> ghi lại dữ liệu (gộp, không xóa dữ liệu đang có)

const STORES = ['gop-y', 'tuong-tac', 'thong-ke'];
const json = (o, st = 200, extra = {}) => new Response(JSON.stringify(o, null, 1), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };

const fn_sao_luu = async (req) => {
  if (!isAdmin(req)) return json({ error: process.env.GOPY_ADMIN_KEY ? 'Sai mã quản trị' : 'Chưa cài mã quản trị (GOPY_ADMIN_KEY)' }, 401);

  if (req.method === 'GET') {
    const out = { format: 'tanso-sao-luu', version: 1, at: new Date().toISOString(), site: new URL(req.url).host, stores: {} };
    for (const name of STORES) {
      const store = getStore({ name, consistency: 'strong' });
      const { blobs } = await store.list();
      const data = {};
      for (const b of blobs) data[b.key] = await store.get(b.key, { type: 'json' });
      out.stores[name] = data;
    }
    out.counts = Object.fromEntries(STORES.map(n => [n, Object.keys(out.stores[n]).length]));
    const day = out.at.slice(0, 10);
    return json(out, 200, { 'Content-Disposition': `attachment; filename="tanso-sao-luu-${day}.json"` });
  }

  if (req.method === 'POST') {
    let d; try { d = await req.json(); } catch (e) { return json({ error: 'Tệp sao lưu không hợp lệ' }, 400); }
    if (d.format !== 'tanso-sao-luu' || !d.stores) return json({ error: 'Không phải tệp sao lưu của trang thôn Tân Sở' }, 400);
    const done = {};
    for (const name of STORES) {
      const data = d.stores[name] || {}; const store = getStore({ name, consistency: 'strong' }); let n = 0;
      for (const [key, val] of Object.entries(data)) {
        if (val == null) continue;
        if (name === 'thong-ke' && key === 'dem') {
          const cur = (await store.get('dem', { type: 'json' })) || { total: 0, days: {}, online: {} };
          const days = { ...val.days }; for (const [k, v] of Object.entries(cur.days || {})) days[k] = Math.max(days[k] || 0, v);
          await store.setJSON('dem', { total: Math.max(cur.total || 0, 0) + (val.total || 0), days, online: {} }); n++; continue;
        }
        if (name === 'tuong-tac') {
          const cur = await store.get(key, { type: 'json' });
          if (cur) { const seen = new Set(cur.comments.map(c => c.cid)); val.comments = [...val.comments.filter(c => !seen.has(c.cid)), ...cur.comments].sort((a, b) => a.at.localeCompare(b.at)); val.likes = (val.likes || 0) + (cur.likes || 0); }
        }
        await store.setJSON(key, val); n++;
      }
      done[name] = n;
    }
    return json({ ok: true, restored: done });
  }
  return json({ error: 'Phương thức không hỗ trợ' }, 405);
};

return fn_sao_luu;
})();

// ===== thong-bao =====
const fn_thong_bao_mod = (() => {
// Gửi thông báo đẩy (Web Push qua OneSignal) tới bà con đã cài/bật thông báo thôn Tân Sở.
// GET  /.netlify/functions/thong-bao              -> { enabled, appId } (công khai cho trình duyệt khởi tạo OneSignal)
// GET  /.netlify/functions/thong-bao?history=1    + header x-admin-key -> { enabled, hasKey, appId, history }
// POST /.netlify/functions/thong-bao              + header x-admin-key { title, message, url, image } -> gửi ngay tới tất cả thiết bị đã bật

const SITE = 'https://www.tanso.ap.vn';
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };
const fullUrl = u => { const s = clean(u, 400); if (!s) return ''; if (/^https?:\/\//i.test(s)) return s; return SITE + (s.startsWith('/') ? s : '/' + s); };

const fn_thong_bao = async (req) => {
  const appId = clean(process.env.ONESIGNAL_APP_ID, 80);
  const apiKey = clean(process.env.ONESIGNAL_API_KEY, 200);
  const url = new URL(req.url);

  if (req.method === 'GET') {
    if (url.searchParams.get('history') === '1') {
      if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
      const store = getStore({ name: 'thong-bao', consistency: 'strong' });
      const history = (await store.get('log', { type: 'json' })) || [];
      return json({ enabled: !!appId, hasKey: !!apiKey, appId, history });
    }
    return json({ enabled: !!appId, appId });
  }

  if (req.method === 'POST') {
    if (!isAdmin(req)) return json({ error: process.env.GOPY_ADMIN_KEY ? 'Sai mã quản trị' : 'Chưa cài mã quản trị (GOPY_ADMIN_KEY)' }, 401);
    if (!appId || !apiKey) return json({ error: 'Chưa cấu hình biến môi trường ONESIGNAL_APP_ID và ONESIGNAL_API_KEY trên Cloudflare Pages.' }, 400);
    let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }
    const title = clean(d.title, 120);
    const message = clean(d.message, 320);
    const targetUrl = fullUrl(d.url) || SITE + '/';
    const imgUrl = fullUrl(d.image);
    if (title.length < 2) return json({ error: 'Tiêu đề thông báo quá ngắn.' }, 400);
    if (message.length < 4) return json({ error: 'Nội dung thông báo quá ngắn.' }, 400);

    const authHeader = (apiKey.startsWith('os_v2_') ? 'Key ' : 'Basic ') + apiKey;
    const send = async (segment) => {
      const payload = {
        app_id: appId,
        included_segments: [segment],
        target_channel: 'push',
        headings: { vi: title, en: title },
        contents: { vi: message, en: message },
        url: targetUrl,
        chrome_web_icon: SITE + '/icons/icon-192.png',
        ...(imgUrl ? { chrome_web_image: imgUrl } : {}),
      };
      const r = await fetch('https://api.onesignal.com/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Authorization': authHeader },
        body: JSON.stringify(payload),
      });
      const body = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, body };
    };

    let res = await send('Total Subscriptions');
    if (!res.ok && JSON.stringify(res.body).toLowerCase().includes('segment')) res = await send('All');
    if (!res.ok) {
      const errMsg = Array.isArray(res.body?.errors) ? res.body.errors.join('; ') : (res.body?.errors ? JSON.stringify(res.body.errors) : 'HTTP ' + res.status);
      return json({ error: 'OneSignal từ chối gửi: ' + errMsg }, 502);
    }

    const recipients = Number(res.body?.recipients || 0);
    const rec = { id: res.body?.id || String(Date.now()), title, message, url: targetUrl, recipients, at: new Date().toISOString() };
    const store = getStore({ name: 'thong-bao', consistency: 'strong' });
    const history = (await store.get('log', { type: 'json' })) || [];
    history.unshift(rec);
    await store.setJSON('log', history.slice(0, 50));
    return json({ ok: true, id: rec.id, recipients, item: rec, history: history.slice(0, 20) });
  }

  return json({ error: 'Phương thức không hỗ trợ' }, 405);
};

return fn_thong_bao;
})();

// ===== tin-tuc =====
const fn_tin_tuc_mod = (() => {
// Tin thời sự từ các nguồn chính thống (RSS) cho Trợ lý của thôn Tân Sở.
// GET /.netlify/functions/tin-tuc?q=tu+khoa&n=5   |   ?debug=1 để xem trạng thái từng nguồn
const SOURCES = [
  { name: 'Báo điện tử Chính phủ', urls: ['https://baochinhphu.vn/home.rss', 'https://baochinhphu.vn/rss/home.rss'] },
  { name: 'VTV – Trong nước', urls: ['https://vtv.vn/rss/trong-nuoc.rss', 'https://vtv.vn/trong-nuoc.rss'] },
  { name: 'VTV – Chính trị', urls: ['https://vtv.vn/rss/chinh-tri.rss', 'https://vtv.vn/chinh-tri.rss'] },
  { name: 'Báo Nhân Dân', urls: ['https://nhandan.vn/rss/home.rss'] },
  { name: 'TTXVN – VietnamPlus', urls: ['https://www.vietnamplus.vn/rss/home.rss'] },
];
const TTL = 15 * 60 * 1000;
let CACHE = { at: 0, items: [], status: [] };

const dec = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
// Ngày không ghi múi giờ được hiểu là giờ Việt Nam (UTC+7)
const toDate = raw => { if (!raw) return new Date().toISOString(); const tz = /(GMT|UTC|Z|[+-]\d{2}:?\d{2})\s*$/i.test(raw.trim()); const d = new Date(tz ? raw : raw + ' GMT+0700'); return isNaN(d) ? new Date().toISOString() : d.toISOString(); };
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

async function getFeed(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (thontanso.netlify.app; tro-ly-thon)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) return { ok: false, err: 'HTTP ' + r.status };
    const xml = await r.text();
    const items = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(m => m[0]).map(it => ({
      title: dec(tag(it, 'title')), link: dec(tag(it, 'link')) || dec(tag(it, 'guid')),
      date: toDate(dec(tag(it, 'pubDate')) || dec(tag(it, 'dc:date'))),
      desc: dec(tag(it, 'description')).slice(0, 220),
    })).filter(i => i.title && /^https?:\/\//.test(i.link));
    return items.length ? { ok: true, items } : { ok: false, err: 'không có tin' };
  } catch (e) { return { ok: false, err: e.name === 'AbortError' ? 'quá thời gian' : String(e.message || e) }; }
  finally { clearTimeout(t); }
}

async function load() {
  if (Date.now() - CACHE.at < TTL && CACHE.items.length) return CACHE;
  const res = await Promise.all(SOURCES.map(async s => {
    for (const u of s.urls) { const f = await getFeed(u); if (f.ok) return { s, u, items: f.items.slice(0, 40) }; }
    return { s, u: null, items: [] };
  }));
  const items = res.flatMap(r => r.items.map(i => ({ ...i, source: r.s.name })));
  items.sort((a, b) => b.date.localeCompare(a.date));
  CACHE = { at: Date.now(), items, status: res.map(r => ({ source: r.s.name, feed: r.u, count: r.items.length })) };
  return CACHE;
}

const STOP = new Set('la gi cua va cho toi voi cac nhung mot co khong the nao ve tin tuc thoi su moi nhat hom nay hien nay xin hoi ban oi duoc nhe a a nao bao nhieu o dau khi'.split(' '));

const fn_tin_tuc = async (req) => {
  const url = new URL(req.url);
  const raw = (url.searchParams.get('q') || '').toLowerCase().normalize('NFC');
  const dia = /[à-ỹđ]/.test(raw.normalize('NFC')) && /[\u00c0-\u1ef9]/.test(raw);
  const fold = t => dia ? t.toLowerCase().normalize('NFC') : norm(t);
  const q = fold(raw);
  const n = Math.min(+url.searchParams.get('n') || 6, 15);
  const data = await load();
  let items = data.items;
  let matched = false;
  const words = q.split(/[^a-z0-9\u00c0-\u1ef9]+/).filter(w => w.length > 1 && !STOP.has(norm(w)));
  if (words.length) {
    const maxSc = words.reduce((t, w) => t + (w.length > 3 ? 2 : 1), 0); const need = Math.max(2, Math.ceil(maxSc * 0.6));
    const scored = items.map(i => { const h = ' ' + fold(i.title + ' ' + i.desc).replace(/[^a-z0-9\u00c0-\u1ef9]+/g, ' ') + ' '; let sc = 0; for (const w of words) if (h.includes(' ' + w + ' ')) sc += w.length > 3 ? 2 : 1;
      if (words.length > 1 && h.includes(' ' + words.join(' ') + ' ')) sc += 3; return { i, sc }; }).filter(x => x.sc >= need);
    if (scored.length) { matched = true; items = scored.sort((a, b) => b.sc - a.sc || b.i.date.localeCompare(a.i.date)).map(x => x.i); }
  }
  const body = { updated: new Date(data.at).toISOString(), matched, items: items.slice(0, n).map(({ title, link, date, source }) => ({ title, link, date, source })) };
  if (url.searchParams.get('debug')) body.status = data.status;
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Netlify-CDN-Cache-Control': 'public, s-maxage=600, stale-while-revalidate=600' } });
};

return fn_tin_tuc;
})();

// ===== tuong-tac =====
const fn_tuong_tac_mod = (() => {
// Tương tác bài viết thôn Tân Sở: thả tim + bình luận (Netlify Blobs, store "tuong-tac").
// GET  ?id=<bài>            -> { likes, comments:[{cid,name,text,at}] }
// GET  ?ids=a,b,c           -> { counts: { a:{likes,comments}, ... } }
// POST {id, action:'like'|'unlike'}
// POST {id, action:'comment', name, text, web}
// DELETE ?id=<bài>&cid=<bình luận>  + header x-admin-key (GOPY_ADMIN_KEY)  -> xóa bình luận vi phạm

const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const okId = id => /^[a-z0-9-]{2,80}$/.test(id || '');
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/\s+\n/g, '\n').trim().slice(0, n);
const BAD = ['đm', 'dm ', 'địt', 'lồn', 'cặc', 'đéo', 'vcl', 'vkl', 'clgt', 'đụ', 'buồi'];
const isBad = t => { const s = ' ' + t.toLowerCase() + ' '; return BAD.some(w => s.includes(w)); };
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };
const LAST = new Map(); // chống gửi dồn dập (theo IP, trong bộ nhớ hàm)

const fn_tuong_tac = async (req, context) => {
  const store = getStore({ name: 'tuong-tac', consistency: 'strong' });
  const url = new URL(req.url);
  const read = async id => (await store.get('bai/' + id, { type: 'json' })) || { likes: 0, comments: [] };

  if (req.method === 'GET') {
    const ids = (url.searchParams.get('ids') || '').split(',').filter(okId).slice(0, 60);
    if (ids.length) { const out = {}; await Promise.all(ids.map(async id => { const r = await read(id); out[id] = { likes: r.likes, comments: r.comments.length }; })); return json({ counts: out }); }
    const id = url.searchParams.get('id'); if (!okId(id)) return json({ error: 'Thiếu mã bài' }, 400);
    const r = await read(id); return json({ likes: r.likes, comments: r.comments });
  }

  if (req.method === 'POST') {
    let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }
    if (!okId(d.id)) return json({ error: 'Thiếu mã bài' }, 400);
    const r = await read(d.id);
    if (d.action === 'like' || d.action === 'unlike') {
      r.likes = Math.max(0, r.likes + (d.action === 'like' ? 1 : -1));
      await store.setJSON('bai/' + d.id, r); return json({ likes: r.likes });
    }
    if (d.action === 'comment') {
      if (d.web) return json({ ok: true, comments: r.comments });
      const ip = context?.ip || req.headers.get('x-nf-client-connection-ip') || '';
      const now = Date.now(); if (ip && now - (LAST.get(ip) || 0) < 15000) return json({ error: 'Bà con vui lòng chờ ít giây rồi gửi bình luận tiếp.' }, 429);
      const text = clean(d.text, 1000), name = clean(d.name, 50) || 'Bà con thôn Tân Sở';
      if (text.length < 2) return json({ error: 'Bình luận quá ngắn.' }, 400);
      if (isBad(text) || isBad(name)) return json({ error: 'Bình luận có từ ngữ không phù hợp, bà con vui lòng sửa lại.' }, 400);
      if (/(https?:\/\/|www\.)/i.test(text) && !/thontanso|tanso\.ap\.vn|gov\.vn/i.test(text)) return json({ error: 'Bình luận không được chứa đường link quảng cáo.' }, 400);
      LAST.set(ip, now);
      r.comments.push({ cid: now.toString(36) + Math.random().toString(36).slice(2, 6), name, text, at: new Date(now).toISOString() });
      if (r.comments.length > 500) r.comments = r.comments.slice(-500);
      await store.setJSON('bai/' + d.id, r); return json({ ok: true, comments: r.comments });
    }
    return json({ error: 'Thao tác không hợp lệ' }, 400);
  }

  if (req.method === 'DELETE') {
    if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
    const id = url.searchParams.get('id'), cid = url.searchParams.get('cid'); if (!okId(id) || !cid) return json({ error: 'Thiếu mã' }, 400);
    const r = await read(id); r.comments = r.comments.filter(c => c.cid !== cid); await store.setJSON('bai/' + id, r); return json({ ok: true, comments: r.comments });
  }
  return json({ error: 'Phương thức không hỗ trợ' }, 405);
};

return fn_tuong_tac;
})();

// ===== zalo-bot =====
const fn_zalo_bot_mod = (() => {
// Kết nối Zalo Bot Platform (bot.zapps.me / bot-api.zaloplatforms.com) cho Hòm thư góp ý thôn Tân Sở.
// - POST /.netlify/functions/zalo-bot  (Webhook từ Zalo, header X-Bot-Api-Secret-Token):
//     tự ghi nhận mọi người/nhóm vừa nhắn cho Bot vào kho 'zalo-bot' (key 'seen') và trả lời xác nhận kèm chat_id.
// - GET  /.netlify/functions/zalo-bot?admin=1 + x-admin-key -> thông tin Bot (getMe), webhook, danh sách người/nhóm nhận, danh sách vừa nhắn.
// - POST /.netlify/functions/zalo-bot + x-admin-key:
//     { action: 'setup_webhook' }              -> gọi setWebhook lên Zalo
//     { action: 'save_targets', targets: [] }  -> lưu danh sách chat_id nhận góp ý
//     { action: 'test', chat_id? }             -> gửi tin nhắn thử tới Zalo

const SITE = 'https://www.tanso.ap.vn';
const ZAPI = (token, fn) => `https://bot-api.zaloplatforms.com/bot${token}/${fn}`;
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };

const zaloSecret = () => {
  const s = clean(process.env.ZALO_WEBHOOK_SECRET || process.env.GOPY_ADMIN_KEY || 'tanso-zalo-2026', 64);
  return s.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'tanso-zalo-2026';
};

const zcall = async (token, fn, body) => {
  try {
    const r = await fetch(ZAPI(token, fn), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body || {}),
    });
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && d.ok !== false, status: r.status, data: d };
  } catch (e) {
    return { ok: false, status: 0, data: { description: String(e?.message || e) } };
  }
};

const fn_zalo_bot = async (req) => {
  const token = clean(process.env.ZALO_BOT_TOKEN, 160);
  const store = getStore({ name: 'zalo-bot', consistency: 'strong' });
  const url = new URL(req.url);

  // 1. Admin GET: kiểm tra trạng thái Bot, danh sách đích nhận, danh sách người/nhóm vừa nhắn
  if (req.method === 'GET') {
    if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
    const targets = (await store.get('targets', { type: 'json' })) || [];
    const seen = (await store.get('seen', { type: 'json' })) || [];
    const envIds = clean(process.env.ZALO_CHAT_IDS, 400).split(',').map(s => s.trim()).filter(Boolean);
    let bot = null, webhook = null;
    if (token) {
      const [me, wh] = await Promise.all([zcall(token, 'getMe'), zcall(token, 'getWebhookInfo')]);
      if (me.ok) bot = me.data.result || me.data;
      if (wh.ok) webhook = wh.data.result || wh.data;
    }
    return json({ hasToken: !!token, bot, webhook, targets, seen, envIds, webhookUrl: SITE + '/.netlify/functions/zalo-bot' });
  }

  if (req.method === 'POST') {
    // 2. Admin POST: setup_webhook / save_targets / test
    if (req.headers.get('x-admin-key')) {
      if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
      let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }

      if (d.action === 'save_targets') {
        const list = Array.isArray(d.targets) ? d.targets.map(x => ({
          id: clean(x.id, 120),
          label: clean(x.label, 80) || 'Người nhận Zalo',
          type: clean(x.type, 20) || 'PRIVATE',
        })).filter(x => x.id).slice(0, 20) : [];
        const uniq = list.filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
        await store.setJSON('targets', uniq);
        return json({ ok: true, targets: uniq });
      }

      if (!token) return json({ error: 'Chưa cấu hình biến môi trường ZALO_BOT_TOKEN trên Cloudflare Pages.' }, 400);

      if (d.action === 'setup_webhook') {
        const res = await zcall(token, 'setWebhook', { url: SITE + '/.netlify/functions/zalo-bot', secret_token: zaloSecret() });
        if (!res.ok) return json({ error: 'Zalo từ chối cài Webhook: ' + (res.data?.description || res.status) }, 502);
        return json({ ok: true, result: res.data.result || res.data });
      }

      if (d.action === 'test') {
        const saved = (await store.get('targets', { type: 'json' })) || [];
        const envIds = clean(process.env.ZALO_CHAT_IDS, 400).split(',').map(s => s.trim()).filter(Boolean);
        const ids = d.chat_id ? [clean(d.chat_id, 120)] : [...new Set([...saved.map(x => x.id), ...envIds])];
        if (!ids.length) return json({ error: 'Chưa có người nhận hoặc nhóm Zalo nào được chọn.' }, 400);
        const text = '✅ KẾT NỐI THÀNH CÔNG – THÔN TÂN SỞ\nTrang thông tin điện tử thôn Tân Sở (tanso.ap.vn) đã kết nối thành công với Zalo này.\nTừ nay, mỗi khi bà con gửi góp ý trên web, nội dung sẽ tự động chuyển ngay về đây để Ban điều hành xử lý.';
        const results = await Promise.all(ids.map(async cid => {
          const r = await zcall(token, 'sendMessage', { chat_id: cid, text });
          return { chat_id: cid, ok: r.ok, err: r.ok ? '' : (r.data?.description || ('HTTP ' + r.status)) };
        }));
        const okCount = results.filter(x => x.ok).length;
        return json({ ok: okCount > 0, sent: okCount, total: results.length, results });
      }

      return json({ error: 'Thao tác không hợp lệ' }, 400);
    }

    // 3. Webhook từ Zalo Bot Platform
    const sec = req.headers.get('x-bot-api-secret-token') || '';
    if (sec && sec !== zaloSecret()) return json({ error: 'Unauthorized' }, 403);
    let body; try { body = await req.json(); } catch (e) { return json({ ok: true }); }
    const msg = body?.message || body?.result?.message || body;
    const chatId = clean(msg?.chat?.id || body?.chat_id || msg?.from?.id, 120);
    if (!chatId) return json({ ok: true });
    const chatType = clean(msg?.chat?.chat_type || msg?.chat?.type || body?.chat_type || 'PRIVATE', 20).toUpperCase();
    const senderName = clean(msg?.from?.display_name || msg?.from?.name || body?.sender_name || '', 80);
    const chatName = clean(msg?.chat?.name || msg?.chat?.title || senderName || (chatType === 'GROUP' ? 'Nhóm Zalo' : 'Người dùng Zalo'), 80);
    const text = clean(msg?.text || body?.text || '', 200);

    // Lưu vào danh sách vừa tương tác để Admin tick chọn 1 chạm trên web
    const seen = (await store.get('seen', { type: 'json' })) || [];
    const next = [{ id: chatId, label: chatName, type: chatType, sender: senderName, text, at: new Date().toISOString() }, ...seen.filter(x => x.id !== chatId)].slice(0, 30);
    await store.setJSON('seen', next);

    // Trả lời xác nhận thân thiện kèm chat_id nếu nhận tin nhắn mới
    if (token && text) {
      const reply = `👋 Xin chào${senderName ? ' ' + senderName : ''}!\nBot Hòm thư Thôn Tân Sở đã nhận được tin nhắn từ ${chatType === 'GROUP' ? 'nhóm này' : 'tài khoản này'}.\n• Mã nhận tin (chat_id): ${chatId}\n👉 Quản trị viên mở mục Quản trị hòm thư trên tanso.ap.vn và bấm "Chọn nhận góp ý" để tự động nhận ý kiến của bà con về đây.`;
      await zcall(token, 'sendMessage', { chat_id: chatId, text: reply });
    }
    return json({ ok: true });
  }

  return json({ error: 'Phương thức không hỗ trợ' }, 405);
};

return fn_zalo_bot;
})();

const HANDLERS = { 'gop-y': fn_gop_y_mod, 'luot-truy-cap': fn_luot_truy_cap_mod, 'sao-luu': fn_sao_luu_mod, 'thong-bao': fn_thong_bao_mod, 'tin-tuc': fn_tin_tuc_mod, 'tuong-tac': fn_tuong_tac_mod, 'zalo-bot': fn_zalo_bot_mod };
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/\.netlify\/functions\/([a-z0-9-]+)\/?$/);
    if (!m) return env.ASSETS.fetch(request);
    const h = HANDLERS[m[1]];
    if (!h) return new Response(JSON.stringify({ error: 'Không có chức năng này' }), { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    __env = env;
    try {
      if (env.DB) await __init(env.DB);
      return await h(request, { ip: request.headers.get('CF-Connecting-IP') || '' });
    } catch (e) {
      return new Response(JSON.stringify({ error: 'Lỗi máy chủ: ' + (e && e.message || e) }), { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    }
  },
};
