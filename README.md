# ポケチャン上位構築ボード

ポケモンチャンピオンズのランクマ・大会の上位構築を、シングル／ダブルで並べて見るサイトです。

- 公開URL: https://miraikakeru.github.io/pokechamp-board/
- `pokechamp/data.json` は毎週土曜の朝1時に自動で更新されます。
- お気に入りは閲覧しているブラウザ内に保存されます。

## サイト構成

- `/`（ルートの `index.html`）… メインメニュー「安間の好きなものまとめサイト」
- `/pokechamp/` … ポケチャン上位構築ボード（https://miraikakeru.github.io/pokechamp-board/pokechamp/）
- `/goods/` … グッズ情報まとめボード（ポケモン・マーベル・原神／ゼンレスゾーンゼロ／崩壊：スターレイルのグッズとコラボ。データは `goods/data.json`、毎週土曜4時に自動更新）
- `/ai/` … AI情報ボード（Claude の基本・アップデート・使い方、ChatGPT・Gemini などほかの生成AIのニュース、各社の現行モデル一覧。データは `ai/data.json`、毎週土曜1時に自動更新）
- `/events/` … おでかけイベントボード（小平から電車・車でおおむね90分以内のお祭り・花火、グルメフェス、音楽フェス、家族向けイベント。データは `events/data.json`、毎週土曜3時に自動更新）
- `/boardgames/` … おうちボードゲーム棚（家にあるボードゲームの一覧。人数・重さ・時間・ジャンルで絞り込み・並べ替え、ルール要約と遊び方動画。データは `boardgames/data.json`）
- `/kakeibo/` … 今月の支払い（家計簿スプレッドシートを Apps Script 経由で表示・現金払いを入力。家計データはリポジトリに置かない。合言葉が必要）
  - カード明細の取込・要確認は `kakeibo/csv.js`（CSVの読み取り）と `kakeibo/gas/import.gs`（Apps Script に追加するファイル。導入手順は先頭のコメント）。Apps Script に追加するまで、サイトには取込・要確認のタブは出ない
- ボードのデータは `pokechamp/data.json`。毎週土曜1時の自動更新はこの `pokechamp/data.json` を書き換えます。
- favicon・アイコン・`manifest.webmanifest` はルートに置き、ボードから `../` で参照しています。

## ポケチャンのレギュレーション切り替え

- `pokechamp/regs.json` … レギュレーションの期間と、期間どおりに分けられない大会の例外（例：ラスベガス 12/5-6 は M-C）。ページはこれを見て構築を振り分けます。
- `pokechamp/archive/M-D.json` など … レギュごとの保存データ。`data.json` から古い構築が消えても、ここから表示します。
- `pokechamp/archive.py` … `data.json` の構築を `archive/` に保存するスクリプト。毎週の自動更新が、更新の前と後に実行します。新しいレギュが始まると `regs.json` にも自動で追加します。

## ポケチャンの追加・変更点と持ち物アイコン

- `pokechamp/changes.json` … レギュごとの追加・変更点（メガシンカ、ポケモン、持ち物、調整、ルール、出典）。ここにあるレギュだけ「追加・変更点」ボタンが出ます。
- `pokechamp/items.json` … 持ち物の日本語名と画像（PokeAPI）の対応表。`alias` は表記ゆれ、`mega` はメガシンカ後の名前とメガストーンの対応です。構築の `sets[].item` が載っていれば、アイコンの右上に自動で表示します。
- `pokechamp/icons.json` … ポケモン名と画像番号・タイプの対応表。`index.html` の表に無い名前を補います。
- `pokechamp/icons.py` … `icons.json` と `items.json` を PokeAPI の公開データから更新するスクリプト。毎週の自動更新が実行するので、新しいポケモン・メガシンカ・持ち物の画像は自動で増えます。
- `icons.json` の `p`（タイプ・種族値・メガの特性）、`moves`（技のタイプ）、`natures`（性格の補正）は、アイコンにカーソルを合わせたときの説明に使います。実数値が記事に無くても、配分の合計が64〜66で性格が分かれば計算して表示し、それ以外は種族値を表示します。
