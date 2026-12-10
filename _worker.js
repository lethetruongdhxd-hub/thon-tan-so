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
const KB_DOCS = [{"id": "xep-loai-dang-vien-2026", "tag": "Công tác Đảng", "date": "09/12/2026", "title": "Chi bộ thôn Tân Sở ghi dấu ấn nổi bật: 09 đảng viên hoàn thành xuất sắc nhiệm vụ năm 2026", "text": "Theo Quyết định số 425-QĐ/ĐU của Ban Thường vụ Đảng ủy xã Cam Lộ, Chi bộ thôn Tân Sở là tổ chức Đảng duy nhất toàn xã có cả Bí thư và Phó Bí thư đạt Hoàn thành xuất sắc nhiệm vụ năm 2026, cùng 09 đảng viên ưu tú được biểu dương.", "link": "https://www.tanso.ap.vn/bai/xep-loai-dang-vien-2026/", "paras": ["Ngày 07/12/2026, Ban Thường vụ Đảng ủy xã Cam Lộ đã ban hành Quyết định số 425-QĐ/ĐU (do đồng chí Thái Thị Hồng Minh, Bí thư Đảng ủy xã ký) về việc xếp loại chất lượng các đồng chí Bí thư, Phó Bí thư các tổ chức Đảng trực thuộc Đảng ủy xã năm 2026, căn cứ kết quả cuộc họp Ban Thường vụ Đảng ủy xã ngày 02/12/2026 cùng các quy định của Trung ương, Tỉnh ủy và Đảng ủy xã về kiểm điểm, đánh giá, xếp loại chất lượng cuối năm.", "[Dấu ấn nổi bật của Chi bộ thôn Tân Sở trong toàn Đảng bộ xã Cam Lộ]", "Theo danh sách công bố kèm Quyết định số 425-QĐ/ĐU, trong tổng số 53 đồng chí Bí thư, Phó Bí thư các tổ chức Đảng trực thuộc Đảng ủy xã Cam Lộ (gồm 26 Bí thư và 27 Phó Bí thư của các chi bộ thôn, trường học, cơ quan, đơn vị, doanh nghiệp), toàn xã chỉ có 06 đồng chí được xếp loại Hoàn thành xuất sắc nhiệm vụ (02 Bí thư và 04 Phó Bí thư) và 47 đồng chí Hoàn thành tốt nhiệm vụ.", "Trong con số rất chặt chẽ ấy, Chi bộ thôn Tân Sở đã tạo nên dấu ấn đặc biệt ấn tượng khi đóng góp 02/06 đồng chí (chiếm 1/3 toàn xã), đồng thời là tổ chức Đảng duy nhất trong toàn Đảng bộ xã Cam Lộ có cả Bí thư và Phó Bí thư cùng đạt mức Hoàn thành xuất sắc nhiệm vụ năm 2026: đồng chí Mai Thị Hằng (Bí thư Chi bộ thôn Tân Sở) và đồng chí Nguyễn Ngọc Thanh (Phó Bí thư Chi bộ, Trưởng thôn Tân Sở).", "Cùng với kết quả xếp loại người đứng đầu và cấp phó, qua đánh giá chất lượng đảng viên năm 2026 trong tổng số 64 đảng viên của chi bộ, Chi bộ thôn Tân Sở có 09 đảng viên tiêu biểu đạt danh hiệu Hoàn thành xuất sắc nhiệm vụ – ghi nhận tinh thần tiên phong, gương mẫu, đoàn kết và trách nhiệm vì việc chung của thôn, của bà con vùng Cùa.", "[Văn bản công bố của Ban Thường vụ Đảng ủy xã Cam Lộ]", "Kết quả xếp loại năm 2026 là niềm vinh dự, tự hào chung của toàn thể đảng viên và Nhân dân thôn Tân Sở, tiếp thêm động lực để Chi bộ và Ban điều hành thôn tiếp tục phát huy tinh thần đoàn kết, gần dân, sát dân, xây dựng quê hương Tân Sở – vùng Cùa ngày càng phát triển, văn minh."], "facts": [["Văn bản công bố", "Quyết định số 425-QĐ/ĐU, ngày 07/12/2026"], ["Cơ quan ban hành", "Ban Thường vụ Đảng ủy xã Cam Lộ (Bí thư Thái Thị Hồng Minh ký)"], ["Kết quả toàn xã Cam Lộ", "53 Bí thư, Phó Bí thư được xếp loại: 06 HTXSNV (02 Bí thư, 04 Phó Bí thư), 47 HTTNV"], ["Dấu ấn Chi bộ thôn Tân Sở", "Tổ chức Đảng duy nhất toàn xã có cả Bí thư và Phó Bí thư đạt HTXSNV (02/06 toàn xã)"], ["Đảng viên HTXSNV Chi bộ", "09 đồng chí hoàn thành xuất sắc nhiệm vụ năm 2026"]], "honor": {"title": "BIỂU DƯƠNG", "sub": "09 Đảng viên hoàn thành xuất sắc nhiệm vụ năm 2026", "items": [["01", "MAI THỊ HẰNG", "Bí thư Chi bộ thôn Tân Sở", true], ["02", "NGUYỄN NGỌC THANH", "Phó Bí thư Chi bộ · Trưởng thôn", true], ["03", "NGUYỄN TRUNG DŨNG", "Cấp ủy viên Chi bộ", true], ["04", "NGUYỄN THỊ HIỀN", "Đảng viên Chi bộ thôn Tân Sở", false], ["05", "NGUYỄN VĂN HẠNH", "Đảng viên Chi bộ thôn Tân Sở", false], ["06", "NGUYỄN THỊ HẰNG NGA", "Đảng viên Chi bộ thôn Tân Sở", false], ["07", "LÊ XUÂN LƯU", "Đảng viên Chi bộ thôn Tân Sở", false], ["08", "TRẦN THỊ TOÀN", "Đảng viên Chi bộ thôn Tân Sở", false], ["09", "NGUYỄN THỊ MÙI", "Đảng viên Chi bộ thôn Tân Sở", false]]}}, {"id": "truong-thon-2026", "tag": "Tin tức sự kiện", "date": "29/11/2026", "title": "Đồng chí Nguyễn Ngọc Thanh trúng cử Trưởng thôn Tân Sở", "text": "Tại Hội nghị bầu cử Trưởng thôn do UBND xã Cam Lộ và thôn Tân Sở tổ chức, đồng chí Nguyễn Ngọc Thanh đã nhận được sự tín nhiệm của bà con Nhân dân, trúng cử Trưởng thôn Tân Sở.", "link": "https://www.tanso.ap.vn/bai/truong-thon-2026/", "paras": ["Ngày 29/11/2026, tại hội trường thôn, thôn Tân Sở (xã Cam Lộ, tỉnh Quảng Trị) tổ chức Hội nghị bầu cử Trưởng thôn. Hội nghị có sự tham dự của đại diện Ủy ban nhân dân xã Cam Lộ, Chi ủy, Ban công tác Mặt trận thôn, các chi hội đoàn thể, lực lượng tham gia bảo vệ an ninh, trật tự ở cơ sở cùng cử tri đại diện các hộ gia đình trong thôn.", "Hội nghị diễn ra trong không khí dân chủ, đoàn kết và phấn khởi. Với sự tín nhiệm của bà con Nhân dân, đồng chí Nguyễn Ngọc Thanh đã trúng cử Trưởng thôn Tân Sở.", "Phát biểu chúc mừng, các đại biểu mong đồng chí Nguyễn Ngọc Thanh luôn phát huy tinh thần trách nhiệm, đoàn kết, tận tụy, gần dân, sát dân, hết lòng vì công việc chung; cùng Chi ủy, Ban công tác Mặt trận và Nhân dân xây dựng thôn Tân Sở ngày càng đoàn kết, phát triển và văn minh.", "Trang thông tin điện tử thôn Tân Sở xin chúc mừng đồng chí Nguyễn Ngọc Thanh đã nhận được sự tín nhiệm của bà con Nhân dân. Đây vừa là niềm vinh dự, vừa là trách nhiệm lớn lao. Chúc đồng chí hoàn thành xuất sắc nhiệm vụ được giao!"], "facts": []}, {"id": "cua-trong-tim", "tag": "Âm nhạc – Văn hóa", "date": "", "title": "Cùa Trong Tim – Ca khúc về mảnh đất và con người xứ Cùa", "text": "Ca khúc “Cùa Trong Tim” (sáng tác: Lê Thế Trường) khắc họa vẻ đẹp miền đất đỏ xứ Cùa, dấu tích Thành Tân Sở hào hùng và tình người sâu nặng của bà con quê hương.", "link": "https://www.tanso.ap.vn/bai/cua-trong-tim/", "paras": ["“Cùa Trong Tim” là ca khúc viết về mảnh đất và con người vùng Cùa – nơi có thôn Tân Sở và Di tích lịch sử quốc gia Thành Tân Sở (xã Cam Lộ, tỉnh Quảng Trị). Từng câu hát gợi lên hình ảnh quen thuộc của quê hương: con đường Chín chiều vương nắng, dáng mẹ gánh thương qua đất đỏ, gió Lào triền dốc, vườn hồ tiêu, bát chè xanh ấm tình và dấu tích gạch xanh rêu còn ấm lửa Cần Vương.", "Với giai điệu mộc mạc, sâu lắng và giàu tự hào, ca khúc gửi gắm nỗi nhớ quê hương của người con xứ Cùa đi xa, đồng thời tôn vinh sức sống bền bỉ, kiên trung của bà con vùng Cùa qua bao mùa giông bão để hôm nay đồi xanh lại bừng lên nắng mới.", "[Lời bài hát “Cùa Trong Tim”]"], "facts": [["Tên ca khúc", "Cùa Trong Tim"], ["Sáng tác", "Lê Thế Trường"], ["Chủ đề", "Quê hương xứ Cùa – Thành Tân Sở, xã Cam Lộ, tỉnh Quảng Trị"]], "lyrics": "Mời qua Đường Chín, chiều vương nắng\nNgũ khúc đèo lên, theo gió đưa\nNón trắng lưng còng, in dáng mẹ\nGánh trọn mùa thương, qua đất đỏ xứ Cùa\n\nGió Lào vờn nắng bên triền dốc\nLá vẫn xanh cành, đơm trái ngọc\nGhé bước hiên ai, nghe tiếng gọi\nNước chè thơm, mời bát đượm tình sâu\n\nDừng chân, bên thành xưa, Tân Sở\nGạch xanh rêu còn ấm lửa Cần Vương\nĐất chở che, thuở Sơn Hà, chống giặc\nNên dáng quê mình, mang khí phách hào hùng!\n\nGọi tên Xứ Cùa, miền đất đỏ ươm mầm thương nhớ\nNơi nắng gió tôi rèn nên con người kiên trung\nHồ tiêu quê hương, vang danh từ muôn thuở\nBát chè xanh, ấm, giữ bước người đi xa\n\nThương lắm Xứ Cùa, qua bao mùa giông bão\nCây người vun, từ đất lại sinh sôi\nGiữa đồi xanh đang bừng lên nắng mới\nTa mang hồn đất Cùa… thắp sáng suốt đường đời!\n\nChiều đất khách, nâng chén trà thơm ngát\nMặn chát đầu môi… hóa ngọt suốt đời ta!", "video": "https://drive.google.com/file/d/1vS3Bh3q7KaR2KF2V4qkM9A0pOrCIBwrm/view"}, {"id": "thanh-tan-so", "tag": "Di tích quốc gia", "date": "", "title": "Thành Tân Sở – kinh đô kháng chiến cuối thế kỷ XIX", "text": "Nơi vua Hàm Nghi ban Chiếu Cần Vương ngày 13/7/1885, mở đầu phong trào yêu nước chống thực dân Pháp lan rộng khắp cả nước.", "link": "https://www.tanso.ap.vn/bai/thanh-tan-so/", "paras": ["Thành Tân Sở nằm trên vùng đồi đất đỏ bazan xứ Cùa, nay thuộc thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị. Năm 1883, phe chủ chiến của triều Nguyễn cho khởi công xây dựng thành làm kinh đô dự phòng, chuẩn bị cho cuộc kháng chiến lâu dài chống thực dân Pháp.", "[Nơi khởi phát phong trào Cần Vương]", "Sau biến cố kinh thành Huế thất thủ năm 1885, vua Hàm Nghi cùng Phụ chính đại thần Tôn Thất Thuyết rời kinh thành. Ngày 10/7/1885, đoàn hộ tống nhà vua khoảng 500 người từ thành Quảng Trị lên đến Tân Sở. Ba ngày sau, ngày 13/7/1885, Chiếu Cần Vương được ban ra ngay tại đây, kêu gọi quan lại, sĩ phu và Nhân dân đứng lên giúp vua cứu nước.", "Lời hiệu triệu ấy đã khởi nguồn cho phong trào yêu nước với hàng trăm cuộc khởi nghĩa, quy tụ hàng vạn sĩ phu và Nhân dân đứng lên chống thực dân Pháp cuối thế kỷ XIX, đầu thế kỷ XX. Vùng đất Tân Sở vì thế trở thành một địa chỉ đỏ trong lịch sử đấu tranh giữ nước của dân tộc.", "[Từ dấu tích xưa đến không gian tưởng niệm hôm nay]", "Thành Tân Sở được xếp hạng Di tích lịch sử quốc gia năm 1995. Qua thời gian và chiến tranh, dấu tích thành xưa hầu như không còn. Thực hiện chủ trương giữ gìn và phát huy giá trị di sản, tỉnh Quảng Trị đã xây dựng Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương ngay trong khu di tích. Công trình khánh thành tháng 7/2020, đúng dịp kỷ niệm 135 năm ngày ban Chiếu Cần Vương. Toàn khu di tích hiện có diện tích 25,4 ha.", "Hằng năm, vào ngày 13/7, Đảng bộ, chính quyền và Nhân dân địa phương tổ chức dâng hương tưởng niệm vua Hàm Nghi và các bậc tiền nhân. Thôn mới sau sắp xếp đơn vị hành chính được đặt tên Tân Sở cũng để gợi nhớ vùng đất lịch sử này. Giữ gìn di tích, tiếp nối truyền thống yêu nước là niềm tự hào và trách nhiệm của mỗi người dân vùng Cùa hôm nay."], "facts": []}, {"id": "den-tho-ham-nghi", "tag": "Di tích", "date": "", "title": "Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương", "text": "Công trình mang kiến trúc cung đình triều Nguyễn, nơi tri ân vị vua yêu nước và các tướng sĩ Cần Vương, đồng thời là địa chỉ giáo dục truyền thống cho các thế hệ.", "link": "https://www.tanso.ap.vn/bai/den-tho-ham-nghi/", "paras": ["Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương được xây dựng trong khuôn viên Di tích quốc gia Thành Tân Sở. Công trình khởi công ngày 13/7/2018, khánh thành tháng 7/2020, rộng khoảng 3 ha, thiết kế mô phỏng kiến trúc thời Nguyễn với chính điện 5 gian uy nghiêm.", "Ngày 12/7/2020, tỉnh Quảng Trị tổ chức lễ cung rước long vị vua Hàm Nghi từ Thế Miếu trong Hoàng thành Huế về an vị tại đền, cùng bài vị các tướng sĩ Cần Vương. Ngày 7/11/2024, không gian trưng bày hiện vật, tư liệu về vua Hàm Nghi và phong trào Cần Vương được khai trương; hậu duệ nhà vua trao tặng những kỷ vật vua từng sử dụng như đũa hải mã, bộ tiềm, ống tăm, ống điếu. Tại đây còn trưng bày 29 bức tranh bản sao do nhà vua vẽ trong thời gian bị lưu đày ở Alger.", "[Địa chỉ đỏ giáo dục truyền thống]", "Đền thờ là nơi tổ chức lễ kỷ niệm ngày ban Chiếu Cần Vương 13/7 hằng năm, Tết trồng cây “Đời đời nhớ ơn Bác Hồ”, và nhiều hoạt động về nguồn của cán bộ, đoàn viên, học sinh trong và ngoài tỉnh. Mỗi chuyến tham quan là một bài học lịch sử sinh động về lòng yêu nước, ý chí độc lập, tự cường của dân tộc.", "[Nét đẹp áo dài bên di tích]", "Không gian trang nghiêm của đền cũng là nơi chị em phụ nữ địa phương tổ chức các hoạt động tôn vinh áo dài truyền thống, góp phần quảng bá hình ảnh di tích và vùng đất Cùa tới du khách.", "Gìn giữ, tôn tạo và phát huy giá trị đền thờ gắn với phát triển du lịch cộng đồng là nhiệm vụ được Đảng bộ, chính quyền và Nhân dân địa phương quan tâm, góp phần đưa Tân Sở trở thành điểm đến văn hóa – lịch sử tiêu biểu của tỉnh Quảng Trị."], "facts": []}, {"id": "bia-chieu-can-vuong", "tag": "Di tích", "date": "", "title": "Bia đá khắc Chiếu Cần Vương tại Thành Tân Sở", "text": "Tấm bia granite nặng hơn 11 tấn, khắc toàn văn Chiếu Cần Vương bằng chữ Hán và chữ Việt, do con em quê hương Cam Lộ tự nguyện đóng góp.", "link": "https://www.tanso.ap.vn/bai/bia-chieu-can-vuong/", "paras": ["Tháng 12/2025, một tấm bia đá granite khắc toàn văn Chiếu Cần Vương được đặt trang trọng trong khuôn viên Đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương, thuộc Di tích quốc gia Thành Tân Sở.", "Bia rộng 4,2 m, cao 2,6 m, dày 0,7 m, nặng hơn 11 tấn. Nội dung chiếu được khắc song ngữ: chữ Hán (nguyên bản) và chữ Việt, nổi bật với dòng chữ màu vàng. Tổng kinh phí khoảng 300 triệu đồng, do nhiều người con quê hương Cam Lộ đang sinh sống, làm việc tại tỉnh Quảng Trị tự nguyện đóng góp.", "[Lưu giữ văn kiện lịch sử, giáo dục lòng yêu nước]", "Theo Ban quản lý di tích, việc khắc song ngữ vừa bảo tồn nguyên vẹn giá trị gốc của văn kiện, vừa giúp người dân, nhất là thế hệ trẻ, dễ dàng tiếp cận. Tấm bia không chỉ là công trình trưng bày mà còn là tư liệu giáo dục truyền thống yêu nước.", "Chiếu Cần Vương là lời hiệu triệu thiêng liêng trong giờ phút Tổ quốc lâm nguy, là di sản quý báu về tinh thần bất khuất chống giặc ngoại xâm của dân tộc. Tấm bia hôm nay là minh chứng cho truyền thống “uống nước nhớ nguồn” và sự đồng lòng của con em quê hương hướng về cội nguồn lịch sử."], "facts": []}, {"id": "trung-tam-van-hoa-tan-so", "tag": "Thiết chế văn hóa", "date": "", "title": "Trung tâm Văn hóa và Học tập cộng đồng thôn Tân Sở", "text": "Ngôi nhà chung của bà con thôn Tân Sở: nơi sinh hoạt chính trị, hội họp, học tập và vui chơi văn hóa, thể thao của cộng đồng.", "link": "https://www.tanso.ap.vn/bai/trung-tam-van-hoa-tan-so/", "paras": ["Sau sắp xếp đơn vị hành chính, xã Cam Lộ có 17 thôn. Thôn Tân Sở được đặt tên để gợi nhớ thành Tân Sở, nơi vua Hàm Nghi ban Chiếu Cần Vương hiệu triệu sĩ phu và Nhân dân đứng lên chống thực dân Pháp. Cái tên ấy nhắc mỗi người dân sống xứng đáng với truyền thống của quê hương.", "[Một thiết chế, nhiều chức năng]", "Trung tâm Văn hóa và Học tập cộng đồng thôn Tân Sở kết hợp hai chức năng nhà văn hóa và trung tâm học tập cộng đồng, phù hợp chủ trương của ngành văn hóa tỉnh nhằm để thiết chế cơ sở hoạt động hiệu quả hơn. Đây là nơi Chi bộ, Ban điều hành thôn và các chi hội đoàn thể tổ chức sinh hoạt, triển khai chủ trương của Đảng, chính sách, pháp luật của Nhà nước đến từng hộ dân.", "Trung tâm cũng là nơi bà con học tập, chuyển giao tiến bộ kỹ thuật trong sản xuất; tổ chức các hoạt động văn nghệ, thể dục thể thao, đọc sách và vui chơi cho thiếu nhi; góp phần thực hiện phong trào “Toàn dân đoàn kết xây dựng đời sống văn hóa” và xây dựng nông thôn mới kiểu mẫu.", "[Nơi thực hành dân chủ ở cơ sở]", "Ngày 29/11/2026, tại đây đã diễn ra Hội nghị bầu cử Trưởng thôn Tân Sở trong không khí dân chủ, đoàn kết. Khẩu hiệu treo trước hội trường nêu rõ yêu cầu lựa chọn người có phẩm chất, năng lực, uy tín và trách nhiệm để đảm nhiệm chức danh Trưởng thôn – thể hiện tinh thần “dân biết, dân bàn, dân làm, dân kiểm tra, dân giám sát, dân thụ hưởng”."], "facts": []}, {"id": "duong-hoa-tan-so", "tag": "Nông thôn mới", "date": "", "title": "Đường hoa – nét đẹp làng quê Tân Sở", "text": "Những con đường rực sắc hoa huỳnh anh và hàng cây lá màu là thành quả của tinh thần chung sức xây dựng nông thôn mới kiểu mẫu trên quê hương Cam Lộ.", "link": "https://www.tanso.ap.vn/bai/duong-hoa-tan-so/", "paras": ["Cam Lộ là huyện đầu tiên của tỉnh Quảng Trị đạt chuẩn nông thôn mới. Trong quá trình xây dựng nông thôn mới nâng cao, kiểu mẫu, địa phương xác định mỗi làng quê phải có hình mẫu và bản sắc riêng, trong đó đường hoa là một nét đặc trưng.", "Đại hội Đảng bộ xã Cam Lộ lần thứ I, nhiệm kỳ 2025–2030, đề ra mục tiêu xây dựng xã đạt chuẩn nông thôn mới kiểu mẫu. Hưởng ứng chủ trương đó, bà con thôn Tân Sở và các thôn trong xã cùng trồng hoa, cây cảnh, cây bóng mát hai bên đường, chung tay giữ đường làng ngõ xóm “sáng – xanh – sạch – đẹp”.", "[Mỗi hộ một đoạn đường, mỗi người một khóm hoa]", "Đường hoa không chỉ làm đẹp cảnh quan mà còn thể hiện ý thức tự quản, tinh thần đoàn kết của cộng đồng. Bà con chăm sóc hàng hoa trước ngõ nhà mình; các chi hội, đoàn thể cùng ra quân phát quang, vệ sinh, cắt tỉa, giữ cho đường làng luôn xanh, sạch, đẹp.", "Từ những con đường hoa, diện mạo làng quê Tân Sở ngày càng khang trang, văn minh, góp phần tạo cảnh quan cho du khách về thăm di tích Thành Tân Sở và đền thờ vua Hàm Nghi."], "facts": []}, {"id": "ho-tieu-cua", "tag": "OCOP", "date": "", "title": "Hồ tiêu Cùa – hạt chắc, cay nồng trên đất đỏ bazan", "text": "Vùng Cùa nằm trong vùng chỉ dẫn địa lý hồ tiêu Quảng Trị; tiêu Cùa hạt chắc, nhiều tinh dầu, vị cay nồng, được ưa chuộng trong và ngoài tỉnh.", "link": "https://www.tanso.ap.vn/bai/ho-tieu-cua/", "paras": ["Xứ Cùa là tên gọi thân thương của vùng đất hai xã Cam Chính và Cam Nghĩa cũ, nay thuộc xã Cam Lộ. Sau ngày quê hương giải phóng, vùng đất đỏ bazan nơi đây được quy hoạch thành vùng trọng điểm trồng hồ tiêu của huyện Cam Lộ.", "Nhờ thổ nhưỡng và khí hậu phù hợp, tiêu Cùa có hạt chắc, hàm lượng tinh dầu cao, vị cay nồng, thơm riêng. Cam Chính, Cam Nghĩa (cũ) nằm trong khu vực địa lý được bảo hộ chỉ dẫn địa lý hạt tiêu Quảng Trị. Người trồng tiêu ở đây theo truyền thống cho tiêu leo trên trụ sống, vừa bền cây vừa tạo bóng mát cho vườn.", "[Liên kết sản xuất, nâng tầm thương hiệu]", "Hợp tác xã nông nghiệp dịch vụ hồ tiêu Cùa đóng vai trò cầu nối giữa nông dân, chính quyền và thị trường: hỗ trợ kỹ thuật canh tác, kiểm tra, giám sát quy trình sản xuất và kết nối tiêu thụ. Năm 2019, sản phẩm hồ tiêu của hợp tác xã được UBND tỉnh Quảng Trị chứng nhận sản phẩm OCOP.", "Phát triển hồ tiêu theo hướng an toàn, gắn sản xuất với chế biến và xây dựng thương hiệu là hướng đi bền vững, giúp bà con vùng Cùa nâng cao thu nhập, góp phần xây dựng nông thôn mới."], "facts": []}, {"id": "che-co-thu-cua", "tag": "Đặc sản", "date": "", "title": "Chè cổ thụ xứ Cùa – báu vật xanh của vùng đất đỏ", "text": "Những vườn chè cao 5–7 m, nhiều gốc trên trăm năm tuổi, được truyền qua nhiều thế hệ; muốn hái lá phải bắc thang.", "link": "https://www.tanso.ap.vn/bai/che-co-thu-cua/", "paras": ["Vùng Cùa còn nhiều vườn chè có tuổi 70–100 năm, không ít cây được trồng từ hơn 150 năm trước. Riêng xã Cam Chính (cũ) có hơn 100 hộ còn giữ chè cổ thụ, nhiều hộ sở hữu hàng trăm gốc trên trăm tuổi. Có vườn ở thôn Mai Lộc 3 (cũ) còn hơn 1.000 gốc chè trên 200 năm tuổi, đã qua 4 thế hệ chăm giữ.", "Khác với những đồi chè thấp quen thuộc, chè cổ thụ xứ Cùa vươn cao 5–7 m. Muốn hái được lá, bà con phải bắc thang để cắt. Lá chè già có màu xanh đậm, giòn, vò trong tay nghe lạo xạo, cho nước thơm ngon, đậm đà.", "[Chè Cùa và nước giếng cổ]", "Người dân nơi đây có câu: chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng. Bát chè xanh đã trở thành nét văn hóa ẩm thực, là thức uống mời khách quen thuộc của mỗi gia đình xứ Cùa.", "Bảo tồn vườn chè cổ thụ gắn với phát triển du lịch cộng đồng đang được địa phương quan tâm, để báu vật xanh của cha ông tiếp tục được gìn giữ và mang lại giá trị kinh tế cho bà con."], "facts": []}, {"id": "ga-cua", "tag": "Đặc sản", "date": "", "title": "Gà Cùa – “ngày ăn mối, tối ngủ cây”", "text": "Giống gà địa phương nuôi thả trên đồi, tự kiếm mồi ban ngày, tối bay lên cây ngủ; thịt săn chắc, thơm ngọt, là đặc sản nổi tiếng của vùng Cùa.", "link": "https://www.tanso.ap.vn/bai/ga-cua/", "paras": ["Gà Cùa là giống gà địa phương được bà con xứ Cùa nuôi thả trên vùng gò đồi, dưới những vườn cao su, hồ tiêu, vườn mít. Ban ngày gà tự tìm thức ăn tự nhiên, chủ yếu là côn trùng, mối; chiều tối tự về rồi bay lên cành cây trong vườn để ngủ. Đặc điểm “ngày ăn mối, tối ngủ cây” làm nên thịt gà săn chắc, thơm ngon khó lẫn.", "Cách thưởng thức được ưa chuộng nhất là luộc nguyên con, chấm muối ớt trộn lá chanh, để giữ trọn vị ngọt tự nhiên. Gà nướng muối ớt cũng là món được nhiều thực khách yêu thích.", "[Từ chăn nuôi nông hộ đến sản phẩm hàng hóa]", "Được tỉnh và địa phương hỗ trợ tập huấn, chuyển giao quy trình chăn nuôi an toàn sinh học, nhiều hộ đã mở rộng quy mô, quây lưới thả vườn, phát triển theo chuỗi giá trị. Theo số liệu được báo chí nêu, tổng đàn gà vùng Cùa khoảng 90.000 con, sản lượng gần 100 tấn. Gà Cùa đang được định hướng xây dựng thương hiệu, tham gia chương trình OCOP.", "Gà Cùa cùng hồ tiêu, chè cổ thụ và các sản vật xứ Cùa là nguồn lực để bà con phát triển kinh tế, gắn với du lịch cộng đồng về với vùng đất lịch sử Tân Sở."], "facts": []}, {"id": "ga-nau-nem", "tag": "Ẩm thực", "date": "", "title": "Gà nấu ném – hương vị quê hương từ gà và củ ném vùng Cùa", "text": "Củ ném thơm hăng nấu cùng gà Cùa thả đồi thành món gà nấu ném – món đặc trưng nhất của bữa cơm quê Tân Sở.", "link": "https://www.tanso.ap.vn/bai/ga-nau-nem/", "paras": ["Trong căn bếp của người Quảng Trị, củ ném thơm hăng là thứ gia vị không thể thiếu. Đem củ ném nấu với gà Cùa thả đồi thì được món gà nấu ném, món đặc trưng nhất của bữa cơm quê Tân Sở.", "[Củ ném – hồn vị của bếp quê]", "Củ ném, có nơi gọi là hạt nén, củ nén hay hành tăm, là gia vị phổ biến ở miền Trung, trong đó có Quảng Trị. Củ nhỏ bằng đầu ngón tay, đập dập ra là mùi thơm hăng bốc lên, phi lên thì dậy mùi cả gian bếp. Củ ném có mặt trong nhiều món quen thuộc: bánh canh cá lóc, mì Quảng gà, cháo lòng, các món kho, món xào. Với người Quảng Trị đi xa, gói củ ném mẹ gửi theo sau mỗi dịp Tết là cả một trời thương nhớ.", "Cây ném được trồng nhiều trên vùng cát ven biển Hải Lăng, Triệu Phong, Gio Linh, Vĩnh Linh. Theo nghiên cứu của Đại học Huế (khảo sát giai đoạn 2010–2014), ném được trồng chủ yếu từ ngày 1/9 đến 20/9, năng suất khoảng 5,9–6,4 tấn/ha; lãi bình quân khoảng 156 triệu đồng/ha, gấp 3,5–5 lần khoai lang, đậu đỗ hay dưa. Ở Hải Lăng, ném đã có nhãn hiệu tập thể với 13 hợp tác xã cùng tham gia sản xuất. Từ đồng đất quê hương, củ ném đã trở thành cây trồng giúp bà con nâng cao thu nhập.", "[Gà nấu ném – món đặc trưng của quê hương]", "Ngon nhất là gà Cùa, giống gà “ngày ăn mối, tối ngủ cây”, thịt săn chắc, ngọt thơm. Gà làm sạch, chặt miếng vừa ăn, ướp với nước mắm, chút muối và củ ném đập. Bắc nồi lên bếp, phi củ ném cho vàng thơm rồi cho gà vào đảo săn. Thêm ít nước, đun lửa nhỏ liu riu đến khi thịt mềm, nước sánh lại, thấm đều vị mặn mòi, thơm nồng. Nhấc nồi xuống, thêm ít ném phi là hoàn thành.", "Món gà nấu ném có màu vàng óng, mùi ném phi thơm lừng, thịt gà chắc ngọt, ăn với cơm nóng thì không gì bằng. Ngày giỗ, ngày Tết hay khi có khách phương xa về thăm Thành Tân Sở và đền thờ vua Hàm Nghi, nồi gà nấu ném luôn là món người Cùa đãi khách.", "[Giữ gìn hương vị, phát triển sản vật]", "Gà Cùa và củ ném là sản vật của đất và công sức của bà con nông dân. Gìn giữ món ăn truyền thống, gắn với xây dựng thương hiệu nông sản và phát triển du lịch cộng đồng là cách để quê hương Tân Sở giữ bản sắc, nâng cao đời sống, góp phần xây dựng nông thôn mới ngày càng giàu đẹp, văn minh."], "facts": []}, {"id": "nuoc-uong-tan-so", "tag": "Sản phẩm", "date": "", "title": "Nước uống Tân Sở – từ mạch nguồn xứ Cùa đến sản phẩm mang tên quê hương", "text": "Cơ sở sản xuất nước uống Đức Dũng trên quê hương Tân Sở đưa ra thị trường sản phẩm nước uống đóng bình, đóng chai mang thương hiệu TÂN SỞ.", "link": "https://www.tanso.ap.vn/bai/nuoc-uong-tan-so/", "paras": ["[Vùng đất của những mạch nước trong lành]", "Xứ Cùa nổi tiếng với hệ thống khoảng 15 giếng cổ kiểu Chăm, xây bằng đá ong, lót gỗ trai, có tuổi khoảng 5 thế kỷ. Nước giếng quanh năm không cạn, trong vắt, mát về hè, ấm về đông. Năm 1885, quân lính đã lấy nước từ các giếng trong vùng để phục vụ vua Hàm Nghi khi nhà vua ở thành Tân Sở.", "[Sản phẩm mang tên quê hương]", "Tiếp nối niềm tự hào về nguồn nước quê hương, Cơ sở sản xuất nước uống Đức Dũng đặt tên sản phẩm là TÂN SỞ, với khẩu hiệu “Ngon ngọt đến giọt cuối cùng”. Cơ sở sản xuất nước uống đóng bình và đóng chai, phục vụ nhu cầu nước uống hằng ngày của bà con.", "Theo quy định, nước uống đóng chai, đóng bình phải được sản xuất tại cơ sở đủ điều kiện an toàn thực phẩm và công bố đạt Quy chuẩn kỹ thuật quốc gia QCVN 6-1:2010/BYT. Việc giữ vững chất lượng, minh bạch nguồn gốc là cách để sản phẩm mang tên Tân Sở xứng đáng với vùng đất lịch sử.", "[Bát chè Cùa với nước Tân Sở]", "Người xứ Cùa vẫn nói chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng. Nay, ly chè xanh pha bằng nước uống Tân Sở tiếp nối nét văn hóa ấy trong đời sống hằng ngày."], "facts": [["Cơ sở sản xuất", "Cơ sở sản xuất nước uống Đức Dũng"], ["Thương hiệu", "TÂN SỞ – Cùa"], ["Khẩu hiệu", "Ngon ngọt đến giọt cuối cùng"], ["Địa chỉ", "An Trung, Cam Chính, Cam Lộ (theo biển hiệu; nay thuộc xã Cam Lộ, tỉnh Quảng Trị)"], ["Sản phẩm", "Nước uống đóng bình, đóng chai"], ["Điện thoại", "0917.672.686 – 0977.691.751"], ["Giấy chứng nhận ATTP, công bố hợp quy", ""]]}, {"id": "gieng-co-cua", "tag": "Di sản", "date": "", "title": "Giếng cổ ở Cùa", "text": "Khoảng 15 giếng cổ kiểu Chăm xây bằng đá ong, lót gỗ trai, nước quanh năm không cạn, mát về hè, ấm về đông. Năm 1885, nước giếng nơi đây từng được lấy phục vụ vua Hàm Nghi khi ở thành Tân Sở.", "link": "https://www.tanso.ap.vn/bai/gieng-co-cua/", "paras": ["Cùa là tên gọi xưa của vùng đất gồm hai xã Cam Chính và Cam Nghĩa cũ, nay thuộc xã Cam Lộ, tỉnh Quảng Trị. Bên cạnh hồ tiêu, gà Cùa và những vườn chè cổ thụ, xứ Cùa còn giữ một di sản ít nơi có được: hệ thống giếng cổ đã nuôi sống nhiều thế hệ người dân.", "Theo khảo sát bước đầu, vùng Cùa hiện còn khoảng 15 giếng cổ. Riêng xã Cam Chính, bản đồ làng vẽ năm 1900 đã ghi 11 giếng. Người cao tuổi kể giếng ở thôn Bảng Sơn, quen gọi là giếng Cây Phượng, có tuổi khoảng 500 năm; giới nghiên cứu cũng cho rằng các giếng có niên đại khoảng 5 thế kỷ và mang dấu ấn kỹ thuật của người Chăm.", "Giếng thường được xây ở chân đồi để đón mạch nước ngầm, lưng tựa đồi đất đỏ, mặt hướng ra ruộng đồng. Thành giếng xếp bằng đá ong (đá tổ ong), đáy lót gỗ trai – những vật liệu bền bỉ với thời gian; nhiều giếng còn nguyên lớp đáy gỗ trai hai tầng. Mỗi giếng thường chia hai ngăn, một ngăn lấy nước uống, một ngăn để tắm giặt.", "Điều đặc biệt là nước giếng quanh năm không cạn, kể cả những mùa nắng hạn kéo dài; nước trong, mát về mùa hè và ấm về mùa đông. Người dân vùng Cùa có câu: chè vùng Cùa om với nước giếng cổ thì ngon không gì bằng.", "Giếng cổ Cùa còn gắn với lịch sử thành Tân Sở. Năm 1885, khi vua Hàm Nghi ở thành Tân Sở thuộc làng Mai Đàn, quân lính đã lấy nước từ các giếng trong vùng để phục vụ nhà vua. Trước khi có nước máy và giếng khoan, đây là nguồn nước chính của cả làng; người xưa coi giếng là “long mạch” của làng.", "Qua chiến tranh và thiên tai, nhiều giếng từng bị vùi lấp. Những năm gần đây, người dân, con em xa quê cùng chính quyền địa phương đã chung tay phục dựng. Giếng Đình (thôn Mai Đàn, Mai Lộc 2) được khôi phục năm 2024 với gần 100 triệu đồng do người dân và cán bộ đóng góp; giếng Bảng Sơn cũng được người dân Mai Lộc 2 và Mai Đàn phục dựng trong năm 2024. Riêng giếng Cây Phượng, bà con và con em xa quê đã góp gần 120 triệu đồng cùng hàng trăm ngày công trong 5 năm. Mỗi giếng cần khoảng 50–100 triệu đồng để phục dựng.", "Nghị quyết Đại hội Đảng bộ xã Cam Chính nhiệm kỳ 2025–2030 xác định phục dựng giếng cổ là một nhiệm vụ ưu tiên theo phương châm Nhà nước và Nhân dân cùng làm. Địa phương định hướng kết nối giếng cổ với đền thờ vua Hàm Nghi, các vườn chè cổ thụ và ẩm thực gà Cùa để phát triển du lịch cộng đồng."], "facts": []}, {"id": "", "tag": "Thông báo", "date": "28/11/2026", "title": "Trang thông tin điện tử thôn Tân Sở chạy thử nghiệm", "text": "Bà con có ý kiến về nội dung, hình ảnh của trang xin gửi qua mục Gửi ý kiến - Góp ý.", "link": "https://www.tanso.ap.vn/#gop-y", "paras": [], "facts": []}, {"id": "", "tag": "Văn hóa – Lịch sử", "date": "23/07/2026", "title": "Tên thôn gợi nhớ thành Tân Sở", "text": "Sau sắp xếp đơn vị hành chính, thôn Tân Sở ở xã Cam Lộ được đặt tên để gợi nhớ thành Tân Sở, nơi vua Hàm Nghi ban chiếu Cần Vương. (Báo Quảng Trị)", "link": "https://baomoi.com/ten-lang-o-lai-c55675143.epi", "paras": [], "facts": []}, {"id": "", "tag": "Tin tức sự kiện", "date": "23/12/2025", "title": "Khắc chiếu Cần Vương lên bia đá hơn 11 tấn", "text": "Tấm bia granite khắc toàn văn chiếu Cần Vương bằng chữ Hán và chữ Việt được đặt tại đền thờ vua Hàm Nghi, do con em Cam Lộ đóng góp. (Tuổi Trẻ)", "link": "https://tuoitre.vn/khac-chieu-can-vuong-len-bia-da-11-tan-2025122310424556.htm", "paras": [], "facts": []}, {"id": "", "tag": "Tin tức sự kiện", "date": "13/07/2025", "title": "Kỷ niệm 140 năm ngày vua Hàm Nghi ban chiếu Cần Vương", "text": "UBND xã Cam Lộ tổ chức lễ kỷ niệm tại đền thờ vua Hàm Nghi và các tướng sĩ Cần Vương, thuộc Di tích quốc gia Thành Tân Sở. (Nhân Dân)", "link": "https://nhandan.vn/ocop/ky-niem-140-nam-ngay-vua-ham-nghi-ban-chieu-can-vuong-post893453.html", "paras": [], "facts": []}, {"id": "", "tag": "Văn hóa – Lịch sử", "date": "07/11/2024", "title": "Tiếp nhận kỷ vật của vua Hàm Nghi tại Thành Tân Sở", "text": "Hậu duệ nhà vua trao tặng đôi đũa hải mã, bộ tiềm, ống tăm và ống điếu; khai trương không gian trưng bày hiện vật về phong trào Cần Vương. (Tuổi Trẻ)", "link": "https://tuoitre.vn/tiep-nhan-doi-dua-hai-ma-bo-tiem-ong-dieu-tung-duoc-vua-ham-nghi-su-dung-20241107135348353.htm", "paras": [], "facts": []}];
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
const STOPW = new Set('la gi cua va cho toi voi cac nhung mot co khong the nao ve o dau bao nhieu xin hoi ban oi duoc nhe thi ma nay do khi nao sao vay a u tai giup minh em anh chi chu bac co di cho biet xem tim'.split(' '));

