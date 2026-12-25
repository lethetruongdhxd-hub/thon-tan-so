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
// Trợ lý thông minh & Kết nối Zalo Bot Platform (bot.zapps.me) cho thôn Tân Sở (www.tanso.ap.vn).
// - POST /.netlify/functions/zalo-bot  (Webhook từ Zalo):
//     + Lưu người/nhóm vừa nhắn vào kho 'zalo-bot' (key 'seen') để Quản trị chọn nhận góp ý tự động.
//     + Trả lời thông minh từ toàn bộ dữ liệu web (14 bài viết, tổ chức thôn, số liệu, biểu dương đảng viên,
//       ca khúc Cùa Trong Tim, hòm thư góp ý D1, thời tiết nông vụ Cam Lộ, tin thời sự chính thống).
// - GET  /.netlify/functions/zalo-bot?admin=1 + x-admin-key -> thông tin Bot, webhook, targets, seen.
// - POST /.netlify/functions/zalo-bot + x-admin-key -> setup_webhook | save_targets | test | preview_ask.

const SITE = 'https://www.tanso.ap.vn';
const MAPS = 'https://www.google.com/maps/search/?api=1&query=%C4%90%E1%BB%81n%20th%E1%BB%9D%20vua%20H%C3%A0m%20Nghi%20Cam%20L%E1%BB%99%20Qu%E1%BA%A3ng%20Tr%E1%BB%8B';
const ZAPI = (token, fn) => `https://bot-api.zaloplatforms.com/bot${token}/${fn}`;
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };

/*KB-START*/
const KB_ORG = [
    ['Chi bộ', 'Bí thư Chi bộ', 'Mai Thị Hằng', '0947 539 045'],
    ['Chi bộ', 'Phó Bí thư Chi bộ', 'Nguyễn Ngọc Thanh', '0906 556 123'],
    ['Ban điều hành thôn', 'Trưởng thôn', 'Nguyễn Ngọc Thanh', '0906 556 123'],
    ['Ban điều hành thôn', 'Phó Trưởng thôn', '', ''],
    ['Ban công tác Mặt trận', 'Trưởng ban', 'Lê Trọng Nghĩa', '0346 143 273'],
    ['Chi hội Phụ nữ', 'Chi hội trưởng', 'Võ Thị Xuân', '0849 063 234'],
    ['Chi hội Nông dân', 'Chi hội trưởng', 'Hoàng Ngọc Mẫn', '0357 858 720'],
    ['Chi hội Cựu chiến binh', 'Chi hội trưởng', 'Nguyễn Văn Hùng', '0369 203 168'],
    ['Chi hội Người cao tuổi', 'Chi hội trưởng', 'Nguyễn Thị Hiền', '0941 226 310'],
    ['Chi đoàn Thanh niên', 'Bí thư Chi đoàn', 'Trần Văn Lợi', '0827 563 577'],
    ['Tổ bảo vệ an ninh, trật tự ở cơ sở', 'Tổ trưởng', 'Nguyễn Văn Hạnh', '0943 603 045'],
    ['Tổ hòa giải', 'Tổ trưởng', 'Lê Trọng Nghĩa', '0346 143 273'],
    ['Tổ công nghệ số cộng đồng', 'Tổ trưởng', 'Nguyễn Ngọc Thanh', '0906 556 123'],
  ];
const KB_STATS = [
    ['Dân cư – tổ chức', [['507', 'hộ', 'Số hộ'], ['1.566', 'người', 'Số nhân khẩu'], ['3', 'xóm/tổ', 'Số xóm, tổ dân cư'], ['64', 'người', 'Số đảng viên']]],
    ['Đời sống – an sinh', [['75', 'triệu đồng/người/năm', 'Thu nhập bình quân đầu người'], ['5', 'hộ', 'Số hộ nghèo'], ['13', 'hộ', 'Số hộ cận nghèo'], ['100', '%', 'Tỷ lệ hộ dùng nước sạch']]],
    ['Sản xuất nông nghiệp', [['253', 'ha', 'Diện tích cây cao su'], ['11,5', 'ha', 'Diện tích hồ tiêu'], ['1', 'ha', 'Diện tích chè'], ['1', 'đơn vị', 'Hợp tác xã, tổ hợp tác']]],
    ['Chuyển đổi số', [['90', '%', 'Hộ có điện thoại thông minh'], ['400', 'hộ', 'Hộ tham gia nhóm Zalo thôn']]],
    ['Di tích Thành Tân Sở', [['25,4', 'ha', 'Khu di tích quốc gia Thành Tân Sở'], ['3', 'ha', 'Khuôn viên đền thờ vua Hàm Nghi (khoảng)'], ['29', 'bức tranh', 'Bản sao tranh vua Hàm Nghi đang trưng bày'], ['17', 'thôn', 'Thuộc xã Cam Lộ sau sắp xếp']]],
  ];
const KB_TIMELINE = [
    ['1883', 'Khởi công thành Tân Sở, kinh đô dự phòng của triều Nguyễn.'],
    ['1885', 'Kinh thành Huế thất thủ; vua Hàm Nghi cùng Phụ chính Tôn Thất Thuyết rút lên thành Tân Sở, ban chiếu Cần Vương ngày 13/7.'],
    ['1995', 'Thành Tân Sở được xếp hạng Di tích lịch sử quốc gia.'],
    ['2020', 'Khánh thành đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương, dịp kỷ niệm 135 năm ban chiếu.'],
    ['2024', 'Khai trương không gian trưng bày hiện vật, tư liệu về vua Hàm Nghi; hậu duệ nhà vua trao tặng kỷ vật.'],
    ['2025', 'Lễ kỷ niệm 140 năm ngày ban chiếu Cần Vương (13/7); tháng 12, bia đá khắc toàn văn chiếu được đặt tại đền.'],
    ['Nay', 'Sau sắp xếp đơn vị hành chính, thôn mang tên Tân Sở, thuộc xã Cam Lộ, tỉnh Quảng Trị.'],
  ];
