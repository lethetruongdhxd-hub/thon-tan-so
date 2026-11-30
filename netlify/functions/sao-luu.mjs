// Sao lưu / khôi phục toàn bộ dữ liệu động của trang thôn Tân Sở (Netlify Blobs).
// GET  + header x-admin-key  -> tệp JSON chứa đủ 3 kho: gop-y, tuong-tac, thong-ke
// POST + header x-admin-key  {format:'tanso-sao-luu', stores:{...}}  -> ghi lại dữ liệu (gộp, không xóa dữ liệu đang có)
import { getStore } from '@netlify/blobs';

const STORES = ['gop-y', 'tuong-tac', 'thong-ke'];
const json = (o, st = 200, extra = {}) => new Response(JSON.stringify(o, null, 1), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };

export default async (req) => {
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
