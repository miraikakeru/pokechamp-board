/**
 * 家計簿：カード明細の取込・要確認・固定費・Amazon注文の控え
 *
 * 既存の Apps Script プロジェクトに、このファイルを1つ追加して使います。
 * 1. 既存の doPost で合言葉を確認した直後に、次の1行相当を足す
 *      const r = kakeiboImport(body); if (r) return <既存のJSON返却関数>(r);
 * 2. 新しい月シートを作る既存の処理の最後で kakeiboPostFixed('202701') を呼ぶ
 * 3. kakeiboSetup() を1回実行する（シートと定期実行を用意）
 * 4. Claude を自動で動かす場合は、スクリプト プロパティに
 *      CLAUDE_FIRE_URL / CLAUDE_FIRE_TOKEN を入れる（コードには書かない）
 */
const KI = {
  LEDGER: '取込明細', HISTORY: '取込履歴', RULES: '店名ルール', CARDS: 'カード設定',
  ORDERS: 'Amazon注文', FIXED: '固定費確認表', MASTER: '費目マスタ',
  NO_CARD: '（カード以外）', FIRST: 3,
  HAND: ['現金', 'paypay', 'ポイント', '銀行引落', '交通系IC'], // 手入力で使う決済方法
  HEAD: {
    '取込明細': ['取込ID', '取込日時', '月シート', '利用日', 'カード名', '支払者', '元の店名', '金額', '詳細', '中分類', '区分', '状態', 'Claude詳細', 'Claude中分類', 'Claudeメモ'],
    '取込履歴': ['取込日時', 'カード名', '支払者', 'ファイル名', '追加件数', '追加金額', '重複など', '要確認'],
    '店名ルール': ['含む文字（| で複数）', '支払者（空欄=全員）', '表示名', '中分類（空欄=要確認）', '区分', '備考'],
    'カード設定': ['カード名', '標準の支払者', '備考'],
    'Amazon注文': ['メールID', '受信日時', '種類', '注文番号', '商品', '金額'],
  },
};

/** doPost から呼ぶ入口。担当外の action なら null を返す。 */
function kakeiboImport(body) {
  switch (body.action) {
    case 'importInfo': return kiInfo_(body);
    case 'importPreview': return { ok: true, rows: kiClassify_(body) };
    case 'importCommit': return kiCommit_(body);
    case 'reviewSave': return kiLocked_(() => kiReviewSave_(body));
    case 'reviewDone': return kiLocked_(() => kiReviewDone_(body));
    case 'addEntry': return kiLocked_(() => kiAddEntry_(body));
    case 'updateEntry': return kiLocked_(() => kiUpdateEntry_(body));
    case 'deleteEntry': return kiLocked_(() => kiDeleteEntry_(body));
    default: return null;
  }
}

/* ---------- 共通 ---------- */
function kiSs_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function kiTz_() { return kiSs_().getSpreadsheetTimeZone(); }
function kiLocked_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ほかの書き込みが終わっていません。少し待ってからもう一度お試しください');
  try { return fn(); } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
function kiSheet_(name) {
  const ss = kiSs_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    const head = KI.HEAD[name];
    if (!head) throw new Error('「' + name + '」シートがありません');
    sh = ss.insertSheet(name, ss.getSheets().length);
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function kiRows_(name) {
  const sh = kiSheet_(name), n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, KI.HEAD[name].length).getValues() : [];
}
function kiAppend_(name, rows) {
  if (!rows.length) return;
  const sh = kiSheet_(name), at = sh.getLastRow() + 1, over = at + rows.length - 1 - sh.getMaxRows();
  if (over > 0) sh.insertRowsAfter(sh.getMaxRows(), over);
  sh.getRange(at, 1, rows.length, rows[0].length).setValues(rows);
}
/** 日付セル・文字列を yyyy-MM-dd にそろえる */
function kiDay_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, kiTz_(), 'yyyy-MM-dd');
  const m = String(v == null ? '' : v).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}
