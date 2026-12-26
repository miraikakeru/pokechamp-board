/* カード明細CSVの読み取り。ファイルはブラウザ内だけで処理し、どこにも保存しない。 */
(function (root) {
  const nf = s => String(s ?? '').normalize('NFKC').trim();

  function decode(buf) {
    try { return new TextDecoder('utf-8', {fatal: true}).decode(buf).replace(/^\uFEFF/, ''); }
    catch { return new TextDecoder('shift_jis').decode(buf); }
  }
  function split(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && cell === '') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(x => x.trim() !== ''));
  }
  function day(s) {
    const m = nf(s).match(/^(\d{4}|\d{2})[\/\-.年](\d{1,2})[\/\-.月](\d{1,2})(?!\d)/);
    if (!m) return '';
    const y = m[1].length === 2 ? 2000 + Number(m[1]) : Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
    return dt.toISOString().slice(0, 10);
  }
  function yen(s) {
    const t = nf(s).replace(/[,\s¥\\円]/g, '');
    const m = t.match(/^([-−▲△]?)(\d+)(?:\.0+)?$/);
    return m ? (m[1] ? -1 : 1) * Number(m[2]) : null;
  }
  const pick = (head, list) => { for (const re of list) { const i = head.findIndex(h => re.test(h)); if (i >= 0) return i; } return -1; };

  /** 見出しから列を決める。見出しがない形式は中身から推測する */
  function columns(rows) {
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const h = rows[i].map(nf);
      const date = pick(h, [/^(ご)?利用日/, /取引日/, /^日付/]);
      const amount = pick(h, [/^(ご)?利用金額/, /^(ご)?利用額/, /出金金額/, /支払総額/, /^金額/, /支払金額/]);
      const shop = pick(h, [/利用店名/, /(ご)?利用先/, /店名/, /取引先/, /商品名/, /取引内容/, /^内容|摘要/]);
      if (date >= 0 && amount >= 0 && shop >= 0) return {date, shop, amount, start: i + 1, guessed: false};
    }
    const body = rows.filter(r => r.some(c => day(c)));
    if (!body.length) return null;
    const width = Math.max(...body.map(r => r.length)), rate = (c, f) => body.filter(r => f(r[c])).length / body.length;
    const cols = [...Array(width).keys()];
    const date = cols.find(c => rate(c, day) > .8);
    const shop = cols.find(c => c !== date && rate(c, v => nf(v) && !day(v) && yen(v) === null) > .8);
    const amount = cols.find(c => c > shop && rate(c, v => yen(v) !== null) > .8);
    return date === undefined || shop === undefined || amount === undefined ? null : {date, shop, amount, start: 0, guessed: true};
  }
  function read(text) {
    const raw = split(text), col = columns(raw);
    if (!col) return {rows: [], skipped: [], col: null};
    const rows = [], skipped = [];
    raw.slice(col.start).forEach(r => {
      const date = day(r[col.date]), amount = yen(r[col.amount]), shop = nf(r[col.shop]);
      if (date && shop && amount) rows.push({date, shop, amount});
      else if (amount || date) skipped.push(r.filter(x => x.trim()).join(' / '));   // 0円・合計行・日付なしの行
    });
    return {rows, skipped, col};
  }
  function guessCard(name, cards) {
    const n = nf(name).toLowerCase();
    const hit = [[/enavi|rakuten|楽天/, /楽天/], [/amazon/, /amazon/i], [/view|suica/, /suica/i], [/paypay/, /paypay/i]].find(([f]) => f.test(n));
    return hit ? (cards.find(c => hit[1].test(c.name)) || {}).name || '' : '';
  }
  const api = {decode, split, day, yen, read, guessCard};
  if (typeof module !== 'undefined') module.exports = api; else root.KakeiboCsv = api;
})(this);
