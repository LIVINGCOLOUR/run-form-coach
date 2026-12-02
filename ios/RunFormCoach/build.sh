#!/bin/bash
# iPhone アプリ（腰スマホのモード）を作って入れる。手順は docs/ios-app.md
#   ./ios/RunFormCoach/build.sh sim      シミュレータで作って入れる（動きのセンサーはない。模擬データで試す）
#   ./ios/RunFormCoach/build.sh device   ケーブルでつないだ iPhone に作って入れる（無料の個人チーム。7日で切れる）
#   ./ios/RunFormCoach/build.sh web      ウェブの束（web/）だけ作り直す
# 1. ウェブのアプリを作り（npm run build）、カメラ版の重いもの（mediapipe・models）と紹介動画（promo）を除いて web/ に写す
# 2. 腰スマホの計算（src/modes/phone/native/core.ts）を JavaScriptCore 用の1つの JS（web/phone-core.js）にする
# 3. Xcode で作って入れる。作ったものは $OUT（既定は /tmp の下）。チームの ID は鍵束の開発用の証明書から読み、表示もファイルへの書き込みもしない
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
OUT=${OUT:-${TMPDIR:-/tmp}/rfc-app}
BUNDLE_ID=${BUNDLE_ID:-dev.runformcoach.app}
MODE=${1:-sim}

(cd "$ROOT" && npm run build --silent)
mkdir -p web
rsync -a --delete --exclude mediapipe --exclude models --exclude promo --exclude phone-core.js "$ROOT/dist/" web/
(cd "$ROOT" && npx vite build --config ios/RunFormCoach/js/vite.config.mjs --logLevel warn)
[ -f web/index.html ] && [ -f web/lab/index.html ] && [ -f web/phone-core.js ] && [ -d web/voices/female ] || { echo "web/ に必要なものがそろっていません"; exit 1; }
echo "web/ $(du -sh web | cut -f1)"
[ "$MODE" = web ] && exit 0

if [ "$MODE" = sim ]; then
  SIM=${SIM:-$(xcrun simctl list devices booted | awk -F'[()]' '/Booted/{print $2; exit}')}
  [ -n "$SIM" ] || { echo "起動しているシミュレータがありません（xcrun simctl boot <id>）"; exit 1; }
  xcodebuild -project RunFormCoach.xcodeproj -scheme RunFormCoach -configuration Debug \
    -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath "$OUT" -quiet build
  xcrun simctl install "$SIM" "$OUT/Build/Products/Debug-iphonesimulator/RunFormCoach.app"
  echo "入れました。起動：xcrun simctl launch $SIM $BUNDLE_ID"
  exit 0
fi

if [ "$MODE" = device ]; then
  DEV=${DEVICE:-$(xcrun devicectl list devices 2>/dev/null | awk '/physical/ && /(connected|available)/ && !/unavailable/ {for(i=1;i<=NF;i++) if ($i ~ /^[0-9A-F]{8}-[0-9A-F]{16}$/) {print $i; exit}}')}
  [ -n "$DEV" ] || { echo "iPhone がつながっていません（xcrun devicectl list devices で unavailable）。ケーブルでつなぎ、ロックを外して「このコンピュータを信頼」を押してください"; exit 1; }
  TEAM=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null | awk -F' = ' '/organizationalUnitName/{print $2; exit}')
  [ -n "$TEAM" ] || { echo "開発用の証明書が見つかりません。Xcode の Settings → Accounts で Apple ID を入れてください"; exit 1; }
  xcodebuild -project RunFormCoach.xcodeproj -scheme RunFormCoach -configuration Release \
    -destination "id=$DEV" -derivedDataPath "$OUT" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" -quiet build
  xcrun devicectl device install app --device "$DEV" "$OUT/Build/Products/Release-iphoneos/RunFormCoach.app"
  echo "入れました。初めてのときは iPhone の 設定 → 一般 → VPNとデバイス管理 で開発元を信頼してから開いてください"
  exit 0
fi

echo "使い方：$0 sim | device | web"; exit 1