function kiDate_(s) { return Utilities.parseDate(s, kiTz_(), 'yyyy-MM-dd'); }
/** 明細の文字が数式として実行されないようにする */
function kiText_(v) { const s = String(v == null ? '' : v).trim().slice(0, 200); return /^[=+\-@]/.test(s) ? "'" + s : s; }
/** 全角半角・小書きカナ・長音・空白の違いを無視して比べるための形 */
function kiNorm_(s) {
  const small = 'ァィゥェォッャュョヮヵヶ', large = 'アイウエオツヤユヨワカケ';
  return String(s || '').normalize('NFKC').toUpperCase()
    .replace(/[ァィゥェォッャュョヮヵヶ]/g, c => large[small.indexOf(c)])
    .replace(/[\s\-‐‑–—―ー−_.,･・'’*\/()（）]/g, '');
}
function kiDiff_(a, b) { return Math.abs(Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000; }
function kiYm_(day) { return day.slice(0, 4) + day.slice(5, 7); }

function kiMids_() {
  const sh = kiSheet_(KI.MASTER);
  return new Set(sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), 1).getValues().map(r => String(r[0]).trim()).filter(Boolean));
}

/* ---------- 月シート ---------- */
function kiMonth_(ym) {
  if (!/^\d{6}$/.test(ym)) return null;
  const sh = kiSs_().getSheetByName(ym);
  if (!sh) return null;
  const n = sh.getMaxRows() - KI.FIRST + 1;
  const rows = sh.getRange(KI.FIRST, 2, n, 9).getValues().map((v, i) => ({
    r: KI.FIRST + i, date: kiDay_(v[0]), kind: String(v[1]), payer: String(v[2]), mid: String(v[4]),
    detail: String(v[5]), amount: v[6] === '' ? null : Number(v[6]), method: String(v[7]), card: String(v[8]),
    // 大分類（E列）は数式なので、空行かどうかの判定には使わない
    used: [v[0], v[1], v[2], v[4], v[5], v[6]].some(x => x !== ''),
  }));
  return { sh: sh, rows: rows };
}
/** 明細を月シートの最後の入力行の下に書く。E列（大分類の数式）は触らない */
function kiWriteMonth_(month, entries) {
  if (!entries.length) return [];
  const sh = month.sh, used = month.rows.filter(x => x.used);
  const at = used.length ? used[used.length - 1].r + 1 : KI.FIRST;
  const max = sh.getMaxRows(), over = at + entries.length - 1 - max;
  if (over > 0) {
    sh.insertRowsAfter(max, over);
    // 数式・入力規則・書式を引き継ぐ。値の入っている行をコピーしても、このあと上書きする
    sh.getRange(max, 1, 1, 10).copyTo(sh.getRange(max + 1, 1, over, 10));
  }
  sh.getRange(at, 2, entries.length, 3).setValues(entries.map(e => [kiDate_(e.date), e.kind, e.payer]));
  sh.getRange(at, 6, entries.length, 5).setValues(entries.map(e => [e.mid, kiText_(e.detail), e.amount, e.method, e.card]));
  return entries.map((e, i) => at + i);
}

/* ---------- 分類 ---------- */
function kiRules_() {
  const out = [];
  kiRows_(KI.RULES).forEach(r => String(r[0]).split('|').map(kiNorm_).filter(Boolean).forEach(k => out.push({
    key: k, payer: String(r[1]).trim(), name: String(r[2]).trim(), mid: String(r[3]).trim(), kind: String(r[4]).trim() || '変動費',
  })));
  // 長い文字に一致したものを優先。同じ長さなら支払者を指定したものを優先
  return out.sort((a, b) => b.key.length - a.key.length || (b.payer ? 1 : 0) - (a.payer ? 1 : 0));
}
function kiApplyRule_(rules, mids, shop, payer) {
  const s = kiNorm_(shop);
  const hit = rules.find(r => s.includes(r.key) && (!r.payer || r.payer === payer));
  const mid = hit && mids.has(hit.mid) ? hit.mid : '';
  return { detail: (hit && hit.name) || String(shop).trim(), mid: mid, kind: hit ? hit.kind : '変動費', state: mid ? '自動分類' : '要確認' };
}
function kiLedger_() {
  return kiRows_(KI.LEDGER).map((v, i) => ({
    r: i + 2, id: String(v[0]), ym: String(v[2]), date: kiDay_(v[3]), card: String(v[4]), payer: String(v[5]), shop: String(v[6]),
    amount: Number(v[7]), detail: String(v[8]), mid: String(v[9]), kind: String(v[10]), state: String(v[11]),
    cDetail: String(v[12]).trim(), cMid: String(v[13]).trim(), note: String(v[14]).trim(),
  })).filter(x => x.id);
}
function kiCheckRows_(body) {
  const cards = kiCards_();
  if (!cards.some(c => c.name === body.card)) throw new Error('カード名が正しくありません');
  if (!String(body.payer || '').trim()) throw new Error('支払者を選んでください');
  const rows = body.rows || [];
  if (!rows.length) throw new Error('明細がありません');
  if (rows.length > 1000) throw new Error('明細が多すぎます（1000件まで）');
  rows.forEach((r, i) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isInteger(r.amount) || !r.amount || !String(r.shop || '').trim())
      throw new Error((i + 1) + '件目の日付・店名・金額を読み取れません');
  });
  return rows;
}
/**
 * state: new=追加 / dup=取込済み / manual=手入力済み / maybe=同じ日・同じ金額の取込済みがある / nosheet=月シートなし
 */
