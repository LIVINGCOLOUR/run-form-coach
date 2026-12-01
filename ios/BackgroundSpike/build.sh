#!/bin/bash
# 試しのアプリ（画面を消しても動くかの確かめ）を作って入れる。手順は docs/ios-spike.md
#   ./ios/BackgroundSpike/build.sh sim      シミュレータで作って入れる（動きのセンサーは作り物の値）
#   ./ios/BackgroundSpike/build.sh device   ケーブルでつないだ iPhone に作って入れる（無料の個人チーム。7日で切れる）
# 作ったものは $OUT（既定は /tmp の下）に置く。チームの ID は鍵束の開発用の証明書から読み、表示もファイルへの書き込みもしない
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
OUT=${OUT:-${TMPDIR:-/tmp}/rfc-bgspike}
BUNDLE_ID=${BUNDLE_ID:-dev.runformcoach.bgspike}
MODE=${1:-sim}

# 1. 腰スマホのモードの計算を1つの JS にする（BackgroundSpike/phone-core.js）
(cd "$ROOT" && npx vite build --config ios/BackgroundSpike/js/vite.config.mjs --logLevel warn)

if [ "$MODE" = sim ]; then
  SIM=${SIM:-$(xcrun simctl list devices booted | awk -F'[()]' '/Booted/{print $2; exit}')}
  [ -n "$SIM" ] || { echo "起動しているシミュレータがありません（xcrun simctl boot <id>）"; exit 1; }
  xcodebuild -project BackgroundSpike.xcodeproj -scheme BackgroundSpike -configuration Debug \
    -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath "$OUT" -quiet build
  xcrun simctl install "$SIM" "$OUT/Build/Products/Debug-iphonesimulator/BackgroundSpike.app"
  echo "入れました。起動：xcrun simctl launch $SIM $BUNDLE_ID   （自動で始めて終える：-autostart YES -autostopSec 60）"
  exit 0
fi

if [ "$MODE" = device ]; then
  # つながっている実機（devicectl の一覧で connected / available のもの）
  DEV=${DEVICE:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && /(connected|available)/ && !/unavailable/ {for(i=1;i<=NF;i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$/) {print $i; exit}}')}
  [ -n "$DEV" ] || { echo "iPhone がつながっていません（xcrun devicectl list devices で unavailable）。ケーブルでつなぎ、ロックを外して「このコンピュータを信頼」を押してください"; exit 1; }
  TEAM=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null | awk -F' = ' '/organizationalUnitName/{print $2; exit}')
  [ -n "$TEAM" ] || { echo "開発用の証明書が見つかりません。Xcode の Settings → Accounts で Apple ID を入れてください"; exit 1; }
  xcodebuild -project BackgroundSpike.xcodeproj -scheme BackgroundSpike -configuration Release \
    -destination "id=$DEV" -derivedDataPath "$OUT" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" -quiet build
  xcrun devicectl device install app --device "$DEV" "$OUT/Build/Products/Release-iphoneos/BackgroundSpike.app"
  echo "入れました。初めてのときは iPhone の 設定 → 一般 → VPNとデバイス管理 で開発元を信頼してから開いてください"
  exit 0
fi

echo "使い方：$0 sim | device"; exit 1
