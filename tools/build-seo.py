#!/usr/bin/env python3
"""Sinh trang bài viết tĩnh cho Google + sitemap.xml + robots.txt cho trang thôn Tân Sở.

Chạy từ thư mục gốc của kho, sau mỗi lần thêm/sửa bài:
    python3 tools/build-seo.py

Cách làm: mở index.html bằng trình duyệt không giao diện (Playwright), hiển thị từng bài
(#bai-<id>), lấy đúng phần nội dung bài đã dựng, rồi ghi ra /bai/<id>/index.html dạng HTML
tĩnh (Google đọc được ngay, không cần chạy JavaScript). Trang tĩnh giữ thẻ chia sẻ Open Graph
và có nút mở bài trên trang thôn để bà con thích, bình luận.
Đồng thời cập nhật khối "Bài viết" ở chân trang chủ (liên kết thật tới /bai/<id>/).
"""
import asyncio, datetime, html, json, os, re, subprocess, sys, threading, http.server, socketserver, functools

SITE = 'https://www.tanso.ap.vn'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 8799
TODAY = datetime.date.today().isoformat()

EXTRACT_JS = r"""
() => {
  const art = document.querySelector('#article');
  if (!art) return null;
  const c = art.cloneNode(true);
  // bỏ phần tương tác chỉ chạy trên trang chính
  c.querySelectorAll('[data-share-for],[data-mini],script,form').forEach(e => e.remove());
  c.querySelectorAll('[data-cmt-form]').forEach(e => e.remove());
  [...c.querySelectorAll('section')].forEach(s => { if (s.querySelector('[data-cmt-list],[data-like-n]') || s.querySelector('[data-cmt-n]')) s.remove(); });
  c.querySelectorAll('[data-cmt-list],[data-like-n]').forEach(e => { const s = e.closest('div,section'); if (s) s.remove(); });
  // nút ảnh -> khối thường, liên kết # -> về trang chủ
  c.querySelectorAll('button[data-pic]').forEach(b => { const d = document.createElement('div'); d.className = b.className; d.innerHTML = b.innerHTML; b.replaceWith(d); });
  c.querySelectorAll('button').forEach(b => b.remove());
  c.querySelectorAll('a[href^="#"]').forEach(a => a.setAttribute('href', '/' + a.getAttribute('href')));
  c.querySelectorAll('img').forEach(i => { i.removeAttribute('loading'); i.setAttribute('loading', 'lazy'); });
  const h1 = c.querySelector('h1');
  const tag = c.querySelector('span');
  const paras = [...c.querySelectorAll('p')].map(p => p.textContent.trim()).filter(t => t.length > 60);
  const imgs = [...c.querySelectorAll('img')].map(i => i.getAttribute('src'));
  const dateEl = [...c.querySelectorAll('span')].find(s => /\d{2}\/\d{2}\/\d{4}/.test(s.textContent));
  return { html: c.innerHTML, title: h1 ? h1.textContent.trim() : document.title, tag: tag ? tag.textContent.trim() : '',
           desc: paras[0] || '', imgs, date: dateEl ? (dateEl.textContent.match(/\d{2}\/\d{2}\/\d{4}/) || [''])[0] : '' };
}
"""


def serve():
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k): pass
    h = functools.partial(Q, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(('127.0.0.1', PORT), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


async def collect():
    from playwright.async_api import async_playwright
    out = []
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 1280, 'height': 900})
        await pg.route('**/*', lambda r: r.abort() if any(x in r.request.url for x in ['onesignal', 'open-meteo', '/.netlify/']) else r.continue_())
        await pg.goto(f'http://127.0.0.1:{PORT}/'); await pg.wait_for_timeout(1500)
        ids = await pg.evaluate("""() => [...new Set([...document.querySelectorAll('a[href^="#bai-"]')].map(a => a.getAttribute('href').slice(5)))]""")
        for i in ids:
            await pg.goto(f'http://127.0.0.1:{PORT}/#bai-{i}'); await pg.wait_for_timeout(700)
            d = await pg.evaluate(EXTRACT_JS)
            if d: d['id'] = i; out.append(d)
        await b.close()
    return out


def esc(s): return html.escape(s or '', quote=True)


def old_og_image(i):
    f = os.path.join(ROOT, 'bai', i, 'index.html')
    if os.path.exists(f):
        m = re.search(r'og:image" content="([^"]+)"', open(f, encoding='utf-8').read())
        if m: return m.group(1)
    return ''


