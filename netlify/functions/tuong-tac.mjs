// Tương tác bài viết thôn Tân Sở: thả tim + bình luận (Netlify Blobs, store "tuong-tac").
// GET  ?id=<bài>            -> { likes, comments:[{cid,name,text,at}] }
// GET  ?ids=a,b,c           -> { counts: { a:{likes,comments}, ... } }
// POST {id, action:'like'|'unlike'}
// POST {id, action:'comment', name, text, web}
// DELETE ?id=<bài>&cid=<bình luận>  + header x-admin-key (GOPY_ADMIN_KEY)  -> xóa bình luận vi phạm
import { getStore } from '@netlify/blobs';

const json = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const okId = id => /^[a-z0-9-]{2,80}$/.test(id || '');
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').replace(/\s+\n/g, '\n').trim().slice(0, n);
const BAD = ['đm', 'dm ', 'địt', 'lồn', 'cặc', 'đéo', 'vcl', 'vkl', 'clgt', 'đụ', 'buồi'];
const isBad = t => { const s = ' ' + t.toLowerCase() + ' '; return BAD.some(w => s.includes(w)); };
const isAdmin = req => { const k = process.env.GOPY_ADMIN_KEY; return !!k && req.headers.get('x-admin-key') === k; };
const LAST = new Map(); // chống gửi dồn dập (theo IP, trong bộ nhớ hàm)

export default async (req, context) => {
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