function kiClassify_(body) {
  const rows = kiCheckRows_(body), card = body.card, payer = body.payer;
  const rules = kiRules_(), mids = kiMids_();
  const mine = kiLedger_().filter(x => x.card === card && x.payer === payer);
  const taken = new Set(), months = {}, orders = kiOrders_(), usedOrders = new Set();

  // 1. 同じ店名まで一致する取込済みを先に確定する
  const exact = rows.map(r => {
    const h = mine.find(x => !taken.has(x.r) && x.date === r.date && x.amount === r.amount && kiNorm_(x.shop) === kiNorm_(r.shop));
    if (h) taken.add(h.r);
    return h;
  });
  const month = ym => {
    if (!(ym in months)) {
      const m = kiMonth_(ym);
      if (m) {
        // 取込で書いた行を除いた残りが、手で入力した行
        m.free = m.rows.filter(x => x.method === 'クレジット' && x.card === card && x.payer === payer && x.amount);
        mine.filter(x => x.ym === ym).forEach(l => {
          const i = m.free.findIndex(x => x.date === l.date && x.amount === l.amount);
          if (i >= 0) m.free.splice(i, 1);
        });
      }
      months[ym] = m;
    }
    return months[ym];
  };
  const res = rows.map((r, i) => {
    const ym = kiYm_(r.date), rule = kiApplyRule_(rules, mids, r.shop, payer);
    const out = { date: r.date, shop: String(r.shop).trim(), amount: r.amount, ym: ym, detail: rule.detail, mid: rule.mid, kind: rule.kind, review: rule.state === '要確認' };
    if (exact[i]) return Object.assign(out, { state: 'dup' });
    const m = month(ym);
    if (!m) return Object.assign(out, { state: 'nosheet' });
    const loose = mine.find(x => !taken.has(x.r) && x.date === r.date && x.amount === r.amount);
    if (loose) { taken.add(loose.r); return Object.assign(out, { state: 'maybe', with: loose.shop }); }
    const hand = kiFindManual_(m.free, r);
    if (hand) {
      m.free = m.free.filter(x => !hand.includes(x));
      return Object.assign(out, { state: 'manual', detail: hand.map(x => x.detail).join('、'), mid: hand[0].mid, kind: hand[0].kind, review: false });
    }
    if (/^(AMAZON|アマゾン)|AMAZONCOJP/.test(kiNorm_(r.shop))) {
      const o = kiFindOrder_(orders, usedOrders, r);
      if (o) out.detail = 'Amazon（' + o.short + '）';
    }
    return Object.assign(out, { state: 'new' });
  });
  kiMergeManual_(res, months);
  return res;
}
/** 同じ日・同じ店の明細を1行にまとめて手入力していた場合（例: スマホ2台分）を見つける */
function kiMergeManual_(res, months) {
  const groups = {};
  res.filter(r => r.state === 'new').forEach(r => { const k = r.date + kiNorm_(r.shop); (groups[k] = groups[k] || []).push(r); });
  Object.values(groups).filter(g => g.length > 1).forEach(g => {
    const m = months[g[0].ym], hand = kiFindManual_(m.free, { date: g[0].date, amount: g.reduce((s, r) => s + r.amount, 0) });
    if (!hand) return;
    m.free = m.free.filter(x => !hand.includes(x));
    g.forEach(r => Object.assign(r, { state: 'manual', detail: hand.map(x => x.detail).join('、'), mid: hand[0].mid, kind: hand[0].kind, review: false }));
  });
}
/** 手入力の行を探す。1件の支払いを2行に分けて入力した場合も見つける */
function kiFindManual_(free, r) {
  const near = free.filter(x => x.date && kiDiff_(x.date, r.date) <= 3)
    .sort((a, b) => kiDiff_(a.date, r.date) - kiDiff_(b.date, r.date));
  const one = near.find(x => x.amount === r.amount);
  if (one) return [one];
  const same = near.filter(x => x.date === r.date);
  for (let i = 0; i < same.length; i++) for (let j = i + 1; j < same.length; j++)
    if (same[i].amount + same[j].amount === r.amount && (kiNorm_(same[i].detail).slice(0, 4) === kiNorm_(same[j].detail).slice(0, 4) || (same[i].kind === '固定費' && same[j].kind === '固定費'))) return [same[i], same[j]];
  return null;
}

