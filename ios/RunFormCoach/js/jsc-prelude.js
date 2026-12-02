// JavaScriptCore（ウェブの画面の外の JS）に、ブラウザにはあってここにはないものを入れる（センサーランの計算 web/sensor-core.js の前に読む）。
// アプリ（RunFormCoach/SensorEngine.swift）が先に入れておく口：
//   __now()：アプリを開いてからの ms（performance.now の代わり。AppClock.swift）
//   __setTimer(id, ms, repeat)・__clearTimer(id)：ネイティブの時計（同じ列で __fire(id) を呼び返す）
//   __log(text)：console の代わり
// localStorage は、始めるときにウェブの画面から受け取った写し（__initStorage）。変えた分は __storage.changed() で返す
// build.sh が web/ に写す。src/modes/sensor/native/core.test.ts も同じものを node で読んで確かめる
/* eslint-disable */
var console = {
  log: function () {
    __log(Array.prototype.map.call(arguments, String).join(' '))
  },
}
console.info = console.warn = console.error = console.debug = console.log

var performance = {
  now: function () {
    return __now()
  },
}

var __timers = {}
var __tid = 0
function __addTimer(f, ms, rep, args) {
  var id = ++__tid
  __timers[id] = { f: f, rep: rep, args: args }
  __setTimer(id, Math.max(0, Number(ms) || 0), rep)
  return id
}
function setTimeout(f, ms) {
  return __addTimer(f, ms, false, Array.prototype.slice.call(arguments, 2))
}
function setInterval(f, ms) {
  return __addTimer(f, ms, true, Array.prototype.slice.call(arguments, 2))
}
function clearTimeout(id) {
  if (id !== undefined && __timers[id]) {
    delete __timers[id]
    __clearTimer(id)
  }
}
var clearInterval = clearTimeout
function __fire(id) {
  var t = __timers[id]
  if (!t) return
  if (!t.rep) delete __timers[id]
  t.f.apply(null, t.args)
}
function queueMicrotask(f) {
  Promise.resolve().then(f)
}

function TextDecoder() {}
TextDecoder.prototype.decode = function (v) {
  var b = !v ? new Uint8Array(0) : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v)
  var s = ''
  for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  try {
    return decodeURIComponent(escape(s))
  } catch (e) {
    return s
  }
}
function TextEncoder() {}
TextEncoder.prototype.encode = function (s) {
  var u = unescape(encodeURIComponent(String(s)))
  var b = new Uint8Array(u.length)
  for (var i = 0; i < u.length; i++) b[i] = u.charCodeAt(i)
  return b
}

// base64（センサーの値の記録 sensor/log.ts が使う）。1文字1バイトの文字列
var __B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function btoa(s) {
  s = String(s)
  var out = ''
  for (var i = 0; i < s.length; i += 3) {
    var a = s.charCodeAt(i), b = s.charCodeAt(i + 1), c = s.charCodeAt(i + 2)
    if (a > 255 || b > 255 || c > 255) throw new Error('btoa: 1バイトでない文字')
    var n = (a << 16) | ((b || 0) << 8) | (c || 0)
    out += __B64[(n >> 18) & 63] + __B64[(n >> 12) & 63] + (i + 1 < s.length ? __B64[(n >> 6) & 63] : '=') + (i + 2 < s.length ? __B64[n & 63] : '=')
  }
  return out
}
function atob(s) {
  s = String(s).replace(/[^A-Za-z0-9+/]/g, '')
  var out = ''
  for (var i = 0; i < s.length; i += 4) {
    var n = (__B64.indexOf(s[i]) << 18) | (__B64.indexOf(s[i + 1]) << 12) | ((__B64.indexOf(s[i + 2]) & 63) << 6) | (__B64.indexOf(s[i + 3]) & 63)
    out += String.fromCharCode((n >> 16) & 255)
    if (i + 2 < s.length) out += String.fromCharCode((n >> 8) & 255)
    if (i + 3 < s.length) out += String.fromCharCode(n & 255)
  }
  return out
}

var __storage = (function () {
  var m = {}
  var ch = {}
  return {
    init: function (o) {
      m = {}
      ch = {}
      for (var k in o) m[k] = String(o[k])
    },
    getItem: function (k) {
      return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null
    },
    setItem: function (k, v) {
      m[k] = String(v)
      ch[k] = String(v)
    },
    removeItem: function (k) {
      delete m[k]
      ch[k] = null
    },
    changed: function () {
      return ch
    },
  }
})()
function __initStorage(json) {
  __storage.init(JSON.parse(json || '{}'))
}
var localStorage = {
  getItem: function (k) {
    return __storage.getItem(k)
  },
  setItem: function (k, v) {
    __storage.setItem(k, v)
  },
  removeItem: function (k) {
    __storage.removeItem(k)
  },
  clear: function () {},
}

// BLEHub からの知らせ（JSON の配列の文字列）を、navigator.bluetooth の代わり（btShim.ts の __rfcBt）へ
function __btRecv(text) {
  if (globalThis.__rfcBt) globalThis.__rfcBt.recv(JSON.parse(text))
}
