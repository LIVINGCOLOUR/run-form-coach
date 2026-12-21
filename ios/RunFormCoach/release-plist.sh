#!/bin/sh
# 作ったアプリの Info.plist を、アプリの形に合わせる。Xcode のビルドの段「出すアプリの束を整える」から呼ぶ（project.pbxproj。release-web.sh といっしょ）。
#   ./release-plist.sh <作ったアプリの Info.plist> <RFC_SHOW_LAB>
# App Store に出すアプリ（NO。腰スマホだけ。2026-12-19 本人の決め）は、使わない許可の文と、後ろで動く理由を消す
# （要るものだけを求める App Store の決まり 5.1.1(iii)、後ろで動く機能は本来の目的だけ 2.5.4。docs/ios-appstore.md）：
#   ・カメラ（トレッドミル）・マイク（スロー分析の撮影）・Bluetooth（センサー・心拍計）の許可の文
#   ・ファイルのアプリから書類のフォルダを見せる印（UIFileSharingEnabled・LSSupportsOpeningDocumentsInPlace）。書類のフォルダは確かめ用だけ
#   ・UIBackgroundModes の bluetooth-central（センサーラン）。location（外の走り）と audio（声とメトロノーム）は残す
# 出すアプリでは、アプリの側でもカメラ・Bluetooth を使わない（WebHost.swift。許可の文がないまま使うと落ちるため）。
# 開発用のアプリ（YES）は何もしない（ios/RunFormCoach/Info.plist のまま）
set -eu
PLIST=$1
SHOW=$2
[ "$SHOW" = YES ] && exit 0

PB=/usr/libexec/PlistBuddy
KEYS="NSCameraUsageDescription NSMicrophoneUsageDescription NSBluetoothAlwaysUsageDescription UIFileSharingEnabled LSSupportsOpeningDocumentsInPlace"
for k in $KEYS; do
  $PB -c "Delete :$k" "$PLIST" 2>/dev/null || true
done
i=0
while v=$($PB -c "Print :UIBackgroundModes:$i" "$PLIST" 2>/dev/null); do
  if [ "$v" = bluetooth-central ]; then $PB -c "Delete :UIBackgroundModes:$i" "$PLIST"; else i=$((i + 1)); fi
done

# 確かめ：消えたか・残すものが残っているか
for k in $KEYS; do
  if $PB -c "Print :$k" "$PLIST" >/dev/null 2>&1; then echo "error: $k が残っています"; exit 1; fi
done
MODES=$($PB -c "Print :UIBackgroundModes" "$PLIST")
case "$MODES" in *bluetooth-central*) echo "error: bluetooth-central が残っています"; exit 1 ;; esac
case "$MODES" in *location*) ;; *) echo "error: location がありません"; exit 1 ;; esac
case "$MODES" in *audio*) ;; *) echo "error: audio がありません"; exit 1 ;; esac
