#!/usr/bin/env python3
"""ポケモンと持ち物の画像の対応表を、PokeAPI の公開データから自動で更新する。

使い方（リポジトリのルートで）: python3 pokechamp/icons.py

- icons.json … ポケモンの日本語名 → 画像番号・タイプ（通常の姿、リージョンフォーム、メガシンカ）
  ほかに、カーソルを合わせたときの表示に使う p（画像番号 → タイプ|種族値|メガの特性）、
  moves（技 → タイプ）、natures（性格 → 上がる能力と下がる能力）。この3つは毎回作り直す
- items.json … 持ち物の日本語名 → 画像名、メガ後の名前 → メガストーン（alias は変更しない）
既存の行は変えず、足りない分だけ足す。画像が実在するものだけを足す。
通信に失敗したときは何も書き換えない（翌週の実行で追いつく）。
最後に、構築や changes.json に出てくるのに画像を出せない名前を表示する。
"""
import concurrent.futures as cf, csv, io, json, os, re, sys, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
CSV = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/'
PS = 'https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/items.ts'
IMG = 'https://cdn.jsdelivr.net/gh/PokeAPI/sprites@master/sprites/'
REGION = {'alola': 'アローラ', 'galar': 'ガラル', 'hisui': 'ヒスイ', 'paldea': 'パルデア'}
NOT_HELD = re.compile(r'(?<!iron-)(?<!smoke-)(?<!light-)ball$|^tr\d|fossil|-memory$|-drive$|mail$|sweet$|--|ium-z')


def path(p): return os.path.join(HERE, p)


def load(p, default=None):
    if not os.path.exists(path(p)):
        return default
    with open(path(p), encoding='utf-8') as f:
        return json.load(f)


