// Gửi thông báo đẩy (Web Push qua OneSignal) tới bà con đã cài/bật thông báo thôn Tân Sở.
// GET  /.netlify/functions/thong-bao              -> { enabled, appId } (công khai cho trình duyệt khởi tạo OneSignal)
// GET  /.netlify/functions/thong-bao?history=1    + header x-admin-key -> { enabled, hasKey, appId, history }
// POST /.netlify/functions/thong-bao              + header x-admin-key { title, message, url, image } -> gửi ngay tới tất cả thiết bị đã bật
import { getStore } from '@netlify/blobs';

const SITE = 'https://www.tanso.ap.vn';
const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };
const fullUrl = u => { const s = clean(u, 400); if (!s) return ''; if (/^https?:\/\//i.test(s)) return s; return SITE + (s.startsWith('/') ? s : '/' + s); };

export default async (req) => {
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
