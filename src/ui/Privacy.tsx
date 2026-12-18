import { appShape } from '../core/appShape'
import { privacyHref } from '../core/site'

// プライバシーポリシーへの入り口（App Store の決まり 5.1.1(i)：アプリの中にも置く。docs/ios-appstore.md の B4）。
// ホームのいちばん下に小さく出す。行き先は core/site.ts の privacyHref
export function PrivacyLink() {
  return (
    <a href={privacyHref(appShape())} style={{ color: 'var(--muted)', fontSize: 12 }}>
      プライバシーポリシー
    </a>
  )
}