def save(p, o):
    with open(path(p) + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(o, f, ensure_ascii=False, indent=0)
    os.replace(path(p) + '.tmp', path(p))


def get(url):
    for k in range(3):
        try:
            with urllib.request.urlopen(url, timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            err = e
        except Exception as e:
            err = e
        time.sleep(1 + k)
    raise RuntimeError('%s: %s' % (url, err))


def has(p):
    """画像があるか。通信エラーは「まだ分からない」として今回は足さない。"""
    try:
        return bool(get(IMG + p))
    except RuntimeError:
        return False


def rows(raw): return list(csv.DictReader(io.StringIO(raw.decode('utf-8'))))
def half(s): return s.translate(str.maketrans('ＸＹＺ', 'XYZ')).strip()


def ja_names(rs, key):
    """日本語名（漢字・かなの ja を優先し、無ければ ja-Hrkt）"""
    out = {}
    for lang in ('1', '11'):
        for r in rs:
            if r['local_language_id'] == lang and r['name']:
                out[r[key]] = half(r['name'])
    return out


def main():
    files = ['pokemon', 'pokemon_species_names', 'pokemon_types', 'types', 'items', 'item_names', 'pokemon_stats',
             'pokemon_abilities', 'ability_names', 'moves', 'move_names', 'natures', 'nature_names']
    try:
        with cf.ThreadPoolExecutor(14) as x:
            raw = dict(zip(files + ['ps'], x.map(get, [CSV + f + '.csv' for f in files] + [PS])))
        if any(v is None for v in raw.values()):
            raise RuntimeError('取得できないファイル: ' + ', '.join(k for k, v in raw.items() if v is None))
    except RuntimeError as e:
        print('対応表は更新していません（取得失敗）:', e)
        return report()

    icons = load('icons.json', {'dex': {}, 'form': {}, 'mega': {}, 'type': {}})
    items = load('items.json')
    names = ja_names(rows(raw['pokemon_species_names']), 'pokemon_species_id')
    tname = {r['id']: r['identifier'] for r in rows(raw['types'])}
    typ = {r['pokemon_id']: tname[r['type_id']] for r in rows(raw['pokemon_types']) if r['slot'] == '1'}

    add, ident = [], {}          # add: (表, 名前, 画像番号) / ident: PokeAPIの識別名 → メガ後の名前
    for r in rows(raw['pokemon']):
        n, i, idf = names.get(r['species_id']), r['id'], r['identifier']
        if not n:
            continue
        if r['is_default'] == '1':
            icons['type'].setdefault(n, typ.get(i))
            add.append(('dex', n, i))
        m = re.search(r'-mega(?:-([xyz]))?$', idf)
        g = re.search(r'-(alola|galar|hisui|paldea)(?:-|$)', idf)
        if m:
            sex = '♀' if '-female-' in idf else '♂' if '-male-' in idf else ''
            name = n + sex + (m[1] or '').upper()
            ident.setdefault(idf, name)
            add.append(('mega', name, i))
            if sex == '♂':
                add.append(('mega', n, i))
        elif g and 'totem' not in idf and '-cap' not in idf:
            name = REGION[g[1]] + n
            icons['type'].setdefault(name, typ.get(i))
            add.append(('form', name, i))
    seen, todo = set(), []
    for t, n, i in add:
        if (t, n) not in seen and n not in icons[t]:
            seen.add((t, n)); todo.append((t, n, i))

    ps = raw['ps'].decode('utf-8')
    slug = lambda s: s.lower().replace(' ', '-').replace("'", '').replace('.', '')
    held = {slug(n) for n in re.findall(r'^\t\tname: "([^"]+)"', ps, re.M)}
    idf = {r['id']: r['identifier'] for r in rows(raw['items'])}
    new_items = []
    for lang in ('11', '1'):
        for r in rows(raw['item_names']):
            s, n = idf.get(r['item_id']), half(r['name'])
            if r['local_language_id'] == lang and s in held and not NOT_HELD.search(s) \
               and re.search('[ぁ-んァ-ヶ]', n) and n not in items['items'] and n not in dict(new_items):
                new_items.append((n, s))
    known = set(items['items'].values()) | {s for _, s in new_items}
    new_mega = []
    for m in re.finditer(r'^\t\tname: "([^"]+)",.*?^\t\},', ps, re.S | re.M):
        k = re.search(r'megaStone: (\{[^}]*\}|"[^"]+")', m[0])
        for v in re.findall(r'"([^"]+)"', k[1]) if k else []:
            v = slug(v)
            for c in (v, v.replace('-m-mega', '-male-mega'), v.replace('-f-mega', '-female-mega')):
                n = ident.get(c)
                if n and n not in items['mega'] and slug(m[1]) in known and n not in dict(new_mega):
                    new_mega.append((n, slug(m[1])))

    with cf.ThreadPoolExecutor(16) as x:
        ok_p = list(x.map(lambda a: has('pokemon/%s.png' % a[2]), todo))
        ok_i = list(x.map(lambda a: has('items/%s.png' % a[1]), new_items))
    n0 = 0
    for (t, n, i), ok in zip(todo, ok_p):
        if ok:
            icons[t][n] = int(i); n0 += 1
    good = {s for (n, s), ok in zip(new_items, ok_i) if ok}
    add_i = [(n, s) for n, s in new_items if s in good]
    items['items'].update(add_i)
    have = set(items['items'].values())
    add_m = [(n, s) for n, s in new_mega if s in have]
    items['mega'].update(add_m)
    icons.update(details(raw, tname))
    icons['type'] = {k: v for k, v in icons['type'].items() if v}
    save('icons.json', icons)
    save('items.json', items)
    print('追加: ポケモンの画像 %d、持ち物 %d、メガストーン %d' % (n0, len(add_i), len(add_m)))
    if n0 and n0 < 40:
        print('  ポケモン:', '、'.join(n for (t, n, i), ok in zip(todo, ok_p) if ok))
    report()


def details(raw, tname):
    types, stats, abil = {}, {}, {}
    for r in rows(raw['pokemon_types']):
        types.setdefault(r['pokemon_id'], {})[int(r['slot'])] = tname[r['type_id']]
    for r in rows(raw['pokemon_stats']):
        stats.setdefault(r['pokemon_id'], {})[int(r['stat_id'])] = r['base_stat']
    aname = ja_names(rows(raw['ability_names']), 'ability_id')
    for r in rows(raw['pokemon_abilities']):
        abil.setdefault(r['pokemon_id'], aname.get(r['ability_id'], ''))
    p = {}
    for r in rows(raw['pokemon']):
        i = r['id']
        if i in types and len(stats.get(i, {})) >= 6:
            v = [','.join(types[i][k] for k in sorted(types[i])), ','.join(stats[i][k] for k in range(1, 7))]
            if '-mega' in r['identifier'] and abil.get(i):
                v.append(abil[i])
            p[i] = '|'.join(v)
    mt = {r['id']: tname[r['type_id']] for r in rows(raw['moves'])}
    moves = {n: mt[i] for i, n in ja_names(rows(raw['move_names']), 'move_id').items() if i in mt}
    key = {'1': 'H', '2': 'A', '3': 'B', '4': 'C', '5': 'D', '6': 'S'}
    nat = {r['id']: key[r['increased_stat_id']] + key[r['decreased_stat_id']] for r in rows(raw['natures'])}
    return {'p': p, 'moves': moves, 'natures': {n: nat[i] for i, n in ja_names(rows(raw['nature_names']), 'nature_id').items()}}


def consts():
    """index.html に直接書かれた対応表（手で調整した表記を含む）"""
    with open(path('index.html'), encoding='utf-8') as f:
        h = f.read()
    return {k: set(re.findall(r'"([^"]+)"\s*:', re.search(r'const %s = \{(.*?)\};' % k, h, re.S)[1])) for k in ('DEX', 'FORM_ID', 'MEGA_ID')}


def report():
    """index.html と同じ順で名前を引き、画像を出せないものを表示する。"""
    c, ic, it = consts(), load('icons.json', {}), load('items.json')
    dex, form, mega = c['DEX'] | set(ic.get('dex', {})), c['FORM_ID'] | set(ic.get('form', {})), c['MEGA_ID'] | set(ic.get('mega', {}))
    mons, its = set(), set()
    src = [load('data.json')] + [load(r['file'], {'builds': []}) for r in load('regs.json')['regs'] if r.get('file')]
    for b in (b for s in src for b in s['builds']):
        mons |= set(b.get('mons') or [])
        its |= {s['item'] for s in b.get('sets') or [] if s and s.get('item')}
    for v in (load('changes.json') or {}).values():
        mons |= {x if isinstance(x, str) else x['n'] for x in v.get('mons', []) + v.get('megas', [])}
        its |= set(v.get('items', []))
    bad = []
    for m in mons:
        if '記事参照' in m:
            continue
        n = m.lstrip('*')
        base = re.sub('[XYZ]$', '', n) if m[0] == '*' else n
        k = re.sub('[（(].*$', '', re.sub('[♂♀]', '', base)).strip()
        if (m[0] == '*' and n not in mega) or not (base in form or k in form or k in dex):
            bad.append(m)
    badi = [x for x in its if it['alias'].get(half(x), half(x)) not in it['items'] and not half(x).startswith('メガストーン')]
    print('画像を出せないポケモン:', '、'.join(sorted(bad)) or 'なし')
    print('画像を出せない持ち物:', '、'.join(sorted(badi)) or 'なし')


if __name__ == '__main__':
    sys.exit(main())
