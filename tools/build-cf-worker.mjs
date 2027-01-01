// Sinh _worker.js cho Cloudflare Pages từ các hàm trong netlify/functions.
// Chạy: node tools/build-cf-worker.mjs   (sau mỗi lần sửa hàm trong netlify/functions)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
const dir = 'netlify/functions';
const names = readdirSync(dir).filter(f => f.endsWith('.mjs')).map(f => f.replace(/\.mjs$/, '')).sort();
let out = `// TỆP SINH TỰ ĐỘNG bởi tools/build-cf-worker.mjs – không sửa tay.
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
`;
const map = [];
for (const n of names) {
  let src = readFileSync(`${dir}/${n}.mjs`, 'utf8').replace(/\r\n/g, '\n');
  src = src.replace(/^import .*@netlify\/blobs.*\n/gm, '');
  const id = 'fn_' + n.replace(/-/g, '_');
  src = src.replace(/export default async/, `const ${id} = async`);
  // tách phạm vi để tên hằng của từng hàm không trùng nhau
  out += `\n// ===== ${n} =====\nconst ${id}_mod = (() => {\n${src}\nreturn ${id};\n})();\n`;
  map.push(`'${n}': ${id}_mod`);
}
out += `
const HANDLERS = { ${map.join(', ')} };
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\\/\\.netlify\\/functions\\/([a-z0-9-]+)\\/?$/);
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
`;
writeFileSync('_worker.js', out);
console.log('Đã sinh _worker.js với', names.length, 'hàm:', names.join(', '));
