#!/bin/bash
# iPhone アプリ（腰スマホ・トレッドミル・センサーラン）を作って入れる。手順は docs/ios-app.md
#   ./ios/RunFormCoach/build.sh sim      シミュレータで作って入れる（動きのセンサーはない。模擬データで試す）
#   ./ios/RunFormCoach/build.sh device   ケーブルでつないだ iPhone に作って入れる
#   BUILD=<番号> ./ios/RunFormCoach/build.sh store   App Store に出すアプリ（版は VERSION。既定は次に出す 1.1）を作り、上げる形（.ipa）に書き出す（$OUT/store/。上げるのは別の手。docs/ios-app.md）
#   ./ios/RunFormCoach/build.sh web      ウェブの束（web/）だけ作り直す
# 1. ウェブのアプリを作り（npm run build）、紹介動画（promo）と、紹介サイトのページ（why。同じ中身はアプリの中の画面にある）と、プライバシーポリシー（privacy。アプリは公開先のページを Safari で開く）を除いて web/ に写す（カメラ版の骨格の推定 mediapipe・models は入れる。電波のない所でも使えるように）
# 2. 腰スマホ・センサーランの計算を JavaScriptCore 用の1つの JS（web/phone-core.js・web/sensor-core.js。前置きは js/jsc-prelude.js）に、
#    navigator.bluetooth の代わりをウェブの画面用の1つの JS（web/bt-shim.js）にする（js/vite.config.mjs）
#    App Store に出すアプリ（RFC_SHOW_LAB=NO）は、Xcode のビルドの段で lab/・mediapipe/・models/ を除き、字の形を fonts/ から読む（release-web.sh）
# 3. Xcode で作って入れる。作ったものは $OUT（既定は /tmp の下）。チームの ID は鍵束の開発用の証明書から読み、表示もファイルへの書き込みもしない
set -euo pipefail
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
OUT=${OUT:-${TMPDIR:-/tmp}/rfc-app}
BUNDLE_ID=${BUNDLE_ID:-dev.runformcoach.app}
MODE=${1:-sim}

(cd "$ROOT" && npm run build --silent)
mkdir -p web
rsync -a --delete --exclude promo --exclude why --exclude privacy --exclude phone-core.js --exclude bt-shim.js --exclude sensor-core.js --exclude jsc-prelude.js "$ROOT/dist/" web/
rm -rf web/privacy # 前の作りで入ったもの（--exclude したものは --delete で消えないため）
for E in phone bt sensor; do (cd "$ROOT" && RFC_ENTRY=$E npx vite build --config ios/RunFormCoach/js/vite.config.mjs --logLevel warn); done
cp js/jsc-prelude.js web/jsc-prelude.js
# App Store に出すアプリが Google Fonts の代わりに読む字の形（fonts/fonts.css。使うのは出すアプリだけ＝release-web.sh）
rsync -a --delete fonts/ web/fonts/
# 使っているオープンソースのライセンスの文（MIT・Apache は、写しに文を付ける決まり）。字の形の分は fonts/OFL.txt
for P in react react-dom scheduler @vercel/blob @mediapipe/tasks-vision; do
  echo "==== $P"; cat "$ROOT/node_modules/$P/LICENSE" 2>/dev/null || (cd "$ROOT" && node -p "const p=require('./node_modules/$P/package.json');p.license+' '+(p.homepage||'')"); echo
done > web/licenses.txt
[ -f web/fonts/fonts.css ] && [ -f web/index.html ] && [ -f web/lab/index.html ] && [ -f web/phone-core.js ] && [ -f web/bt-shim.js ] && [ -f web/sensor-core.js ] && [ -d web/voices/female ] && [ -f web/models/pose_landmarker_full.task ] && [ -f web/mediapipe/vision_wasm_internal.wasm ] || { echo "web/ に必要なものがそろっていません"; exit 1; }
echo "web/ $(du -sh web | cut -f1)"
[ "$MODE" = web ] && exit 0

if [ "$MODE" = sim ]; then
  SIM=${SIM:-$(xcrun simctl list devices booted | awk -F'[()]' '/Booted/{print $2; exit}')}
  [ -n "$SIM" ] || { echo "起動しているシミュレータがありません（xcrun simctl boot <id>）"; exit 1; }
  xcodebuild -project RunFormCoach.xcodeproj -scheme RunFormCoach -configuration Debug \
    -destination "platform=iOS Simulator,id=$SIM" -derivedDataPath "$OUT" RFC_SHOW_LAB=${RFC_SHOW_LAB:-YES} -quiet build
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
    DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" RFC_SHOW_LAB=${RFC_SHOW_LAB:-YES} -quiet build
  xcrun devicectl device install app --device "$DEV" "$OUT/Build/Products/Release-iphoneos/RunFormCoach.app"
  echo "入れました。初めてのときは iPhone の 設定 → 一般 → VPNとデバイス管理 で開発元を信頼してから開いてください"
  exit 0
fi

if [ "$MODE" = store ]; then
  # 出すアプリの Bundle ID は開発用（dev.runformcoach.app）と分ける：iPhone に両方入れられて、開発用の記録も消えない。App Store に出したあとは変えられない
  STORE_ID=${STORE_ID:-com.monworks.runformcoach}
  TEAM=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject -nameopt multiline 2>/dev/null | awk -F' = ' '/organizationalUnitName/{print $2; exit}')
  [ -n "$TEAM" ] || { echo "開発用の証明書が見つかりません。Xcode の Settings → Accounts で Apple ID を入れてください"; exit 1; }
  rm -rf "$OUT/store" && mkdir -p "$OUT/store"
  xcodebuild -project RunFormCoach.xcodeproj -scheme RunFormCoach -configuration Release -destination "generic/platform=iOS" \
    -derivedDataPath "$OUT" -archivePath "$OUT/store/RunFormCoach.xcarchive" -allowProvisioningUpdates \
    DEVELOPMENT_TEAM="$TEAM" PRODUCT_BUNDLE_IDENTIFIER="$STORE_ID" MARKETING_VERSION="${VERSION:-1.1}" CURRENT_PROJECT_VERSION="${BUILD:-1}" RFC_SHOW_LAB=NO -quiet archive
  cat > "$OUT/store/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>${DEST:-export}</string>
<key>teamID</key><string>$TEAM</string>
<key>signingStyle</key><string>automatic</string>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
  xcodebuild -exportArchive -archivePath "$OUT/store/RunFormCoach.xcarchive" -exportOptionsPlist "$OUT/store/export.plist" -exportPath "$OUT/store" -allowProvisioningUpdates -quiet
  rm -f "$OUT/store/export.plist" # チームの ID が入るので残さない
  echo "書き出しました：$OUT/store"
  exit 0
fi

echo "使い方：$0 sim | device | store | web"; exit 1
