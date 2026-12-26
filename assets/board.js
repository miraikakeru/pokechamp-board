/* 各ボード共通の部品。ページ側の状態は持たず、HTML の文字列や判定結果を返すだけ */
const Board = (() => {
  const WD = ['日','月','火','水','木','金','土'];
  const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c => '&#'+c.charCodeAt(0)+';');
  const p2 = n => String(n).padStart(2,'0');
  const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s||'');
  const today = () => new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
  const utc = s => Date.UTC(+s.slice(0,4), +s.slice(5,7)-1, +s.slice(8,10));
  const addDays = (s,n) => new Date(utc(s)+n*864e5).toISOString().slice(0,10);
  const diff = (a,b) => Math.round((utc(b)-utc(a))/864e5);
  const addMonth = (ym,n) => { const d = new Date(Date.UTC(+ym.slice(0,4), +ym.slice(5,7)-1+n, 1)); return d.toISOString().slice(0,7); };
  const md = s => `${+s.slice(5,7)}/${+s.slice(8,10)}（${WD[new Date(utc(s)).getUTCDay()]}）`;
  const ymLabel = ym => `${+ym.slice(0,4)}年${+ym.slice(5,7)}月`;
  const left = d => { const n = diff(today(), d); return n===0 ? '今日まで' : n===1 ? '明日まで' : `あと${n}日`; };
  // 全角半角・大文字小文字・ひらがなカタカナの違いを無視する
  const norm = s => String(s==null?'':s).normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0)-0x60));
  // 空白で区切った語をすべて含むか
  const hit = (text, q) => { const t = norm(text); return norm(q).split(/\s+/).filter(Boolean).every(w => t.includes(w)); };

  // rows: [{id, date, title, note}]（日付順）。押すと data-jump の id のカードへ移動する
  function due(title, sub, rows, max=6){
    if(!rows.length) return '';
    const li = r => `<li><button type="button" data-jump="${esc(r.id)}"><b>${esc(md(r.date))}</b><i class="${diff(today(),r.date)<=3?'hot':''}">${esc(r.note?r.note+' ':'')}${esc(left(r.date))}</i><span class="t" title="${esc(r.title)}">${esc(r.title)}</span></button></li>`;
    const rest = rows.slice(max);
    return `<h2>${esc(title)}<small>${esc(sub)}</small></h2><ul>${rows.slice(0,max).map(li).join('')}</ul>` + (rest.length ? `<details><summary>ほか${rest.length}件を見る</summary><ul>${rest.map(li).join('')}</ul></details>` : '');
  }
  // marks(day) → [{t:表示名, c:色}]
  function cal(ym, sel, marks, min, max, cap){
    const y=+ym.slice(0,4), m=+ym.slice(5,7), first=new Date(Date.UTC(y,m-1,1)).getUTCDay(), n=new Date(Date.UTC(y,m,0)).getUTCDate(), t=today();
    let h = `<div class="bx-cal-h"><button type="button" data-cal="-1" aria-label="前の月"${ym<=min?' disabled':''}>‹</button><b>${ymLabel(ym)}</b><button type="button" data-cal="1" aria-label="次の月"${ym>=max?' disabled':''}>›</button></div><div class="bx-cal-g">`
      + WD.map(w=>`<div class="wd">${w}</div>`).join('') + '<div></div>'.repeat(first);
    for(let d=1; d<=n; d++){
      const s=`${ym}-${p2(d)}`, a=marks(s), w=(first+d-1)%7, cls=`bx-day${w===0?' sun':w===6?' sat':''}${s===t?' today':''}`;
      const inner=`<span class="d"><span>${d}</span>${a.length?`<em>${a.length}</em>`:''}</span>` + a.slice(0,2).map(x=>`<span class="l" style="--c:${x.c||'var(--accent)'}">${esc(x.t)}</span>`).join('');
      h += a.length || s===sel ? `<button type="button" class="${cls}" data-day="${s}" aria-pressed="${s===sel}" aria-label="${m}月${d}日 ${a.length}件">${inner}</button>` : `<div class="${cls}">${inner}</div>`;
    }
    return h + `</div>${cap?`<p class="bx-cap">${esc(cap)}</p>`:''}`;
  }
  function jump(id){
    const el = document.querySelector(`[data-card="${CSS.escape(id)}"]`); if(!el) return false;
    const d = el.closest('details'); if(d) d.open = true;
    el.scrollIntoView({block:'center', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'});
    el.classList.remove('bx-flash'); void el.offsetWidth; el.classList.add('bx-flash'); return true;
  }
  function gcal(title, start, end, location, details){
    const p = new URLSearchParams({action:'TEMPLATE', text:title, dates:start.replace(/-/g,'')+'/'+addDays(end||start,1).replace(/-/g,''), location:location||'', details:details||''});
    return 'https://calendar.google.com/calendar/render?'+p;
  }
  function topButton(){
    const b = document.createElement('button'); b.type='button'; b.className='bx-top'; b.textContent='↑'; b.hidden=true; b.setAttribute('aria-label','ページの上に戻る');
    b.addEventListener('click', () => scrollTo({top:0, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth'}));
    addEventListener('scroll', () => { b.hidden = scrollY < 900; }, {passive:true}); document.body.appendChild(b);
  }
  return {isDate, today, addDays, diff, addMonth, md, ymLabel, left, norm, hit, due, cal, jump, gcal, topButton};
})();