def iso(d):
    m = re.match(r'(\d{2})/(\d{2})/(\d{4})', d or '')
    return f'{m.group(3)}-{m.group(2)}-{m.group(1)}' if m else ''


PAGE = """<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} – Thôn Tân Sở, xã Cam Lộ, Quảng Trị</title>
<meta name="description" content="{desc}">
<link rel="canonical" href="{url}">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#a51717">
<meta property="og:type" content="article"><meta property="og:site_name" content="Thôn Tân Sở – xã Cam Lộ">
<meta property="og:title" content="{title}"><meta property="og:description" content="{desc}">
<meta property="og:image" content="{image}"><meta property="og:url" content="{url}"><meta property="og:locale" content="vi_VN">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<script src="https://cdn.tailwindcss.com/3.4.16"></script>
<style>body{{font-family:'Inter',sans-serif;background:#f9fafb}}.band{{background:linear-gradient(90deg,#a51717 0%,#c81e1e 45%,#9b1515 100%)}}</style>
<script type="application/ld+json">{jsonld}</script>
</head>
<body class="min-h-screen flex flex-col">
<header class="band text-white shadow-md">
  <div class="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
    <a href="/" aria-label="Về trang chủ"><img src="/icons/icon-192.png" alt="Biểu trưng thôn Tân Sở" width="56" height="56" class="w-14 h-14 rounded-full ring-2 ring-yellow-300/70"></a>
    <a href="/" class="min-w-0">
      <p class="text-[11px] font-bold tracking-[.14em] text-yellow-200 uppercase">Xã Cam Lộ, tỉnh Quảng Trị</p>
      <p class="text-base sm:text-xl font-black uppercase leading-tight">Trang thông tin điện tử thôn Tân Sở</p>
    </a>
  </div>
</header>
<main class="flex-grow max-w-5xl w-full mx-auto px-3 sm:px-5 py-6">
  <nav class="text-xs text-gray-500 mb-3" aria-label="breadcrumb"><a href="/" class="hover:text-blue-700">Trang chủ</a> › <a href="/#{section}" class="hover:text-blue-700">{section_name}</a> › <span class="text-gray-700">{title}</span></nav>
  <article class="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden">
{content}
  </article>
  <div class="mt-5 flex flex-wrap gap-3">
    <a href="/#bai-{id}" class="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold">❤️ Thích, bình luận, chia sẻ bài này trên trang thôn</a>
    <a href="/" class="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-sm font-bold">← Về trang chủ thôn Tân Sở</a>
  </div>
  <section class="mt-8 bg-white rounded-3xl border border-gray-100 p-5 sm:p-6">
    <h2 class="text-lg font-extrabold text-gray-900 mb-3">Bài viết khác về thôn Tân Sở</h2>
    <ul class="grid sm:grid-cols-2 gap-2 text-sm">{others}</ul>
  </section>
</main>
<footer class="text-white mt-10" style="background:linear-gradient(180deg,#8b1414,#5e0b0b)">
  <div class="max-w-5xl mx-auto px-4 py-6 text-sm text-red-100/90 space-y-1">
    <p class="font-bold text-white">Trang thông tin điện tử thôn Tân Sở – xã Cam Lộ, tỉnh Quảng Trị</p>
    <p>Đơn vị quản lý: Ban điều hành thôn Tân Sở. Địa chỉ: Nhà văn hóa thôn Tân Sở, xã Cam Lộ, tỉnh Quảng Trị.</p>
    <p>Liên hệ: Trưởng thôn <a class="text-white font-semibold" href="tel:0906556123">0906 556 123</a> · Hỗ trợ trang <a class="text-white font-semibold" href="tel:0905455233">0905 455 233</a> · <a class="underline" href="{site}/">www.tanso.ap.vn</a></p>
  </div>
</footer>
</body>
</html>
"""

SECTIONS = {'culture': ('van-hoa-du-lich', 'Văn hóa – Du lịch'), 'product': ('van-hoa-du-lich', 'Sản vật xứ Cùa'),
            'water': ('van-hoa-du-lich', 'Sản vật xứ Cùa'), 'news': ('tin-moi', 'Tin mới')}


def build_footer_block(items):
    lis = ''.join(f'<li><a href="/bai/{esc(a["id"])}/" class="hover:text-yellow-300 inline-flex items-start gap-1.5"><span class="text-yellow-400">›</span><span>{esc(a["title"])}</span></a></li>' for a in items)
    return ('<!--SEO-LINKS-START-->\n  <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-8"><h4 class="text-sm font-extrabold uppercase tracking-wide text-yellow-300 mb-3 pb-2 border-b border-white/15">Bài viết về thôn Tân Sở</h4>'
            f'<ul class="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-2 text-sm text-red-50">{lis}</ul></div>\n  <!--SEO-LINKS-END-->')


