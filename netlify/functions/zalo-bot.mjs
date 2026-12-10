// Kết nối Zalo Bot Platform (bot.zapps.me / bot-api.zaloplatforms.com) cho Hòm thư góp ý thôn Tân Sở.
// - POST /.netlify/functions/zalo-bot  (Webhook từ Zalo, header X-Bot-Api-Secret-Token):
//     tự ghi nhận mọi người/nhóm vừa nhắn cho Bot vào kho 'zalo-bot' (key 'seen') và trả lời xác nhận kèm chat_id.
// - GET  /.netlify/functions/zalo-bot?admin=1 + x-admin-key -> thông tin Bot (getMe), webhook, danh sách người/nhóm nhận, danh sách vừa nhắn.
// - POST /.netlify/functions/zalo-bot + x-admin-key:
//     { action: 'setup_webhook' }              -> gọi setWebhook lên Zalo
//     { action: 'save_targets', targets: [] }  -> lưu danh sách chat_id nhận góp ý
//     { action: 'test', chat_id? }             -> gửi tin nhắn thử tới Zalo
import { getStore } from '@netlify/blobs';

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

export default async (req) => {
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