/* ---------- 取込 ---------- */
function kiCommit_(body) {
  const res = kiLocked_(() => {
    const rows = kiClassify_(body), now = new Date(), pick = new Set(body.include || []);
    const add = rows.filter((r, i) => r.state === 'new' || (r.state === 'maybe' && pick.has(i)));
    const link = rows.filter(r => r.state === 'manual');
    const byYm = {};
    add.forEach(r => (byYm[r.ym] = byYm[r.ym] || []).push(r));
    const ledger = (r, state) => [Utilities.getUuid(), now, r.ym, kiDate_(r.date), body.card, body.payer, kiText_(r.shop), r.amount, kiText_(r.detail), r.mid, r.kind, state, '', '', ''];
    // 月シート→記録の順で書く。途中で止まっても、次の取込で「手入力済み」と判定されて二重にならない
    Object.keys(byYm).sort().forEach(ym => {
      const m = kiMonth_(ym);
      kiWriteMonth_(m, byYm[ym].map(r => ({ date: r.date, kind: r.kind, payer: body.payer, mid: r.mid, detail: r.detail, amount: r.amount, method: 'クレジット', card: body.card })));
      kiAppend_(KI.LEDGER, byYm[ym].map(r => ledger(r, r.review ? '要確認' : '自動分類')));
    });
    kiAppend_(KI.LEDGER, link.map(r => ledger(r, '手入力と一致')));
    const sum = add.reduce((s, r) => s + r.amount, 0), review = add.filter(r => r.review).length;
    kiAppend_(KI.HISTORY, [[now, body.card, body.payer, kiText_(body.file), add.length, sum, rows.length - add.length, review]]);
    return { ok: true, added: add.length, amount: sum, linked: link.length, skipped: rows.length - add.length - link.length, review: review, months: Object.keys(byYm).sort() };
  });
  res.claude = res.review ? kiFireClaude_(res.review) : 'none';
  return res;
}