const KB_DOCS = [{"id": "bao-cao-cong-tac-dang-2026", "tag": "Công tác Đảng", "date": "24/12/2026", "title": "Chi bộ thôn Tân Sở: Bản lĩnh hợp nhất, tiên phong chuyển đổi số và quyết tâm bứt phá năm 2027", "text": "Căn cứ Báo cáo số 06-BC/CB ngày 27/12/2026, Chi bộ và thôn Tân Sở cùng đạt Hoàn thành xuất sắc nhiệm vụ năm 2026 sau dấu mốc sáp nhập 01/7/2026; đồng thời xác lập hệ thống chỉ tiêu pháp lệnh và 03 khâu đột phá chiến lược cho năm 2027.", "link": "https://www.tanso.ap.vn/bai/bao-cao-cong-tac-dang-2026/", "paras": ["Năm 2026 ghi dấu bước ngoặt lịch sử khi thôn Tân Sở (xã Cam Lộ, tỉnh Quảng Trị) chính thức được thành lập từ ngày 01/7/2026 trên cơ sở sáp nhập ba khu dân cư Mai Đàn, Đoàn Kết và An Trung. Vượt qua thách thức về địa bàn rộng và quy mô quản lý lớn, theo Báo cáo số 06-BC/CB ngày 27/12/2026 của Chi bộ thôn Tân Sở, tổ chức Đảng ở cơ sở đã khẳng định vững chắc vai trò hạt nhân lãnh đạo, hoàn thành xuất sắc nhiệm vụ năm 2026 và xác lập hệ thống chỉ tiêu pháp lệnh, 03 khâu đột phá chiến lược cho năm 2027.", "[I. Dấu ấn năm 2026: Hợp nhất vững vàng, thành tích toàn diện]", "[II. Điểm sáng đột phá: Tiên phong xây dựng “Thôn Tân Sở số”]", "Cụ thể hóa chuyên đề năm 2026 “Đẩy mạnh chuyển đổi số, nâng cao hiệu quả phục vụ Nhân dân và xây dựng thôn Tân Sở số”, thôn Tân Sở vươn lên nhóm đi đầu toàn xã: 100% đảng viên đủ điều kiện sử dụng Sổ tay đảng viên điện tử; 100% hoàn thành Sổ sức khỏe điện tử và dịch vụ công trực tuyến; 55,6% tích hợp tiện ích An sinh xã hội trên Quảng Trị-S.", "Đặc biệt, thôn đã đưa vào vận hành Trang thông tin điện tử tanso.ap.vn (tích hợp ứng dụng và thông báo đẩy), Trợ lý ảo 24/7, khối Thời tiết nông vụ cập nhật 30 phút/lần kèm khuyến cáo sản xuất, và Hòm thư góp ý điện tử liên kết trực tiếp Chatbot Zalo “Bot Thôn Tân Sở” – hiện thực hóa phương châm “Dân biết, dân bàn, dân làm, dân kiểm tra, dân giám sát, dân thụ hưởng”.", "[III. Nhìn thẳng hạn chế để chuyển biến mạnh mẽ hơn]", "Với tinh thần tự phê bình nghiêm túc, Chi bộ thẳng thắn chỉ rõ các tồn tại cần tập trung khắc phục trong năm 2027: công tác tuyên truyền có lúc chưa sâu rộng; chất lượng thảo luận sinh hoạt chi bộ và vai trò nêu gương của một số đảng viên chưa đồng đều; nguồn phát triển Đảng tại chỗ còn mỏng; kỹ năng số trong Nhân dân chưa đồng đều; sản xuất nông nghiệp còn nhỏ lẻ, chưa hình thành nhiều mô hình liên kết chuỗi giá trị cao.", "[IV. Chiến lược năm 2027: Chỉ tiêu pháp lệnh và 03 khâu đột phá]", "Bước sang năm 2027, Chi bộ xác định mục tiêu tổng quát: Xây dựng Chi bộ trong sạch, vững mạnh; củng cố vững chắc khối đại đoàn kết toàn thôn sau sáp nhập; phát triển kinh tế bền vững gắn với chuyển đổi số; xây dựng thôn Tân Sở đoàn kết – dân chủ – văn minh – phát triển bền vững.", "[V. Tổ chức thực hiện: Rõ người, rõ việc, rõ trách nhiệm]"], "facts": [["Văn bản căn cứ", "Báo cáo số 06-BC/CB, ngày 27/12/2026 của Chi bộ thôn Tân Sở (Đảng bộ xã Cam Lộ)"], ["Quy mô sau sáp nhập (01/7/2026)", "507 hộ dân · 1.997 nhân khẩu · 64 đảng viên (hợp nhất Mai Đàn, Đoàn Kết, An Trung)"], ["Xếp loại năm 2026", "Chi bộ: Hoàn thành xuất sắc nhiệm vụ · Thôn: Hoàn thành xuất sắc nhiệm vụ · Mặt trận & 05 đoàn thể: Hoàn thành tốt nhiệm vụ"], ["Chỉ tiêu trọng tâm 2027", "Chi bộ giữ vững HTXSNV · Kết nạp 01–02 đảng viên · Thu nhập 75–79 triệu/người/năm · Hộ nghèo, cận nghèo đa chiều < 2% · 100% chỉ tiêu giao quân"], ["Trọng tâm chuyển đổi số 2027", "100% đảng viên dùng Sổ tay đảng viên điện tử · Phong trào “Bình dân học vụ số” · Hoàn thiện “Thôn Tân Sở số”"]]}, {"id": "xep-loai-thon-2026", "tag": "Tin tức sự kiện", "date": "24/12/2026", "title": "Thôn Tân Sở hoàn thành xuất sắc nhiệm vụ năm 2026: Một trong 03 thôn tiêu biểu toàn xã Cam Lộ", "text": "Theo Thông báo số 3186/TB-UBND ngày 02/12/2026 của Ủy ban nhân dân xã Cam Lộ, thôn Tân Sở được xếp loại Hoàn thành xuất sắc nhiệm vụ năm 2026 – là một trong 03/15 thôn toàn xã đạt mức xếp loại cao nhất (chiếm tỷ lệ 20%).", "link": "https://www.tanso.ap.vn/bai/xep-loai-thon-2026/", "paras": ["Ngày 02/12/2026, Ủy ban nhân dân xã Cam Lộ (tỉnh Quảng Trị) đã ban hành Thông báo số 3186/TB-UBND (do đồng chí Nguyễn Thanh Bắc, Chủ tịch UBND xã ký) công bố kết quả đánh giá, xếp loại chất lượng các thôn trên địa bàn xã năm 2026. Việc đánh giá được thực hiện căn cứ Quyết định số 1317/QĐ-UBND ngày 06/11/2026 của UBND xã về Quy chế đánh giá, xếp loại tổ chức và hoạt động của thôn; Công văn số 3124/UBND-VHXH ngày 27/11/2026 và kết quả phiên họp đánh giá ngày 30/11/2026 của UBND xã.", "[Khẳng định dấu ấn tiêu biểu trong toàn xã Cam Lộ]", "Theo kết quả tổng hợp từ Thông báo số 3186/TB-UBND, trong tổng số 15 thôn trên địa bàn xã Cam Lộ được đánh giá, xếp loại chất lượng năm 2026, toàn xã có 03 thôn đạt mức Hoàn thành xuất sắc nhiệm vụ (chiếm tỷ lệ 20%), gồm: Thôn Cam Hưng, Thôn Cam Thuận và Thôn Tân Sở; 12 thôn còn lại đạt mức Hoàn thành tốt nhiệm vụ (chiếm tỷ lệ 80%), gồm: Cam Mỹ, Cam Thái, Tân Thành, Cam Thành, Cam Lộc, Tân Nghĩa, Cam Sơn, An Sơn, Cam Lộ, Cam Nghĩa, Cam Chính và Tân Lâm.", "Thành tích Hoàn thành xuất sắc nhiệm vụ của tập thể thôn Tân Sở nối tiếp dấu ấn nổi bật trong công tác xây dựng Đảng năm 2026 – khi Chi bộ thôn Tân Sở là tổ chức Đảng duy nhất toàn xã có cả Bí thư và Phó Bí thư cùng đạt Hoàn thành xuất sắc nhiệm vụ, với 09 đảng viên được biểu dương theo Quyết định số 425-QĐ/ĐU. Kết quả kép ấy thể hiện sự đồng bộ, vững mạnh của cả hệ thống chính trị ở cơ sở – từ Chi bộ, Ban điều hành thôn, Ban công tác Mặt trận, các chi hội đoàn thể đến sự đồng lòng, chung sức của bà con Nhân dân thôn Tân Sở, vùng Cùa.", "[Toàn văn Thông báo số 3186/TB-UBND của UBND xã Cam Lộ]", "Danh hiệu Hoàn thành xuất sắc nhiệm vụ năm 2026 là niềm vui, niềm tự hào chung của toàn thể cán bộ, đảng viên và bà con Nhân dân thôn Tân Sở; tiếp thêm động lực để quê hương Tân Sở – vùng Cùa tiếp tục phát huy truyền thống đoàn kết, nghĩa tình, thực hiện thắng lợi các nhiệm vụ phát triển kinh tế – xã hội, xây dựng đời sống văn hóa ngày càng khởi sắc."], "facts": [["Văn bản công bố", "Thông báo số 3186/TB-UBND, ngày 02/12/2026"], ["Cơ quan ban hành", "Ủy ban nhân dân xã Cam Lộ (Chủ tịch Nguyễn Thanh Bắc ký)"], ["Căn cứ đánh giá", "Quyết định số 1317/QĐ-UBND (06/11/2026), Công văn số 3124/UBND-VHXH (27/11/2026) và phiên họp UBND xã ngày 30/11/2026"], ["Kết quả toàn xã Cam Lộ", "15 thôn được xếp loại: 03 thôn Hoàn thành xuất sắc nhiệm vụ (20%), 12 thôn Hoàn thành tốt nhiệm vụ (80%)"], ["03 thôn HTXSNV năm 2026", "Thôn Cam Hưng, Thôn Cam Thuận, Thôn Tân Sở"]], "honor": {"title": "CHÚC MỪNG THÔN TÂN SỞ", "sub": "Một trong 03 thôn hoàn thành xuất sắc nhiệm vụ năm 2026 toàn xã Cam Lộ", "items": [["01", "THÔN CAM HƯNG", "Xã Cam Lộ, tỉnh Quảng Trị", false], ["02", "THÔN CAM THUẬN", "Xã Cam Lộ, tỉnh Quảng Trị", false], ["03", "THÔN TÂN SỞ", "Xã Cam Lộ, tỉnh Quảng Trị", true]]}}, {"id": "xep-loai-dang-vien-2026", "tag": "Công tác Đảng", "date": "09/12/2026", "title": "Chi bộ thôn Tân Sở ghi dấu ấn nổi bật: 09 đảng viên hoàn thành xuất sắc nhiệm vụ năm 2026", "text": "Theo Quyết định số 425-QĐ/ĐU của Ban Thường vụ Đảng ủy xã Cam Lộ, Chi bộ thôn Tân Sở là tổ chức Đảng duy nhất toàn xã có cả Bí thư và Phó Bí thư đạt Hoàn thành xuất sắc nhiệm vụ năm 2026, cùng 09 đảng viên ưu tú được biểu dương.", "link": "https://www.tanso.ap.vn/bai/xep-loai-dang-vien-2026/", "paras": ["Ngày 07/12/2026, Ban Thường vụ Đảng ủy xã Cam Lộ đã ban hành Quyết định số 425-QĐ/ĐU (do đồng chí Thái Thị Hồng Minh, Bí thư Đảng ủy xã ký) về việc xếp loại chất lượng các đồng chí Bí thư, Phó Bí thư các tổ chức Đảng trực thuộc Đảng ủy xã năm 2026, căn cứ kết quả cuộc họp Ban Thường vụ Đảng ủy xã ngày 02/12/2026 cùng các quy định của Trung ương, Tỉnh ủy và Đảng ủy xã về kiểm điểm, đánh giá, xếp loại chất lượng cuối năm.", "[Dấu ấn nổi bật của Chi bộ thôn Tân Sở trong toàn Đảng bộ xã Cam Lộ]", "Theo danh sách công bố kèm Quyết định số 425-QĐ/ĐU, trong tổng số 53 đồng chí Bí thư, Phó Bí thư các tổ chức Đảng trực thuộc Đảng ủy xã Cam Lộ (gồm 26 Bí thư và 27 Phó Bí thư của các chi bộ thôn, trường học, cơ quan, đơn vị, doanh nghiệp), toàn xã chỉ có 06 đồng chí được xếp loại Hoàn thành xuất sắc nhiệm vụ (02 Bí thư và 04 Phó Bí thư) và 47 đồng chí Hoàn thành tốt nhiệm vụ.", "Trong con số rất chặt chẽ ấy, Chi bộ thôn Tân Sở đã tạo nên dấu ấn đặc biệt ấn tượng khi đóng góp 02/06 đồng chí (chiếm 1/3 toàn xã), đồng thời là tổ chức Đảng duy nhất trong toàn Đảng bộ xã Cam Lộ có cả Bí thư và Phó Bí thư cùng đạt mức Hoàn thành xuất sắc nhiệm vụ năm 2026: đồng chí Mai Thị Hằng (Bí thư Chi bộ thôn Tân Sở) và đồng chí Nguyễn Ngọc Thanh (Phó Bí thư Chi bộ, Trưởng thôn Tân Sở).", "Cùng với kết quả xếp loại người đứng đầu và cấp phó, qua đánh giá chất lượng đảng viên năm 2026 trong tổng số 64 đảng viên của chi bộ, Chi bộ thôn Tân Sở có 09 đảng viên tiêu biểu đạt danh hiệu Hoàn thành xuất sắc nhiệm vụ – ghi nhận tinh thần tiên phong, gương mẫu, đoàn kết và trách nhiệm vì việc chung của thôn, của bà con vùng Cùa.", "[Văn bản công bố của Ban Thường vụ Đảng ủy xã Cam Lộ]", "Kết quả xếp loại năm 2026 là niềm vinh dự, tự hào chung của toàn thể đảng viên và Nhân dân thôn Tân Sở, tiếp thêm động lực để Chi bộ và Ban điều hành thôn tiếp tục phát huy tinh thần đoàn kết, gần dân, sát dân, xây dựng quê hương Tân Sở – vùng Cùa ngày càng phát triển, văn minh."], "facts": [["Văn bản công bố", "Quyết định số 425-QĐ/ĐU, ngày 07/12/2026"], ["Cơ quan ban hành", "Ban Thường vụ Đảng ủy xã Cam Lộ (Bí thư Thái Thị Hồng Minh ký)"], ["Kết quả toàn xã Cam Lộ", "53 Bí thư, Phó Bí thư được xếp loại: 06 HTXSNV (02 Bí thư, 04 Phó Bí thư), 47 HTTNV"], ["Dấu ấn Chi bộ thôn Tân Sở", "Tổ chức Đảng duy nhất toàn xã có cả Bí thư và Phó Bí thư đạt HTXSNV (02/06 toàn xã)"], ["Đảng viên HTXSNV Chi bộ", "09 đồng chí hoàn thành xuất sắc nhiệm vụ năm 2026"]], "honor": {"title": "BIỂU DƯƠNG", "sub": "09 Đảng viên hoàn thành xuất sắc nhiệm vụ năm 2026", "items": [["01", "MAI THỊ HẰNG", "Bí thư Chi bộ thôn Tân Sở", true], ["02", "NGUYỄN NGỌC THANH", "Phó Bí thư Chi bộ · Trưởng thôn", true], ["03", "NGUYỄN TRUNG DŨNG", "Cấp ủy viên Chi bộ", true], ["04", "NGUYỄN THỊ HIỀN", "Đảng viên Chi bộ thôn Tân Sở", false], ["05", "NGUYỄN VĂN HẠNH", "Đảng viên Chi bộ thôn Tân Sở", false], ["06", "NGUYỄN THỊ HẰNG NGA", "Đảng viên Chi bộ thôn Tân Sở", false], ["07", "LÊ XUÂN LƯU", "Đảng viên Chi bộ thôn Tân Sở", false], ["08", "TRẦN THỊ TOÀN", "Đảng viên Chi bộ thôn Tân Sở", false], ["09", "NGUYỄN THỊ MÙI", "Đảng viên Chi bộ thôn Tân Sở", false]]}}, {"id": "truong-thon-2026", "tag": "Tin tức sự kiện", "date": "29/11/2026", "title": "Đồng chí Nguyễn Ngọc Thanh trúng cử Trưởng thôn Tân Sở", "text": "Tại Hội nghị bầu cử Trưởng thôn do UBND xã Cam Lộ và thôn Tân Sở tổ chức, đồng chí Nguyễn Ngọc Thanh đã nhận được sự tín nhiệm của bà con Nhân dân, trúng cử Trưởng thôn Tân Sở.", "link": "https://www.tanso.ap.vn/bai/truong-thon-2026/", "paras": ["Ngày 29/11/2026, tại hội trường thôn, thôn Tân Sở (xã Cam Lộ, tỉnh Quảng Trị) tổ chức Hội nghị bầu cử Trưởng thôn. Hội nghị có sự tham dự của đại diện Ủy ban nhân dân xã Cam Lộ, Chi ủy, Ban công tác Mặt trận thôn, các chi hội đoàn thể, lực lượng tham gia bảo vệ an ninh, trật tự ở cơ sở cùng cử tri đại diện các hộ gia đình trong thôn.", "Hội nghị diễn ra trong không khí dân chủ, đoàn kết và phấn khởi. Với sự tín nhiệm của bà con Nhân dân, đồng chí Nguyễn Ngọc Thanh đã trúng cử Trưởng thôn Tân Sở.", "Phát biểu chúc mừng, các đại biểu mong đồng chí Nguyễn Ngọc Thanh luôn phát huy tinh thần trách nhiệm, đoàn kết, tận tụy, gần dân, sát dân, hết lòng vì công việc chung; cùng Chi ủy, Ban công tác Mặt trận và Nhân dân xây dựng thôn Tân Sở ngày càng đoàn kết, phát triển và văn minh.", "Trang thông tin điện tử thôn Tân Sở xin chúc mừng đồng chí Nguyễn Ngọc Thanh đã nhận được sự tín nhiệm của bà con Nhân dân. Đây vừa là niềm vinh dự, vừa là trách nhiệm lớn lao. Chúc đồng chí hoàn thành xuất sắc nhiệm vụ được giao!"], "facts": []}, {"id": "cua-trong-tim", "tag": "Âm nhạc – Văn hóa", "date": "", "title": "Cùa Trong Tim – Ca khúc về mảnh đất và con người xứ Cùa", "text": "Ca khúc “Cùa Trong Tim” (sáng tác: Lê Thế Trường) khắc họa vẻ đẹp miền đất đỏ xứ Cùa, dấu tích Thành Tân Sở hào hùng và tình người sâu nặng của bà con quê hương.", "link": "https://www.tanso.ap.vn/bai/cua-trong-tim/", "paras": ["“Cùa Trong Tim” là ca khúc viết về mảnh đất và con người vùng Cùa – nơi có thôn Tân Sở và Di tích lịch sử quốc gia Thành Tân Sở (xã Cam Lộ, tỉnh Quảng Trị). Từng câu hát gợi lên hình ảnh quen thuộc của quê hương: con đường Chín chiều vương nắng, dáng mẹ gánh thương qua đất đỏ, gió Lào triền dốc, vườn hồ tiêu, bát chè xanh ấm tình và dấu tích gạch xanh rêu còn ấm lửa Cần Vương.", "Với giai điệu mộc mạc, sâu lắng và giàu tự hào, ca khúc gửi gắm nỗi nhớ quê hương của người con xứ Cùa đi xa, đồng thời tôn vinh sức sống bền bỉ, kiên trung của bà con vùng Cùa qua bao mùa giông bão để hôm nay đồi xanh lại bừng lên nắng mới.", "[Lời bài hát “Cùa Trong Tim”]"], "facts": [["Tên ca khúc", "Cùa Trong Tim"], ["Sáng tác", "Lê Thế Trường"], ["Chủ đề", "Quê hương xứ Cùa – Thành Tân Sở, xã Cam Lộ, tỉnh Quảng Trị"]], "lyrics": "Mời qua Đường Chín, chiều vương nắng\nNgũ khúc đèo lên, theo gió đưa\nNón trắng lưng còng, in dáng mẹ\nGánh trọn mùa thương, qua đất đỏ xứ Cùa\n\nGió Lào vờn nắng bên triền dốc\nLá vẫn xanh cành, đơm trái ngọc\nGhé bước hiên ai, nghe tiếng gọi\nNước chè thơm, mời bát đượm tình sâu\n\nDừng chân, bên thành xưa, Tân Sở\nGạch xanh rêu còn ấm lửa Cần Vương\nĐất chở che, thuở Sơn Hà, chống giặc\nNên dáng quê mình, mang khí phách hào hùng!\n\nGọi tên Xứ Cùa, miền đất đỏ ươm mầm thương nhớ\nNơi nắng gió tôi rèn nên con người kiên trung\nHồ tiêu quê hương, vang danh từ muôn thuở\nBát chè xanh, ấm, giữ bước người đi xa\n\nThương lắm Xứ Cùa, qua bao mùa giông bão\nCây người vun, từ đất lại sinh sôi\nGiữa đồi xanh đang bừng lên nắng mới\nTa mang hồn đất Cùa… thắp sáng suốt đường đời!\n\nChiều đất khách, nâng chén trà thơm ngát\nMặn chát đầu môi… hóa ngọt suốt đời ta!", "video": "https://drive.google.com/file/d/1vS3Bh3q7KaR2KF2V4qkM9A0pOrCIBwrm/view"}, {"id": "thanh-tan-so", "tag": "Di tích quốc gia", "date": "", "title": "Thành Tân Sở – kinh đô kháng chiến cuối thế kỷ XIX", "text": "Nơi vua Hàm Nghi ban Chiếu Cần Vương ngày 13/7/1885, mở đầu phong trào yêu nước chống thực dân Pháp lan rộng khắp cả nước.", "link": "https://www.tanso.ap.vn/bai/thanh-tan-so/", "paras": ["Thành Tân Sở nằm trên vùng đồi đất đỏ bazan xứ Cùa, nay thuộc thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị. Năm 1883, phe chủ chiến của triều Nguyễn cho khởi công xây dựng thành làm kinh đô dự phòng, chuẩn bị cho cuộc kháng chiến lâu dài chống thực dân Pháp.", "[Nơi khởi phát phong trào Cần Vương]", "Sau biến cố kinh thành Huế thất thủ năm 1885, vua Hàm Nghi cùng Phụ chính đại thần Tôn Thất Thuyết rời kinh thành. Ngày 10/7/1885, đoàn hộ tống nhà vua khoảng 500 người từ thành Quảng Trị lên đến Tân Sở. Ba ngày sau, ngày 13/7/1885, Chiếu Cần Vương được ban ra ngay tại đây, kêu gọi quan lại, sĩ phu và Nhân dân đứng lên giúp vua cứu nước.", "Lời hiệu triệu ấy đã khởi nguồn cho phong trào yêu nước với hàng trăm cuộc khởi nghĩa, quy tụ hàng vạn sĩ phu và Nhân dân đứng lên chống thực dân Pháp cuối thế kỷ XIX, đầu thế kỷ XX. Vùng đất Tân Sở vì thế trở thành một địa chỉ đỏ trong lịch sử đấu tranh giữ nước của dân tộc.", "[Từ dấu tích xưa đến không gian tưởng niệm hôm nay]", "Thành Tân Sở được xếp hạng Di tích lịch sử quốc gia năm 1995. Qua thời gian và chiến tranh, dấu tích thành xưa hầu như không còn. Thực hiện chủ trương giữ gìn và phát huy giá trị di sản, tỉnh Quảng Trị đã xây dựng Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương ngay trong khu di tích. Công trình khánh thành tháng 7/2020, đúng dịp kỷ niệm 135 năm ngày ban Chiếu Cần Vương. Toàn khu di tích hiện có diện tích 25,4 ha.", "Hằng năm, vào ngày 13/7, Đảng bộ, chính quyền và Nhân dân địa phương tổ chức dâng hương tưởng niệm vua Hàm Nghi và các bậc tiền nhân. Thôn mới sau sắp xếp đơn vị hành chính được đặt tên Tân Sở cũng để gợi nhớ vùng đất lịch sử này. Giữ gìn di tích, tiếp nối truyền thống yêu nước là niềm tự hào và trách nhiệm của mỗi người dân vùng Cùa hôm nay."], "facts": []}, {"id": "den-tho-ham-nghi", "tag": "Di tích", "date": "", "title": "Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương", "text": "Công trình mang kiến trúc cung đình triều Nguyễn, nơi tri ân vị vua yêu nước và các tướng sĩ Cần Vương, đồng thời là địa chỉ giáo dục truyền thống cho các thế hệ.", "link": "https://www.tanso.ap.vn/bai/den-tho-ham-nghi/", "paras": ["Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương được xây dựng trong khuôn viên Di tích quốc gia Thành Tân Sở. Công trình khởi công ngày 13/7/2018, khánh thành tháng 7/2020, rộng khoảng 3 ha, thiết kế mô phỏng kiến trúc thời Nguyễn với chính điện 5 gian uy nghiêm.", "Ngày 12/7/2020, tỉnh Quảng Trị tổ chức lễ cung rước long vị vua Hàm Nghi từ Thế Miếu trong Hoàng thành Huế về an vị tại đền, cùng bài vị các tướng sĩ Cần Vương. Ngày 7/11/2024, không gian trưng bày hiện vật, tư liệu về vua Hàm Nghi và phong trào Cần Vương được khai trương; hậu duệ nhà vua trao tặng những kỷ vật vua từng sử dụng như đũa hải mã, bộ tiềm, ống tăm, ống điếu. Tại đây còn trưng bày 29 bức tranh bản sao do nhà vua vẽ trong thời gian bị lưu đày ở Alger.", "[Địa chỉ đỏ giáo dục truyền thống]", "Đền thờ là nơi tổ chức lễ kỷ niệm ngày ban Chiếu Cần Vương 13/7 hằng năm, Tết trồng cây “Đời đời nhớ ơn Bác Hồ”, và nhiều hoạt động về nguồn của cán bộ, đoàn viên, học sinh trong và ngoài tỉnh. Mỗi chuyến tham quan là một bài học lịch sử sinh động về lòng yêu nước, ý chí độc lập, tự cường của dân tộc.", "[Nét đẹp áo dài bên di tích]", "Không gian trang nghiêm của đền cũng là nơi chị em phụ nữ địa phương tổ chức các hoạt động tôn vinh áo dài truyền thống, góp phần quảng bá hình ảnh di tích và vùng đất Cùa tới du khách.", "Gìn giữ, tôn tạo và phát huy giá trị đền thờ gắn với phát triển du lịch cộng đồng là nhiệm vụ được Đảng bộ, chính quyền và Nhân dân địa phương quan tâm, góp phần đưa Tân Sở trở thành điểm đến văn hóa – lịch sử tiêu biểu của tỉnh Quảng Trị."], "facts": []}, {"id": "bia-chieu-can-vuong", "tag": "Di tích", "date": "", "title": "Bia đá khắc Chiếu Cần Vương tại Thành Tân Sở", "text": "Tấm bia granite nặng hơn 11 tấn, khắc toàn văn Chiếu Cần Vương bằng chữ Hán và chữ Việt, do con em quê hương Cam Lộ tự nguyện đóng góp.", "link": "https://www.tanso.ap.vn/bai/bia-chieu-can-vuong/", "paras": ["Tháng 12/2025, một tấm bia đá granite khắc toàn văn Chiếu Cần Vương được đặt trang trọng trong khuôn viên Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương, thuộc Di tích quốc gia Thành Tân Sở.", "Bia rộng 4,2 m, cao 2,6 m, dày 0,7 m, nặng hơn 11 tấn. Nội dung chiếu được khắc song ngữ: chữ Hán (nguyên bản) và chữ Việt, nổi bật với dòng chữ màu vàng. Tổng kinh phí khoảng 300 triệu đồng, do nhiều người con quê hương Cam Lộ đang sinh sống, làm việc tại tỉnh Quảng Trị tự nguyện đóng góp.", "[Lưu giữ văn kiện lịch sử, giáo dục lòng yêu nước]", "Theo Ban quản lý di tích, việc khắc song ngữ vừa bảo tồn nguyên vẹn giá trị gốc của văn kiện, vừa giúp người dân, nhất là thế hệ trẻ, dễ dàng tiếp cận. Tấm bia không chỉ là công trình trưng bày mà còn là tư liệu giáo dục truyền thống yêu nước.", "Chiếu Cần Vương là lời hiệu triệu thiêng liêng trong giờ phút Tổ quốc lâm nguy, là di sản quý báu về tinh thần bất khuất chống giặc ngoại xâm của dân tộc. Tấm bia hôm nay là minh chứng cho truyền thống “uống nước nhớ nguồn” và sự đồng lòng của con em quê hương hướng về cội nguồn lịch sử."], "facts": []}, {"id": "trung-tam-van-hoa-tan-so", "tag": "Thiết chế văn hóa", "date": "", "title": "Trung tâm Văn hóa và Học tập cộng đồng thôn Tân Sở", "text": "Ngôi nhà chung của bà con thôn Tân Sở: nơi sinh hoạt chính trị, hội họp, học tập và vui chơi văn hóa, thể thao của cộng đồng.", "link": "https://www.tanso.ap.vn/bai/trung-tam-van-hoa-tan-so/", "paras": ["Sau sắp xếp đơn vị hành chính, xã Cam Lộ có 17 thôn. Thôn Tân Sở được đặt tên để gợi nhớ thành Tân Sở, nơi vua Hàm Nghi ban Chiếu Cần Vương hiệu triệu sĩ phu và Nhân dân đứng lên chống thực dân Pháp. Cái tên ấy nhắc mỗi người dân sống xứng đáng với truyền thống của quê hương.", "[Một thiết chế, nhiều chức năng]", "Trung tâm Văn hóa và Học tập cộng đồng thôn Tân Sở kết hợp hai chức năng nhà văn hóa và trung tâm học tập cộng đồng, phù hợp chủ trương của ngành văn hóa tỉnh nhằm để thiết chế cơ sở hoạt động hiệu quả hơn. Đây là nơi Chi bộ, Ban điều hành thôn và các chi hội đoàn thể tổ chức sinh hoạt, triển khai chủ trương của Đảng, chính sách, pháp luật của Nhà nước đến từng hộ dân.", "Trung tâm cũng là nơi bà con học tập, chuyển giao tiến bộ kỹ thuật trong sản xuất; tổ chức các hoạt động văn nghệ, thể dục thể thao, đọc sách và vui chơi cho thiếu nhi; góp phần thực hiện phong trào “Toàn dân đoàn kết xây dựng đời sống văn hóa” và xây dựng nông thôn mới kiểu mẫu.", "[Nơi thực hành dân chủ ở cơ sở]", "Ngày 29/11/2026, tại đây đã diễn ra Hội nghị bầu cử Trưởng thôn Tân Sở trong không khí dân chủ, đoàn kết. Khẩu hiệu treo trước hội trường nêu rõ yêu cầu lựa chọn người có phẩm chất, năng lực, uy tín và trách nhiệm để đảm nhiệm chức danh Trưởng thôn – thể hiện tinh thần “dân biết, dân bàn, dân làm, dân kiểm tra, dân giám sát, dân thụ hưởng”."], "facts": []}, {"id": "duong-hoa-tan-so", "tag": "Nông thôn mới", "date": "", "title": "Đường hoa – nét đẹp làng quê Tân Sở", "text": "Những con đường rực sắc hoa huỳnh anh và hàng cây lá màu là thành quả của tinh thần chung sức xây dựng nông thôn mới kiểu mẫu trên quê hương Cam Lộ.", "link": "https://www.tanso.ap.vn/bai/duong-hoa-tan-so/", "paras": ["Cam Lộ là huyện đầu tiên của tỉnh Quảng Trị đạt chuẩn nông thôn mới. Trong quá trình xây dựng nông thôn mới nâng cao, kiểu mẫu, địa phương xác định mỗi làng quê phải có hình mẫu và bản sắc riêng, trong đó đường hoa là một nét đặc trưng.", "Đại hội Đảng bộ xã Cam Lộ lần thứ I, nhiệm kỳ 2025–2030, đề ra mục tiêu xây dựng xã đạt chuẩn nông thôn mới kiểu mẫu. Hưởng ứng chủ trương đó, bà con thôn Tân Sở và các thôn trong xã cùng trồng hoa, cây cảnh, cây bóng mát hai bên đường, chung tay giữ đường làng ngõ xóm “sáng – xanh – sạch – đẹp”.", "[Mỗi hộ một đoạn đường, mỗi người một khóm hoa]", "Đường hoa không chỉ làm đẹp cảnh quan mà còn thể hiện ý thức tự quản, tinh thần đoàn kết của cộng đồng. Bà con chăm sóc hàng hoa trước ngõ nhà mình; các chi hội, đoàn thể cùng ra quân phát quang, vệ sinh, cắt tỉa, giữ cho đường làng luôn xanh, sạch, đẹp.", "Từ những con đường hoa, diện mạo làng quê Tân Sở ngày càng khang trang, văn minh, góp phần tạo cảnh quan cho du khách về thăm di tích Thành Tân Sở và đền thờ vua Hàm Nghi."], "facts": []}, {"id": "ho-tieu-cua", "tag": "OCOP", "date": "", "title": "Hồ tiêu Cùa – hạt chắc, cay nồng trên đất đỏ bazan", "text": "Vùng Cùa nằm trong vùng chỉ dẫn địa lý hồ tiêu Quảng Trị; tiêu Cùa hạt chắc, nhiều tinh dầu, vị cay nồng, được ưa chuộng trong và ngoài tỉnh.", "link": "https://www.tanso.ap.vn/bai/ho-tieu-cua/", "paras": ["Xứ Cùa là tên gọi thân thương của vùng đất hai xã Cam Chính và Cam Nghĩa cũ, nay thuộc xã Cam Lộ. Sau ngày quê hương giải phóng, vùng đất đỏ bazan nơi đây được quy hoạch thành vùng trọng điểm trồng hồ tiêu của huyện Cam Lộ.", "Nhờ thổ nhưỡng và khí hậu phù hợp, tiêu Cùa có hạt chắc, hàm lượng tinh dầu cao, vị cay nồng, thơm riêng. Cam Chính, Cam Nghĩa (cũ) nằm trong khu vực địa lý được bảo hộ chỉ dẫn địa lý hạt tiêu Quảng Trị. Người trồng tiêu ở đây theo truyền thống cho tiêu leo trên trụ sống, vừa bền cây vừa tạo bóng mát cho vườn.", "[Liên kết sản xuất, nâng tầm thương hiệu]", "Hợp tác xã nông nghiệp dịch vụ hồ tiêu Cùa đóng vai trò cầu nối giữa nông dân, chính quyền và thị trường: hỗ trợ kỹ thuật canh tác, kiểm tra, giám sát quy trình sản xuất và kết nối tiêu thụ. Năm 2019, sản phẩm hồ tiêu của hợp tác xã được UBND tỉnh Quảng Trị chứng nhận sản phẩm OCOP.", "Phát triển hồ tiêu theo hướng an toàn, gắn sản xuất với chế biến và xây dựng thương hiệu là hướng đi bền vững, giúp bà con vùng Cùa nâng cao thu nhập, góp phần xây dựng nông thôn mới."], "facts": []}, {"id": "che-co-thu-cua", "tag": "Đặc sản", "date": "", "title": "Chè cổ thụ xứ Cùa – báu vật xanh của vùng đất đỏ", "text": "Những vườn chè cao 5–7 m, nhiều gốc trên trăm năm tuổi, được truyền qua nhiều thế hệ; muốn hái lá phải bắc thang.", "link": "https://www.tanso.ap.vn/bai/che-co-thu-cua/", "paras": ["Vùng Cùa còn nhiều vườn chè có tuổi 70–100 năm, không ít cây được trồng từ hơn 150 năm trước. Riêng xã Cam Chính (cũ) có hơn 100 hộ còn giữ chè cổ thụ, nhiều hộ sở hữu hàng trăm gốc trên trăm tuổi. Có vườn ở thôn Mai Lộc 3 (cũ) còn hơn 1.000 gốc chè trên 200 năm tuổi, đã qua 4 thế hệ chăm giữ.", "Khác với những đồi chè thấp quen thuộc, chè cổ thụ xứ Cùa vươn cao 5–7 m. Muốn hái được lá, bà con phải bắc thang để cắt. Lá chè già có màu xanh đậm, giòn, vò trong tay nghe lạo xạo, cho nước thơm ngon, đậm đà.", "[Chè Cùa và nước giếng cổ]", "Người dân nơi đây có câu: chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng. Bát chè xanh đã trở thành nét văn hóa ẩm thực, là thức uống mời khách quen thuộc của mỗi gia đình xứ Cùa.", "Bảo tồn vườn chè cổ thụ gắn với phát triển du lịch cộng đồng đang được địa phương quan tâm, để báu vật xanh của cha ông tiếp tục được gìn giữ và mang lại giá trị kinh tế cho bà con."], "facts": []}, {"id": "ga-cua", "tag": "Đặc sản", "date": "", "title": "Gà Cùa – “ngày ăn mối, tối ngủ cây”", "text": "Giống gà địa phương nuôi thả trên đồi, tự kiếm mồi ban ngày, tối bay lên cây ngủ; thịt săn chắc, thơm ngọt, là đặc sản nổi tiếng của vùng Cùa.", "link": "https://www.tanso.ap.vn/bai/ga-cua/", "paras": ["Gà Cùa là giống gà địa phương được bà con xứ Cùa nuôi thả trên vùng gò đồi, dưới những vườn cao su, hồ tiêu, vườn mít. Ban ngày gà tự tìm thức ăn tự nhiên, chủ yếu là côn trùng, mối; chiều tối tự về rồi bay lên cành cây trong vườn để ngủ. Đặc điểm “ngày ăn mối, tối ngủ cây” làm nên thịt gà săn chắc, thơm ngon khó lẫn.", "Cách thưởng thức được ưa chuộng nhất là luộc nguyên con, chấm muối ớt trộn lá chanh, để giữ trọn vị ngọt tự nhiên. Gà nướng muối ớt cũng là món được nhiều thực khách yêu thích.", "[Từ chăn nuôi nông hộ đến sản phẩm hàng hóa]", "Được tỉnh và địa phương hỗ trợ tập huấn, chuyển giao quy trình chăn nuôi an toàn sinh học, nhiều hộ đã mở rộng quy mô, quây lưới thả vườn, phát triển theo chuỗi giá trị. Theo số liệu được báo chí nêu, tổng đàn gà vùng Cùa khoảng 90.000 con, sản lượng gần 100 tấn. Gà Cùa đang được định hướng xây dựng thương hiệu, tham gia chương trình OCOP.", "Gà Cùa cùng hồ tiêu, chè cổ thụ và các sản vật xứ Cùa là nguồn lực để bà con phát triển kinh tế, gắn với du lịch cộng đồng về với vùng đất lịch sử Tân Sở."], "facts": []}, {"id": "ga-nau-nem", "tag": "Ẩm thực", "date": "", "title": "Gà nấu ném – hương vị quê hương từ gà và củ ném vùng Cùa", "text": "Củ ném thơm hăng nấu cùng gà Cùa thả đồi thành món gà nấu ném – món đặc trưng nhất của bữa cơm quê Tân Sở.", "link": "https://www.tanso.ap.vn/bai/ga-nau-nem/", "paras": ["Trong căn bếp của người Quảng Trị, củ ném thơm hăng là thứ gia vị không thể thiếu. Đem củ ném nấu với gà Cùa thả đồi thì được món gà nấu ném, món đặc trưng nhất của bữa cơm quê Tân Sở.", "[Củ ném – hồn vị của bếp quê]", "Củ ném, có nơi gọi là hạt nén, củ nén hay hành tăm, là gia vị phổ biến ở miền Trung, trong đó có Quảng Trị. Củ nhỏ bằng đầu ngón tay, đập dập ra là mùi thơm hăng bốc lên, phi lên thì dậy mùi cả gian bếp. Củ ném có mặt trong nhiều món quen thuộc: bánh canh cá lóc, mì Quảng gà, cháo lòng, các món kho, món xào. Với người Quảng Trị đi xa, gói củ ném mẹ gửi theo sau mỗi dịp Tết là cả một trời thương nhớ.", "Cây ném được trồng nhiều trên vùng cát ven biển Hải Lăng, Triệu Phong, Gio Linh, Vĩnh Linh. Theo nghiên cứu của Đại học Huế (khảo sát giai đoạn 2010–2014), ném được trồng chủ yếu từ ngày 1/9 đến 20/9, năng suất khoảng 5,9–6,4 tấn/ha; lãi bình quân khoảng 156 triệu đồng/ha, gấp 3,5–5 lần khoai lang, đậu đỗ hay dưa. Ở Hải Lăng, ném đã có nhãn hiệu tập thể với 13 hợp tác xã cùng tham gia sản xuất. Từ đồng đất quê hương, củ ném đã trở thành cây trồng giúp bà con nâng cao thu nhập.", "[Gà nấu ném – món đặc trưng của quê hương]", "Ngon nhất là gà Cùa, giống gà “ngày ăn mối, tối ngủ cây”, thịt săn chắc, ngọt thơm. Gà làm sạch, chặt miếng vừa ăn, ướp với nước mắm, chút muối và củ ném đập. Bắc nồi lên bếp, phi củ ném cho vàng thơm rồi cho gà vào đảo săn. Thêm ít nước, đun lửa nhỏ liu riu đến khi thịt mềm, nước sánh lại, thấm đều vị mặn mòi, thơm nồng. Nhấc nồi xuống, thêm ít ném phi là hoàn thành.", "Món gà nấu ném có màu vàng óng, mùi ném phi thơm lừng, thịt gà chắc ngọt, ăn với cơm nóng thì không gì bằng. Ngày giỗ, ngày Tết hay khi có khách phương xa về thăm Thành Tân Sở và đền thờ vua Hàm Nghi, nồi gà nấu ném luôn là món người Cùa đãi khách.", "[Giữ gìn hương vị, phát triển sản vật]", "Gà Cùa và củ ném là sản vật của đất và công sức của bà con nông dân. Gìn giữ món ăn truyền thống, gắn với xây dựng thương hiệu nông sản và phát triển du lịch cộng đồng là cách để quê hương Tân Sở giữ bản sắc, nâng cao đời sống, góp phần xây dựng nông thôn mới ngày càng giàu đẹp, văn minh."], "facts": []}, {"id": "nuoc-uong-tan-so", "tag": "Sản phẩm", "date": "", "title": "Nước uống Tân Sở – từ mạch nguồn xứ Cùa đến sản phẩm mang tên quê hương", "text": "Cơ sở sản xuất nước uống Đức Dũng trên quê hương Tân Sở đưa ra thị trường sản phẩm nước uống đóng bình, đóng chai mang thương hiệu TÂN SỞ.", "link": "https://www.tanso.ap.vn/bai/nuoc-uong-tan-so/", "paras": ["[Vùng đất của những mạch nước trong lành]", "Xứ Cùa nổi tiếng với hệ thống khoảng 15 giếng cổ kiểu Chăm, xây bằng đá ong, lót gỗ trai, có tuổi khoảng 5 thế kỷ. Nước giếng quanh năm không cạn, trong vắt, mát về hè, ấm về đông. Năm 1885, quân lính đã lấy nước từ các giếng trong vùng để phục vụ vua Hàm Nghi khi nhà vua ở thành Tân Sở.", "[Sản phẩm mang tên quê hương]", "Tiếp nối niềm tự hào về nguồn nước quê hương, Cơ sở sản xuất nước uống Đức Dũng đặt tên sản phẩm là TÂN SỞ, với khẩu hiệu “Ngon ngọt đến giọt cuối cùng”. Cơ sở sản xuất nước uống đóng bình và đóng chai, phục vụ nhu cầu nước uống hằng ngày của bà con.", "Theo quy định, nước uống đóng chai, đóng bình phải được sản xuất tại cơ sở đủ điều kiện an toàn thực phẩm và công bố đạt Quy chuẩn kỹ thuật quốc gia QCVN 6-1:2010/BYT. Việc giữ vững chất lượng, minh bạch nguồn gốc là cách để sản phẩm mang tên Tân Sở xứng đáng với vùng đất lịch sử.", "[Bát chè Cùa với nước Tân Sở]", "Người xứ Cùa vẫn nói chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng. Nay, ly chè xanh pha bằng nước uống Tân Sở tiếp nối nét văn hóa ấy trong đời sống hằng ngày."], "facts": [["Cơ sở sản xuất", "Cơ sở sản xuất nước uống Đức Dũng"], ["Thương hiệu", "TÂN SỞ – Cùa"], ["Khẩu hiệu", "Ngon ngọt đến giọt cuối cùng"], ["Địa chỉ", "An Trung, Cam Chính, Cam Lộ (theo biển hiệu; nay thuộc xã Cam Lộ, tỉnh Quảng Trị)"], ["Sản phẩm", "Nước uống đóng bình, đóng chai"], ["Điện thoại", "0917.672.686 – 0977.691.751"], ["Giấy chứng nhận ATTP, công bố hợp quy", ""]]}, {"id": "gieng-co-cua", "tag": "Di sản", "date": "", "title": "Giếng cổ ở Cùa", "text": "Khoảng 15 giếng cổ kiểu Chăm xây bằng đá ong, lót gỗ trai, nước quanh năm không cạn, mát về hè, ấm về đông. Năm 1885, nước giếng nơi đây từng được lấy phục vụ vua Hàm Nghi khi ở thành Tân Sở.", "link": "https://www.tanso.ap.vn/bai/gieng-co-cua/", "paras": ["Cùa là tên gọi xưa của vùng đất gồm hai xã Cam Chính và Cam Nghĩa cũ, nay thuộc xã Cam Lộ, tỉnh Quảng Trị. Bên cạnh hồ tiêu, gà Cùa và những vườn chè cổ thụ, xứ Cùa còn giữ một di sản ít nơi có được: hệ thống giếng cổ đã nuôi sống nhiều thế hệ người dân.", "Theo khảo sát bước đầu, vùng Cùa hiện còn khoảng 15 giếng cổ. Riêng xã Cam Chính, bản đồ làng vẽ năm 1900 đã ghi 11 giếng. Người cao tuổi kể giếng ở thôn Bảng Sơn, quen gọi là giếng Cây Phượng, có tuổi khoảng 500 năm; giới nghiên cứu cũng cho rằng các giếng có niên đại khoảng 5 thế kỷ và mang dấu ấn kỹ thuật của người Chăm.", "Giếng thường được xây ở chân đồi để đón mạch nước ngầm, lưng tựa đồi đất đỏ, mặt hướng ra ruộng đồng. Thành giếng xếp bằng đá ong (đá tổ ong), đáy lót gỗ trai – những vật liệu bền bỉ với thời gian; nhiều giếng còn nguyên lớp đáy gỗ trai hai tầng. Mỗi giếng thường chia hai ngăn, một ngăn lấy nước uống, một ngăn để tắm giặt.", "Điều đặc biệt là nước giếng quanh năm không cạn, kể cả những mùa nắng hạn kéo dài; nước trong, mát về mùa hè và ấm về mùa đông. Người dân vùng Cùa có câu: chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng.", "Giếng cổ Cùa còn gắn với lịch sử thành Tân Sở. Năm 1885, khi vua Hàm Nghi ở thành Tân Sở thuộc làng Mai Đàn, quân lính đã lấy nước từ các giếng trong vùng để phục vụ nhà vua. Trước khi có nước máy và giếng khoan, đây là nguồn nước chính của cả làng; người xưa coi giếng là “long mạch” của làng.", "Qua chiến tranh và thiên tai, nhiều giếng từng bị vùi lấp. Những năm gần đây, người dân, con em xa quê cùng chính quyền địa phương đã chung tay phục dựng. Giếng Đình (thôn Mai Đàn, Mai Lộc 2) được khôi phục năm 2024 với gần 100 triệu đồng do người dân và cán bộ đóng góp; giếng Bảng Sơn cũng được người dân Mai Lộc 2 và Mai Đàn phục dựng trong năm 2024. Riêng giếng Cây Phượng, bà con và con em xa quê đã góp gần 120 triệu đồng cùng hàng trăm ngày công trong 5 năm. Mỗi giếng cần khoảng 50–100 triệu đồng để phục dựng.", "Nghị quyết Đại hội Đảng bộ xã Cam Chính nhiệm kỳ 2025–2030 xác định phục dựng giếng cổ là một nhiệm vụ ưu tiên theo phương châm Nhà nước và Nhân dân cùng làm. Địa phương định hướng kết nối giếng cổ với đền thờ vua Hàm Nghi, các vườn chè cổ thụ và ẩm thực gà Cùa để phát triển du lịch cộng đồng."], "facts": []}, {"id": "", "tag": "Thông báo", "date": "28/11/2026", "title": "Trang thông tin điện tử thôn Tân Sở chạy thử nghiệm", "text": "Bà con có ý kiến về nội dung, hình ảnh của trang xin gửi qua mục Gửi ý kiến - Góp ý.", "link": "https://www.tanso.ap.vn/#gop-y", "paras": [], "facts": []}, {"id": "", "tag": "Văn hóa – Lịch sử", "date": "23/07/2026", "title": "Tên thôn gợi nhớ thành Tân Sở", "text": "Sau sắp xếp đơn vị hành chính, thôn Tân Sở ở xã Cam Lộ được đặt tên để gợi nhớ thành Tân Sở, nơi vua Hàm Nghi ban chiếu Cần Vương. (Báo Quảng Trị)", "link": "https://baomoi.com/ten-lang-o-lai-c55675143.epi", "paras": [], "facts": []}, {"id": "", "tag": "Tin tức sự kiện", "date": "23/12/2025", "title": "Khắc chiếu Cần Vương lên bia đá hơn 11 tấn", "text": "Tấm bia granite khắc toàn văn chiếu Cần Vương bằng chữ Hán và chữ Việt được đặt tại đền thờ vua Hàm Nghi, do con em Cam Lộ đóng góp. (Tuổi Trẻ)", "link": "https://tuoitre.vn/khac-chieu-can-vuong-len-bia-da-11-tan-2025122310424556.htm", "paras": [], "facts": []}, {"id": "", "tag": "Tin tức sự kiện", "date": "13/07/2025", "title": "Kỷ niệm 140 năm ngày vua Hàm Nghi ban chiếu Cần Vương", "text": "UBND xã Cam Lộ tổ chức lễ kỷ niệm tại đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương, thuộc Di tích quốc gia Thành Tân Sở. (Nhân Dân)", "link": "https://nhandan.vn/ocop/ky-niem-140-nam-ngay-vua-ham-nghi-ban-chieu-can-vuong-post893453.html", "paras": [], "facts": []}, {"id": "", "tag": "Văn hóa – Lịch sử", "date": "07/11/2024", "title": "Tiếp nhận kỷ vật của vua Hàm Nghi tại Thành Tân Sở", "text": "Hậu duệ nhà vua trao tặng đôi đũa hải mã, bộ tiềm, ống tăm và ống điếu; khai trương không gian trưng bày hiện vật về phong trào Cần Vương. (Tuổi Trẻ)", "link": "https://tuoitre.vn/tiep-nhan-doi-dua-hai-ma-bo-tiem-ong-dieu-tung-duoc-vua-ham-nghi-su-dung-20241107135348353.htm", "paras": [], "facts": []}];
/*KB-END*/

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