def main():
    httpd = serve()
    try:
        arts = asyncio.run(collect())
    finally:
        httpd.shutdown()
    if not arts: sys.exit('Không lấy được bài nào')
    index_src = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
    for a in arts:
        i = a['id']
        url = f'{SITE}/bai/{i}/'
        img = old_og_image(i) or (SITE + a['imgs'][0] if a['imgs'] else SITE + '/icons/icon-512.png')
        if img.startswith('/'): img = SITE + img
        desc = a['desc'][:300]
        if len(desc) > 158: desc = desc[:155].rsplit(' ', 1)[0] + '…'
        group = 'news' if a['date'] else ('culture' if a['tag'] in ('Di tích', 'Văn hóa', 'Lễ hội', 'Du lịch') else None)
        if group is None:
            m = re.search(r'"id": "%s",\s*"group": "(\w+)"' % re.escape(i), index_src)
            group = m.group(1) if m else 'culture'
        sec, sec_name = SECTIONS.get(group, SECTIONS['culture'])
        ld = [{
            '@context': 'https://schema.org', '@type': 'NewsArticle' if a['date'] else 'Article',
            'headline': a['title'][:110], 'description': desc, 'image': [img], 'inLanguage': 'vi',
            'mainEntityOfPage': url, 'url': url,
            'author': {'@type': 'Organization', 'name': 'Ban điều hành thôn Tân Sở', 'url': SITE + '/'},
            'publisher': {'@type': 'Organization', 'name': 'Trang thông tin điện tử thôn Tân Sở', 'logo': {'@type': 'ImageObject', 'url': SITE + '/icons/icon-512.png'}},
            **({'datePublished': iso(a['date'])} if a['date'] else {})
        }, {
            '@context': 'https://schema.org', '@type': 'BreadcrumbList', 'itemListElement': [
                {'@type': 'ListItem', 'position': 1, 'name': 'Trang chủ', 'item': SITE + '/'},
                {'@type': 'ListItem', 'position': 2, 'name': a['title'], 'item': url}]
        }]
        others = ''.join(f'<li><a href="/bai/{esc(o["id"])}/" class="text-blue-700 hover:underline">{esc(o["title"])}</a></li>' for o in arts if o['id'] != i)
        page = PAGE.format(title=esc(a['title']), desc=esc(desc), url=url, image=esc(img), jsonld=json.dumps(ld, ensure_ascii=False).replace('</', '<\\/'),
                           section=sec, section_name=sec_name, content=a['html'], id=esc(i), others=others, site=SITE)
        os.makedirs(os.path.join(ROOT, 'bai', i), exist_ok=True)
        open(os.path.join(ROOT, 'bai', i, 'index.html'), 'w', encoding='utf-8').write(page)
    # sitemap + robots
    urls = [(SITE + '/', TODAY, '1.0')] + [(f'{SITE}/bai/{a["id"]}/', TODAY, '0.8') for a in arts]
    sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + \
         ''.join(f'  <url><loc>{u}</loc><lastmod>{d}</lastmod><priority>{p}</priority></url>\n' for u, d, p in urls) + '</urlset>\n'
    open(os.path.join(ROOT, 'sitemap.xml'), 'w', encoding='utf-8').write(sm)
    open(os.path.join(ROOT, 'robots.txt'), 'w', encoding='utf-8').write(f'User-agent: *\nAllow: /\nDisallow: /.netlify/\n\nSitemap: {SITE}/sitemap.xml\n')
    # khối liên kết ở chân trang chủ
    block = build_footer_block(arts)
    if '<!--SEO-LINKS-START-->' in index_src:
        index_src = re.sub(r'<!--SEO-LINKS-START-->.*?<!--SEO-LINKS-END-->', lambda m: block, index_src, flags=re.S)
    else:
        # chèn ngay trước dải bản quyền ở chân trang
        anchor = '    <p class="text-xs text-red-200/80">© 2026'
        j = index_src.rfind('<div', 0, index_src.index(anchor))
        index_src = index_src[:j] + block + '\n  ' + index_src[j:]
    open(os.path.join(ROOT, 'index.html'), 'w', encoding='utf-8').write(index_src)
    print(f'Đã sinh {len(arts)} trang bài, sitemap.xml ({len(urls)} địa chỉ), robots.txt')
    for a in arts: print(' -', a['id'], '|', a['title'][:60])


if __name__ == '__main__':
    main()
