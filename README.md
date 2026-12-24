# バーチャルテクガレ（Web版）

テクガレの中を、自分の目線で歩けるページ。

- `room.json`：部屋の設定（モデル、開始位置、速さ、目の高さ）。`views` は「視点を選ぶ」の固定の場所、`viewObjects` は場所として扱う家具。目印は、表示中のものが自動で加わる
- `furniture.json`：分けて保存した家具の一覧と、元の置き場所（x・z はメートル、yaw は向き）。`shown` を true にすると表示、false にするとしまう
- `models/mdl_room_techgare_bare_v01.glb`：家具がすべてない部屋（床、壁、天井、ドアだけ）
- `models/mdl_furniture_techgare_v03.glb`：家具33種類。床に落ちる影も一緒に動く。名前は `furniture.json` の `objects` と同じ。原点は床の中心（天井コードは天井）
- `js/grid.js`：通れる場所の地図（5cmのマス目）。モデルの形から自動で作る
- `js/walker.js`：歩く計算と、壁沿いに滑る動き
- `js/controls.js`：キーボード、マウス、指の操作
- `js/room.js`：3Dモデルの読み込み
- `js/tour.js`：視点を選ぶモード（見る場所の前へ一直線にすばやく移動。速さは先頭の DASH・ARRIVE で変えられる）
- `info.json`：近づいたときに浮かぶ説明の文章。ここを書き換えると内容が変わる（1つの場所に3枚まで）
- `js/details.js`：説明のカードを浮かべる動き
- `js/sway.js`：視点が動いたときの、小物の慣性の揺れ。強さは GAIN で変えられる
- `js/streak.js`：飛ぶ瞬間の、流れる残像
- `js/editor.js`：模様替えモード（上から見て、動かす、回す、しまう、出す）
- `js/layout.js`：配置の保存と読み込み
- `js/signs.js`：情報の仮の目印（掲示板など）
- `js/main.js`：全体をつなぐ部分

部屋のモデルを差し替えるときは、`models/` に入れて `room.json` の `model` を書き換える。

## パソコンで動かす

```
python -m http.server 8000
```

ブラウザで http://localhost:8000 を開く。ファイルを直接開いても動かない。

## 模様替えモード

- claude.ai のページ：持ち主が開いたときだけ「模様替え」ボタンが出る。「保存して反映」で全員のページに反映される
- 自分のサーバーや GitHub Pages：アドレスの最後に `#edit` を付けると開く。保存はできないので、「配置データをコピー」で `furniture.json` の中身を置き換える

## 使っているもの

- Three.js 0.160.0（MIT License。`lib/` に同梱）
- mdl_room_techgare_bare_v01.glb、mdl_furniture_techgare_v03.glb（自作の mdl_room_techgare_v05.glb を分けたもの。元モデルの公開の了承：2026-12-23）

## 公開の場所に置かないもの

このリポジトリは誰でも見られる。一度入れたものは、消しても履歴に残る。

- 人の写真、写真から作った分身のモデル
- 接続キー、パスワード、連絡先
- メンバーだけの予定や資料

`index.html` の `noindex` は、検索結果に出にくくする設定。広く知らせるときに消す。