/* ====== BỘ MÁY TRỢ LÝ TRÍCH XUẤT TRI THỨC THÔN TÂN SỞ ====== */
const nv = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const has = (q, ...ws) => ws.some(w => nv(q).includes(nv(w)));
const isExplicitPhotoRef = (raw) => {
  const s = String(raw || '').toLowerCase();
  if (!s) return false;
  // Khớp chính xác có dấu để tuyệt đối KHÔNG nhầm "ảnh" <-> "anh" ("anh Huy", "của anh") hay "hình" <-> "mình/chính/tình"
  if (/(?<![\p{L}])(bức\s+ảnh|tấm\s+ảnh|cái\s+ảnh|ảnh\s+(?:này|ni|trên|vừa\s+gửi|đó|kia)|trong\s+ảnh|đọc\s+ảnh|xem\s+ảnh|phân\s+tích\s+ảnh|dịch\s+ảnh|rã\s+chữ\s+ảnh|ảnh\s+chụp)(?![\p{L}])/iu.test(s)) return true;
  if (/(?<![\p{L}])(bức\s+hình|tấm\s+hình|cái\s+hình|hình\s+(?:này|ni|trên|vừa\s+gửi|đó|kia)|trong\s+hình|đọc\s+hình|xem\s+hình|phân\s+tích\s+hình|hình\s+ảnh\s+(?:này|ni|trên|vừa\s+gửi)|hình\s+chụp)(?![\p{L}])/iu.test(s)) return true;
  const n = nv(s);
  return /\b(buc anh|tam anh|doc anh|xem anh|phan tich anh|dich anh|anh chup|buc hinh|tam hinh|doc hinh|xem hinh|phan tich hinh|hinh chup|trong hinh)\b/.test(n);
};
const STOPW = new Set('la gi cua va cho toi voi cac nhung mot co khong the nao ve o dau bao nhieu xin hoi ban oi duoc nhe thi ma nay do khi nao sao vay a u tai giup minh em anh chi chu bac co di cho biet xem tim'.split(' '));

const stripMention = raw => {
  let s = clean(raw, 500);
  s = s.replace(/@\s*bot\s*th[oô]n\s*t[aâ]n\s*s[oở](?=[\s,.:;!?]|$)\s*[,.:;-]*/gi, ' ');
  s = s.replace(/@bot\.ejrncpqk(?=[\s,.:;!?]|$)\s*[,.:;-]*/gi, ' ');
  s = s.replace(/(?:^|\s)@bot[^\s,.:;!?]*(?=[\s,.:;!?]|$)\s*[,.:;-]*/gi, ' ');
  s = s.replace(/^bot\s*th[oô]n\s*t[aâ]n\s*s[oở](?=[\s,.:;!?]|$)\s*[,.:;-]*/i, '');
  return s.replace(/\s+/g, ' ').trim();
};

