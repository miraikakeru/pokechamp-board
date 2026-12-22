#!/usr/bin/env python3
"""pokechamp/data.json の構築をレギュレーションごとに archive/<レギュ>.json へ保存する。

使い方（リポジトリのルートで）:
  python3 pokechamp/archive.py              保存（data.json は変更しない。何度実行してもよい）
  python3 pokechamp/archive.py --forget ID  誤って載せた構築を保存データからも消す（複数可）

data.json から消えた構築も archive には残り、ページに表示され続ける。
data.json の regulation が新しいレギュになったら regs.json の先頭に自動で追加する。
"""
import json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
RE = re.compile(r'M-([A-Z])(?![0-9A-Za-z])')


def path(p): return os.path.join(HERE, p)


def load(p):
    with open(path(p), encoding='utf-8') as f:
        return json.load(f)


def save(p, o):
    os.makedirs(os.path.dirname(path(p)), exist_ok=True)
    tmp = path(p) + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(o, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path(p))


def reg_in(s):
    m = RE.search(s or '')
    return 'M-' + m[1] if m else ''


def period(regulation, updated):
    """「M-E（3/3〜6/2）」から開始日・終了日を作る。年は updatedAt に最も近い開始日で決める。"""
    from datetime import date
    m = re.search(r'(\d{1,2})/(\d{1,2})\s*[〜~\-]\s*(\d{1,2})/(\d{1,2})', regulation)
    if not m:
        sys.exit('regulation は「M-E（3/3〜6/2）」の形で、開始日と終了日を書いてください: ' + regulation)
    a, b, c, d = map(int, m.groups())
    now = date.fromisoformat(updated[:10])
    start = min((date(now.year + k, a, b) for k in (-1, 0, 1)), key=lambda x: abs((x - now).days))
    end = date(start.year, c, d)
    if end <= start:
        end = date(start.year + 1, c, d)
    return start.isoformat(), end.isoformat()


def reg_of(b, cfg, cur):
    """index.html の regOf と同じ順で判定する。"""
    if b.get('reg'):
        return b['reg']
    day = b.get('date') or ''
    for e in cfg.get('exceptions', []):
        if day and e['from'] <= day <= e['to'] and e['match'] in b['grp']:
            return e['reg']
    if reg_in(b['grp']):
        return reg_in(b['grp'])
    if day:
        hit = [r for r in cfg['regs'] if r['start'] <= day]
        if hit:
            return max(hit, key=lambda r: r['start'])['id']
    return reg_in(b.get('title')) or cur


def main():
    forget = set(sys.argv[2:]) if sys.argv[1:2] == ['--forget'] else set()
    data, cfg = load('data.json'), load('regs.json')
    cur = reg_in(data['regulation'])
    if not cur:
        sys.exit('data.json の regulation からレギュ名を読み取れません')
    if not any(r['id'] == cur for r in cfg['regs']):
        s, e = period(data['regulation'], data['updatedAt'])
        cfg['regs'].insert(0, {'id': cur, 'start': s, 'end': e})
        print('新しいレギュを追加:', cur, s, e)
    arch = {}
    for r in cfg['regs']:
        r['file'] = 'archive/%s.json' % r['id']
        arch[r['id']] = load(r['file']) if os.path.exists(path(r['file'])) else {'reg': r['id'], 'notes': {}, 'builds': []}
    where = {b['id']: k for k, a in arch.items() for b in a['builds']}
    for b in data['builds']:
        if b['kind'] == 'mine' or b['id'] in forget:
            continue
        k = b.get('reg') or where.get(b['id']) or reg_of(b, cfg, cur)
        if k not in arch:
            sys.exit('regs.json に無いレギュです: %s（%s）' % (k, b['id']))
        old = where.get(b['id'])
        if old and old != k:
            arch[old]['builds'] = [x for x in arch[old]['builds'] if x['id'] != b['id']]
        L = arch[k]['builds']
        i = next((i for i, x in enumerate(L) if x['id'] == b['id']), None)
        if i is None:
            L.append(b)
        else:
            L[i] = b
        where[b['id']] = k
    arch[cur]['notes'] = data.get('notes', {})
    for r in cfg['regs']:
        a = arch[r['id']]
        a['builds'] = [b for b in a['builds'] if b['kind'] != 'mine' and b['id'] not in forget]
        save(r['file'], a)
        print(r['id'], len(a['builds']), '件')
    save('regs.json', cfg)


if __name__ == '__main__':
    main()
