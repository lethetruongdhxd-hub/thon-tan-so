#!/usr/bin/env python3
"""Trích xuất toàn bộ dữ liệu tri thức từ index.html (bài viết, tổ chức thôn, số liệu, lịch sử)
và nhúng vào netlify/functions/zalo-bot.mjs giữa 2 dấu /*KB-START*/ ... /*KB-END*/.

Chạy từ thư mục gốc kho thon-tan-so:
    python tools/build-zalo-kb.py
"""
import asyncio, functools, http.server, json, os, re, socketserver, threading
from playwright.async_api import async_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8809

EXTRACT_JS = r"""
() => {
  const { POSTS, WATER, ARTICLES } = window.TANSO_DATA || {};
  const docs = [];
  const seen = new Set();
  const add = p => {
    if (!p || !p.title) return;
    const url = p.url || '';
    if (seen.has(url + '|' + p.title)) return;
    seen.add(url + '|' + p.title);
    const paras = [];
    let honor = null, lyrics = '', video = '';
    for (const b of (p.body || [])) {
      if (typeof b === 'string') paras.push(b);
      else if (b && b.h) paras.push('[' + b.h + ']');
      else if (b && b.honor) honor = b.honor;
      else if (b && b.lyrics) lyrics = b.lyrics;
      else if (b && b.video) video = b.video;
    }
    const slug = url.startsWith('#bai-') ? url.slice(5) : '';
    const link = slug ? ('https://www.tanso.ap.vn/bai/' + slug + '/') : (url.startsWith('http') ? url : 'https://www.tanso.ap.vn/' + url);
    docs.push({
      id: slug || p.id || '',
      tag: p.tag || '',
      date: p.date || '',
      title: p.title,
      text: p.text || '',
      link,
      paras,
      facts: p.facts || [],
      ...(honor ? { honor: { title: honor.title, sub: honor.sub, items: honor.items } } : {}),
      ...(lyrics ? { lyrics } : {}),
      ...(video ? { video: 'https://drive.google.com/file/d/' + video + '/view' } : {}),
    });
  };
  // Ưu tiên bài có body đầy đủ (ARTICLES, WATER, rồi mới tới POSTS) để không mất đoạn văn/lời bài hát
  (POSTS || []).filter(p => p.body).forEach(add);
  (ARTICLES || []).forEach(add);
  (WATER || []).forEach(add);
  (POSTS || []).filter(p => !p.body).forEach(add);
  return { docs };
}
"""

def parse_const_array(src, name):
    m = re.search(rf'const\s+{name}\s*=\s*(\[[\s\S]*?\]);', src)
    return m.group(1) if m else '[]'

async def extract():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k): pass
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), functools.partial(Q, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page()
            await pg.route('**/*', lambda r: r.abort() if any(x in r.request.url for x in ['onesignal', 'open-meteo', '/.netlify/', 'drive.google.com', 'google.com/maps', 'tailwindcss']) else r.continue_())
            await pg.goto(f'http://127.0.0.1:{PORT}/', wait_until='domcontentloaded')
            await pg.wait_for_timeout(800)
            data = await pg.evaluate(EXTRACT_JS)
            await b.close()
        return data
    finally:
        httpd.shutdown()

def main():
    index_src = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
    data = asyncio.run(extract())
    # Also parse ORG, STAT_GROUPS, TIMELINE via Playwright JS eval on extracted literals
    org_lit = parse_const_array(index_src, 'ORG')
    stat_lit = parse_const_array(index_src, 'STAT_GROUPS')
    tl_lit = parse_const_array(index_src, 'TIMELINE')

    kb_js = (
        '/*KB-START*/\n'
        f'const KB_ORG = {org_lit};\n'
        f'const KB_STATS = {stat_lit};\n'
        f'const KB_TIMELINE = {tl_lit};\n'
        f'const KB_DOCS = {json.dumps(data["docs"], ensure_ascii=False)};\n'
        '/*KB-END*/'
    )
    bot_path = os.path.join(ROOT, 'netlify', 'functions', 'zalo-bot.mjs')
    bot_src = open(bot_path, encoding='utf-8').read()
    assert '/*KB-START*/' in bot_src and '/*KB-END*/' in bot_src, 'Thiếu thẻ /*KB-START*/ ... /*KB-END*/ trong zalo-bot.mjs'
    bot_src = re.sub(r'/\*KB-START\*/[\s\S]*?/\*KB-END\*/', lambda _: kb_js, bot_src, count=1)
    open(bot_path, 'w', encoding='utf-8', newline='\n').write(bot_src)
    print(f'Đã nhúng {len(data["docs"])} bài viết + ORG + STAT_GROUPS + TIMELINE vào zalo-bot.mjs ({len(kb_js):,} ký tự)')

if __name__ == '__main__':
    main()
