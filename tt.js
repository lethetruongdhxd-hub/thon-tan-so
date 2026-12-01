/* Thích, bình luận, chia sẻ ngay trên trang bài viết tĩnh /bai/<id>/ — dùng chung API với trang chủ */
(() => {
  const box = document.getElementById('tt'); if (!box) return;
  const id = box.dataset.id, API = '/.netlify/functions/tuong-tac';
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ls = { get: k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }, set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} } };
  const LK = 'tt-like-' + id, liked = () => ls.get(LK) === '1';
  const ago = iso => { const s = (Date.now() - new Date(iso)) / 1000; if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút trước'; if (s < 86400) return Math.floor(s / 3600) + ' giờ trước'; if (s < 604800) return Math.floor(s / 86400) + ' ngày trước'; return new Date(iso).toLocaleDateString('vi-VN'); };
  const avatar = n => { n = n || 'Bà con'; const t = n.trim().split(/\s+/).pop()[0].toUpperCase(); const hue = [...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 360; return `<span class="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-white text-sm font-bold" style="background:hsl(${hue} 55% 45%)">${esc(t)}</span>`; };
  const B = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition';
  const input = 'rounded-xl border border-gray-200 px-4 py-2.5 text-[16px] sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30';
  box.innerHTML = `<section class="pt-4 border-t border-gray-100 space-y-4">
    <div class="flex items-center gap-2 flex-wrap">
      <button type="button" data-like class="inline-flex items-center gap-2 px-4 py-2.5 rounded-full border border-gray-200 bg-white hover:bg-red-50 font-bold text-sm text-gray-700 transition"><svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 21s-7.5-4.6-9.6-9.1C.9 8.6 3 5 6.6 5c2.1 0 3.5 1.1 4.4 2.5C11.9 6.1 13.3 5 15.4 5 19 5 21.1 8.6 19.6 11.9 17.5 16.4 12 21 12 21z"/></svg><span data-lbl>Thích</span><span class="px-2 py-0.5 rounded-full bg-gray-100 text-xs" data-n>0</span></button>
      <span class="text-sm text-gray-500 mr-auto">💬 <b data-cn>0</b> bình luận</span>
      <button type="button" data-sh="zalo" class="${B} bg-[#0068FF] border-[#0068FF] text-white">Zalo</button>
      <button type="button" data-sh="facebook" class="${B} bg-[#1877F2] border-[#1877F2] text-white">Facebook</button>
      <button type="button" data-sh="copy" class="${B} bg-white border-gray-200 text-gray-700"><span>Sao chép liên kết</span></button>
    </div>
    <form class="flex gap-3 items-start" novalidate>
      ${avatar(ls.get('tt-name'))}
      <div class="flex-1 grid gap-2">
        <textarea name="text" rows="2" maxlength="1000" placeholder="Viết bình luận…" class="${input}"></textarea>
        <div class="flex gap-2 flex-wrap items-center">
          <input name="name" maxlength="50" value="${esc(ls.get('tt-name'))}" placeholder="Tên hiển thị (không bắt buộc)" class="${input} flex-1 min-w-[180px]">
          <input type="text" name="web" class="hidden" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button class="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold disabled:opacity-60">Gửi</button>
        </div>
        <span class="text-xs" data-msg></span>
      </div>
    </form>
    <div data-list class="space-y-3"><p class="text-sm text-gray-400">Đang tải bình luận…</p></div>
  </section>`;
  const $ = s => box.querySelector(s), likeBtn = $('[data-like]');
  const paint = n => { const on = liked(); $('[data-n]').textContent = Math.max(0, n); likeBtn.classList.toggle('text-red-600', on); likeBtn.classList.toggle('bg-red-50', on); likeBtn.classList.toggle('border-red-300', on); likeBtn.querySelector('svg').setAttribute('fill', on ? 'currentColor' : 'none'); $('[data-lbl]').textContent = on ? 'Đã thích' : 'Thích'; };
  const list = cs => { $('[data-cn]').textContent = cs.length; $('[data-list]').innerHTML = cs.length ? [...cs].reverse().map(c => `<div class="flex gap-3">${avatar(c.name)}<div class="min-w-0"><div class="bg-gray-100 rounded-2xl px-4 py-2.5"><p class="text-sm font-bold text-gray-900">${esc(c.name)}</p><p class="text-sm text-gray-800 whitespace-pre-wrap break-words">${esc(c.text)}</p></div><p class="text-[11px] text-gray-400 mt-1 ml-3">${ago(c.at)}</p></div></div>`).join('') : '<p class="text-sm text-gray-500">Chưa có bình luận. Mời bà con chia sẻ cảm nghĩ đầu tiên!</p>'; };
  const post = body => fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...body }) }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; });
  paint(0);
  fetch(API + '?id=' + id, { cache: 'no-store' }).then(r => r.json()).then(d => { paint(d.likes); list(d.comments); }).catch(() => { $('[data-list]').innerHTML = '<p class="text-sm text-gray-400">Chưa tải được bình luận, bà con thử lại sau.</p>'; });
  likeBtn.onclick = () => { const was = liked(); ls.set(LK, was ? '' : '1'); paint(+$('[data-n]').textContent + (was ? -1 : 1)); post({ action: was ? 'unlike' : 'like' }).then(d => paint(d.likes)).catch(() => {}); };
  const f = $('form'), msg = $('[data-msg]');
  f.onsubmit = async e => { e.preventDefault(); const E = f.elements, name = E.name.value.trim(), text = E.text.value.trim();
    if (text.length < 2) { msg.className = 'text-xs text-red-600'; msg.textContent = 'Bà con viết nội dung bình luận nhé.'; E.text.focus(); return; }
    const btn = f.querySelector('button'); btn.disabled = true; msg.className = 'text-xs text-gray-500'; msg.textContent = 'Đang gửi…';
    try { const d = await post({ action: 'comment', name, text, web: E.web.value }); ls.set('tt-name', name); E.text.value = ''; list(d.comments); msg.className = 'text-xs text-green-700'; msg.textContent = 'Cảm ơn bà con đã bình luận!'; }
    catch (er) { msg.className = 'text-xs text-red-600'; msg.textContent = er.message || 'Chưa gửi được, bà con thử lại.'; }
    finally { btn.disabled = false; } };
  const url = location.origin + '/bai/' + id + '/', title = document.querySelector('h1')?.textContent.trim() || document.title;
  const copy = async () => { try { await navigator.clipboard.writeText(url); return true; } catch (e) { return false; } };
  box.querySelectorAll('[data-sh]').forEach(b => b.onclick = async () => { const k = b.dataset.sh;
    if (k === 'facebook') return window.open('https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url), '_blank', 'noopener,width=640,height=560');
    if (k === 'zalo' && navigator.share && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) { try { await navigator.share({ title, url }); } catch (e) {} return; }
    const ok = await copy(), sp = b.querySelector('span') || b, old = sp.textContent;
    sp.textContent = ok ? (k === 'zalo' ? 'Đã chép, dán vào Zalo' : 'Đã sao chép ✓') : url; setTimeout(() => sp.textContent = old, 3000); });
})();