/* ---------- 要確認 ---------- */
function kiInfo_(body) {
  kiLocked_(kiApplyClaude_);
  const ledger = kiLedger_();
  let missing = [];
  const sh = /^\d{6}$/.test(String(body.ym || '')) ? kiSs_().getSheetByName(String(body.ym)) : null;
  if (sh && /未計上の契約/.test(String(sh.getRange('L56').getValue()))) missing = String(sh.getRange('M56').getValue()).split('、').filter(Boolean);
  return {
    ok: true, features: { import: true, edit: true }, cards: kiCards_(), missing: missing,
    methods: KI.HAND,
    review: ledger.filter(x => x.state === '要確認' || x.state === 'Claude推定')
      .map(x => ({ id: x.id, ym: x.ym, date: x.date, card: x.card, payer: x.payer, shop: x.shop, amount: x.amount, detail: x.detail, mid: x.mid, kind: x.kind, state: x.state, note: x.note })),
  };
}
function kiCards_() {
  return kiRows_(KI.CARDS).map(r => ({ name: String(r[0]).trim(), payer: String(r[1]).trim() })).filter(c => c.name);
}
function kiFindLedger_(id) {
  const l = kiLedger_().find(x => x.id === String(id));
  if (!l) throw new Error('取込の記録が見つかりません。再読み込みしてください');
  return l;
}
function kiFindInMonth_(l) {
  const m = kiMonth_(l.ym);
  const row = m && m.rows.find(x => x.date === l.date && x.amount === l.amount && x.card === l.card && x.payer === l.payer && x.detail === l.detail);
  return row ? { sh: m.sh, r: row.r } : null;
}
function kiUpdateBoth_(l, v, state) {
  const hit = kiFindInMonth_(l);
  if (!hit) return false;
  hit.sh.getRange(hit.r, 3).setValue(v.kind);
  hit.sh.getRange(hit.r, 6, 1, 2).setValues([[v.mid, kiText_(v.detail)]]);
  kiSheet_(KI.LEDGER).getRange(l.r, 9, 1, 4).setValues([[kiText_(v.detail), v.mid, v.kind, state]]);
  return true;
}
function kiReviewSave_(body) {
  const l = kiFindLedger_(body.id), mid = String(body.mid || ''), detail = String(body.detail || '').trim();
  const kind = ['固定費', '変動費', '特別費'].includes(body.kind) ? body.kind : '変動費';
  if (!kiMids_().has(mid)) throw new Error('分類を選んでください');
  if (!detail) throw new Error('詳細を入れてください');
  if (!kiUpdateBoth_(l, { mid: mid, detail: detail, kind: kind }, '確認済'))
    throw new Error('月シートに同じ行が見つかりません。シートで直接直した場合は「確認済みにする」を押してください');
  if (body.saveRule) {
    const sh = kiSheet_(KI.RULES), i = kiRows_(KI.RULES).findIndex(r => kiNorm_(r[0]) === kiNorm_(l.shop) && String(r[1]).trim() === l.payer);
    const row = [kiText_(l.shop), l.payer, kiText_(detail), mid, kind, 'サイトから登録'];
    if (i >= 0) sh.getRange(i + 2, 1, 1, row.length).setValues([row]); else kiAppend_(KI.RULES, [row]);
  }
  return { ok: true };
}
function kiReviewDone_(body) {
  kiSheet_(KI.LEDGER).getRange(kiFindLedger_(body.id).r, 12).setValue('確認済');
  return { ok: true };
}

/* ---------- Claude ---------- */
/** Claude が取込明細に書いた提案（M・N列）を月シートへ反映する。日付と金額は変えない */
function kiApplyClaude_() {
  const todo = kiLedger_().filter(x => x.state === '要確認' && (x.cDetail || x.cMid));
  if (!todo.length) return 0;
  const mids = kiMids_();
  return todo.filter(l => kiUpdateBoth_(l, { mid: mids.has(l.cMid) ? l.cMid : l.mid, detail: l.cDetail || l.detail, kind: l.kind }, 'Claude推定')).length;
}
function kakeiboApplyClaude() { kiLocked_(kiApplyClaude_); }
/** 取込は終わっているので、起動に失敗してもエラーにはしない。件数だけを送り、明細の中身は送らない */
function kiFireClaude_(count) {
  const p = PropertiesService.getScriptProperties(), url = p.getProperty('CLAUDE_FIRE_URL'), token = p.getProperty('CLAUDE_FIRE_TOKEN');
  if (!url || !token) return 'off';
  try {
    const res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + token, 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'anthropic-version': '2023-06-01' },
      payload: JSON.stringify({ text: '取込明細に「要確認」が' + count + '件あります。' }),
    });
    if (res.getResponseCode() < 300) return 'started';
    console.warn('Claude の起動に失敗: ' + res.getResponseCode());
  } catch (e) { console.warn('Claude の起動に失敗: ' + e.message); }
  return 'failed';
}

