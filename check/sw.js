// 폰에서 뒤에 숨어 도는 작은 일꾼(서비스 워커). 화면을 닫아 둬도 알림이 오면 크롬이 이 파일을 깨운다.
'use strict'

importScripts('relay.js')

const HOME = new URL('./', self.location).pathname // PC에서는 /alert/, 폰의 고정 주소에서는 그 폴더
const PAGE = HOME + 'index.html'
const TRIES = [0, 1000, 2000] // 확인을 못 보내면 이만큼 쉬었다가 다시 (밀리초, 임시)
const FAR_TRIES = 3 // 선 없이 이은 폰이 확인을 보내 보는 횟수 (임시)
const FAR_WAIT = 7000 // 한 번 보내고 서버의 답을 기다리는 시간 (밀리초, 임시)
const answers = new Map() // 서버의 답(확인됨 알림)을 기다리는 알림

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let m = null
  try {
    m = e.data.json()
  } catch {
    // 글이 깨져도 무엇이든 띄운다. 아무것도 안 띄우면 크롬과 사파리가 알림 허락을 거둬 간다
  }
  if (m && m.type === 'QUIET' && answers.has(m.alertId)) answers.get(m.alertId)()
  e.waitUntil(Promise.all([tellPages(m), show(m && m.title ? m : { type: 'RING', title: 'Safe-Path 알림', body: '눌러서 확인해 주세요.', sound: true })]))
})

/** 열려 있는 화면에도 알려 준다. 화면은 이것으로 등록이나 확인이 됐는지 안다. */
async function tellPages(m) {
  if (!m) return
  for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'PUSH', alert: m })
}

const TEST = 'sp-test' // 등록이 끝났다는 알림과 시험 알림. 시험은 보낼 때마다 번호(test-…)가 달라 새로 뜬다
const tagOf = (m) => (m.type === 'TEST' ? TEST : 'sp-' + (m.alertId || 'unknown'))

async function show(m) {
  const tag = tagOf(m)
  if (tag.startsWith(TEST)) {
    await put(m, tag)
    // 새것을 띄운 다음 앞서 보낸 시험을 치운다. 쌓이지 않게. 진짜 알림은 건드리지 않는다
    for (const n of await self.registration.getNotifications()) if (n.tag.startsWith(TEST) && n.tag !== tag) n.close()
    return
  }
  // 인터넷 사정으로 순서가 바뀌어 옛 알림이 늦게 오면, 새 글을 그대로 두고 울리지 않는다
  const newer = (await self.registration.getNotifications({ tag })).find((n) => n.data && n.data.no > m.no)
  if (newer) return put({ ...newer.data, sound: false }, tag)
  return put(m, tag)
}

function put(m, tag) {
  const options = {
    body: m.body,
    tag, // 같은 일은 알림 하나에 겹쳐 쓴다. 쌓이지 않는다
    data: m,
    lang: 'ko',
    icon: HOME + 'icon-192.png',
    badge: HOME + 'badge-96.png',
    renotify: !!m.sound, // 겹쳐 쓸 때도 다시 소리를 낸다
    silent: !m.sound,
    requireInteraction: !!m.needsAck, // 누를 때까지 사라지지 않게
    actions: m.needsAck ? [{ action: 'ack', title: '확인했어요' }, { action: 'open', title: '자세히' }] : [],
  }
  if (m.sound) options.vibrate = m.kind === 'DANGER' ? [600, 200, 600, 200, 600, 200, 600] : [200]
  return self.registration.showNotification(m.title, options)
}

self.addEventListener('notificationclick', (e) => {
  const m = e.notification.data || {}
  e.notification.close()
  e.waitUntil(e.action === 'ack' ? ack(m) : open(m))
})

async function ack(m) {
  if (m.link) return farAck(m)
  for (const wait of TRIES) {
    if (wait) await new Promise((ok) => setTimeout(ok, wait))
    try {
      const r = await fetch('/api/alerts/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneId: m.phoneId, alertId: m.alertId, ticket: m.ticket }),
      })
      // 터널의 로그인이 풀리면 로그인 화면(200)이 대신 온다. 답의 모양까지 봐야 정말 확인된 것이다
      if (r.ok && (await r.json()).state) return
      if (r.status === 403) return open(m)
    } catch {
      // 아래에서 다시 해 본다
    }
  }
  // 확인이 안 됐는데 알림만 사라지면 다 된 줄 안다. 다시 띄운다
  await put({ ...m, title: '확인을 보내지 못했어요', body: '서버와 끊겨 있어요. 다시 눌러 주세요. ' + m.title, sound: true, needsAck: true }, tagOf(m))
}

/** 선 없이 이은 폰: 중계에 남기고, 서버가 "확인됨" 알림을 보내올 때까지 기다린다. 그 답이 와야 정말 확인된 것이다. */
async function farAck(m) {
  await put({ ...m, title: '확인을 보내는 중이에요', body: m.title, sound: false, needsAck: false }, tagOf(m))
  let came = false
  let hurry = () => {}
  answers.set(m.alertId, () => {
    came = true
    hurry()
  })
  for (let i = 0; i < FAR_TRIES && !came; i++) {
    try {
      await SafePathRelay.send(m.link, { type: 'ACK', phoneId: m.phoneId, alertId: m.alertId, ticket: m.ticket })
    } catch {
      // 인터넷이 끊겼다. 쉬었다가 다시 해 본다
    }
    if (!came) await new Promise((ok) => {
      hurry = ok
      setTimeout(ok, FAR_WAIT)
    })
  }
  answers.delete(m.alertId)
  if (came) return
  // 기다리는 동안 새로 울린 알림이 있으면 그것을 그대로 둔다
  const now = (await self.registration.getNotifications({ tag: tagOf(m) }))[0]
  if (now && now.data && now.data.no > m.no) return
  await put({ ...m, title: '확인이 아직 전해지지 않았어요', body: '다시 눌러 주세요. ' + m.title, sound: true, needsAck: true }, tagOf(m))
}

async function open(m) {
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const page = pages.find((c) => new URL(c.url).pathname === PAGE)
  if (page) {
    page.postMessage({ type: 'OPEN', alert: m })
    return page.focus()
  }
  // # 뒤의 글은 서버로 보내지지 않는다. 서버와 끊겨 있어도 화면이 이 글을 보여 줄 수 있다
  return self.clients.openWindow(PAGE + (m.alertId ? '#' + encodeURIComponent(JSON.stringify(m)) : ''))
}