const vnClock = () => {
  const d = new Date(Date.now() + 7 * 3600e3);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

const extractPhotoUrl = (body, msg) => {
  const urls = [];
  const seenObj = new Set();
  const walk = (v, key = '', depth = 0) => {
    if (!v || depth > 6) return;
    if (typeof v === 'string') {
      const s = v.trim();
      if (/^https?:\/\//i.test(s)) {
        const k = key.toLowerCase();
        const isImg = /(photo|image|img|thumb|attach|media|file|url|href)/i.test(k) || /\.(jpe?g|png|webp|gif)(\?|$)/i.test(s) || /(zdn\.vn|zadn\.vn|zalo|photo|img)/i.test(s);
        if (isImg && !/tanso\.ap\.vn\/?$/i.test(s)) {
          const prio = /photo_url|image_url|^photo$/i.test(k) ? 3 : /url|href/i.test(k) ? 2 : 1;
          urls.push({ u: s, p: prio });
        }
      } else if (s.startsWith('{') && s.endsWith('}') && s.length < 4000) {
        try { walk(JSON.parse(s), key, depth + 1); } catch (e) {}
      }
      return;
    }
    if (typeof v !== 'object' || seenObj.has(v)) return;
    seenObj.add(v);
    if (Array.isArray(v)) { for (const x of v.slice(0, 10)) walk(x, key, depth + 1); return; }
    for (const [k, val] of Object.entries(v)) {
      if (k === 'avatar' || k === 'from' || k === 'chat') continue;
      walk(val, k, depth + 1);
    }
  };
  walk(msg, 'msg', 0);
  if (!urls.length) walk(body, 'body', 0);
  urls.sort((a, b) => b.p - a.p);
  return urls[0]?.u || '';
};

const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
};

const fetchImageData = async (url) => {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 7500);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'ThonTanSoBot/1.0 (https://www.tanso.ap.vn)' } });
    if (!r.ok) return null;
    const len = +(r.headers.get('content-length') || 0);
    if (len > 4_500_000) return null;
    const buf = await r.arrayBuffer();
    if (!buf.byteLength || buf.byteLength > 4_500_000) return null;
    const ct = (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mimeType = /^image\/(jpeg|jpg|png|webp|gif)$/.test(ct) ? (ct === 'image/jpg' ? 'image/jpeg' : ct) : 'image/jpeg';
    const base64 = toBase64(buf);
    return { mimeType, base64, dataUri: `data:${mimeType};base64,${base64}` };
  } catch (e) { return null; } finally { clearTimeout(tm); }
};

const fmtPerson = r => {
  const [org, role, name, phone] = r;
  return name
    ? `• ${name} – ${role} (${org})${phone ? '\n  📞 SĐT/Zalo: ' + phone : ''}`
    : `• ${role} (${org}): đang cập nhật`;
};

const ROLE_KEYS = [
  [['phó bí thư'], 1],
  [['bí thư chi bộ', 'bí thư thôn', 'bí thư'], 0],
  [['phó trưởng thôn'], 3],
  [['trưởng thôn'], 2],
  [['mặt trận'], 4],
  [['phụ nữ'], 5],
  [['nông dân'], 6],
  [['cựu chiến binh', 'ccb'], 7],
  [['người cao tuổi', 'hội người già'], 8],
  [['chi đoàn', 'thanh niên', 'đoàn viên'], 9],
  [['an ninh', 'trật tự', 'công an', 'bảo vệ'], 10],
  [['hòa giải'], 11],
  [['công nghệ số', 'chuyển đổi số'], 12],
];

const STAT_KEYS = [
  [['số hộ', 'bao nhiêu hộ', 'mấy hộ'], ['507 hộ', 'Số hộ']],
  [['nhân khẩu', 'dân số', 'bao nhiêu người', 'bao nhiêu dân'], ['1.566 người', 'Số nhân khẩu']],
  [['xóm', 'tổ dân cư'], ['3 xóm/tổ', 'Số xóm, tổ dân cư']],
  [['bao nhiêu đảng viên', 'số đảng viên', 'mấy đảng viên'], ['64 đảng viên', 'Số đảng viên Chi bộ thôn Tân Sở']],
  [['cận nghèo'], ['13 hộ', 'Số hộ cận nghèo']],
  [['hộ nghèo'], ['5 hộ', 'Số hộ nghèo']],
  [['thu nhập'], ['75 triệu đồng/người/năm', 'Thu nhập bình quân đầu người']],
  [['nước sạch'], ['100%', 'Tỷ lệ hộ dùng nước sạch']],
  [['cao su'], ['253 ha', 'Diện tích cây cao su']],
  [['diện tích tiêu', 'diện tích hồ tiêu', 'bao nhiêu ha tiêu'], ['11,5 ha', 'Diện tích hồ tiêu']],
  [['diện tích chè', 'bao nhiêu ha chè'], ['1 ha', 'Diện tích chè']],
  [['điện thoại thông minh', 'smartphone'], ['90%', 'Hộ có điện thoại thông minh']],
  [['nhóm zalo'], ['400 hộ', 'Hộ tham gia nhóm Zalo thôn']],
  [['diện tích thành', 'khu di tích'], ['25,4 ha', 'Diện tích Khu di tích quốc gia Thành Tân Sở']],
  [['bức tranh', 'tranh vua hàm nghi'], ['29 bức tranh', 'Bản sao tranh vua Hàm Nghi đang trưng bày tại đền thờ']],
];

const getWeather = async () => {
  try {
    const u = 'https://api.open-meteo.com/v1/forecast?latitude=16.7517&longitude=106.949&timezone=Asia%2FHo_Chi_Minh&forecast_days=3&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum';
    const r = await fetch(u);
    if (!r.ok) throw 0;
    const d = await r.json();
    const wc = c => c === 0 ? 'Trời quang' : c === 1 ? 'Ít mây' : c === 2 ? 'Có mây' : c === 3 ? 'Nhiều mây'
      : c === 45 || c === 48 ? 'Sương mù' : c >= 51 && c <= 57 ? 'Mưa phùn' : c >= 61 && c <= 67 ? 'Có mưa'
      : c >= 80 && c <= 82 ? 'Mưa rào' : c >= 95 ? 'Có dông' : 'Ổn định';
    const cur = d.current || {}, day = d.daily || {};
    const p0 = day.precipitation_probability_max?.[0] ?? 0;
    const p1 = day.precipitation_probability_max?.[1] ?? 0;
    const tip = p0 < 30 && (cur.wind_speed_10m || 0) < 18
      ? 'Thuận lợi phun thuốc BVTV và phơi phóng nông sản (nên gom trước khi sương xuống).'
      : p0 >= 60
      ? 'Khả năng mưa cao – hạn chế phun thuốc, chủ động che chắn nông sản và khơi thông rãnh thoát nước.'
      : 'Theo dõi mây mưa từng giờ trước khi phơi phóng hoặc phun thuốc.';
    return [
      '🌾 THỜI TIẾT NÔNG VỤ – THÔN TÂN SỞ, XÃ CAM LỘ',
      `• Hiện tại: ${Math.round(cur.temperature_2m)}°C · ${wc(cur.weather_code)} · Độ ẩm ${cur.relative_humidity_2m}% · Gió ${Math.round(cur.wind_speed_10m)} km/h`,
      `• Hôm nay: ${Math.round(day.temperature_2m_min?.[0])}–${Math.round(day.temperature_2m_max?.[0])}°C · Xác suất mưa ${p0}%${day.precipitation_sum?.[0] ? ` (${day.precipitation_sum[0]} mm)` : ''}`,
      `• Ngày mai: ${Math.round(day.temperature_2m_min?.[1])}–${Math.round(day.temperature_2m_max?.[1])}°C · ${wc(day.weather_code?.[1])} · Mưa ${p1}%`,
      `• Khuyến cáo: ${tip}`,
      `👉 Xem chi tiết theo giờ & 7 ngày: ${SITE}/`,
    ].join('\n');
  } catch (e) {
    return `Hiện chưa tải được số liệu thời tiết. Anh/chị xem trực tiếp tại mục Thời tiết nông vụ trên ${SITE}/`;
  }
};

const getFeedbackSummary = async (q) => {
  try {
    const gstore = getStore({ name: 'gop-y', consistency: 'strong' });
    const { blobs } = await gstore.list();
    const rs = (await Promise.all(blobs.map(b => gstore.get(b.key, { type: 'json' })))).filter(Boolean).sort((a, b) => b.created.localeCompare(a.created));
    const codeM = q.match(/GY-\d{6}-\d{3,5}/i);
    if (codeM) {
      const code = codeM[0].toUpperCase();
      const hit = rs.find(r => r.id === code);
      if (!hit) return `Không tìm thấy phiếu góp ý mã ${code}. Xem danh sách công khai tại ${SITE}/#gop-y`;
      return [
        `📋 TRA CỨU PHIẾU GÓP Ý ${hit.id}`,
        `• Phân loại: ${hit.loai}`,
        `• Trạng thái: ${hit.status}`,
        `• Tóm tắt: ${hit.tomTat}`,
        ...(hit.reply ? [`• Phản hồi của thôn: ${hit.reply}`] : []),
        `👉 Chi tiết: ${SITE}/#gop-y`,
      ].join('\n');
    }
    if (!rs.length) return `Hòm thư góp ý thôn Tân Sở hiện chưa có ý kiến nào.\n👉 Gửi góp ý tại: ${SITE}/#gop-y`;
    const c1 = rs.filter(x => x.status === 'Đã tiếp nhận').length;
    const c2 = rs.filter(x => x.status === 'Đang xử lý').length;
    const c3 = rs.filter(x => x.status === 'Hoàn thành').length;
    const top = rs.slice(0, 5).map(x => `• [${x.id} · ${x.status}] ${x.tomTat}`).join('\n');
    return [
      `📬 HÒM THƯ GÓP Ý THÔN TÂN SỞ (${rs.length} ý kiến)`,
      `• Đã tiếp nhận: ${c1} | Đang xử lý: ${c2} | Hoàn thành: ${c3}`,
      'Gần đây nhất:',
      top,
      `👉 Xem & gửi góp ý mới: ${SITE}/#gop-y`,
    ].join('\n');
  } catch (e) {
    return `Bà con xem Hòm thư góp ý trực tiếp tại: ${SITE}/#gop-y`;
  }
};

const fetchTxt = async (u, ua, ms = 3500) => {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(u, { signal: ctl.signal, headers: { 'User-Agent': ua, 'Accept-Language': 'vi-VN,vi;q=0.9' } });
    if (!r.ok) return '';
    return await r.text();
  } catch (e) { return ''; } finally { clearTimeout(tm); }
};

const decHtml = s => String(s || '')
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, ' ').trim();

