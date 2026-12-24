// 이 브라우저가 알림을 받을 수 있는지 보고, 받게 켠다. 관리자 PC의 화면(page.js)과 폰의 화면(phone.js)이 함께 쓴다.
;((home) => {
  'use strict'
  const iphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  const fromHome = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches

  /** 못 받으면 까닭과 할 일. 받을 수 있으면 빈 글. */
  function whyNot() {
    if (!window.isSecureContext) return '이 주소로는 알림을 받을 수 없어요. 크롬은 localhost나 https로 시작하는 주소에서만 알림을 허락해요.\n폰은 PC의 알림 화면에서 QR을 만들어 찍어 주세요.'
    if (iphone() && !fromHome()) return '아이폰은 한 가지를 먼저 해야 해요.\n1. 사파리에서 공유 단추를 눌러요.\n2. "홈 화면에 추가"를 눌러요.\n3. 홈 화면에 생긴 Safe-Path를 눌러 다시 열어요.'
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return '이 브라우저는 알림을 받을 수 없어요. 카카오톡 같은 앱 안에서 열었다면 크롬으로 다시 열어 주세요.'
    if (Notification.permission === 'denied') return '이 화면의 알림이 막혀 있어요.\n주소창 왼쪽의 그림을 누르고 권한 → 알림 → 허용으로 바꾼 뒤 새로 고쳐 주세요.'
    return ''
  }

  /** 알림을 허락받고 이 브라우저의 우편함 주소와 열쇠를 받는다. */
  async function subscribe(folder, publicKey) {
    // 허락은 단추를 누른 바로 그때 물어야 한다. 앞에서 다른 것을 기다리면 사파리가 막는다
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('알림을 허용하지 않았어요. 받으려면 다시 눌러 "허용"을 골라 주세요.')
    await navigator.serviceWorker.register(folder + 'sw.js', { scope: folder })
    const worker = await navigator.serviceWorker.ready
    const old = await worker.pushManager.getSubscription()
    if (old) await old.unsubscribe() // 서버의 열쇠가 바뀌었을 수 있어 늘 새로 만든다
    const s = (await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: home.SafePathRelay.bytes(publicKey) })).toJSON()
    return { endpoint: s.endpoint, key: s.keys.p256dh, secret: s.keys.auth }
  }

  async function unsubscribe(folder) {
    const worker = await navigator.serviceWorker.getRegistration(folder)
    const s = worker && (await worker.pushManager.getSubscription())
    if (s) await s.unsubscribe()
  }

  /** 브라우저의 영어 오류를 할 일로 바꾼다. */
  const plain = (e) => (e.name === 'TimeoutError' ? '답이 너무 늦어요. 다시 해 주세요.' : e.name === 'AbortError' || e.name === 'NotAllowedError' ? '크롬이 알림 등록을 하지 못했어요. 인터넷이 되는지 보고 다시 해 주세요.' : e instanceof TypeError ? '인터넷에 이어져 있지 않은 것 같아요. 다시 해 주세요.' : e.message)

  home.SafePathCan = { whyNot, subscribe, unsubscribe, plain }
})(self)
