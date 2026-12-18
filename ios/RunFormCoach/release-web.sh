#!/bin/sh
# アプリの束（作ったアプリの中の web/）を、アプリの形に合わせる。Xcode のビルドの段「出すアプリの束を整える」から呼ぶ（project.pbxproj）。
#   ./release-web.sh <作ったアプリの中の web> <もとの web（ios/RunFormCoach/web）> <RFC_SHOW_LAB>
# App Store に出すアプリ（NO。腰スマホだけ。2026-12-19 本人の決め。docs/ios-app.md）：
#   ・テスト用のページ web/lab/ を除く（テストの機能をふつうのアプリに出さない）
#   ・カメラ版（トレッドミル）だけが使う骨格の推定 web/mediapipe/・web/models/ を除く（出すアプリのホームにトレッドミルはない）
#   ・字の形を Google Fonts から読まない：index.html・theory/index.html の fonts.googleapis.com・fonts.gstatic.com の行を消し、
#     アプリに入れた fonts/fonts.css（数字の Barlow Condensed）を読む。束のどこかに Google Fonts が残っていたら止める
# 開発用のアプリ（YES）：今までどおり。同じ作り先で NO のあとに YES で作り直したときのために、除いたもの・書き換えたものを戻す
set -eu
WEB=$1
SRC=$2
SHOW=$3
PAGES="index.html theory/index.html"

if [ "$SHOW" = YES ]; then
  for d in lab mediapipe models; do [ -d "$WEB/$d" ] || cp -R "$SRC/$d" "$WEB/$d"; done
  for f in $PAGES; do cp "$SRC/$f" "$WEB/$f"; done
  exit 0
fi

rm -rf "$WEB/lab" "$WEB/mediapipe" "$WEB/models"
for f in $PAGES; do
  sed -E -i '' -e '/fonts\.(googleapis|gstatic)\.com/d' -e 's#</head>#<link rel="stylesheet" href="/fonts/fonts.css" /></head>#' "$WEB/$f"
  grep -q 'href="/fonts/fonts.css"' "$WEB/$f" || { echo "error: $f に fonts/fonts.css を入れられませんでした"; exit 1; }
done
if grep -rlE 'fonts\.(googleapis|gstatic)\.com' "$WEB"; then
  echo "error: 出すアプリの束に Google Fonts の読み込みが残っています（上のファイル）"
  exit 1
fi