/* ---------- 現金など手入力 ---------- */
function kiEntry_(body) {
  const amount = Number(body.amount), detail = String(body.detail || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.date))) throw new Error('日付を入れてください');
  if (!KI.HAND.includes(body.method)) throw new Error('決済方法を選んでください');
  if (!kiMids_().has(body.mid)) throw new Error('分類を選んでください');
  if (!detail || !Number.isInteger(amount) || amount <= 0 || !body.payer) throw new Error('入力内容を確認してください');
  return { date: body.date, kind: body.kind || '変動費', payer: body.payer, mid: body.mid, detail: detail, amount: amount, method: body.method, card: KI.NO_CARD };
}
function kiEntryMonth_(ym) {
  const m = kiMonth_(ym);
  if (!m) throw new Error(ym + 'のシートがありません');
  return m;
}
function kiAddEntry_(body) {
  const e = kiEntry_(body), ym = kiYm_(e.date);
  return { ok: true, added: { ym: ym, r: kiWriteMonth_(kiEntryMonth_(ym), [e])[0] } };
}
/** 画面で見ていた行（was）が、いまもシートの同じ場所にあるか確かめる。カード払いは取込の記録とずれるので対象外 */
function kiFindHand_(was) {
  const m = kiEntryMonth_(String(was && was.ym)), x = m.rows.find(v => v.r === Number(was.r));
  const same = k => String(x[k]).trim() === String(was[k]).trim();   // 画面側は前後の空白を除いた値を持っている
  if (!x || x.amount !== Number(was.amount) || !['date', 'detail', 'payer', 'mid', 'method'].every(same))
    throw new Error('シート側の内容が変わっています。再読み込みしてからやり直してください');
  if (!KI.HAND.includes(x.method) || (x.card && x.card !== KI.NO_CARD)) throw new Error('カード払いの明細はここでは変更できません');
  return { m: m, r: x.r };
}
/** E列（大分類の数式）と右側の集計は残す */
function kiClearRow_(hit) {
  hit.m.sh.getRange(hit.r, 2, 1, 3).clearContent();
  hit.m.sh.getRange(hit.r, 6, 1, 5).clearContent();
}
function kiUpdateEntry_(body) {
  const e = kiEntry_(body), hit = kiFindHand_(body.was), ym = kiYm_(e.date);
  if (ym === String(body.was.ym)) {
    hit.m.sh.getRange(hit.r, 2, 1, 3).setValues([[kiDate_(e.date), e.kind, e.payer]]);
    hit.m.sh.getRange(hit.r, 6, 1, 5).setValues([[e.mid, kiText_(e.detail), e.amount, e.method, e.card]]);
    return { ok: true, updated: { ym: ym, r: hit.r } };
  }
  if (ym < FIRST_MONTH) throw new Error('その月はサイトに表示されないため、移せません');
  // 別の月に変えたとき。先に移動先へ書き、書けてから元の行を空にする
  const r = kiWriteMonth_(kiEntryMonth_(ym), [e])[0];
  kiClearRow_(hit);
  return { ok: true, updated: { ym: ym, r: r } };
}
function kiDeleteEntry_(body) {
  kiClearRow_(kiFindHand_(body.was));
  return { ok: true };
}

/* ---------- 固定費 ---------- */
/** 固定費確認表の「自動計上」を月シートに入れる。すでにある契約は飛ばす */
function kakeiboPostFixed(ym) {
  return kiLocked_(() => {
    const m = kiMonth_(String(ym));
    if (!m) throw new Error(ym + 'のシートがありません');
    const sh = kiSheet_(KI.FIXED), all = sh.getRange(1, 1, sh.getLastRow(), 16).getValues();
    const head = all.findIndex(r => r[0] === '契約名');
    const has = f => { const re = new RegExp(f[15] || '$^'); return m.rows.some(x => x.amount && (x.payer === f[1] || x.payer === '共通') && re.test(x.mid + ' ' + x.detail)); };
    const add = all.slice(head + 1).filter(f => f[0] && f[14] === '自動計上' && f[4] === '毎月' && f[11] !== '解約済' && Number(f[5]) > 0 && !has(f));
    kiWriteMonth_(m, add.map(f => ({ date: ym.slice(0, 4) + '-' + ym.slice(4) + '-01', kind: '固定費', payer: f[1], mid: f[3], detail: f[0], amount: Number(f[5]), method: f[9], card: f[10] || KI.NO_CARD })));
    return add.map(f => f[0]);
  });
}

