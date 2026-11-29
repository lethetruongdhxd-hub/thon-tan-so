// Bộ đếm truy cập thôn Tân Sở (Netlify Blobs, store "thong-ke").
// POST {sid, newVisit}  -> ghi nhận phiên đang xem; newVisit=true tăng lượt truy cập
// GET                    -> { online, today, total }
import { getStore } from '@netlify/blobs';
const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const vnDay = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
export default async (req) => {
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
