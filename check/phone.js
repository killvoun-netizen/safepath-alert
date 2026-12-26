// 폰의 화면. 고정 주소(GitHub Pages)에 있고, PC의 서버와는 직접 이어지지 않는다.
// 등록과 확인은 잠가서 중계에 남기고(relay.js), 서버의 답은 알림으로 받는다(sw.js가 이 화면에 알려 준다).
// 이 폴더에는 비밀이 없다. 어느 서버에 등록할지는 QR의 # 뒤에 있고, 그 글은 GitHub에 보내지지 않는다.
;(() => {
  'use strict'
  const ME = 'safepath.phone' // 이 폰의 등록 { id, name, role }
  const QR = 'safepath.qr' // 찍은 QR. 화면을 새로 고쳐도 다시 찍지 않게 이 탭에만 둔다
  const TRIES = 2 // 등록을 보내 보는 횟수 (임시)
  const WAIT = 15000 // 한 번 보내고 서버의 답을 기다리는 시간 (밀리초, 임시)
  const ROLE = { ADMIN: '관리자', BACKUP: '부관리자' }
  const HERE = new URL('./', location.href).pathname
  const { whyNot, watch, subscribe, unsubscribe, plain } = window.SafePathCan
  const relay = window.SafePathRelay
  const $ = (id) => document.getElementById(id)

  const memory = (box) => ({
    get: (k) => {
      try {
        return JSON.parse(box().getItem(k))
      } catch {
        return null // 저장을 막아 둔 브라우저여도 화면은 뜬다
      }
    },
    set: (k, v) => {
      try {
        v ? box().setItem(k, JSON.stringify(v)) : box().removeItem(k)
      } catch {
        // 위와 같다
      }
    },
  })
  const kept = memory(() => localStorage)
  const tab = memory(() => sessionStorage)

  let me = kept.get(ME)
  let qr = tab.get(QR)
  let alerts = [] // 지금 떠 있는 확인할 알림
  let busy = false
  const ears = new Set() // 서버의 답을 기다리는 일

  const say = (box, text, bad) => {
    box.textContent = text || ''
    box.classList.toggle('bad', !!bad)
    box.hidden = !text
  }

  // ───────────── 주소의 # 뒤 ─────────────

  function readHash() {
    const h = location.hash.slice(1)
    if (!h) return
    history.replaceState(null, '', location.pathname) // 등록표와 확인표가 주소창과 방문 기록에 남지 않게
    if (h.startsWith('r=')) {
      const q = new URLSearchParams(h)
      const got = Object.fromEntries(['r', 'b', 'k', 'v', 'c'].map((k) => [k, q.get(k)]))
      if (Object.values(got).some((x) => !x)) return say($('result'), 'QR을 다 읽지 못했어요. 다시 찍어 주세요.', true)
      qr = got
      tab.set(QR, qr)
      say($('result'), '')
      return
    }
    try {
      came(JSON.parse(decodeURIComponent(h))) // 알림을 눌러 들어왔다
    } catch {
      // 알아볼 수 없는 주소면 그냥 연다
    }
  }

  // ───────────── 서버의 답 (알림으로 온다) ─────────────

  /** 조건에 맞는 알림이 오면 그것을, 시간이 지나면 null을 준다. */
  function hear(fits, ms) {
    return new Promise((ok) => {
      const end = (m) => {
        ears.delete(ear)
        clearTimeout(timer)
        ok(m)
      }
      const ear = (m) => fits(m) && end(m)
      const timer = setTimeout(end, ms, null)
      ears.add(ear)
    })
  }

  function came(m) {
    if (!m || !m.alertId) return
    alerts = alerts.filter((a) => a.alertId !== m.alertId)
    if (m.needsAck && m.link) alerts.unshift(m)
    draw()
  }

  // ───────────── 등록 ─────────────

  async function turnOn(name, role) {
    const mine = await subscribe(HERE, qr.v)
    const note = { type: 'ADD', code: qr.c, name, role, replaces: me && me.id, ...mine }
    for (let i = 0; i < TRIES; i++) {
      const answer = hear((m) => m.type === 'TEST' && m.phoneId, WAIT)
      await relay.send(qr, note)
      const m = await answer
      if (m) {
        me = { id: m.phoneId, name, role }
        kept.set(ME, me)
        qr = null
        tab.set(QR, null)
        return '등록했어요. 방금 온 알림에서 소리가 났는지 보세요. 안 났으면 폰을 소리로 바꿔 주세요. 이 화면은 닫아도 돼요.'
      }
    }
    throw new Error('서버의 답이 없어요. PC의 서버가 켜져 있는지 보고, QR을 새로 만들어 다시 찍어 주세요.')
  }

  async function turnOff() {
    await unsubscribe(HERE)
    me = null
    kept.set(ME, null)
    return '이 폰에서 알림을 껐어요. 다시 받으려면 QR을 찍어 주세요.'
  }

  async function run(job) {
    if (busy) return
    busy = true
    say($('result'), '잠시만요. 길면 30초쯤 걸려요.')
    draw()
    try {
      say($('result'), await job())
    } catch (e) {
      say($('result'), plain(e), true)
    }
    busy = false
    draw()
  }

  // ───────────── 확인 ─────────────

  async function ack(m, button) {
    button.disabled = true
    button.textContent = '보내는 중'
    say($('notice'), '')
    const answer = hear((x) => x.type === 'QUIET' && x.alertId === m.alertId, WAIT)
    try {
      await relay.send(m.link, { type: 'ACK', phoneId: m.phoneId, alertId: m.alertId, ticket: m.ticket })
      if (await answer) return say($('notice'), m.alertId.startsWith('test-') ? '시험 알림을 확인했어요.' : m.kind === 'DANGER' ? '확인했어요. 대피 안내는 계속돼요.' : '확인했어요.')
      say($('notice'), '확인이 아직 전해지지 않았어요. 다시 눌러 주세요.', true)
    } catch (e) {
      say($('notice'), plain(e), true)
    }
    button.disabled = false
    button.textContent = '확인했어요'
  }

  function card(m) {
    const c = document.createElement('article')
    c.className = 'card ' + m.kind
    const [h, p, b] = ['h3', 'p', 'button'].map((t) => document.createElement(t))
    h.textContent = m.title
    p.textContent = m.body
    b.textContent = '확인했어요'
    b.addEventListener('click', () => ack(m, b))
    c.append(h, p, b)
    return c
  }

  // ───────────── 그리기 ─────────────

  let seen = ''
  function draw() {
    const why = whyNot()
    say($('cannot'), why)
    $('form').hidden = !!why || !qr
    $('loud').hidden = !!why || (!qr && !me) // 등록하기 전에도, 등록한 뒤에도 보인다
    $('louder').hidden = !!why || !me || !!qr
    $('scan').hidden = !!why || !!qr || !!me
    $('done').hidden = !me || !!qr
    for (const b of document.querySelectorAll('#form button, #off')) b.disabled = busy
    if (me) $('who').textContent = me.name + ' 님의 폰이 ' + ROLE[me.role] + '로 등록돼 있어요.'
    const now = JSON.stringify(alerts) // 바뀐 것만 다시 그린다. 누르려던 단추가 손 밑에서 바뀌지 않게
    if (now === seen) return
    seen = now
    $('open').replaceChildren(...alerts.map(card))
  }

  $('form').addEventListener('submit', (e) => {
    e.preventDefault()
    const name = $('name').value.trim()
    if (!name) {
      say($('result'), '1번 이름이 비어 있어요. 이름을 적고 다시 눌러 주세요.', true)
      return $('name').focus()
    }
    const role = document.querySelector('input[name=role]:checked').value
    run(() => turnOn(name, role))
  })
  $('off').addEventListener('click', () => run(turnOff))

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (!e.data || !e.data.alert) return
      for (const ear of [...ears]) ear(e.data.alert)
      came(e.data.alert)
    })
    // 알림을 누르지 않고 화면만 열어도, 떠 있는 알림을 보여 준다
    navigator.serviceWorker.getRegistration(HERE).then((w) => w && w.getNotifications()).then((list) => {
      for (const n of list || []) if (!alerts.some((a) => a.alertId === (n.data || {}).alertId)) came(n.data)
    }).catch(() => {})
  }
  if (me) $('name').value = me.name
  window.addEventListener('hashchange', () => {
    readHash()
    draw()
  })
  watch(draw)
  readHash()
  draw()
})()