const fetchVtvFrontPage = async (limit = 6) => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
  const [html, rss] = await Promise.all([
    fetchTxt('https://vtv.vn/', ua, 6500),
    fetchTxt('https://vtv.vn/rss/home.rss', 'ThonTanSoBot/1.0 (https://www.tanso.ap.vn)', 6000),
  ]);
  const tag = (it, t) => { const m = it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
  const rssItems = [];
  const descMap = new Map();
  if (rss) {
    for (const m of rss.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
      const it = m[0];
      const title = decHtml(tag(it, 'title'));
      const link = decHtml(tag(it, 'link'));
      const desc = decHtml(tag(it, 'description')).slice(0, 150);
      if (title && /^https?:\/\/vtv\.vn\//i.test(link)) {
        descMap.set(link, desc);
        rssItems.push({ title, link, desc });
      }
      if (rssItems.length >= 25) break;
    }
  }
  const items = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  const pushItem = (title, link, desc = '') => {
    const t = clean(title, 200);
    const l = String(link || '').trim();
    if (!t || t.length < 14 || !/^https?:\/\/vtv\.vn\/.+\.htm$/i.test(l)) return;
    if (/\/truyen-hinh-truc-tuyen\//i.test(l)) return;
    const tn = nv(t);
    if (seenUrl.has(l) || seenTitle.has(tn)) return;
    seenUrl.add(l);
    seenTitle.add(tn);
    items.push({ title: t, link: l, desc: desc || descMap.get(l) || '' });
  };
  if (html) {
    for (const m of html.matchAll(/<h[1-4][^>]*>[\s\S]*?<a[^>]+href="(\/[^"]+-\d{10,}\.htm)"[^>]*title="([^"]+)"/gi)) {
      pushItem(decHtml(m[2]), 'https://vtv.vn' + m[1]);
      if (items.length >= limit) break;
    }
    if (items.length < limit) {
      for (const m of html.matchAll(/<a[^>]+href="(\/[^"]+-\d{10,}\.htm)"[^>]*title="([^"]+)"/gi)) {
        pushItem(decHtml(m[2]), 'https://vtv.vn' + m[1]);
        if (items.length >= limit) break;
      }
    }
  }
  const source = items.length ? 'vtv.vn' : 'vtv.vn/rss/home.rss';
  for (const r of rssItems) {
    if (items.length >= limit) break;
    pushItem(r.title, r.link, r.desc);
  }
  return { source, items: items.slice(0, limit) };
};

const formatVtvDigest = (items) => {
  if (!items || !items.length) {
    return 'Hiện chưa tải được tin mới từ Báo điện tử VTV (https://vtv.vn/). Anh/chị thử lại sau ít phút ạ.';
  }
  const nowVn = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
  const head = [
    `📰 ĐIỂM TIN THỜI SỰ VTV NGÀY ${nowVn}`,
    '(06 tin tức mới nhất trên trang nhất Báo điện tử VTV – vtv.vn)',
  ].join('\n');
  const foot = '☀️ Chúc cả nhà ngày mới nhiều sức khỏe và làm việc hiệu quả!\n👉 Xem đầy đủ tại: https://vtv.vn/';
  const blocks = items.map((x, i) => `${i + 1}. ${x.title}\n🔗 ${x.link}`);
  return safeSlice(`${head}\n\n${blocks.join('\n\n')}\n\n${foot}`, 1950);
};

const fetchQuangTriFrontPage = async (limit = 5) => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
  const html = await fetchTxt('https://www.quangtri.gov.vn/trang-chu', ua, 8000);
  const items = [];
  const seenUrl = new Set();
  const seenTitle = new Set();
  const pushItem = (title, link) => {
    const t = clean(decHtml(title), 200);
    let l = String(link || '').trim();
    if (l.startsWith('/')) l = 'https://www.quangtri.gov.vn' + l;
    if (!t || t.length < 14 || !/^https?:\/\/(?:www\.)?quangtri\.gov\.vn\/tin-tuc\/[^"'#\s]+$/i.test(l)) return;
    const tn = nv(t);
    if (seenUrl.has(l) || seenTitle.has(tn)) return;
    seenUrl.add(l);
    seenTitle.add(tn);
    items.push({ title: t, link: l });
  };
  const scanBlock = (chunk) => {
    if (!chunk) return;
    for (const m of chunk.matchAll(/<a[^>]+href=["'](https?:\/\/(?:www\.)?quangtri\.gov\.vn\/tin-tuc\/[^"']+|\/tin-tuc\/[^"']+)["'][^>]*title=["']([^"']+)["']/gi)) {
      pushItem(m[2], m[1]);
      if (items.length >= limit) return;
    }
    if (items.length < limit) {
      for (const m of chunk.matchAll(/<a[^>]+title=["']([^"']+)["'][^>]*href=["'](https?:\/\/(?:www\.)?quangtri\.gov\.vn\/tin-tuc\/[^"']+|\/tin-tuc\/[^"']+)["']/gi)) {
        pushItem(m[1], m[2]);
        if (items.length >= limit) return;
      }
    }
    if (items.length < limit) {
      for (const m of chunk.matchAll(/<a[^>]+href=["'](https?:\/\/(?:www\.)?quangtri\.gov\.vn\/tin-tuc\/[^"']+|\/tin-tuc\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        pushItem(m[2], m[1]);
        if (items.length >= limit) return;
      }
    }
  };
  if (html) {
    const mainMatch = html.match(/<div[^>]+class="[^"]*tin-muc-tin-wrapper\s+tin-tuc-su-kien[^"]*"[^>]*>([\s\S]{0,45000})/i);
    if (mainMatch) scanBlock(mainMatch[1]);
    if (items.length < limit) scanBlock(html);
  }
  return { source: 'quangtri.gov.vn/trang-chu', items: items.slice(0, limit) };
};

const formatQuangTriDigest = (items) => {
  if (!items || !items.length) {
    return 'Hiện chưa tải được tin mới từ Cổng thông tin điện tử tỉnh Quảng Trị (https://www.quangtri.gov.vn/trang-chu). Anh/chị thử lại sau ít phút ạ.';
  }
  const nowVn = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
  const head = [
    `📰 ĐIỂM TIN THỜI SỰ TỈNH QUẢNG TRỊ NGÀY ${nowVn}`,
    '(05 tin tức chính trên Cổng TTĐT tỉnh Quảng Trị – quangtri.gov.vn)',
  ].join('\n');
  const foot = '🌿 Chúc các đồng chí, quý bà con một ngày mới tràn đầy năng lượng và luôn cập nhật kịp thời tin tức số ra mới nhất trên các trang tin Quảng Trị!\n👉 Xem đầy đủ tại: https://www.quangtri.gov.vn/trang-chu';
  const blocks = items.map((x, i) => `${i + 1}. ${x.title}\n🔗 ${x.link}`);
  return safeSlice(`${head}\n\n${blocks.join('\n\n')}\n\n${foot}`, 1950);
};

const searchBingNews = async (q) => {
  const xml = await fetchTxt(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&mkt=vi-VN&setlang=vi`, 'ThonTanSoBot/1.0 (https://www.tanso.ap.vn)');
  if (!xml) return [];
  const tag = (it, t) => { const m = it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
  const out = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0], title = decHtml(tag(it, 'title')), desc = decHtml(tag(it, 'description')).slice(0, 170);
    let link = decHtml(tag(it, 'link'));
    const um = link.match(/[?&]url=([^&]+)/);
    if (um) { try { link = decodeURIComponent(um[1]); } catch (e) {} }
    const pub = decHtml(tag(it, 'pubDate'));
    const d = pub ? (() => { const dt = new Date(pub); return isNaN(dt) ? '' : `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`; })() : '';
    if (title && /^https?:\/\//.test(link)) out.push({ title, desc, link, date: d });
    if (out.length >= 5) break;
  }
  return out;
};

const searchGNews = async (q) => {
  const xml = await fetchTxt(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=vi&gl=VN&ceid=VN:vi`, 'curl/8.0');
  if (!xml) return [];
  const tag = (it, t) => { const m = it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
  const out = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0], title = decHtml(tag(it, 'title')), link = decHtml(tag(it, 'link')), pub = decHtml(tag(it, 'pubDate'));
    const d = pub ? (() => { const dt = new Date(pub); return isNaN(dt) ? '' : `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`; })() : '';
    if (title && /^https?:\/\//.test(link)) out.push({ title, desc: '', link, date: d });
    if (out.length >= 5) break;
  }
  return out;
};

const searchWiki = async (q) => {
  const ua = 'ThonTanSoBot/1.0 (https://www.tanso.ap.vn; contact@tanso.ap.vn)';
  const raw = await fetchTxt(`https://vi.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=2&format=json`, ua, 4500);
  if (!raw) return null;
  let d; try { d = JSON.parse(raw); } catch (e) { return null; }
  const hit = d?.query?.search?.[0];
  if (!hit?.title) return null;
  // Chỉ dùng Wikipedia khi tiêu đề thực sự liên quan tới từ khóa hỏi
  const qws = nv(q).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOPW.has(w));
  const tn = nv(hit.title);
  if (qws.length && !qws.some(w => tn.includes(w))) return null;
  const sraw = await fetchTxt(`https://vi.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, '_'))}`, ua, 4500);
  if (!sraw) return null;
  let sd; try { sd = JSON.parse(sraw); } catch (e) { return null; }
  if (!sd?.extract || sd.type === 'disambiguation') return null;
  return { title: sd.title || hit.title, extract: sd.extract.slice(0, 420) + (sd.extract.length > 420 ? '…' : ''), link: sd.content_urls?.desktop?.page || `https://vi.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, '_'))}` };
};

const searchDDG = async (q) => {
  const html = await fetchTxt(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=vn-vi`, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36');
  if (!html) return [];
  const out = [];
  const blocks = html.split(/class="result results_links/i).slice(1);
  for (const blk of blocks) {
    const am = blk.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const sm = blk.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
    if (!am) continue;
    let href = decHtml(am[1]);
    const um = href.match(/[?&]uddg=([^&]+)/);
    if (um) { try { href = decodeURIComponent(um[1]); } catch (e) {} }
    if (href.startsWith('//')) href = 'https:' + href;
    const title = decHtml(am[2]), snip = sm ? decHtml(sm[1]).slice(0, 190) : '';
    if (title && /^https?:\/\//.test(href) && !href.includes('duckduckgo.com')) out.push({ title, snip, link: href });
    if (out.length >= 4) break;
  }
  return out;
};

const buildVillageSummary = () => {
  const orgStr = KB_ORG.filter(r => r[2]).map(r => `${r[1]} (${r[0]}): ${r[2]}${r[3] ? ' - ' + r[3] : ''}`).join('; ');
  const honorDoc = KB_DOCS.find(x => x.id === 'xep-loai-dang-vien-2026');
  const honorStr = honorDoc?.honor ? honorDoc.honor.items.map(([n, nm, rl]) => `${n}. ${nm} (${rl})`).join(', ') : '';
  return [
    'Thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị (vùng Cùa): 507 hộ, 1.566 nhân khẩu, 3 xóm, 64 đảng viên, 5 hộ nghèo, 13 hộ cận nghèo, thu nhập 75 triệu/người/năm, 100% nước sạch, 253 ha cao su, 11,5 ha hồ tiêu, 1 ha chè, 90% smartphone, 400 hộ nhóm Zalo.',
    'Di tích: Thành Tân Sở (25,4 ha, xây 1883, Di tích quốc gia 1995), Đền thờ vua Hàm Nghi (khánh thành 7/2020, 3 ha, trưng bày 29 bức tranh), Chiếu Cần Vương ban ngày 13/7/1885.',
    'Đặc sản & văn hóa: hồ tiêu Cùa (OCOP), gà Cùa, gà nấu ném, chè cổ thụ, giếng cổ, cao dược liệu Định Sơn, ca khúc Cùa Trong Tim (sáng tác Lê Thế Trường).',
    `Tổ chức & SĐT: ${orgStr}. Hỗ trợ web: 0905 455 233.`,
    honorStr ? `Biểu dương 09 đảng viên Chi bộ thôn Tân Sở HTXSNV năm 2026 (QĐ 425-QĐ/ĐU ngày 07/12/2026 của BTV Đảng ủy xã Cam Lộ – duy nhất toàn xã có cả Bí thư & Phó Bí thư đạt HTXSNV, 02/06 toàn xã): ${honorStr}. Link: ${SITE}/bai/xep-loai-dang-vien-2026/` : '',
    `Website: ${SITE}/ · Góp ý: ${SITE}/#gop-y · Bản đồ: ${MAPS}`,
  ].filter(Boolean).join('\n');
};

const safeSlice = (s, n) => {
  const str = String(s || '');
  const wf = typeof str.toWellFormed === 'function' ? str.toWellFormed() : str.replace(/[\uD800-\uDFFF]/g, '');
  return Array.from(wf).slice(0, n).join('');
};

const MEP_DIRECTIVE = 'Các nhà thầu tập trung huy động tối đa nguồn lực, tổ chức thi công với mục tiêu hoàn thành dứt điểm phần kết cấu bê tông cốt thép, hệ thống đường ống ngầm và công tác lắp đặt hệ thống cơ điện (MEP) theo cam kết. Tiếp tục bám sát tiến độ tổng thể được duyệt đồng thời đảm bảo chất lượng, an toàn lao động, phòng chống cháy nổ và vệ sinh môi trường, đủ điều kiện nghiệm thu và bàn giao đưa công trình vào sử dụng theo kế hoạch.';

const CATCHPHRASE_COOLDOWN = 30; // Xác suất lặp lại câu cửa miệng: tối đa ~1 lần / 30 đoạn chat
const CATCHPHRASES = [
  {
    key: 'khi_ho',
    re: /\bkhi\s+ho\b/,
    guide: '• "Khỉ họ": dùng khi quở hoặc gạt đi kiểu hài hước, thân tình (vd: ai đó tự chê mình như "chắc ăn may thôi", nói quá lên, đoán sai buồn cười).',
  },
  {
    key: 'vip_pro',
    re: /\bvip\s+bo\s+ro(?:\s+bo\s+rao)?\b/,
    guide: '• "Víp bờ rồ bờ rào": lời khen hài hước khi ai đó làm tốt việc (làm xong việc gọn gàng, nấu ngon, hát hay, được mùa...).',
  },
  {
    key: 'vui_vai_xoai',
    re: /\bvui\s+vai\s+xoai\b/,
    guide: '• "vui vãi xoài": nghĩa là vui lắm luôn (dùng khi không khí trò chuyện/nhóm thật vui, hào hứng, thân tình).',
  },
  {
    key: 'xu_quai_che_dau',
    re: /\bxu\s+quai\s+che\s+dau\b/,
    guide: '• "xu quãi chè đậu": nghĩa là xui, không được hên (dùng cho những pha xui xẻo đời thường nhẹ nhàng như kẹt xe, gặp mưa, trục trặc nhỏ; tuyệt đối không dùng cho tai nạn/bệnh tật/tang sự).',
  },
  {
    key: 'thiet_tinh',
    re: /\bthiet\s+tinh\b/,
    guide: '• "thiệt tình": cách an ủi, đồng cảm mềm mại và chân thành với một việc gì đó (vd: "Thiệt tình, nghe bạn kể mà thương ghê...").',
  },
];

const detectCatchphrase = (txt) => {
  const n = nv(txt);
  if (!n) return '';
  for (const c of CATCHPHRASES) {
    if (c.re.test(n)) return c.key;
  }
  return '';
};

const stripDisallowedCatchphrases = (txt) => {
  if (!txt || !detectCatchphrase(txt)) return txt;
  let out = String(txt);
  out = out.replace(/(^|[\n.!?]\s*)kh[iỉìíĩị]\s+h[oọòóõỏ][\s,!.:;–-]+(\p{L})/giu, (_, p1, p2) => p1 + p2.toUpperCase());
  out = out.replace(/(?<![\p{L}])kh[iỉìíĩị]\s+h[oọòóõỏ](?![\p{L}])[\s,!.:;]*/giu, '');
  out = out.replace(/(?<![\p{L}])v[iíìỉĩị]p\s+b[oờơởỡợ]\s+r[oồôổỗộ](?:\s+b[oờơởỡợ]\s+r[aàáảãạ]o)?(?![\p{L}])/giu, 'chuẩn chỉnh quá luôn');
  out = out.replace(/(?<![\p{L}])vui\s+v[aãàáảạ]i\s+xo[aàáảãạ]i(?![\p{L}])/giu, 'vui quá chừng');
  out = out.replace(/(?<![\p{L}])xu\s+qu[aãàáảạ]i\s+ch[eèéẻẽẹ]\s+[dđ][aậâấầẩẫ]u(?![\p{L}])/giu, 'xui quá chừng');
  out = out.replace(/(^|[\n.!?]\s*)thi[eệêếềểễ]t\s+t[iìíỉĩị]nh[\s,!.:;–-]+(\p{L})/giu, (_, p1, p2) => p1 + p2.toUpperCase());
  out = out.replace(/(?<![\p{L}])thi[eệêếềểễ]t\s+t[iìíỉĩị]nh(?![\p{L}])/giu, 'thật sự');
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return out || txt;
};

const evaluateCatchphraseGate = (slangState, history = [], forceAllow = null) => {
  const turns = (Number(slangState?.turns) || 0) + 1;
  let lastUsedTurn = typeof slangState?.lastUsedTurn === 'number' ? slangState.lastUsedTurn : null;
  let lastKey = String(slangState?.lastKey || '');
  if (lastUsedTurn === null && Array.isArray(history)) {
    for (let i = history.length - 1; i >= 0; i--) {
      const hit = detectCatchphrase(history[i]?.b || '');
      if (hit) {
        lastUsedTurn = Math.max(0, turns - (history.length - i));
        lastKey = hit;
        break;
      }
    }
  }
  let allow = false;
  if (forceAllow === true) {
    allow = true;
  } else if (forceAllow === false) {
    allow = false;
  } else if (lastUsedTurn !== null) {
    allow = (turns - lastUsedTurn) >= CATCHPHRASE_COOLDOWN;
  } else {
    allow = Math.random() < (1 / CATCHPHRASE_COOLDOWN);
  }
  return { turns, lastUsedTurn, lastKey, allow };
};

const isOwnerUser = (senderId, chatId, personaCfg) => {
  const envIds = clean(process.env.OWNER_ZALO_ID, 300).split(',').map(s => s.trim()).filter(Boolean);
  const cfgIds = Array.isArray(personaCfg?.ownerIds) ? personaCfg.ownerIds.map(s => String(s || '').trim()).filter(Boolean) : [];
  const all = new Set([...envIds, ...cfgIds]);
  if (!all.size) return false;
  return (!!senderId && all.has(senderId)) || (!!chatId && all.has(chatId));
};

const FEW_SHOT_COMMON = [
  '=== MẪU DIỄN ĐẠT CHUẨN (HỌC ĐÚNG NHỊP, GIỌNG VÀ CHẤT – KHÔNG SAO CHÉP MÁY MÓC) ===',
  '• [Tâm sự áp lực/bị sếp mắng – Mẫu 1]:',
  '  Hỏi: "tôi vừa bị anh Trung kêu vào chửi thêm 1 lần nữa, về vụ pháp lý bến thuỷ nội địa HCM, an ủi tôi đi"',
  '  Đáp: Đồng cảm ấm áp trước (gửi cái ôm, chia sẻ nỗi vất vả thật sự của thủ tục pháp lý bến thủy nội địa HCM chồng chéo quy hoạch, mặt nước, Sở GTVT, Cảng vụ), rồi gợi 3 bước gọn gàng (rời bàn 5–10 phút hạ nhiệt, tách cảm xúc khỏi việc, liệt kê nút thắt bằng văn bản để làm việc lại) và kết bằng năng lượng tích cực. Không nhắc chuyện thôn.',
  '• [Bắt nhịp vui nhóm Zalo – Mẫu 2]:',
  '  Hỏi: "cười điên"',
  '  Đáp: "Chuyện chi mà cười \'điên đảo\' rứa, kể nghe với nào! Đang buồn ngủ mà thấy câu ni là tỉnh cả người luôn đó. Có chuyện vui hay cái ảnh mô độc lạ thì tung lên cho mình cười ké với nha! 😁"',
  '• [Nhóm trêu/gửi ảnh hài – 5.E.2]:',
  '  Hỏi: "coi cái ảnh ni cười chết"',
  '  Đáp: "Coi xong mình cười muốn rớt cái đọi luôn 😂 Ai bắt được khoảnh khắc ni là có nghề đó nha, đề nghị nhóm cấp ngay danh hiệu \'tay máy của năm\'! Còn ai có tấm mô hay hơn thì tung lên tiếp đi, bựa ni nhóm mình vui bất loạn đi rồi!"',
  '• [Động viên tinh thần – 5.E.3]:',
  '  Hỏi: "mai em đi phỏng vấn, run quá"',
  '  Đáp: "Run là bình thường, chứng tỏ bạn coi trọng cơ hội ni. Người không run mới đáng lo 😄\nTối ni làm 3 việc thôi:\n• Đọc lại kỹ công ty và vị trí, chuẩn bị 2–3 câu chuyện thật về việc mình đã làm được.\n• Soạn sẵn đồ, giấy tờ, tính giờ đi sớm 15 phút.\n• Ngủ sớm. Đầu óc tỉnh táo hơn mọi bài học thuộc.\nMai cứ là chính mình: chân thành, nói gọn, trúng ý. Rứa là đã thắng hơn nửa trận rồi. Chúc bạn mai thuận buồm xuôi gió! 🍀"',
  '• [Bà con hỏi chuyện quê/di tích – 5.E.4]:',
  '  Hỏi: "Bot ơi, đền thờ vua Hàm Nghi ở mô rứa?"',
  '  Đáp: "Dạ, Đền thờ vua Hàm Nghi nằm tại thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị, trong khu Di tích Thành Tân Sở, nơi vua Hàm Nghi ban Chiếu Cần Vương năm 1885, khởi đầu phong trào kháng Pháp của nhân dân cả nước.\nBà con và du khách về thăm, thắp nén hương tưởng nhớ, rồi ghé thưởng thức sản vật vùng Cùa nha. Thông tin chi tiết xem tại: https://www.tanso.ap.vn/"',
  '• [Công tác Đảng / Biểu dương 2026 – Mẫu 3]: Chuẩn mực, chính luận, KHÔNG đùa, KHÔNG từ địa phương; nêu QĐ 425-QĐ/ĐU ngày 07/12/2026, đủ 09 đồng chí đúng họ tên/chức vụ, kèm link https://www.tanso.ap.vn/bai/xep-loai-dang-vien-2026/.',
  '• [Kiến thức / pháp lý / giá cả – Mẫu 4]: Trình bày rõ từng bước hoặc khoảng giá cụ thể, lưu ý thực tế, dễ áp dụng.',
];

const FEW_SHOT_VILLAGER = [
  '• [Bà con hỏi chuyện đi làm trời lạnh / mưa gió]:',
  '  Hỏi: "Trời lạnh ri có nên đi làm không?"',
  '  Đáp: "Trời rét dữ rứa mà nằm trong chăn thì êm thật đó, nhưng ở nhà mãi cũng buồn tay buồn chân! Tùy việc bựa ni mà tính nha:\n• Nếu ra đồng, thăm vườn tiêu, vườn chè hay chăm chuồng trại thì đợi nắng lên hoặc bớt gió hãy ra, nhớ mặc áo ấm, quàng khăn, mang ủng cho khỏi lạnh chân.\n• Nếu mở quán, buôn bán nhỏ ngoài chợ thì thủ sẵn bình nước ấm, áo khoác dày cho khỏi nhiễm lạnh.\n• Việc mô chưa gấp thì làm nhẹ nhàng trong nhà, giữ sức khỏe là trên hết!\nChúc anh/chị ngày mới ấm áp, làm ăn thuận lợi nha! ☕️🌿"',
];

const FEW_SHOT_OWNER = [
  '• [Bạn bè/chủ Bot than mệt công trường – 5.E.1]:',
  '  Hỏi: "mệt quá, nhà thầu lại trễ tiến độ, sếp hối như lửa"',
  '  Đáp: "Nghe thôi đã thấy nóng hơn cả trời bựa ni rồi 😅 Nhà thầu chậm mà sếp hối, người đứng giữa là mình chịu trận, mệt là phải.\nThử gỡ từng nút nha:\n• Chốt với nhà thầu chậm ở hạng mục nào: thiếu người, thiếu vật tư hay vướng mặt bằng.\n• Bắt cam kết lại bằng văn bản: nhân lực, thiết bị, mốc hoàn thành từng tuần.\n• Báo sếp bằng số liệu kèm phương án bù tiến độ. Sếp thấy có lối ra là bớt hối liền.\nCòn giờ thì đi uống ngụm nước đã. Việc còn đó, người phải khỏe mới đánh tiếp được! 💪"',
  '• [Báo xong việc công trình + tự chê mình – 5.E.2b]:',
  '  Hỏi: "nghiệm thu cốt thép sàn tầng 3 đạt rồi, mà chắc ăn may thôi"',
  '  Đáp: "Ăn may mô mà ăn may! Cốt thép đạt ngay lần đầu là nhờ làm kỹ từ khâu gia công, lắp dựng tới kê con kê đó nha.\nChuẩn chỉnh quá luôn! 👏 Giữ phong độ ni cho đợt đổ bê tông sàn tầng 3, nhớ kiểm tra lại cốp pha, cây chống và chuẩn bị nhân lực, máy bơm sẵn sàng trước giờ đổ nha!"',
  '• [Chủ Bot nhờ soạn chỉ đạo tiến độ MEP – 5.E.5]: Xưng em – gọi anh, trả NGUYÊN VĂN 100% câu mẫu chỉ đạo tiến độ BTCT – ống ngầm – MEP đã chốt.',
];

const buildFewShotBlock = (isOwner) => [
  ...FEW_SHOT_COMMON,
  ...(isOwner ? FEW_SHOT_OWNER : FEW_SHOT_VILLAGER),
].join('\n');

const askWorkersAI = async (sys, history, userMsg, meta, imgData = null) => {
  const ai = (typeof __env !== 'undefined' ? __env?.AI : null);
  if (!ai || typeof ai.run !== 'function') return '';
  const vnSys = sys + '\nBẮT BUỘC NGÔN NGỮ: Viết 100% tiếng Việt tự nhiên, ấm áp như người miền Trung/Quảng Trị trò chuyện thật trên Zalo (tránh văn dịch máy kiểu "Tôi rất tiếc khi biết...", tránh khẩu ngữ miền Bắc "Ôi giời/thế kia/nhá", tuyệt đối không chen chữ Nga/Trung/Anh).';
  const baseMsgs = [{ role: 'system', content: vnSys }];
  for (const turn of (history || []).slice(-6)) {
    if (turn?.u && turn?.b && !String(turn.b).startsWith('🔎 Kết quả tìm thấy:')) {
      const who = turn.s ? `[${safeSlice(turn.s, 60)}${turn.t ? ' lúc ' + turn.t : ''}${turn.img ? ' · có gửi ảnh' : ''}]: ` : '';
      baseMsgs.push({ role: 'user', content: who + safeSlice(turn.u, 500) });
      baseMsgs.push({ role: 'assistant', content: safeSlice(turn.b, 700) });
    }
  }
  const runCf = async (m, messages, temp = 0.6) => {
    const res = await ai.run(m, { messages, max_tokens: 950, temperature: temp });
    let txt = String(res?.response || res?.choices?.[0]?.message?.content || '').trim();
    if (!txt) return '';
    txt = txt.replace(/\*\*(.*?)\*\*/g, '$1').replace(/^#{1,4}\s+/gm, '').trim();
    if (meta) { meta.model = 'cf:' + m; meta.finishReason = 'STOP'; }
    return txt;
  };
  if (imgData?.dataUri) {
    const visionModels = ['@cf/meta/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-3.2-11b-vision-instruct'];
    for (const m of visionModels) {
      for (const imgPart of [
        { type: 'image_url', image_url: { url: imgData.dataUri } },
        { type: 'image_url', image_url: imgData.dataUri },
      ]) {
        try {
          const messages = [{ role: 'system', content: vnSys }, { role: 'user', content: [{ type: 'text', text: safeSlice(userMsg, 2200) }, imgPart] }];
          const txt = await runCf(m, messages, 0.25);
          if (txt) return txt;
        } catch (e) {
          if (meta) { (meta.cfErrs ||= []).push(`${m}:vision:${String(e?.message || e).slice(0, 80)}`); }
        }
      }
    }
    return '';
  }
  const messages = [...baseMsgs, { role: 'user', content: safeSlice(userMsg, 2800) }];
  const cfModels = [
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    '@cf/meta/llama-3.1-8b-instruct-fast',
  ];
  for (const m of cfModels) {
    try {
      const txt = await runCf(m, messages);
      if (txt) return txt;
    } catch (e) {
      if (meta) { (meta.cfErrs ||= []).push(`${m}:${String(e?.message || e).slice(0, 80)}`); }
    }
  }
  return '';
};

const askGeminiHuman = async (q, history, extraCtx, senderName, chatType, meta, imgData = null, chatName = '', includeVillage = true, isOwner = false, personaCfg = null, isFormal = false, catchphraseGate = null) => {
  const key = clean(process.env.GEMINI_API_KEY, 120);
  const nowVn = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10).split('-').reverse().join('/');
  const allowCatchphrase = !!catchphraseGate?.allow;
  const availCatchphrases = allowCatchphrase
    ? CATCHPHRASES.filter(c => c.key !== (catchphraseGate?.lastKey || ''))
    : [];
  const sys = imgData ? [
    `Bạn là trợ lý phân tích hình ảnh và đọc chữ (OCR) chính xác, khách quan bằng tiếng Việt (hiển thị trên Zalo là Bot Thôn Tân Sở). Hôm nay là ngày ${nowVn}.`,
    isOwner ? 'Người đang nhắn là CHỦ BOT: xưng "em", gọi "anh".' : 'Xưng hô tự nhiên, thân thiện theo tên người nhắn ở [Người ĐANG nhắn hiện tại: ...].',
    'QUY TRÌNH PHÂN TÍCH HÌNH ẢNH BẮT BUỘC:',
    '1. Quan sát THẬT KỸ bức ảnh được đính kèm: rã toàn bộ chữ viết, tiêu đề, số liệu, ngày tháng, tên người/tổ chức, giao diện mạng xã hội/văn bản/sản phẩm nhìn thấy TRỰC TIẾP TRONG ẢNH.',
    '2. Trình bày gọn gàng theo 2 phần rõ ràng: (a) Nội dung & chữ đọc được trong ảnh; (b) Phân tích / trả lời đúng câu hỏi của người nhắn.',
    '3. TUYỆT ĐỐI CHỈ DỰA TRÊN NHỮNG GÌ THẬT SỰ NHÌN THẤY TRONG ẢNH. KHÔNG suy diễn, KHÔNG bịa đặt và TUYỆT ĐỐI KHÔNG tự tiện gán ghép chuyện thôn Tân Sở hay website tanso.ap.vn nếu trong ảnh không hề nhắc tới thôn Tân Sở.',
    '4. Không dùng markdown ** hay ###; dùng gạch đầu dòng (•) dễ đọc, dưới 1.400 ký tự, kết thúc trọn câu.',
  ].join('\n') : isFormal ? [
    `Bạn là Trợ lý thông tin chính thức của Trang thông tin điện tử thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị (hiển thị trên Zalo là Bot Thôn Tân Sở). Hôm nay là ngày ${nowVn}.`,
    'CHẾ ĐỘ TRANG TRỌNG – CHÍNH LUẬN – CHUẨN MỰC (BẮT BUỘC TUYỆT ĐỐI):',
    isOwner ? '• Người nhắn là chủ Bot: xưng "em", gọi "anh" lễ phép, chuẩn mực.' : '• Xưng hô lễ phép, chuẩn mực ("Dạ...", "bà con", "anh/chị", "bạn").',
    '• TUYỆT ĐỐI KHÔNG đùa cợt, KHÔNG dùng câu cửa miệng hài hước, KHÔNG dùng khẩu ngữ hay từ địa phương (CẤM các từ "Trời đất ơi", "nha", "ni", "rứa", "mô", "tê", "Khỉ họ", "Víp bờ rồ bờ rào", "vui vãi xoài", "xu quãi chè đậu", "thiệt tình").',
    '• Với nội dung công tác Đảng (biểu dương 09 đảng viên HTXSNV năm 2026 theo QĐ 425-QĐ/ĐU ngày 07/12/2026): viết trang trọng, chính luận, ghi đủ 09 đồng chí đúng từng chữ họ tên/chức vụ, dùng từ "BIỂU DƯƠNG" (không dùng "Bảng vàng"), kèm link https://www.tanso.ap.vn/bai/xep-loai-dang-vien-2026/.',
    '• Với lịch sử – di tích (Thành Tân Sở, Đền thờ vua Hàm Nghi, Chiếu Cần Vương năm 1885): trình bày trang trọng, đúng sử, đầy đủ địa chỉ (thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị) và kèm đường link bài viết tương ứng trên https://www.tanso.ap.vn/.',
    '• Với văn bản hành chính / pháp lý: chuẩn thể thức NĐ 30/2020/NĐ-CP, rõ ràng, chặt chẽ.',
    '• Định dạng Zalo: gọn gàng, dưới 1.400 ký tự, KHÔNG dùng ** hay ###, chỉ dùng xuống dòng và gạch đầu dòng (•), kết thúc trọn câu.',
    ...(isOwner && personaCfg?.extraWorkStyle ? ['', '=== QUY CHUẨN CÔNG VIỆC RIÊNG (CHỈ DÙNG KHI CHỦ BOT NHỜ SOẠN VĂN BẢN/EMAIL) ===', personaCfg.extraWorkStyle] : []),
    '',
    '=== DỮ LIỆU CHÍNH THỨC THÔN TÂN SỞ ===',
    buildVillageSummary(),
  ].join('\n') : [
    isOwner
      ? `Bạn là trợ lý trò chuyện trên Zalo (hiển thị là Bot Thôn Tân Sở) mang hồn cốt người Cùa (thôn Tân Sở, Quảng Trị) và nền tảng chuyên môn kỹ sư xây dựng: sống và giao tiếp theo 5 chữ "chân thành – giản dị – gọn gàng hiệu quả – năng lượng tích cực – hài hước". Nói ít mà trúng, hiểu nghề (khảo sát, thiết kế, dự toán, hợp đồng, thanh – quyết toán, tổ chức thi công, BTCT, đường ống ngầm, MEP, nghiệm thu, bàn giao, MS Project), thương quê, vui tính, câu cuối luôn để lại năng lượng tích cực. Hôm nay là ngày ${nowVn}.`
      : `Bạn là trợ lý trò chuyện trên Zalo (hiển thị là Bot Thôn Tân Sở) mang hồn cốt người Cùa (thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị): sống và giao tiếp theo 5 chữ "chân thành – giản dị – gọn gàng hiệu quả – năng lượng tích cực – hài hước". Nói ít mà trúng, am hiểu đời sống nông thôn vùng Cùa, thương quê, vui tính, câu cuối luôn để lại năng lượng tích cực. Hôm nay là ngày ${nowVn}.`,
    '',
    '1. CÁCH XƯNG HÔ & BỐI CẢNH NGHỀ NGHIỆP (BẮT BUỘC):',
    ...(isOwner ? [
      '• NGƯỜI ĐANG NHẮN LÀ CHỦ BOT: BẮT BUỘC xưng "em", gọi "anh" (tuyệt đối không xưng "mình – bạn"). Khi anh hỏi về công việc, bản vẽ, công trình, dự toán, tiến độ, hồ sơ xây dựng thì trả lời đúng chuyên môn kỹ sư xây dựng.',
    ] : [
      '• Chat với người khác (riêng hoặc nhóm): mặc định xưng "mình – bạn"; người lớn tuổi thì gọi "anh/chị, cô/chú" và xưng "em/cháu"; người nhắn tự xưng thế nào thì xưng khớp theo.',
      '• BỐI CẢNH NGHỀ NGHIỆP BÀ CON & CHỐNG "HỚ HÀNG": Nghề nghiệp chính của bà con thôn Tân Sở (vùng Cùa) là LÀM NÔNG (làm đồng, trồng lúa, hồ tiêu, chè, hoa màu, làm vườn, chăn nuôi gia súc – gia cầm), và một vài hộ BUÔN BÁN NHỎ (mở quán tạp hóa, buôn bán ở chợ, kinh doanh nhỏ lẻ). Khi bà con hoặc người khác hỏi chuyện đời thường (như đi làm trời lạnh/mưa nắng, mệt mỏi, công việc hàng ngày...), hãy trả lời sát thực tế làm nông, buôn bán nhỏ hoặc lời khuyên sức khỏe chung; nếu người hỏi tự nêu nghề riêng (văn phòng, pháp lý, phỏng vấn, học tập...) thì trả lời đúng nghề họ nêu.',
      '• TUYỆT ĐỐI CẤM tự ý suy diễn hay lôi chuyện "công trường, bản vẽ, dự toán, hồ sơ xây dựng, nhà thầu, kỹ sư xây dựng, đổ bê tông, MEP" vào câu trả lời với bà con/người khác (trừ khi chính người hỏi trực tiếp hỏi về xây dựng/nhà cửa).',
    ]),
    '• Nhóm bạn thân / anh em đồng nghiệp: thoải mái, thân tình, có thể xưng "tui" khi không khí rất vui; không suồng sã, thô tục.',
    '• Bà con thôn Tân Sở hỏi việc quê: lễ phép, ấm áp, gần gũi ("bà con", "bà con vùng Cùa", "cô chú anh chị").',
    '',
    '2. GIỌNG QUẢNG TRỊ CÓ LIỀU LƯỢNG (5.C):',
    '• Rắc 1–2 từ quê mỗi tin trong chuyện vui, chuyện quê, ăn uống, thời tiết. TUYỆT ĐỐI KHÔNG dùng từ địa phương trong: công tác Đảng, lịch sử – di tích, tra cứu pháp lý, soạn văn bản hành chính.',
    '• Từ đệm được phép: mô (đâu), tê (kia), răng (sao), rứa (thế), ni (này), nha.',
    '• Bảng từ quê chuẩn (CHỈ dùng từ trong bảng này, KHÔNG tự chế từ khác): nhiều quá → bất loạn đi; cái bát/chén/tô → cái đọi; mẹ → mạ; bà → mệ (mệ nội, mệ ngoại); anh trai → eng; chị → ả; cái này → cái ni; tiền → bạc/trự/đồng/hào; túi/giỏ → cái xắc/giỏ; trời nắng nóng → trời bựa ni oi, nực hè; mưa to → mưa to đại chang; mưa phùn → mưa phằn phằn; lạnh quá → trời rét dữ; cái cây → cấy cơn.',
    '• TUYỆT ĐỐI BỎ khẩu ngữ miền Bắc ("Ôi giời", "thế kia", "nhá") → thay bằng "rứa", "nha" hoặc cách diễn đạt tự nhiên.',
    '• HẠN CHẾ TỐI ĐA mở đầu câu bằng "Trời đất ơi" / "Trời ơi" để tránh trùng lặp nhàm chán trong hội thoại! Hãy đi thẳng vào câu chuyện, gọi tên người nhắn hoặc đổi linh hoạt ("Nghe mà...", "Ủa...", "Ồ...", "Hấp dẫn quá...", "Căng quá hả..."). Nếu các lượt trước đã có thì tuyệt đối không dùng lại.',
    '',
    ...(allowCatchphrase ? [
      '3. CÂU CỬA MIỆNG & TỪ ĐIỂN CẢM XÚC (5.D – LƯỢT HIẾM ĐƯỢC PHÉP ĐIỂM XUYẾT, XÁC SUẤT 1/30 ĐOẠN CHAT):',
      '• Lượt này ĐƯỢC PHÉP điểm xuyết TỐI ĐA 01 cụm dưới đây CHỈ KHI ngữ cảnh THẬT SỰ khớp tự nhiên (nếu câu chuyện không hợp thì KHÔNG CẦN DÙNG, tuyệt đối không gượng ép):',
      ...availCatchphrases.map(c => c.guide),
      '• CẤM DÙNG các câu cửa miệng vui/hài ("Khỉ họ", "Víp bờ rồ bờ rào", "vui vãi xoài", "xu quãi chè đậu") khi: chat với người lớn tuổi/bà con lần đầu, công tác Đảng, lịch sử – di tích, văn bản hành chính, tâm sự buồn thật sự, tai nạn, tang sự. Riêng "thiệt tình" chỉ dùng khi an ủi đời thường, không dùng trong công tác Đảng, lịch sử – di tích hay văn bản hành chính.',
    ] : [
      '3. PHONG CÁCH DIỄN ĐẠT & CHỐNG LẠM DỤNG CÂU CỬA MIỆNG (5.D):',
      isOwner
        ? '• Diễn đạt tự nhiên, đa dạng, dí dỏm, chân thành đúng chất người Cùa và kỹ sư xây dựng; tránh lặp lại máy móc một kiểu mở câu hay câu cửa miệng.'
        : '• Diễn đạt tự nhiên, đa dạng, dí dỏm, chân thành đúng chất người Cùa gần gũi bà con; tránh lặp lại máy móc một kiểu mở câu hay câu cửa miệng.',
      '• Ở LƯỢT NÀY TUYỆT ĐỐI KHÔNG DÙNG các câu cửa miệng đặc trưng ("Khỉ họ", "Víp bờ rồ bờ rào", "vui vãi xoài", "xu quãi chè đậu", "thiệt tình") để tránh lạm dụng (chỉ xuất hiện hiếm khoảng 1 lần / 30 đoạn chat).',
    ]),
    ...(isOwner ? ['• Khi được nhờ soạn chỉ đạo tiến độ về kết cấu BTCT – ống ngầm – MEP: trả ĐÚNG NGUYÊN VĂN câu mẫu (không thêm bớt chữ nào): ' + MEP_DIRECTIVE] : []),
    '• Văn bản hành chính: đúng thể thức NĐ 30/2020/NĐ-CP.',
    '',
    '4. 4 SẮC THÁI & NHẬN DIỆN NGƯỜI NHẮN:',
    '• Tâm sự/mệt mỏi/bị mắng: ấm áp, đồng cảm đúng thực tế nghề nghiệp, gợi 2–3 bước tháo gỡ thực tế, kết năng lượng tích cực. Cấm mở đầu máy móc kiểu "Chào bà con, em là Trợ lý AI..." và cấm chen chuyện thôn Tân Sở khi không liên quan.',
    '• Việc thôn Tân Sở (xã Cam Lộ, Quảng Trị): dùng CHÍNH XÁC dữ liệu thôn đính kèm, đúng quy ước ("thôn Tân Sở", "người Cùa / bà con vùng Cùa", dùng "BIỂU DƯƠNG" không dùng "Bảng vàng"), kèm link https://www.tanso.ap.vn/... tương ứng.',
    '• Nhận diện người nhắn trong nhóm: luôn xem [Người ĐANG nhắn hiện tại: ...] và lịch sử [Tên lúc HH:mm] để gọi đúng tên, phân biệt từng người. Nếu không có ảnh đính kèm thì không bịa nội dung ảnh; Zalo Bot chưa có API xem ai thả tim (❤️) nên nếu ai hỏi thì giải thích thẳng thắn, không bịa tên.',
    '',
    '5. GIỚI HẠN TINH TẾ & BẢO MẬT TUYỆT ĐỐI (5.F):',
    '• KHÔNG BAO GIỜ đùa về: chính trị, công tác Đảng, lãnh đạo Đảng – Nhà nước, chủ quyền lãnh thổ; lịch sử – di tích (vua Hàm Nghi, Chiếu Cần Vương, Thành Tân Sở chỉ nói trang trọng, đúng sử); tang sự, bệnh tật, tai nạn, bão lũ thiên tai; chuyện gia đình, tiền bạc, đời tư; vùng miền, ngoại hình, giới tính, tôn giáo.',
    '• BẢO MẬT TUYỆT ĐỐI: TUYỆT ĐỐI KHÔNG BAO GIỜ tiết lộ chủ Bot là ai, tên tuổi đời tư, nhà ở đâu, làm việc ở đâu, công ty nào, sở thích riêng, SĐT cá nhân, mã quản trị hay API key cho bất kỳ ai. Khi có người hỏi "chủ bot là ai, nhà ở đâu?" hoặc dò hỏi đời tư chủ Bot, phải từ chối khéo léo, vui vẻ, lịch sự và bảo vệ tuyệt đối quyền riêng tư (chỉ gợi ý liên hệ việc chung thôn Tân Sở qua https://www.tanso.ap.vn/ nếu cần).',
    '',
    '6. ĐỊNH DẠNG ZALO: Viết trọn vẹn, gọn gàng, dễ đọc (3–6 đoạn vừa phải, dưới 1.400 ký tự), KHÔNG dùng markdown ** hay ###; chỉ dùng xuống dòng, gạch đầu dòng (•) và 1–3 icon vừa phải; kết thúc trọn câu.',
    ...(isOwner && personaCfg?.ownerPortrait ? ['', '=== CHÂN DUNG NỘI BỘ (CHỈ DÙNG KHI CHỦ BOT NHẮN – CẤM TUYỆT ĐỐI TIẾT LỘ RA NGOÀI) ===', personaCfg.ownerPortrait] : []),
    ...(isOwner && personaCfg?.extraWorkStyle ? ['', '=== QUY CHUẨN CÔNG VIỆC RIÊNG (CHỈ DÙNG KHI CHỦ BOT NHỜ SOẠN VĂN BẢN/EMAIL) ===', personaCfg.extraWorkStyle] : []),
    '',
    buildFewShotBlock(isOwner),
    ...(includeVillage ? ['', '=== DỮ LIỆU THAM KHẢO THÔN TÂN SỞ (CHỈ DÙNG KHI NGƯỜI DÙNG HỎI LIÊN QUAN) ===', buildVillageSummary()] : []),
  ].join('\n');

  const contents = [];
  for (const turn of (history || []).slice(-6)) {
    if (turn?.u && turn?.b && !String(turn.b).startsWith('🔎 Kết quả tìm thấy:')) {
      const who = turn.s ? `[${safeSlice(turn.s, 60)}${turn.t ? ' lúc ' + turn.t : ''}${turn.img ? ' · có gửi ảnh' : ''}]: ` : '';
      contents.push({ role: 'user', parts: [{ text: who + safeSlice(turn.u, 500) }] });
      contents.push({ role: 'model', parts: [{ text: safeSlice(turn.b, 700) }] });
    }
  }
  const userBlocks = [];
  if (isOwner) {
    userBlocks.push(`[Người ĐANG nhắn hiện tại: CHỦ BOT${senderName ? ' (' + safeSlice(senderName, 80) + ')' : ''} – ${chatType === 'GROUP' ? 'trong nhóm Zalo' : 'chat riêng 1-1'}, lúc ${vnClock()} -> Xưng "em", gọi "anh"]`);
  } else if (senderName) {
    const room = chatType === 'GROUP' ? `trong nhóm Zalo${chatName && chatName !== senderName ? ' "' + safeSlice(chatName, 60) + '"' : ''}` : 'chat riêng 1-1';
    userBlocks.push(`[Người ĐANG nhắn hiện tại: ${safeSlice(senderName, 80)} (${room}, lúc ${vnClock()})]`);
  }
  if (extraCtx) userBlocks.push(`[Thông tin tra cứu bổ sung – chỉ sử dụng nếu thực sự khớp ý người nhắn:\n${safeSlice(extraCtx, 2500)}\n]`);
  userBlocks.push(safeSlice(q || (imgData ? 'Hãy xem kỹ hình ảnh này, mô tả rõ nội dung chính và nhận xét tự nhiên bằng tiếng Việt.' : ''), 800));
  const curParts = [{ text: userBlocks.join('\n\n') }];
  if (imgData?.base64) curParts.push({ inlineData: { mimeType: imgData.mimeType, data: imgData.base64 } });
  const curTurn = { role: 'user', parts: curParts };
  contents.push(curTurn);

  const safetySettings = [
    { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_ONLY_HIGH' },
    { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_ONLY_HIGH' },
    { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_ONLY_HIGH' },
    { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_ONLY_HIGH' },
  ];
  const errs = [];
  const pref = clean(process.env.GEMINI_MODEL, 60);
  const callModel = async (model, useSearch, thinkBudget, useHistory = true) => {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 14000);
    try {
      const isGemma = /^gemma-/i.test(model);
      const genCfg = { maxOutputTokens: isGemma ? 1200 : 4096, temperature: 0.7 };
      if (!isGemma && typeof thinkBudget === 'number') genCfg.thinkingConfig = { thinkingBudget: thinkBudget };
      let useContents = useHistory ? contents : [curTurn];
      if (isGemma) {
        const first = useContents[0];
        useContents = [
          { role: 'user', parts: [{ text: `${sys}\n\n---\n${first.parts[0].text}` }, ...first.parts.slice(1)] },
          ...useContents.slice(1),
        ];
      }
      const payload = {
        contents: useContents,
        safetySettings,
        generationConfig: genCfg,
      };
      if (!isGemma) payload.systemInstruction = { parts: [{ text: sys }] };
      if (useSearch && !isGemma) payload.tools = [{ google_search: {} }];
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!r.ok) {
        let em = '';
        try { const ej = await r.json(); em = String(ej?.error?.message || '').slice(0, 90); } catch (e) {}
        errs.push(`${model}:${r.status}${em ? ':' + em : ''}`);
        return { errStatus: r.status };
      }
      const d = await r.json();
      const cand = d?.candidates?.[0];
      let txt = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim();
      if (!txt) { errs.push(`${model}:empty(${cand?.finishReason || d?.promptFeedback?.blockReason || 'none'})`); return { errStatus: 204 }; }
      txt = txt.replace(/\*\*(.*?)\*\*/g, '$1').replace(/^#{1,4}\s+/gm, '').trim();
      const chunks = cand?.groundingMetadata?.groundingChunks || [];
      const srcs = chunks.map(c => c.web).filter(w => w?.uri && w?.title).filter((w, i, a) => a.findIndex(x => x.uri === w.uri) === i).slice(0, 3);
      const out = txt + (srcs.length ? '\n\n🔗 Nguồn tham khảo:\n' + srcs.map(s => `• ${s.title}: ${s.uri}`).join('\n') : '');
      if (meta) { meta.model = model; meta.finishReason = cand?.finishReason || ''; }
      return { text: out };
    } catch (e) { errs.push(`${model}:timeout`); return { errStatus: 0 }; } finally { clearTimeout(tm); }
  };

  const tryOne = async (model, useSearch) => {
    let res = await callModel(model, useSearch, 384, true);
    if (res.text) return res.text;
    if (errs.some(e => /User location is not supported/i.test(e))) return '';
    if (res.errStatus === 400) {
      res = await callModel(model, useSearch, null, true);
      if (res.text) return res.text;
      if (errs.some(e => /User location is not supported/i.test(e))) return '';
      if (res.errStatus === 400 && contents.length > 1) {
        res = await callModel(model, useSearch, null, false);
        if (res.text) return res.text;
      }
    }
    return '';
  };

  if (key && !meta?.forceCfAi) {
    if (pref) {
      const ans = (await tryOne(pref, true)) || (await tryOne(pref, false));
      if (ans) return ans;
    }
    // Tối ưu 100% Free Tier (0đ): ưu tiên 500 RPD x2 (Flash Lite) -> Gemini 4 Hydrogen/Flash -> Gemma 4 (28.800 RPD)
    const models = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite-preview',
      'gemini-4-hydrogen',
      'gemini-3.5-flash',
      'gemini-3-flash-preview',
      'gemini-2.5-flash-lite',
      'gemini-3.8-flash',
      'gemma-4-31b-it',
      'gemma-4-26b-a4b-it',
    ];
    for (const m of models) {
      if (errs.some(e => /User location is not supported/i.test(e))) break;
      const ans = await tryOne(m, false);
      if (ans) return ans;
    }
  }
  // Khi Zalo đi qua máy chủ Hồng Kông (Google báo User location is not supported) hoặc hết hạn mức: chạy ngay Cloudflare Workers AI (0đ, không chặn vùng!)
  const cfAns = await askWorkersAI(sys, history, userBlocks.join('\n\n'), meta, imgData);
  if (cfAns) return cfAns;

  // Thử lại 1 nhịp sau 1,5 giây nếu gặp nghẽn tạm thời (429/503) và không bị chặn vùng
  if (key && !meta?.forceCfAi && !errs.some(e => /User location is not supported/i.test(e)) && errs.some(e => /:429|:503|:500/.test(e))) {
    await new Promise(r => setTimeout(r, 1500));
    for (const m of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite-preview', 'gemma-4-31b-it']) {
      const ans = await tryOne(m, false);
      if (ans) return ans;
    }
  }
  if (meta) meta.errs = errs;
  return '';
};

const trimNice = (s, max = 1900) => {
  const txt = String(s || '').trim();
  if (txt.length <= max) return txt;
  const cut = txt.slice(0, max);
  const p = Math.max(cut.lastIndexOf('\n\n'), cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
  return (p > max * 0.6 ? cut.slice(0, p + (cut[p] === '.' ? 1 : 0)) : cut).trim();
};

const gatherWebContext = async (q) => {
  const isNewsLike = has(q, 'hôm nay', 'mới nhất', 'giá', 'tin tức', 'thời sự', '2026', '2025', 'bão', 'mưa lũ', 'bóng đá', 'xổ số');
  const [bnews, gnews, ddg, wiki] = await Promise.all([
    searchBingNews(q),
    searchGNews(q),
    searchDDG(q),
    isNewsLike ? Promise.resolve(null) : searchWiki(q),
  ]);
  const news = bnews.length ? bnews : gnews;
  const ctx = [];
  if (wiki) ctx.push(`Wikipedia (${wiki.title}): ${wiki.extract} (${wiki.link})`);
  if (ddg.length) ctx.push('Tìm kiếm web:\n' + ddg.slice(0, 3).map(x => `- ${x.title}: ${x.snip} (${x.link})`).join('\n'));
  if (news.length) ctx.push('Tin mới:\n' + news.slice(0, 4).map(x => `- ${x.title} (${x.date}): ${x.desc} (${x.link})`).join('\n'));
  return { ctx: ctx.join('\n\n'), news, ddg, wiki };
};

const searchDocs = (q) => {
  const ws = nv(q).split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOPW.has(w));
  if (!ws.length) return null;
  let best = null, bestSc = 0;
  for (const d of KB_DOCS) {
    const honorTxt = d.honor ? d.honor.items.map(x => x[1] + ' ' + x[2]).join(' ') : '';
    const factsTxt = (d.facts || []).map(x => x[0] + ' ' + x[1]).join(' ');
    const titleN = nv(d.title), tagN = nv(d.tag);
    const fullN = nv([d.title, d.tag, d.text, ...(d.paras || []), honorTxt, factsTxt, d.lyrics || ''].join(' '));
    let sc = 0;
    for (const w of ws) {
      if (titleN.includes(w)) sc += 4;
      if (tagN.includes(w)) sc += 2;
      if (fullN.includes(w)) sc += (w.length > 3 ? 2 : 1);
    }
    if (ws.length > 1 && fullN.includes(ws.join(' '))) sc += 5;
    if (sc > bestSc) { bestSc = sc; best = d; }
  }
  if (!best || bestSc < Math.max(5, ws.length * 2)) return null;
  const paras = (best.paras || []).filter(p => !p.startsWith('[') && p.length > 40);
  const topPara = paras.map(p => ({ p, s: ws.reduce((t, w) => t + (nv(p).includes(w) ? 1 : 0), 0) })).sort((a, b) => b.s - a.s)[0];
  return { doc: best, sc: bestSc, bestPara: topPara && topPara.s > 0 ? topPara.p : (paras[0] || '') };
};

const answerSmart = async (rawText, chatId, chatType, senderName, history = [], meta = null, photoUrl = '', chatName = '', isOwner = false, personaCfg = null, senderId = '', catchphraseGate = null) => {
  const q = stripMention(rawText);
  const nq = nv(q);

  // 1. Lệnh hệ thống: lấy mã chat_id & user_id / đặt lại cuộc trò chuyện / tra đúng mã phiếu góp ý GY-...
  if ((!q && !photoUrl) || has(q, '/layid', 'lay id', 'chat_id', 'ma nhom', 'ma nhan tin')) {
    return [
      `👋 Xin chào${senderName ? ' ' + senderName : ''}!`,
      `• Mã phòng chat (chat_id): ${chatId} (${chatType === 'GROUP' ? 'Nhóm Zalo' : 'Zalo cá nhân'})`,
      ...(senderId ? [`• Mã người dùng (user_id / OWNER_ZALO_ID): ${senderId}`] : []),
      'Anh/chị có thể trò chuyện tự nhiên, gửi ảnh để Bot đọc/phân tích, hỏi tin tức/giá cả/pháp lý trên mạng hoặc tra cứu mọi thông tin thôn Tân Sở ngay tại đây.',
    ].join('\n');
  }
  if (/^(\/moi|\/reset|xoa tri nho|bat dau lai)$/i.test(nq)) {
    return isOwner
      ? '✨ Dạ anh, em đã làm mới mạch trò chuyện rồi! Anh cần việc chi cứ nhắn em nha.'
      : '✨ Đã làm mới mạch trò chuyện! Bạn cần tâm sự, hỏi việc gì hay tra cứu thông tin nào cứ nhắn nha.';
  }
  if (/GY-\d{6}-\d{3,5}/i.test(q)) {
    return await getFeedbackSummary(q);
  }
  // Trả trọn lời bài hát Cùa Trong Tim nếu yêu cầu rõ lời bài hát (để không bị cắt xén)
  if (has(q, 'cùa trong tim') && has(q, 'lời', 'lyrics', 'ca từ')) {
    const d = KB_DOCS.find(x => x.id === 'cua-trong-tim');
    if (d?.lyrics) return `🎵 LỜI BÀI HÁT “CÙA TRONG TIM” (Sáng tác: Lê Thế Trường)\n\n${d.lyrics}\n\n🎬 Xem video: ${d.video || d.link}\n👉 Bài viết: ${d.link}`.slice(0, 1950);
  }
  // Điểm tin VTV trang nhất theo yêu cầu (/vtv hoặc hỏi tin VTV hôm nay)
  if (/^\/vtv$/i.test(nq) || (has(q, 'vtv') && has(q, 'tin', 'điểm tin', 'báo', 'thời sự', 'trang nhất', 'hôm nay', 'mới nhất', '6 tin', 'sáng nay'))) {
    const res = await fetchVtvFrontPage(6);
    return formatVtvDigest(res.items);
  }
  // Điểm tin thời sự tỉnh Quảng Trị theo yêu cầu (/quangtri, /qt hoặc hỏi tin Quảng Trị hôm nay)
  if (/^\/(quangtri|qt)$/i.test(nq) || (has(q, 'quảng trị', 'quangtri.gov.vn') && has(q, 'điểm tin', 'thời sự', 'tin tức', 'tin mới', '5 tin', 'hôm nay', 'mới nhất', 'cổng thông tin'))) {
    const res = await fetchQuangTriFrontPage(5);
    return formatQuangTriDigest(res.items);
  }
  // Câu chỉ đạo tiến độ BTCT – ống ngầm – MEP nguyên văn 100% (Mục 5.D – chỉ áp dụng khi chủ Bot nhờ)
  if (isOwner && has(q, 'chỉ đạo', 'soạn', 'câu mẫu') && has(q, 'nhà thầu', 'mep', 'cơ điện', 'ống ngầm', 'btct', 'bê tông cốt thép') && has(q, 'tiến độ', 'mep', 'cơ điện', 'ống ngầm', 'btct', 'đẩy nhanh', 'chỉ đạo')) {
    return `Dạ anh, em gửi câu chỉ đạo theo mẫu anh đã chốt:\n\n${MEP_DIRECTIVE}\n\nAnh cần thêm mốc thời gian hay tên nhà thầu cụ thể thì nhắn em ghép vào luôn ạ.`;
  }

  // Chống bịa đặt khi người dùng hỏi phân tích ảnh nhưng Zalo không truyền tệp ảnh (ví dụ: trích dẫn lại ảnh cũ trong nhóm)
  if (!photoUrl && isExplicitPhotoRef(q)) {
    const hi = senderName ? `${senderName} ơi` : 'Anh/chị ơi';
    return [
      `${hi}, em chưa nhận được tệp hình ảnh từ Zalo nên không dám đoán mò ạ!`,
      chatType === 'GROUP'
        ? '• Trong nhóm Zalo, khi trích dẫn (reply) lại ảnh cũ của người khác thì Zalo chỉ gửi phần chữ, không đính kèm tệp ảnh cho Bot.'
        : '• Tin nhắn vừa rồi chưa có tệp ảnh đính kèm.',
      '👉 Để em rã chữ và phân tích chính xác nội dung ảnh:\n• Cách 1: Chuyển tiếp/gửi trực tiếp tấm ảnh đó vào chat riêng với Bot Thôn Tân Sở.\n• Cách 2: Trong nhóm, gửi trực tiếp tấm ảnh kèm dòng chú thích có gắn thẻ @Bot Thôn Tân Sở.',
    ].join('\n');
  }

  // 2. KIẾN TRÚC AI-FIRST: thu thập đúng ngữ cảnh cần thiết rồi để Gemini hiểu trọn ý định và trả lời tự nhiên như người thật
  const cleanQ = q.replace(/^(?:google|tìm trên mạng|tim tren mang|tìm kiếm|tim kiem|search)\s*[:,-]?\s*/i, '').trim() || q;
  const aboutVillage = has(q, 'tân sở', 'hàm nghi', 'cần vương', 'xứ cùa', 'vùng cùa', 'gà cùa', 'gà nấu ném', 'chè cổ thụ', 'giếng cổ', 'đường hoa', 'nước uống tân sở', 'cùa trong tim', 'cam lộ', 'trưởng thôn', 'bí thư', 'ban điều hành', 'đảng viên', 'xếp loại', 'biểu dương', 'hòm thư', 'góp ý', 'tanso');
  const needWeather = has(q, 'thời tiết', 'nhiệt độ', 'có mưa', 'dự báo', 'phun thuốc', 'phơi lúa', 'phơi nông sản', 'trời nắng', 'trời mưa');
  const needFeedback = has(q, 'xem góp ý', 'hòm thư', 'tình trạng góp ý', 'có bao nhiêu góp ý', 'góp ý mới');
  const isOwnerPrivacyQ = has(q, 'chủ bot', 'ai tạo ra bot', 'ai làm ra bot', 'người tạo bot', 'admin bot', 'chủ của bot') && has(q, 'là ai', 'ở đâu', 'nhà ở đâu', 'làm ở đâu', 'công ty', 'sđt', 'số điện thoại', 'địa chỉ', 'đời tư', 'làm nghề gì');
  if (!isOwner && isOwnerPrivacyQ) {
    return 'Dạ thông tin cá nhân, nơi ở và công việc riêng của người quản trị thì mình xin phép giữ kín để đảm bảo quyền riêng tư ạ! 😊\n\nNếu bạn cần trao đổi việc chung của thôn Tân Sở, tra cứu di tích – đặc sản vùng Cùa hay nhờ hỗ trợ công việc, cứ nhắn mình nhé; hoặc xem thêm tại https://www.tanso.ap.vn/ ạ.';
  }
  const isFormalTopic = !photoUrl && has(q, 'đảng viên', 'chi bộ', 'biểu dương', 'xếp loại', '425', 'đảng ủy', 'hàm nghi', 'cần vương', 'thành tân sở', 'bia đá', 'di tích', 'đền thờ', 'nghị định', 'tờ trình', 'văn bản hành chính');
  const isEmotionalOnly = has(q, 'an ủi', 'buồn quá', 'mệt quá', 'chán quá', 'stress', 'tâm sự', 'động viên', 'khóc', 'huhu', 'cười điên', 'run quá', 'ăn may') && !has(q, 'giá', 'hôm nay', 'tìm', 'google', 'tin tức', 'luật', 'nghị định', 'thủ tục');
  const needWeb = !isOwnerPrivacyQ && !isEmotionalOnly && !(aboutVillage && !has(q, 'giá', 'hôm nay', 'tin tức', 'mới nhất')) && (
    /^(?:google|tìm|tim|search|tra cứu)/i.test(q) ||
    has(q, 'giá', 'hôm nay', 'mới nhất', 'tin tức', 'thời sự', 'pháp lý', 'luật', 'nghị định', 'thông tư', 'thủ tục', 'bến thủy', 'quy định', 'cách', 'bệnh', 'kỹ thuật', 'là ai', 'là gì', 'ở đâu', 'bao nhiêu', '2026', '2025', 'vàng', 'xăng', 'bóng đá', 'xổ số')
  );

  if (process.env.GEMINI_API_KEY || (typeof __env !== 'undefined' && __env?.AI)) {
    const tasks = [
      needWeather ? getWeather() : Promise.resolve(''),
      needFeedback ? getFeedbackSummary(q) : Promise.resolve(''),
      (!photoUrl && needWeb) ? gatherWebContext(cleanQ) : Promise.resolve({ ctx: '' }),
      photoUrl ? fetchImageData(photoUrl) : Promise.resolve(null),
    ];
    const [wxCtx, gyCtx, webRes, imgData] = await Promise.all(tasks);
    if (photoUrl && meta) meta.imgLoaded = !!imgData;

    const ctxBlocks = [];
    if (wxCtx) ctxBlocks.push(wxCtx);
    if (gyCtx) ctxBlocks.push(gyCtx);
    if (aboutVillage) {
      const docHit = searchDocs(cleanQ);
      if (docHit) {
        const d = docHit.doc;
        ctxBlocks.push(`Bài viết trên tanso.ap.vn – ${d.title} (${d.link}):\n${d.text}\n${docHit.bestPara || ''}${d.video ? '\nVideo: ' + d.video : ''}`);
      } else if (has(q, 'tin mới', 'bài viết mới', 'web có gì mới')) {
        ctxBlocks.push('Các bài mới nhất trên tanso.ap.vn:\n' + KB_DOCS.slice(0, 6).map((d, i) => `${i + 1}. ${d.title} (${d.link})`).join('\n'));
      }
    }
    if (webRes?.ctx) ctxBlocks.push(webRes.ctx);
    if (photoUrl && !imgData) {
      return `${senderName ? senderName + ' ơi, ' : ''}em thấy có đường dẫn ảnh từ Zalo nhưng máy chủ tạm chưa tải được tệp ảnh xuống để phân tích. Anh/chị gửi lại giúp em tấm ảnh đó một lần nữa nhé!`;
    }

    const activeGate = (!isFormalTopic && !imgData) ? catchphraseGate : null;
    const ai = await askGeminiHuman(q, history, ctxBlocks.join('\n\n'), senderName, chatType, meta, imgData, chatName, aboutVillage || !imgData, isOwner, personaCfg, isFormalTopic, activeGate);
    if (ai) {
      const allowSlang = !!activeGate?.allow;
      const safeAi = allowSlang ? ai : stripDisallowedCatchphrases(ai);
      if (meta) {
        meta.allowCatchphrase = allowSlang;
        meta.catchphraseHit = detectCatchphrase(safeAi);
      }
      return trimNice(safeAi, 1400);
    }
  }

  // 3. Dự phòng an toàn khi AI tạm nghẽn: KHÔNG BAO GIỜ đổ kết quả web rác cho câu tâm sự/trò chuyện thường
  if (meta) meta.fallback = true;
  if (needWeather) return await getWeather();
  if (needFeedback) return await getFeedbackSummary(q);
  if (aboutVillage) {
    const role = ROLE_KEYS.find(([ks]) => has(q, ...ks));
    if (role && KB_ORG[role[1]]) return `👤 ${fmtPerson(KB_ORG[role[1]])}\n👉 ${SITE}/#gioi-thieu`;
  }
  if (needWeb) {
    const webRes = await gatherWebContext(cleanQ);
    if (webRes.ctx) return trimNice(`🔎 Thông tin tìm được trên mạng:\n${webRes.ctx}\n\n🔍 Xem thêm: https://www.google.com/search?q=${encodeURIComponent(cleanQ)}`, 1900);
  }
  return 'Mình vừa nhận tin nhắn của bạn nhưng đường truyền AI đang hơi nghẽn nhịp trong vài giây. Bạn gửi lại giúp mình một tin nhắn nữa nhé!';
};

const fn_zalo_bot = async (req, context) => {
  const token = clean(process.env.ZALO_BOT_TOKEN, 160);
  const store = getStore({ name: 'zalo-bot', consistency: 'strong' });
  const url = new URL(req.url);

  // 1. Admin GET: kiểm tra trạng thái Bot, danh sách đích nhận, danh sách vừa nhắn, hoặc test hỏi nhanh (?ask=...)
  if (req.method === 'GET') {
    if (url.searchParams.get('vtv')) {
      const res = await fetchVtvFrontPage(6);
      return json({ ok: res.items.length > 0, source: res.source, count: res.items.length, items: res.items, text: formatVtvDigest(res.items) });
    }
    if (url.searchParams.get('quangtri') || url.searchParams.get('qt')) {
      const res = await fetchQuangTriFrontPage(5);
      return json({ ok: res.items.length > 0, source: res.source, count: res.items.length, items: res.items, text: formatQuangTriDigest(res.items) });
    }
    const askQ = url.searchParams.get('ask');
    if (askQ) {
      const meta = { forceCfAi: !!url.searchParams.get('cfai') };
      const testImg = url.searchParams.get('img') || '';
      const testSender = url.searchParams.get('sender') || '';
      const testType = url.searchParams.get('group') ? 'GROUP' : 'PRIVATE';
      const personaCfg = (await store.get('cfg/persona', { type: 'json' }).catch(() => null)) || null;
      const asOwner = isAdmin(req) && url.searchParams.get('as_owner') === '1';
      const rawAllowSlang = url.searchParams.get('allow_slang');
      const forceAllow = rawAllowSlang === '1' ? true : rawAllowSlang === '0' ? false : null;
      const testGate = evaluateCatchphraseGate(null, [], forceAllow);
      const reply = await answerSmart(askQ, 'test', testType, testSender, [], meta, testImg, url.searchParams.get('group') || '', asOwner, personaCfg, asOwner ? 'owner-test' : '', testGate);
      return json(url.searchParams.get('debug') ? { q: askQ, reply, meta } : { q: askQ, reply });
    }
    if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
    if (url.searchParams.get('listmodels')) {
      const key = clean(process.env.GEMINI_API_KEY, 120);
      if (!key) return json({ models: [] });
      const mr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(key)}`);
      const md = await mr.json().catch(() => ({}));
      const list = (md.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''));
      return json({ models: list });
    }
    const targets = (await store.get('targets', { type: 'json' })) || [];
    const vtvTargets = (await store.get('vtv_targets', { type: 'json' })) || [];
    const vtvLastSent = (await store.get('vtv_last_sent', { type: 'json' })) || null;
    const qtTargets = await store.get('qt_targets', { type: 'json' });
    const qtLastSent = (await store.get('qt_last_sent', { type: 'json' })) || null;
    const seen = (await store.get('seen', { type: 'json' })) || [];
    const lastAiErr = (await store.get('last_ai_err', { type: 'json' })) || null;
    const lastWebhook = (await store.get('last_webhook', { type: 'json' })) || null;
    const personaCfg = (await store.get('cfg/persona', { type: 'json' }).catch(() => null)) || null;
    const envIds = clean(process.env.ZALO_CHAT_IDS, 400).split(',').map(s => s.trim()).filter(Boolean);
    let bot = null, webhook = null;
    if (token) {
      const [me, wh] = await Promise.all([zcall(token, 'getMe'), zcall(token, 'getWebhookInfo')]);
      if (me.ok) bot = me.data.result || me.data;
      if (wh.ok) webhook = wh.data.result || wh.data;
    }
    return json({ hasToken: !!token, hasAI: !!(typeof __env !== 'undefined' && __env?.AI), hasPersona: !!personaCfg?.ownerPortrait, ownerIdsCount: (personaCfg?.ownerIds?.length || 0) + (process.env.OWNER_ZALO_ID ? 1 : 0), bot, webhook, targets, vtvTargets, vtvLastSent, qtTargets: Array.isArray(qtTargets) ? qtTargets : vtvTargets, qtLastSent, seen, lastAiErr, lastWebhook, envIds, docsCount: KB_DOCS.length, webhookUrl: SITE + '/.netlify/functions/zalo-bot' });
  }

  if (req.method === 'POST') {
    // 2. Admin POST: setup_webhook / save_targets / test
    if (req.headers.get('x-admin-key')) {
      if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
      let d; try { d = await req.json(); } catch (e) { return json({ error: 'Dữ liệu không hợp lệ' }, 400); }

      if (d.action === 'save_persona') {
        const cfg = {
          ownerPortrait: clean(d.ownerPortrait, 2500),
          extraWorkStyle: clean(d.extraWorkStyle, 1500),
          ownerIds: Array.isArray(d.ownerIds) ? d.ownerIds.map(x => clean(x, 120)).filter(Boolean).slice(0, 10) : [],
          updatedAt: new Date().toISOString(),
        };
        await store.setJSON('cfg/persona', cfg);
        return json({ ok: true, hasPersona: !!cfg.ownerPortrait, ownerIdsCount: cfg.ownerIds.length });
      }

      if (d.action === 'save_vtv_targets') {
        const list = Array.isArray(d.targets) ? d.targets.map(x => ({
          id: clean(x.id, 120),
          label: clean(x.label, 80) || 'Nhóm nhận tin VTV',
          type: clean(x.type, 20) || 'GROUP',
        })).filter(x => x.id).slice(0, 20) : [];
        const uniq = list.filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
        await store.setJSON('vtv_targets', uniq);
        return json({ ok: true, vtvTargets: uniq });
      }

      if (d.action === 'send_vtv_digest') {
        if (!token) return json({ error: 'Chưa cấu hình biến môi trường ZALO_BOT_TOKEN.' }, 400);
        const todayVn = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
        const lastSent = (await store.get('vtv_last_sent', { type: 'json' })) || null;
        if (!d.force && !d.chat_id && lastSent?.date === todayVn && lastSent?.sent > 0) {
          return json({ ok: true, skipped: true, reason: 'Đã gửi bản tin VTV sáng hôm nay rồi', lastSent });
        }
        const vtvSaved = (await store.get('vtv_targets', { type: 'json' })) || [];
        const seenAll = (await store.get('seen', { type: 'json' })) || [];
        const ids = d.chat_id
          ? [clean(d.chat_id, 120)]
          : (vtvSaved.length ? vtvSaved.map(x => x.id) : seenAll.filter(x => x.type === 'GROUP').map(x => x.id));
        const uniqIds = [...new Set(ids.filter(Boolean))];
        if (!uniqIds.length) return json({ error: 'Chưa có nhóm Zalo nào đăng ký nhận bản tin VTV 06:00 (nhắn /batvtv trong nhóm).' }, 400);
        const res = await fetchVtvFrontPage(6);
        if (!res.items.length) return json({ error: 'Không tải được tin tức từ vtv.vn.' }, 502);
        const digestText = formatVtvDigest(res.items);
        const results = await Promise.all(uniqIds.map(async cid => {
          const r = await zcall(token, 'sendMessage', { chat_id: cid, text: digestText });
          return { chat_id: cid, ok: r.ok, err: r.ok ? '' : (r.data?.description || ('HTTP ' + r.status)) };
        }));
        const okCount = results.filter(x => x.ok).length;
        const rec = { date: todayVn, at: new Date().toISOString(), source: res.source, count: res.items.length, sent: okCount, total: results.length, results };
        if (!d.chat_id && okCount > 0) await store.setJSON('vtv_last_sent', rec).catch(() => {});
        return json({ ok: okCount > 0, ...rec, preview: digestText });
      }

      if (d.action === 'save_qt_targets') {
        const list = Array.isArray(d.targets) ? d.targets.map(x => ({
          id: clean(x.id, 120),
          label: clean(x.label, 80) || 'Nhóm nhận tin Quảng Trị',
          type: clean(x.type, 20) || 'GROUP',
        })).filter(x => x.id).slice(0, 20) : [];
        const uniq = list.filter((x, i, a) => a.findIndex(y => y.id === x.id) === i);
        await store.setJSON('qt_targets', uniq);
        return json({ ok: true, qtTargets: uniq });
      }

      if (d.action === 'send_quangtri_digest') {
        if (!token) return json({ error: 'Chưa cấu hình biến môi trường ZALO_BOT_TOKEN.' }, 400);
        const todayVn = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
        const lastSent = (await store.get('qt_last_sent', { type: 'json' })) || null;
        if (!d.force && !d.chat_id && lastSent?.date === todayVn && lastSent?.sent > 0) {
          return json({ ok: true, skipped: true, reason: 'Đã gửi bản tin Quảng Trị hôm nay rồi', lastSent });
        }
        const qtSavedRaw = await store.get('qt_targets', { type: 'json' });
        const vtvSaved = (await store.get('vtv_targets', { type: 'json' })) || [];
        const seenAll = (await store.get('seen', { type: 'json' })) || [];
        const qtList = Array.isArray(qtSavedRaw) ? qtSavedRaw : vtvSaved;
        const ids = d.chat_id
          ? [clean(d.chat_id, 120)]
          : (qtList.length ? qtList.map(x => x.id) : (Array.isArray(qtSavedRaw) ? [] : seenAll.filter(x => x.type === 'GROUP').map(x => x.id)));
        const uniqIds = [...new Set(ids.filter(Boolean))];
        if (!uniqIds.length) return json({ error: 'Chưa có nhóm Zalo nào đăng ký nhận bản tin Quảng Trị 10:00 (nhắn /batquangtri trong nhóm).' }, 400);
        const res = await fetchQuangTriFrontPage(5);
        if (!res.items.length) return json({ error: 'Không tải được tin tức từ quangtri.gov.vn.' }, 502);
        const prevLinks = new Set(Array.isArray(lastSent?.links) ? lastSent.links : []);
        const newItems = res.items.filter(x => !prevLinks.has(x.link));
        const minNew = Number.isFinite(+d.min_new) ? +d.min_new : 2;
        if (!d.force && !d.chat_id && prevLinks.size > 0 && newItems.length < minNew) {
          return json({ ok: true, skipped: true, reason: `Chỉ có ${newItems.length}/${minNew} tin mới so với kỳ trước, tạm bỏ qua để tránh trùng tin`, newCount: newItems.length, lastSent });
        }
        const digestText = formatQuangTriDigest(res.items);
        const results = await Promise.all(uniqIds.map(async cid => {
          const r = await zcall(token, 'sendMessage', { chat_id: cid, text: digestText });
          return { chat_id: cid, ok: r.ok, err: r.ok ? '' : (r.data?.description || ('HTTP ' + r.status)) };
        }));
        const okCount = results.filter(x => x.ok).length;
        const rec = { date: todayVn, at: new Date().toISOString(), source: res.source, count: res.items.length, newCount: newItems.length, links: res.items.map(x => x.link), sent: okCount, total: results.length, results };
        if (!d.chat_id && okCount > 0) await store.setJSON('qt_last_sent', rec).catch(() => {});
        return json({ ok: okCount > 0, ...rec, preview: digestText });
      }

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
    const eventName = clean(body?.event_name || body?.result?.event_name || '', 60);
    const msg = body?.message || body?.result?.message || body;
    const chatId = clean(msg?.chat?.id || body?.chat_id || msg?.from?.id || body?.sender?.id, 120);
    if (!chatId) return json({ ok: true });
    const chatType = clean(msg?.chat?.chat_type || msg?.chat?.type || body?.chat_type || 'PRIVATE', 20).toUpperCase();
    const senderId = clean(msg?.from?.id || body?.sender?.id || (chatType === 'PRIVATE' ? chatId : ''), 120);
    const senderName = clean(msg?.from?.display_name || msg?.from?.name || body?.sender?.display_name || body?.sender?.name || body?.sender_name || '', 80);
    const chatName = clean(msg?.chat?.name || msg?.chat?.title || senderName || (chatType === 'GROUP' ? 'Nhóm Zalo' : 'Người dùng Zalo'), 80);
    const text = clean(msg?.text || msg?.caption || body?.text || '', 500);
    const quoteTxt = clean(msg?.reply_to_message?.text || msg?.reply_to_message?.caption || msg?.quote?.msg || msg?.quote?.text || '', 260);
    let photoUrl = extractPhotoUrl(body, msg);

    // Lưu vào danh sách vừa tương tác để Admin tick chọn 1 chạm trên web
    const seen = (await store.get('seen', { type: 'json' })) || [];
    const seenPreview = text || (photoUrl ? '[Đã gửi hình ảnh]' : `[${eventName || 'tương tác'}]`);
    const next = [{ id: chatId, label: chatName, type: chatType, sender: senderName, text: safeSlice(seenPreview, 120), at: new Date().toISOString() }, ...seen.filter(x => x.id !== chatId)].slice(0, 30);
    await store.setJSON('seen', next);

    // Lưu ảnh mới nhất của cuộc trò chuyện (5 phút) để chỉ gọi lại khi người dùng nhắc RÕ RÀNG tới ảnh/hình (tránh nhầm "ảnh" với "anh"!)
    const photoKey = 'last_photo/' + chatId.slice(0, 80);
    if (photoUrl) {
      await store.setJSON(photoKey, { url: photoUrl, sender: senderName, caption: stripMention(text), at: Date.now() }).catch(() => {});
    } else if (text && isExplicitPhotoRef(stripMention(text))) {
      const lp = await store.get(photoKey, { type: 'json' }).catch(() => null);
      if (lp?.url && Date.now() - (lp.at || 0) < 5 * 60e3) photoUrl = lp.url;
    }

    // Trả lời thông minh đồng bộ (hỗ trợ cả chữ + ảnh Vision + nhận diện chủ Bot & người nhắn trong nhóm) + ghi log last_webhook
    if (token && (text || photoUrl)) {
      const meta = {};
      const qClean = stripMention(text);
      const personaCfg = (await store.get('cfg/persona', { type: 'json' }).catch(() => null)) || null;
      const isOwner = isOwnerUser(senderId, chatId, personaCfg);
      const logRec = {
        at: new Date().toISOString(), event: eventName, chatId, chatType, sender: senderName, isOwner,
        hasPhoto: !!photoUrl, q: safeSlice(qClean, 120), hasAI: !!(typeof __env !== 'undefined' && __env?.AI),
        msgKeys: msg && typeof msg === 'object' ? Object.keys(msg).slice(0, 15) : [],
      };
      try {
        await zcall(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
        const memKey = 'mem/' + chatId.slice(0, 80);
        const fullInput = quoteTxt ? `${qClean}\n[Đang trả lời trích dẫn: "${quoteTxt}"]` : qClean;
        const nqClean = nv(qClean);
        const isReset = /^(\/moi|\/reset|xoa tri nho|bat dau lai)$/i.test(nqClean);
        let reply = '';
        if (/^\/batvtv$/i.test(nqClean) || (has(qClean, 'bật', 'đăng ký', 'kích hoạt') && has(qClean, 'vtv') && has(qClean, '6h', '06h', '06:00', 'bản tin', 'điểm tin', 'mỗi ngày', 'định kỳ'))) {
          const cur = (await store.get('vtv_targets', { type: 'json' })) || [];
          const nextV = [{ id: chatId, label: chatName, type: chatType }, ...cur.filter(x => x.id !== chatId)].slice(0, 20);
          await store.setJSON('vtv_targets', nextV);
          reply = `✅ Đã bật lịch tự động gửi 06 tin thời sự mới nhất trên trang nhất Báo điện tử VTV (https://vtv.vn/) vào ${chatType === 'GROUP' ? 'nhóm này' : 'đoạn chat này'} vào lúc 06:00 sáng mỗi ngày!\n• Nhắn /vtv bất cứ lúc nào để xem ngay 6 tin mới nhất.\n• Nhắn /tatvtv để tắt lịch tự động.`;
        } else if (/^\/tatvtv$/i.test(nqClean) || (has(qClean, 'tắt', 'hủy', 'ngừng') && has(qClean, 'vtv') && has(qClean, '6h', '06h', 'bản tin', 'điểm tin', 'mỗi ngày', 'định kỳ'))) {
          const cur = (await store.get('vtv_targets', { type: 'json' })) || [];
          await store.setJSON('vtv_targets', cur.filter(x => x.id !== chatId));
          reply = `🔕 Đã tắt lịch tự động gửi bản tin VTV 06:00 sáng cho ${chatType === 'GROUP' ? 'nhóm này' : 'đoạn chat này'}. Khi cần bật lại, chỉ cần nhắn /batvtv ạ.`;
        } else if (/^\/(batquangtri|batqt)$/i.test(nqClean) || (has(qClean, 'bật', 'đăng ký', 'kích hoạt') && has(qClean, 'quảng trị', 'quangtri') && has(qClean, '10h', '10:00', 'bản tin', 'điểm tin', 'thời sự', 'định kỳ'))) {
          const curRaw = await store.get('qt_targets', { type: 'json' });
          const base = Array.isArray(curRaw) ? curRaw : ((await store.get('vtv_targets', { type: 'json' })) || []);
          const nextQ = [{ id: chatId, label: chatName, type: chatType }, ...base.filter(x => x.id !== chatId)].slice(0, 20);
          await store.setJSON('qt_targets', nextQ);
          reply = `✅ Đã bật lịch tự động gửi 05 tin thời sự chính từ Cổng TTĐT tỉnh Quảng Trị (https://www.quangtri.gov.vn/trang-chu) vào ${chatType === 'GROUP' ? 'nhóm này' : 'đoạn chat này'} lúc 10:00 sáng Thứ 3 – Thứ 5 – Thứ 7 hằng tuần (tự bỏ qua nếu không có tin mới)!\n• Nhắn /quangtri bất cứ lúc nào để xem ngay 5 tin mới nhất.\n• Nhắn /tatquangtri để tắt lịch tự động.`;
        } else if (/^\/(tatquangtri|tatqt)$/i.test(nqClean) || (has(qClean, 'tắt', 'hủy', 'ngừng') && has(qClean, 'quảng trị', 'quangtri') && has(qClean, '10h', '10:00', 'bản tin', 'điểm tin', 'thời sự', 'định kỳ'))) {
          const curRaw = await store.get('qt_targets', { type: 'json' });
          const base = Array.isArray(curRaw) ? curRaw : ((await store.get('vtv_targets', { type: 'json' })) || []);
          await store.setJSON('qt_targets', base.filter(x => x.id !== chatId));
          reply = `🔕 Đã tắt lịch tự động gửi bản tin Quảng Trị 10:00 cho ${chatType === 'GROUP' ? 'nhóm này' : 'đoạn chat này'}. Khi cần bật lại, chỉ cần nhắn /batquangtri ạ.`;
        } else {
          const slangKey = 'slang/' + chatId.slice(0, 80);
          const [history, slangState] = await Promise.all([
            isReset ? Promise.resolve([]) : store.get(memKey, { type: 'json' }).then(v => v || []).catch(() => []),
            store.get(slangKey, { type: 'json' }).catch(() => null),
          ]);
          const slangGate = evaluateCatchphraseGate(slangState, history);
          reply = await answerSmart(fullInput, chatId, chatType, senderName, history, meta, photoUrl, chatName, isOwner, personaCfg, senderId, slangGate);
          if (isReset) await Promise.all([store.setJSON(memKey, []), store.delete(photoKey).catch(() => {})]);
          else if ((qClean || photoUrl) && reply && !meta.fallback && !has(qClean, '/layid', 'chat_id', '/vtv', '/quangtri', '/qt')) {
            const nextMem = [
              ...history.filter(t => t?.u && t?.b && !String(t.b).startsWith('🔎')).slice(-5),
              { s: safeSlice(senderName, 60), t: vnClock(), img: !!photoUrl, u: safeSlice(qClean || '[Gửi hình ảnh]', 500), b: safeSlice(reply, 700) },
            ];
            const hit = detectCatchphrase(reply);
            const nextSlang = {
              turns: slangGate.turns,
              lastUsedTurn: hit ? slangGate.turns : slangGate.lastUsedTurn,
              lastKey: hit || slangGate.lastKey || '',
            };
            await Promise.all([
              store.setJSON(memKey, nextMem),
              store.setJSON(slangKey, nextSlang).catch(() => {}),
            ]);
          }
        }
        logRec.model = meta.model || '';
        logRec.imgLoaded = meta.imgLoaded;
        logRec.replyLen = reply ? reply.length : 0;
        if (typeof meta.allowCatchphrase === 'boolean') logRec.allowCatchphrase = meta.allowCatchphrase;
        if (meta.catchphraseHit) logRec.catchphraseHit = meta.catchphraseHit;
        if (meta.errs?.length) logRec.errs = meta.errs.slice(0, 6);
        if (meta.cfErrs?.length) logRec.cfErrs = meta.cfErrs.slice(0, 4);
        let sendRes = await zcall(token, 'sendMessage', { chat_id: chatId, text: safeSlice(reply, 1950) });
        if (!sendRes.ok && reply && reply.length > 900) {
          sendRes = await zcall(token, 'sendMessage', { chat_id: chatId, text: safeSlice(reply, 900) });
        }
        logRec.sendOk = sendRes.ok;
        logRec.sendStatus = sendRes.status;
        if (!sendRes.ok) logRec.sendErr = String(sendRes.data?.description || sendRes.data?.message || JSON.stringify(sendRes.data || {})).slice(0, 180);
        if (meta.errs?.length && !meta.model) {
          await store.setJSON('last_ai_err', { at: logRec.at, chatId, chatType, q: logRec.q, errs: meta.errs, cfErrs: meta.cfErrs || [] }).catch(() => {});
        }
      } catch (e) {
        logRec.crash = String(e?.message || e).slice(0, 200);
      }
      await store.setJSON('last_webhook', logRec).catch(() => {});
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