const stripMention = raw => {
  let s = clean(raw, 500);
  s = s.replace(/^@(?:bot\s*th[oô]n\s*t[aâ]n\s*s[oở]|bot\.ejrncpqk|bot[^\s,.:;!?]*)\s*[,.:;-]*\s*/i, '');
  s = s.replace(/^bot\s*th[oô]n\s*t[aâ]n\s*s[oở]\s*[,.:;-]*\s*/i, '');
  return s.trim();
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

const fetchTxt = async (u, ua, ms = 5500) => {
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

const askGeminiOnline = async (q, localHint, webContext = '') => {
  const key = clean(process.env.GEMINI_API_KEY, 120);
  if (!key) return '';
  const villageCtx = 'Bối cảnh cố định: Thôn Tân Sở thuộc xã Cam Lộ, tỉnh Quảng Trị (vùng Cùa), có 507 hộ, 1.566 nhân khẩu, 3 xóm, 64 đảng viên; nơi có Di tích lịch sử quốc gia Thành Tân Sở & Đền thờ vua Hàm Nghi (ban Chiếu Cần Vương ngày 13/7/1885). Bí thư Chi bộ: Mai Thị Hằng (0947 539 045); Phó Bí thư Chi bộ / Trưởng thôn: Nguyễn Ngọc Thanh (0906 556 123). Đặc sản: hồ tiêu Cùa, gà Cùa, gà nấu ném, chè cổ thụ, giếng cổ, cao dược liệu Định Sơn. Website chính thức: https://www.tanso.ap.vn.';
  const sys = `Bạn là Trợ lý AI thông minh của thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị. ${villageCtx} Quy tắc trả lời: viết tiếng Việt tự nhiên, ngắn gọn, chính xác, lịch sự, dễ đọc trên Zalo (dưới 1500 ký tự). KHÔNG dùng ký tự markdown ** hay ###; dùng gạch đầu dòng (•) và biểu tượng phù hợp. Nếu có dữ liệu tìm kiếm web đính kèm, hãy tổng hợp ngắn gọn, chính xác từ đó và giữ lại 1–2 đường link nguồn quan trọng.`;
  const partsIn = [];
  if (localHint) partsIn.push(`Thông tin liên quan từ tanso.ap.vn:\n${localHint}`);
  if (webContext) partsIn.push(`Kết quả tìm kiếm trực tuyến mới nhất:\n${webContext}`);
  partsIn.push(`Câu hỏi của người dùng: ${q}`);
  const prompt = partsIn.join('\n\n');

  const pref = clean(process.env.GEMINI_MODEL, 60);
  const callModel = async (model, useSearch) => {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 11000);
    try {
      const payload = {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: 800, temperature: 0.35 },
      };
      if (useSearch) payload.tools = [{ google_search: {} }];
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      if (!r.ok) return '';
      const d = await r.json();
      let txt = (d?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (!txt) return '';
      txt = txt.replace(/\*\*(.*?)\*\*/g, '$1').replace(/^#{1,4}\s+/gm, '').trim();
      const chunks = d?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const srcs = chunks.map(c => c.web).filter(w => w?.uri && w?.title).filter((w, i, a) => a.findIndex(x => x.uri === w.uri) === i).slice(0, 3);
      return txt + (srcs.length ? '\n\n🔗 Nguồn tham khảo:\n' + srcs.map(s => `• ${s.title}: ${s.uri}`).join('\n') : '');
    } catch (e) { return ''; } finally { clearTimeout(tm); }
  };

  if (!webContext) {
    const models = [...new Set([pref, 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))];
    for (const m of models) {
      const ans = await callModel(m, true);
      if (ans) return ans;
    }
    return '';
  }
  const modelsNoTool = [...new Set([pref, 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'].filter(Boolean))];
  for (const m of modelsNoTool) {
    const ans = await callModel(m, false);
    if (ans) return ans;
  }
  return '';
};

const searchWebOnline = async (q, localDoc) => {
  const localHint = localDoc ? `${localDoc.title}: ${localDoc.text} (${localDoc.link})` : '';
  const aiDirect = await askGeminiOnline(q, localHint);
  if (aiDirect) return aiDirect.slice(0, 1950);

  const isNewsLike = has(q, 'hôm nay', 'mới nhất', 'giá', 'tin tức', 'thời sự', '2026', '2025', 'chính sách', 'nghị định', 'bão', 'mưa lũ', 'bóng đá', 'xổ số');
  const [bnews, gnews, ddg, wiki] = await Promise.all([
    searchBingNews(q),
    searchGNews(q),
    searchDDG(q),
    isNewsLike ? Promise.resolve(null) : searchWiki(q),
  ]);
  const news = bnews.length ? bnews : gnews;

  const ctxParts = [];
  if (wiki) ctxParts.push(`Wikipedia (${wiki.title}): ${wiki.extract} (${wiki.link})`);
  if (ddg.length) ctxParts.push('Kết quả web:\n' + ddg.slice(0, 3).map(x => `- ${x.title}: ${x.snip} (${x.link})`).join('\n'));
  if (news.length) ctxParts.push('Tin mới:\n' + news.slice(0, 4).map(x => `- ${x.title} (${x.date}): ${x.desc} (${x.link})`).join('\n'));
  const aiSynth = await askGeminiOnline(q, localHint, ctxParts.join('\n\n') || 'Không có kết quả tìm kiếm phụ, hãy trả lời bằng kiến thức chính xác của bạn.');
  if (aiSynth) return aiSynth.slice(0, 1950);

  const parts = [`🔎 KẾT QUẢ TÌM KIẾM TRÊN MẠNG: “${q}”`];
  if (wiki) {
    parts.push(`\n📚 ${wiki.title} (Wikipedia):\n${wiki.extract}\n🔗 ${wiki.link}`);
  }
  if (ddg.length) {
    parts.push('\n🌐 Thông tin tìm thấy trên web:');
    for (const [i, x] of ddg.slice(0, wiki ? 2 : 3).entries()) {
      parts.push(`${i + 1}. ${x.title}${x.snip ? '\n   ' + x.snip : ''}\n   ${x.link}`);
    }
  }
  if (news.length) {
    parts.push('\n📰 Tin mới liên quan trên mạng:');
    for (const [i, x] of news.slice(0, wiki || ddg.length ? 3 : 5).entries()) {
      parts.push(`${i + 1}. ${x.title}${x.date ? ` (${x.date})` : ''}${x.desc && !ddg.length ? '\n   ' + x.desc : ''}\n   ${x.link}`);
    }
  }
  if (localDoc) {
    parts.push(`\n📌 Bài viết liên quan trên web thôn Tân Sở:\n• ${localDoc.title}\n  ${localDoc.link}`);
  }
  if (parts.length === 1) {
    return `Chưa tìm thấy kết quả phù hợp cho “${q}”. Anh/chị xem thêm trực tiếp trên Google:\nhttps://www.google.com/search?q=${encodeURIComponent(q)}`;
  }
  parts.push(`\n🔍 Xem thêm trên Google: https://www.google.com/search?q=${encodeURIComponent(q)}`);
  return parts.join('\n').slice(0, 1950);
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
    if (ws.length > 1 && fullN.includes(ws.join(' '))) sc += 4;
    if (sc > bestSc) { bestSc = sc; best = d; }
  }
  if (!best || bestSc < Math.max(3, ws.length + 1)) return null;
  // Chọn đoạn văn khớp nhất trong bài để trả lời có chiều sâu
  const paras = (best.paras || []).filter(p => !p.startsWith('[') && p.length > 40);
  const topPara = paras.map(p => ({ p, s: ws.reduce((t, w) => t + (nv(p).includes(w) ? 1 : 0), 0) })).sort((a, b) => b.s - a.s)[0];
  return { doc: best, bestPara: topPara && topPara.s > 0 ? topPara.p : (paras[0] || '') };
};

const answerSmart = async (rawText, chatId, chatType, senderName) => {
  const q = stripMention(rawText);
  const nq = nv(q);

  // 1. Lệnh lấy mã chat_id / kết nối
  if (!q || has(q, '/layid', 'lay id', 'chat_id', 'ma nhom', 'ma nhan tin', 'ket noi')) {
    return [
      `👋 Xin chào${senderName ? ' ' + senderName : ''}! Tôi là Trợ lý thông minh của thôn Tân Sở (${SITE}).`,
      `• Mã nhận tin (chat_id): ${chatId} (${chatType === 'GROUP' ? 'Nhóm Zalo' : 'Zalo cá nhân'})`,
      'Anh/chị có thể hỏi bất kỳ thông tin nào trên web thôn (VD: "biểu dương đảng viên 2026", "sđt trưởng thôn", "số liệu thôn", "thời tiết hôm nay", "ca khúc Cùa Trong Tim", "gà nấu ném", "xem góp ý", "tin thời sự"...).',
    ].join('\n');
  }

  // 2. Chào hỏi / Hướng dẫn sử dụng
  if (/^(xin chao|chao|hello|hi|\/start|menu|huong dan|help|ban lam duoc gi|tro giup)[!?. ]*$/i.test(nq)) {
    return [
      `👋 Xin chào${senderName ? ' ' + senderName : ''}! Tôi là Trợ lý điện tử thôn Tân Sở (xã Cam Lộ, Quảng Trị).`,
      'Anh/chị có thể hỏi tôi ngay tại đây:',
      '1️⃣ Cán bộ & SĐT: "sđt bí thư", "trưởng thôn", "ban điều hành"',
      '2️⃣ Số liệu thôn: "số liệu thôn", "bao nhiêu hộ", "diện tích hồ tiêu"',
      '3️⃣ Tin nổi bật thôn: "biểu dương đảng viên 2026", "tin mới trên web", "Cùa Trong Tim"',
      '4️⃣ Văn hóa – Đặc sản: "Thành Tân Sở", "Đền thờ vua Hàm Nghi", "gà nấu ném", "chè cổ thụ", "giếng cổ"',
      '5️⃣ Thời tiết & Hòm thư: "thời tiết hôm nay", "xem góp ý", "tra cứu GY-..."',
      '6️⃣ Tìm kiếm trên mạng (như Google): hỏi bất kỳ chủ đề nào (VD: "giá hồ tiêu hôm nay", "cách trị bệnh cho gà", "luật đất đai", "tìm ...").',
      `🌐 Trang web chính thức: ${SITE}/`,
    ].join('\n');
  }

  // 2b. Nếu người dùng chủ động ra lệnh tìm trên mạng ("google ...", "tìm trên mạng ...", "tìm kiếm ...")
  const forceWebM = q.match(/^(?:google|tìm trên mạng|tim tren mang|tìm kiếm|tim kiem|search|tra cứu trên mạng)\s*[:,-]?\s*(.+)$/i);
  if (forceWebM && forceWebM[1].trim().length >= 2) {
    const subQ = forceWebM[1].trim();
    const localHit = searchDocs(subQ);
    return await searchWebOnline(subQ, localHit?.doc || null);
  }

  // 2c. Các yêu cầu soạn thảo / viết bài / tư vấn tổng hợp -> chuyển thẳng cho Gemini AI
  if (process.env.GEMINI_API_KEY && has(q, 'viết giúp', 'soạn giúp', 'soạn thảo', 'tóm tắt', 'giải thích', 'tư vấn', 'phân tích', 'so sánh', 'dịch sang', 'gợi ý')) {
    const localHit = searchDocs(q);
    const localCtx = localHit ? `${localHit.doc.title}: ${localHit.doc.text} ${localHit.bestPara || ''}` : '';
    const ai = (await askGeminiOnline(q, localCtx)) || (await askGeminiOnline(q, localCtx, 'Trả lời trực tiếp bằng kiến thức và bối cảnh thôn Tân Sở ở trên.'));
    if (ai) return ai.slice(0, 1950);
  }

  // 3. Tra cứu Hòm thư góp ý hoặc mã phiếu GY-
  if (/GY-\d{6}-\d{3,5}/i.test(q) || has(q, 'xem góp ý', 'hòm thư', 'tình trạng góp ý', 'có bao nhiêu góp ý', 'góp ý mới', 'danh sách góp ý')) {
    return await getFeedbackSummary(q);
  }

  // 4. Thời tiết & Khuyến cáo nông vụ Cam Lộ
  if (has(q, 'thời tiết', 'nhiệt độ', 'có mưa', 'dự báo', 'phun thuốc', 'phơi lúa', 'phơi nông sản', 'trời nắng', 'trời mưa')) {
    return await getWeather();
  }

  // 5. Biểu dương 09 Đảng viên hoàn thành xuất sắc nhiệm vụ năm 2026
  if (has(q, 'xếp loại', 'đảng viên xuất sắc', 'htxsnv', 'biểu dương', '425', '09 đảng viên', '9 đảng viên', 'hoàn thành xuất sắc')) {
    const d = KB_DOCS.find(x => x.id === 'xep-loai-dang-vien-2026');
    if (d && d.honor) {
      const list = d.honor.items.map(([no, name, role]) => `${no}. ${name} – ${role}`).join('\n');
      return [
        '🏅 BIỂU DƯƠNG 09 ĐẢNG VIÊN CHI BỘ THÔN TÂN SỞ HTXSNV NĂM 2026',
        'Theo Quyết định số 425-QĐ/ĐU (07/12/2026) của BTV Đảng ủy xã Cam Lộ: trong 53 Bí thư, Phó Bí thư toàn xã chỉ có 06 đồng chí HTXSNV – Chi bộ thôn Tân Sở là tổ chức Đảng DUY NHẤT toàn xã có cả Bí thư và Phó Bí thư cùng đạt HTXSNV (02/06 toàn xã).',
        '',
        'Danh sách 09 đồng chí được biểu dương:',
        list,
        `👉 Xem đầy đủ & tải ảnh: ${d.link}`,
      ].join('\n');
    }
  }

  // 6. Danh sách tin mới nhất trên web thôn Tân Sở
  if (has(q, 'tin mới trên web', 'bài viết mới', 'bài mới nhất', 'tin của thôn', 'web có gì mới', 'danh sách bài viết')) {
    const top = KB_DOCS.slice(0, 6).map((d, i) => `${i + 1}. ${d.title}${d.date ? ` (${d.date})` : ''}\n   ${d.link}`).join('\n');
    return `📢 BÀI VIẾT MỚI NHẤT TRÊN TANSƠ.AP.VN:\n${top}`;
  }

  // 7. Ca khúc Cùa Trong Tim (kèm lời bài hát đầy đủ nếu hỏi lời)
  if (has(q, 'cùa trong tim', 'lời bài hát', 'ca khúc', 'bài hát')) {
    const d = KB_DOCS.find(x => x.id === 'cua-trong-tim');
    if (d) {
      if (has(q, 'lời', 'lyrics', 'hát sao', 'ca từ') && d.lyrics) {
        return `🎵 LỜI BÀI HÁT “CÙA TRONG TIM” (Sáng tác: Lê Thế Trường)\n\n${d.lyrics}\n\n🎬 Xem video: ${d.video || d.link}\n👉 Bài viết: ${d.link}`.slice(0, 1950);
      }
      return `🎵 ${d.title}\n${d.text}\n🎬 Xem video HD: ${d.video || d.link}\n👉 Nghe & đọc lời bài hát: ${d.link}\n(Mẹo: nhắn "lời bài hát Cùa Trong Tim" để tôi gửi toàn bộ lời!)`;
    }
  }

  // 8. Cán bộ & Tổ chức thôn (theo chức danh hoặc theo tên người)
  const role = ROLE_KEYS.find(([ks]) => has(q, ...ks));
  if (role && KB_ORG[role[1]] && (has(q, 'ai', 'số', 'điện thoại', 'sđt', 'liên hệ', 'zalo', 'gọi', 'tên', 'là') || q.length < 35)) {
    return `👤 THÔNG TIN CÁN BỘ THÔN TÂN SỞ\n${fmtPerson(KB_ORG[role[1]])}\n👉 Xem đủ 13 chức danh: ${SITE}/#gioi-thieu`;
  }
  const byName = KB_ORG.find(r => r[2] && nq.includes(nv(r[2])));
  if (byName && !has(q, 'xếp loại', 'biểu dương', 'xuất sắc')) {
    const matches = KB_ORG.filter(r => r[2] && nv(r[2]) === nv(byName[2]));
    return `👤 THÔNG TIN CÁN BỘ THÔN TÂN SỞ\n${matches.map(fmtPerson).join('\n')}\n👉 Tổ chức thôn: ${SITE}/#gioi-thieu`;
  }
  if (has(q, 'ban điều hành', 'tổ chức thôn', 'cán bộ thôn', 'danh bạ', 'số điện thoại thôn', 'liên hệ thôn', 'hotline')) {
    return [
      '📋 TỔ CHỨC & BAN ĐIỀU HÀNH THÔN TÂN SỞ:',
      ...KB_ORG.filter(r => r[2]).map(fmtPerson),
      `👉 Hỗ trợ trang web: 0905 455 233 · ${SITE}/#lien-he`,
    ].join('\n').slice(0, 1950);
  }

  // 9. Số liệu tổng hợp thôn Tân Sở
  if (has(q, 'số liệu thôn', 'dữ liệu thôn', 'thống kê thôn', 'thông tin chung thôn', 'giới thiệu thôn')) {
    const lines = ['📊 SỐ LIỆU TỔNG HỢP THÔN TÂN SỞ (xã Cam Lộ, Quảng Trị):'];
    for (const [grp, items] of KB_STATS) {
      lines.push(`\n▸ ${grp}:`);
      for (const [v, u, l] of items) lines.push(`  • ${l}: ${v} ${u}`);
    }
    lines.push(`\n👉 Xem đầy đủ: ${SITE}/#du-lieu-thon`);
    return lines.join('\n').slice(0, 1950);
  }
  const st = !has(q, 'giá', 'hôm nay', 'cách trồng', 'cách trị', 'bệnh', 'kỹ thuật', 'mua bán') ? STAT_KEYS.find(([ks]) => has(q, ...ks)) : null;
  if (st) {
    return `📊 ${st[1][1]} của thôn Tân Sở: ${st[1][0]} (theo Danh mục thông tin thôn Tân Sở).\n👉 Xem tất cả số liệu: ${SITE}/#du-lieu-thon`;
  }

  // 10. Dấu mốc lịch sử
  if (has(q, 'dấu mốc', 'lịch sử thôn', 'lịch sử thành tân sở', 'năm 1883', 'năm 1885')) {
    return [
      '🏛️ DẤU MỐC LỊCH SỬ THÀNH TÂN SỞ – THÔN TÂN SỞ:',
      ...KB_TIMELINE.map(([y, t]) => `• ${y}: ${t}`),
      `👉 Đọc thêm: ${SITE}/bai/thanh-tan-so/`,
    ].join('\n');
  }

  // 11. Dịch vụ, góp ý, chỉ đường, cài app
  if (has(q, 'gửi góp ý', 'cách góp ý', 'phản ánh ở đâu', 'kiến nghị')) {
    return `📬 Bà con gửi ý kiến trực tuyến tại: ${SITE}/#gop-y\n(Hoặc gọi/nhắn Zalo Trưởng thôn Nguyễn Ngọc Thanh: 0906 556 123). Mọi góp ý gửi trên web sẽ tự động chuyển về Ban điều hành thôn xử lý.`;
  }
  if (has(q, 'dịch vụ công', 'thủ tục', 'hồ sơ', 'giấy tờ', 'khai sinh', 'cư trú', 'chứng thực', 'đất đai', 'sổ đỏ')) {
    return '📄 Thủ tục hành chính bà con nộp trực tuyến tại Cổng Dịch vụ công quốc gia (https://dichvucong.gov.vn) hoặc trên ứng dụng VNeID; cần hướng dẫn trực tiếp xin liên hệ bộ phận một cửa UBND xã Cam Lộ.';
  }
  if (has(q, 'chỉ đường', 'bản đồ', 'đường đi', 'google maps', 'ở đâu')) {
    return `📍 Vị trí Đền thờ vua Hàm Nghi – Di tích quốc gia Thành Tân Sở (thôn Tân Sở, xã Cam Lộ, Quảng Trị):\n${MAPS}`;
  }
  if (has(q, 'cài app', 'tải app', 'ứng dụng', 'bật thông báo')) {
    return `🔔 Để cài app Thôn Tân Sở và nhận tin mới tự động: mở ${SITE}/ trên điện thoại → bấm biểu tượng quả chuông vàng góc trên cùng → làm theo hướng dẫn 2 bước (miễn phí, không cần tài khoản).`;
  }

  // 12. Tìm kiếm toàn văn trong bài viết web thôn Tân Sở (chỉ ưu tiên bài thôn khi thực sự hỏi về thôn/xứ Cùa hoặc không phải câu hỏi giá cả/kỹ thuật/tin ngoài mạng)
  const wantWeb = has(q, 'giá', 'hôm nay', 'cách trồng', 'cách trị', 'bệnh', 'kỹ thuật', 'tin tức', 'thời sự', 'chính phủ', 'thủ tướng', 'quốc hội', 'trung ương', 'nghị định', 'nghị quyết', 'thông tư', 'luật', 'chính sách', 'vtv', 'nhân dân', 'xăng', 'vàng', 'bão', 'mưa lũ', 'bóng đá', 'xổ số', 'ở đâu', 'là gì', 'bao nhiêu tiền');
  const aboutVillage = has(q, 'tân sở', 'hàm nghi', 'cần vương', 'xứ cùa', 'gà cùa', 'gà nấu ném', 'chè cổ thụ', 'giếng cổ', 'đường hoa', 'nước uống tân sở', 'cùa trong tim', 'cam lộ');
  const found = searchDocs(q);
  if (found && (!wantWeb || aboutVillage)) {
    const { doc, bestPara } = found;
    const out = [`📖 ${doc.title}`, doc.text];
    if (bestPara && bestPara !== doc.text) out.push('\n' + bestPara.slice(0, 750) + (bestPara.length > 750 ? '…' : ''));
    if (doc.facts?.length) {
      const fs = doc.facts.filter(([, v]) => v).slice(0, 4).map(([k, v]) => `• ${k}: ${v}`).join('\n');
      if (fs) out.push('\n' + fs);
    }
    out.push(`\n👉 Đọc đầy đủ bài viết: ${doc.link}`);
    // Nếu câu hỏi vừa liên quan thôn vừa hỏi tin mới/giá cả trên mạng -> bổ sung thêm 2 tin Google News
    if (wantWeb) {
      const extra = (await searchBingNews(q)).concat(await searchGNews(q)).slice(0, 2);
      if (extra.length) out.push('\n📰 Tin mới liên quan trên mạng:\n' + extra.map(x => `• ${x.title}${x.date ? ` (${x.date})` : ''}\n  ${x.link}`).join('\n'));
    }
    if (has(q, 'là ai', 'là gì')) {
      const wk = await searchWiki(q);
      if (wk) out.push(`\n📚 Bổ sung (Wikipedia – ${wk.title}):\n${wk.extract}\n🔗 ${wk.link}`);
    }
    return out.join('\n').slice(0, 1950);
  }

  // 13. Tìm kiếm trực tuyến toàn mạng (Google News VI + DuckDuckGo VN + Wikipedia VI, hoặc Gemini AI + Google Search nếu có GEMINI_API_KEY)
  return await searchWebOnline(q, found?.doc || null);
};

const fn_zalo_bot = async (req) => {
  const token = clean(process.env.ZALO_BOT_TOKEN, 160);
  const store = getStore({ name: 'zalo-bot', consistency: 'strong' });
  const url = new URL(req.url);

  // 1. Admin GET: kiểm tra trạng thái Bot, danh sách đích nhận, danh sách vừa nhắn, hoặc test hỏi nhanh (?ask=...)
  if (req.method === 'GET') {
    if (url.searchParams.get('diag') === '1') {
      if (!isAdmin(req)) return json({ error: 'Sai mã quản trị' }, 401);
      const gk = clean(process.env.GEMINI_API_KEY, 120);
      if (!gk) return json({ hasKey: false });
      const lr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(gk)}`);
      const ld = await lr.json().catch(() => ({}));
      const names = (ld.models || []).map(m => m.name).filter(n => /gemini/i.test(n)).slice(0, 40);
      const tries = [];
      for (const m of ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.0-flash']) {
        const tr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${encodeURIComponent(gk)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Chào bạn, trả lời ngắn 1 câu.' }] }], tools: [{ google_search: {} }] }),
        });
        const td = await tr.json().catch(() => ({}));
        tries.push({ model: m, status: tr.status, err: td?.error?.message || '', ok: tr.ok, sample: (td?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').slice(0, 120) });
      }
      return json({ hasKey: true, listStatus: lr.status, models: names, tries });
    }
    const askQ = url.searchParams.get('ask');
    if (askQ) {
      const reply = await answerSmart(askQ, 'test', 'PRIVATE', '');
      return json({ q: askQ, reply });
    }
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
    return json({ hasToken: !!token, bot, webhook, targets, seen, envIds, docsCount: KB_DOCS.length, webhookUrl: SITE + '/.netlify/functions/zalo-bot' });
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
    const text = clean(msg?.text || body?.text || '', 500);

    // Lưu vào danh sách vừa tương tác để Admin tick chọn 1 chạm trên web
    const seen = (await store.get('seen', { type: 'json' })) || [];
    const next = [{ id: chatId, label: chatName, type: chatType, sender: senderName, text: text.slice(0, 120), at: new Date().toISOString() }, ...seen.filter(x => x.id !== chatId)].slice(0, 30);
    await store.setJSON('seen', next);

    // Trả lời thông minh từ toàn bộ dữ liệu web thôn Tân Sở
    if (token && text) {
      const reply = await answerSmart(text, chatId, chatType, senderName);
      await zcall(token, 'sendMessage', { chat_id: chatId, text: reply.slice(0, 1980) });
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
