// Tin thời sự từ các nguồn chính thống (RSS) cho Trợ lý của thôn Tân Sở.
// GET /.netlify/functions/tin-tuc?q=tu+khoa&n=5   |   ?debug=1 để xem trạng thái từng nguồn
const SOURCES = [
  { name: 'Báo điện tử Chính phủ', urls: ['https://baochinhphu.vn/rss/home.rss', 'https://baochinhphu.vn/home.rss', 'https://baochinhphu.vn/rss/thoi-su.rss', 'https://baochinhphu.vn/thoi-su.rss'] },
  { name: 'VTV', urls: ['https://vtv.vn/trong-nuoc.rss', 'https://vtv.vn/rss/trong-nuoc.rss', 'https://vtv.vn/chinh-tri.rss', 'https://vtv.vn/home.rss', 'https://vtv.vn/rss/home.rss'] },
  { name: 'Báo Nhân Dân', urls: ['https://nhandan.vn/rss/home.rss', 'https://nhandan.vn/rss/chinhtri-1171.rss', 'https://nhandan.vn/rss/xahoi-1211.rss'] },
  { name: 'Báo Quảng Trị', urls: ['https://baoquangtri.vn/rss/home.rss', 'https://baoquangtri.vn/rss/thoi-su.rss', 'https://baoquangtri.vn/rss/tin-moi.rss', 'https://baoquangtri.vn/home.rss'] },
  { name: 'Báo Quân đội nhân dân', urls: ['https://www.qdnd.vn/rss/cate/tin-tuc-moi-nhat.xml', 'https://www.qdnd.vn/rss/cate/chinh-tri.xml'] },
  { name: 'TTXVN – VietnamPlus', urls: ['https://www.vietnamplus.vn/rss/home.rss', 'https://www.vietnamplus.vn/rss/chinhtri-1.rss'] },
];
const TTL = 15 * 60 * 1000;
let CACHE = { at: 0, items: [], status: [] };

const dec = s => (s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? m[1] : ''; };
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

async function getFeed(url) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (thontanso.netlify.app; tro-ly-thon)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) return { ok: false, err: 'HTTP ' + r.status };
    const xml = await r.text();
    const items = [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(m => m[0]).map(it => ({
      title: dec(tag(it, 'title')), link: dec(tag(it, 'link')) || dec(tag(it, 'guid')),
      date: new Date(dec(tag(it, 'pubDate')) || dec(tag(it, 'dc:date')) || Date.now()).toISOString(),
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

export default async (req) => {
  const url = new URL(req.url);
  const q = norm(url.searchParams.get('q') || '');
  const n = Math.min(+url.searchParams.get('n') || 6, 15);
  const data = await load();
  let items = data.items;
  let matched = false;
  const words = q.split(/[^a-z0-9]+/).filter(w => w.length > 1 && !STOP.has(w));
  if (words.length) {
    const scored = items.map(i => { const h = norm(i.title + ' ' + i.desc); let sc = 0; for (const w of words) if (h.includes(w)) sc += w.length > 3 ? 2 : 1;
      if (words.length > 1 && h.includes(words.join(' '))) sc += 3; return { i, sc }; }).filter(x => x.sc >= Math.min(2, words.length + 1));
    if (scored.length) { matched = true; items = scored.sort((a, b) => b.sc - a.sc || b.i.date.localeCompare(a.i.date)).map(x => x.i); }
  }
  const body = { updated: new Date(data.at).toISOString(), matched, items: items.slice(0, n).map(({ title, link, date, source }) => ({ title, link, date, source })) };
  if (url.searchParams.get('debug')) body.status = data.status;
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Netlify-CDN-Cache-Control': 'public, s-maxage=600, stale-while-revalidate=600' } });
};
