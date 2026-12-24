import type { AppShape } from './appShape'

// 公開先（Vercel。main に push すると公開される）。iPhone アプリの Info.plist の RFCApiOrigin と同じ
export const SITE_ORIGIN = 'https://run-form-coach.vercel.app'

// プライバシーポリシーのページ（public/privacy/index.html）。ウェブでは同じ場所のページ、
// iPhone アプリの中では公開先の https のページ（アプリは外のリンクを Safari で開く。WebHost.swift）
export const privacyHref = (shape: AppShape) => (shape === 'web' ? '/privacy/' : `${SITE_ORIGIN}/privacy/`)

// App Store のページ（1.0。2026-12-23 から公開。日本だけ）。紹介サイトの /why/ が使う（/promo/ は1枚の HTML なので、同じ番地を直に書いている）
export const APP_STORE_URL = 'https://apps.apple.com/jp/app/id6850218861'
