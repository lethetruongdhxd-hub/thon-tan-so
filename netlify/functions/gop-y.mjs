// Hòm thư góp ý thôn Tân Sở – lưu trên Netlify Blobs.
// POST   /.netlify/functions/gop-y              {loai, ten, sdt, nd, web}  -> tạo góp ý mới (trạng thái "Đã tiếp nhận")
// GET    /.netlify/functions/gop-y              -> danh sách công khai (không có họ tên, số điện thoại)
// GET    /.netlify/functions/gop-y  + header x-admin-key  -> danh sách đầy đủ cho quản trị
// PATCH  /.netlify/functions/gop-y  + header x-admin-key  {id, status, reply}  -> cập nhật tiến trình xử lý
import { getStore } from '@netlify/blobs';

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

export default async (req) => {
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
