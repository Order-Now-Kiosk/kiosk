// 모의 기기 프로그램. 화면과 같은 컴퓨터에서 돌며 ws://127.0.0.1:18444 로 이야기한다.
//   npm run bridge:mock -- --scene APPROVE --auto --secret 비밀글 --port 18444
import {randomBytes} from 'node:crypto'
import {readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface, emitKeypressEvents} from 'node:readline'
import {parseArgs} from 'node:util'
import {WebSocketServer} from 'ws'
import {Program, SCENES} from '../src/bridge/program.ts'

const PROTOCOL = 'ordernow.bridge.v1'
const {values} = parseArgs({options: {
  scene: {type: 'string', default: 'APPROVE'},
  port: {type: 'string', default: '18444'},
  secret: {type: 'string', default: randomBytes(16).toString('hex')},
  auto: {type: 'boolean', default: false},
}})
if (!SCENES.includes(values.scene)) {
  console.error(`없는 장면입니다: ${values.scene}\n쓸 수 있는 장면: ${SCENES.join(' ')}`)
  process.exit(1)
}

const file = join(tmpdir(), 'ordernow-mock-terminal.json')
const program = new Program({
  secret: values.secret,
  memory: {
    load() {
      try {
        return JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        return null
      }
    },
    save: saved => writeFileSync(file, JSON.stringify(saved)),
  },
  host: {restart: () => console.log('화면 프로그램을 다시 켤 차례입니다. 모의 기기는 화면을 켜지 못합니다.')},
})
program.setScene(values.scene)
program.setAuto(values.auto)

let alive
const server = new WebSocketServer({
  host: '127.0.0.1',
  port: Number(values.port),
  handleProtocols: names => names.has(PROTOCOL) && PROTOCOL,
  verifyClient: ({req}) => (req.headers['sec-websocket-protocol'] ?? '').split(/,\s*/).includes(PROTOCOL),
})
server.on('listening', () => console.log(`모의 기기 프로그램 · ${values.scene}
화면을 이렇게 띄우세요:
  VITE_BRIDGE_URL=ws://127.0.0.1:${values.port} VITE_BRIDGE_SECRET=${values.secret} npm run dev
더미가 아닌 서버에 붙을 때는 VITE_DEVICE=mock 도 넣어야 카드를 받습니다.
키: ? 를 누르면 나옵니다.`))
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `${values.port} 포트를 이미 쓰고 있습니다.` : error.message)
  process.exit(1)
})
server.on('connection', socket => {
  console.log('화면이 붙었습니다.')
  const link = program.connect(text => socket.send(text), () => socket.close())
  socket.on('message', data => {
    const text = String(data)
    const type = /"type":"([\w.]+)"/.exec(text)?.[1]
    if (type === 'app.alive') {
      clearTimeout(alive)
      alive = setTimeout(() => console.log('30초 동안 app.alive 가 없습니다. 진짜라면 화면을 다시 켭니다.'), 30_000)
    } else console.log(`← ${type}`)
    link.receive(text)
  })
  socket.on('close', () => {
    link.closed()
    console.log('화면이 떨어졌습니다.')
  })
})

let before = program.state
program.watch(() => {
  const now = program.state
  if (now.payment !== before.payment) console.log(now.payment ? `단말기: ${now.payment.amountWon}원 ${now.payment.reading ? '결제하는 중' : '카드를 기다리는 중'}` : '단말기: 쉬는 중')
  if (now.led !== before.led) console.log(`불빛: ${now.led.target} ${now.led.mode}`)
  if (now.paper !== before.paper && now.paper.length) console.log('종이:', JSON.stringify(now.paper.at(-1), null, 1))
  before = now
})

// 터미널에서 키로 움직인다.
const papers = ['READY', 'PAPER_LOW', 'PAPER_OUT']
const keys = {
  i: ['카드 넣기', () => program.insertCard()],
  t: ['카드 대기', () => program.insertCard(true)],
  r: ['카드 빼기', () => program.removeCard()],
  p: ['종이 있음 → 모자람 → 없음', () => program.setPaper(papers[(papers.indexOf(program.state.printer) + 1) % 3])],
  g: ['번호표 가져가기', () => program.takePaper()],
  h: ['이어폰 꽂기·빼기', () => program.setHeadset(!program.state.headset)],
  up: ['키패드 이전', () => program.press('UP')],
  down: ['키패드 다음', () => program.press('DOWN')],
  return: ['키패드 고르기', () => program.press('OK')],
  left: ['키패드 앞 화면', () => program.press('BACK')],
  right: ['키패드 다시 듣기', () => program.press('AGAIN')],
  s: ['키패드 직원 부르기', () => program.press('STAFF')],
  n: ['휴대폰이 닿음 (NFC)', () => program.touchPhone()],
  q: ['QR코드 글 넣기', () => ask('QR코드 글: ', text => program.scan(text) || console.log('지금은 읽는 창이 꺼져 있습니다.'))],
  v: ['말할 글 넣기', () => ask('할 말: ', text => program.hear(text, 420))],
  c: ['장면 바꾸기', () => ask(`${SCENES.map((s, i) => `${i + 1} ${s}`).join('\n')}\n번호: `, n => SCENES[n - 1] && (program.setScene(SCENES[n - 1]), console.log(SCENES[n - 1])))],
  a: ['카드·종이 저절로 켜기·끄기', () => (program.setAuto(!program.state.auto), console.log(`저절로: ${program.state.auto ? '켬' : '끔'}`))],
  x: ['연결 끊기', () => server.clients.forEach(socket => socket.terminate())],
}
let asking = false
function ask(question, done) {
  asking = true
  process.stdin.setRawMode(false)
  const line = createInterface({input: process.stdin, output: process.stdout})
  line.question(question, answer => {
    line.close()
    process.stdin.setRawMode(true)
    process.stdin.resume()
    asking = false
    if (answer.trim()) done(answer.trim())
  })
}
if (process.stdin.isTTY) {
  emitKeypressEvents(process.stdin)
  process.stdin.setRawMode(true)
  process.stdin.on('keypress', (char, key) => {
    if (asking) return
    if (key?.ctrl && key.name === 'c') process.exit(0)
    if (char === '?') return console.log(Object.entries(keys).map(([k, [name]]) => `  ${k.padEnd(7)}${name}`).join('\n'))
    keys[key?.name]?.[1]()
  })
}
