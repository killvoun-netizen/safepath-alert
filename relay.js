// 폰이 서버에 보내는 쪽지(등록, 확인)를 잠가서 중계에 남긴다. 폰 화면과 뒤에서 도는 일꾼(sw.js)이 함께 쓴다.
// 잠그는 방법은 웹 푸시와 같은 국제 표준(RFC 8291)이고, 브라우저에 든 암호 기능만 쓴다. 여는 열쇠는 그 컴퓨터에만 있다.
;((home) => {
  'use strict'
  const words = new TextEncoder()
  const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const join = (...parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0))
    let at = 0
    for (const p of parts) {
      out.set(new Uint8Array(p), at)
      at += p.byteLength
    }
    return out
  }

  async function hkdf(salt, from, info, size) {
    const k = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits'])
    return crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: join(words.encode(info[0]), ...info.slice(1)) }, k, size * 8)
  }

  /** link: { r 중계, b 우편함 번호, k 잠그는 열쇠 } */
  async function seal(link, note) {
    const theirs = bytes(link.k)
    const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
    const minePublic = await crypto.subtle.exportKey('raw', mine.publicKey)
    const key = await crypto.subtle.importKey('raw', theirs, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: key }, mine.privateKey, 256)
    const ikm = await hkdf(words.encode(link.b), shared, ['WebPush: info\0', theirs, minePublic], 32)
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const aes = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, ['Content-Encoding: aes128gcm\0'], 16), 'AES-GCM', false, ['encrypt'])
    const iv = await hkdf(salt, ikm, ['Content-Encoding: nonce\0'], 12)
    const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, join(words.encode(JSON.stringify(note)), new Uint8Array([2])))
    return b64(join(salt, new Uint8Array([0, 0, 16, 0, 65]), minePublic, locked))
  }

  /** QR에는 구글 앱스 스크립트의 번호만 들어 있다. 다른 곳으로는 보내지 않는다. */
  function place(link) {
    if (/^[\w-]{20,200}$/.test(link.r)) return 'https://script.google.com/macros/s/' + link.r + '/exec'
    if (/^http:\/\/127\.0\.0\.1:\d+\/$/.test(link.r) && home.SAFEPATH_TEST) return link.r
    throw new Error('모르는 중계')
  }

  /**
   * 중계에 남긴다. 중계의 답은 브라우저가 보여 주지 않는다(no-cors). 서버가 정말 받았는지는 서버가 보내는 알림으로 안다.
   * 인터넷이 끊겨 있으면 오류를 던진다.
   */
  async function send(link, note) {
    await fetch(place(link), {
      method: 'POST',
      mode: 'no-cors',
      credentials: 'omit',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ op: 'put', box: link.b, text: await seal(link, note) }),
    })
  }

  home.SafePathRelay = { send, seal, bytes }
})(self)