/* ---------- Amazon の注文メール ---------- */
/** 本文から注文ごとの商品と合計を取り出す */
function kiParseAmazon_(text) {
  const out = [];
  let cur = null, item = null, wantOrder = false, wantTotal = false;
  String(text).split(/\r?\n/).map(s => s.trim()).forEach(s => {
    let m;
    if (/^注文番号/.test(s)) { wantOrder = true; }
    if (wantOrder && (m = s.match(/\d{3}-\d{7}-\d{7}/))) { cur = { order: m[0], items: [], total: 0 }; out.push(cur); wantOrder = false; item = null; return; }
    if (!cur) return;
    if ((m = s.match(/^\*\s+(.+)/))) { item = { name: m[1], qty: 1 }; cur.items.push(item); return; }
    if (item && (m = s.match(/^数量[:：]\s*(\d+)/))) { item.qty = Number(m[1]); return; }
    if (/^合計/.test(s)) wantTotal = true;
    if ((m = s.match(/([\d,]+)\s*(?:JPY|円)|[￥¥]\s*([\d,]+)/)) && wantTotal) { cur.total = Number((m[1] || m[2]).replace(/,/g, '')); wantTotal = false; item = null; }
  });
  return out.filter(o => o.items.length && o.total);
}
function kiShort_(items) {
  const cut = i => i.name.replace(/【[^】]*】/g, '').split('|')[0].trim().slice(0, 24) + (i.qty > 1 ? ' ' + i.qty + '個' : '');
  return cut(items[0]) + (items.length > 1 ? ' 他' + (items.length - 1) + '点' : '');
}
/** 毎日実行。ゴミ箱に入れたメールも30日以内なら控える */
function kakeiboSaveAmazonOrders() {
  const seen = new Set(kiRows_(KI.ORDERS).map(r => String(r[0]))), add = [];
  const days = seen.size ? 4 : 30;
  GmailApp.search('in:anywhere from:(auto-confirm@amazon.co.jp OR shipment-tracking@amazon.co.jp) newer_than:' + days + 'd', 0, 200).forEach(t => t.getMessages().forEach(msg => {
    const kind = (msg.getSubject().match(/^(注文済み|発送済み)/) || [])[1];
    if (!kind || seen.has(msg.getId()) || !/@amazon\.co\.jp>?$/.test(msg.getFrom())) return;
    seen.add(msg.getId());
    kiParseAmazon_(msg.getPlainBody()).forEach(o => add.push([msg.getId(), msg.getDate(), kind, o.order, JSON.stringify(o.items), o.total]));
  }));
  kiLocked_(() => kiAppend_(KI.ORDERS, add));
  return add.length;
}
function kiOrders_() {
  return kiRows_(KI.ORDERS).map((r, i) => {
    let items = [];
    try { items = JSON.parse(r[4]); } catch (e) { /* 手で直した行は商品名をそのまま使う */ items = r[4] ? [{ name: String(r[4]), qty: 1 }] : []; }
    return { i: i, day: kiDay_(r[1]), kind: String(r[2]), order: String(r[3]), total: Number(r[5]), short: items.length ? kiShort_(items) : '' };
  }).filter(o => o.short);
}
/** カードの請求は発送ごとになるので、発送メールを優先して金額で探す */
function kiFindOrder_(orders, used, r) {
  const o = orders.filter(x => !used.has(x.i) && x.total === r.amount && kiDiff_(x.day, r.date) <= 7)
    .sort((a, b) => (b.kind === '発送済み' ? 1 : 0) - (a.kind === '発送済み' ? 1 : 0) || kiDiff_(a.day, r.date) - kiDiff_(b.day, r.date))[0];
  if (o) orders.filter(x => x.order === o.order && x.total === o.total).forEach(x => used.add(x.i));
  return o;
}

/* ---------- 初期設定 ---------- */
function kakeiboSetup() {
  Object.keys(KI.HEAD).forEach(kiSheet_);
  const want = { kakeiboSaveAmazonOrders: t => t.timeBased().everyDays(1).atHour(4), kakeiboApplyClaude: t => t.timeBased().everyHours(1) };
  const have = ScriptApp.getProjectTriggers().map(t => t.getHandlerFunction());
  Object.keys(want).filter(f => !have.includes(f)).forEach(f => want[f](ScriptApp.newTrigger(f)).create());
  kakeiboSaveAmazonOrders();
}
