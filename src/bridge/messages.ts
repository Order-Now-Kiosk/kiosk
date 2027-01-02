// contracts/device-bridge.json 에서 만든 파일입니다. 손으로 고치지 않습니다. `node tools/bridge-types.mjs`

export interface BridgeCommands {
  /** 붙은 직후 */
  "hello": {
    payload: {
      secret: string
      appVersion: string
    }
    result: {
      bridgeVersion: string
      mock: boolean
      terminal: {
        terminalId: string | null
        status: "READY" | "BUSY" | "ERROR" | "NONE"
        supportsInquiry: boolean
        supportsCancelByReference: boolean
      }
      printer: "READY" | "PAPER_LOW" | "PAPER_OUT" | "ERROR" | "NONE"
      /** 휴대폰이 읽는 태그. NONE 은 부품이 없는 기종, ERROR 는 있는데 안 되는 것(꺼져 있는 것도). 브라우저는 태그가 될 수 없어 늘 NONE 이다 */
      nfc: "READY" | "ERROR" | "NONE"
      /** 휴대폰에 뜬 QR코드를 읽는 창이나 카메라. READY 는 쓸 수 있다(카메라 허락을 아직 묻지 않은 것도 READY 다), ERROR 는 허락을 거절했거나 다른 프로그램이 쓰고 있다, NONE 은 부품이 없거나 보안 연결(https, localhost)이 아니다. nfc 와 qr 가운데 READY 인 것으로 ‘휴대폰 주문 받기’ 안내를 정한다. 둘 다 아니면 그 단추를 감춘다 */
      qr: "READY" | "ERROR" | "NONE"
      headset: boolean
      /** 꽂혀 있다는 것만 알려 준다. 누구 카드인지 모르므로 이것만 보고 결제로 치지 않는다 */
      cardInserted: boolean
      /** 말로 주문. READY 가 아니면 단추를 보이지 않는다 */
      voice: "READY" | "LOADING" | "TOO_SLOW" | "ERROR" | "NONE"
    }
  }
  /** 결제 방법 화면이 열리고 서버가 결제 시도를 만든 뒤. 손님이 ‘카드’를 누르지 않고 바로 꽂아도 읽는다 */
  "terminal.request": {
    payload: {
      attemptId: string
      orderId: string
      amountWon: number
      timeoutSec: number
    }
    result: {
      waiting: true
    }
  }
  /** 카드를 읽기 전에 그만둘 때 */
  "terminal.cancel": {
    payload: {
      attemptId: string
    }
    result: {
      cancelled: boolean
      alreadyRead: boolean
    }
  }
  /** 켜졌을 때 끝맺지 못한 결제가 있거나 결과를 못 받았을 때 */
  "terminal.last": {
    payload: {
      attemptId: string
    }
    result: {
      found: boolean
      finished: Record<string, unknown> | null
      confirmedNone: boolean
    }
  }
  /** 서버가 refund.changed(PENDING)를 보냈을 때 */
  "terminal.refund": {
    payload: {
      refundId: string
      terminalTxId: string
      approvalNo: string
      approvedOn: string
      amountWon: number
    }
    result: {
      refunded: boolean
      terminalTxId: string | null
      needsCard: boolean
    }
  }
  /** 매장이 주문을 받았고 꽂힌 카드가 없을 때. 주문마다 한 번 */
  "printer.ticket": {
    payload: {
      orderId: string
      number: number
      storeName: string
      counter: string | null
      fulfillmentLabel: string
      lines: Array<{
        label: string
        detail: string | null
        quantity: number
      }>
      totalWon: number
      printedAt: string
    }
    result: {
      printed: true
    }
  }
  /** printer.ticket 바로 뒤. 서버의 getReceipt 답을 그대로 넘긴다. 같은 종이에 이어 찍고 마지막에 한 번 자른다 */
  "printer.receipt": {
    payload: {
      orderId: string
      storeName: string
      businessNo: string
      lines: Array<{
        label: string
        quantity: number
        amountWon: number
      }>
      totalWon: number
      supplyWon: number
      vatWon: number
      cardName: string | null
      maskedPan: string | null
      approvalNo: string | null
      approvedAt: string | null
    }
    result: {
      printed: true
    }
  }
  /** 손댈 곳이 바뀔 때. 불은 한 번에 한 곳만 켠다. */
  "led.set": {
    payload: {
      target: "NFC" | "QR" | "CARD" | "PAPER" | "NONE"
      mode: "OFF" | "SOLID" | "PULSE"
    }
    result: {
      ok: true
    }
  }
  /** 첫 화면일 때 50초마다, 한 번 쓴 뒤. nfc 가 READY 일 때만 부른다 */
  "nfc.set": {
    payload: {
      url: string | null
    }
    result: {
      ok: true
    }
  }
  /** QR코드 읽는 창이나 카메라를 켜거나 끌 때. 카드 화면과 결제 중에는 끄고 나머지 화면에서는 켠다 */
  "qr.set": {
    payload: {
      on: boolean
    }
    result: {
      ok: true
    }
  }
  /** 귀로 자리를 찾게 할 때 (소리로 주문) */
  "sound.play": {
    payload: {
      target: "CARD" | "PAPER"
      repeatMs: number
    }
    result: {
      ok: true
    }
  }
  /** 켜졌을 때, 매장이 바뀌었을 때(판 번호가 같아도), 메뉴판이나 모델의 판이 바뀌었을 때, 꺼 둔 말로 주문을 다시 켰을 때. 메뉴판은 손님이 없을 때 바꾼다 */
  "voice.prepare": {
    payload: {
      catalogVersion: number
      /** openapi 의 Catalog 그대로. 힌트와 메뉴 이름 대조에 쓴다 */
      catalog: Record<string, unknown>
      /** DEVICE 는 기기에 들어 있는 TinyASR. 기기에 들어 있는 모델 하나뿐이면 이 값을 보지 않아도 된다. DEVICE_SMALL 은 쓰지 않는다 */
      stt: "DEVICE" | "DEVICE_SMALL" | "CLOUD"
      nlu: "DEVICE" | "CLOUD"
    }
    result: {
      state: "READY" | "TOO_SLOW" | "ERROR"
      selfTestMs: number | null
      stt: string | null
      nlu: string | null
    }
  }
  /** 손님이 ‘말로 주문’을 눌렀을 때 */
  "voice.start": {
    payload: {
      /** 이만큼 조용하면 말이 끝난 것으로 본다 */
      silenceMs: number
      maxMs: number
    }
    result: {
      ok: true
    }
  }
  /** 그만 말할 때, 카드 화면으로 갈 때, 첫 화면으로 갈 때 */
  "voice.stop": {
    payload: Record<string, never>
    result: {
      ok: true
    }
  }
  /** voice.heard 를 받은 바로 뒤. nlu 가 DEVICE 일 때만 */
  "voice.interpret": {
    payload: {
      utteranceId: string
      text: string
      /** screen, cart, lastChange, focus, pending. 화면이 지금 보이는 것을 넘긴다 */
      context: Record<string, unknown>
    }
    result: {
      /** voice.schema.json 의 ops */
      ops: Array<Record<string, unknown>>
      ms: number
    }
  }
  /** 10초마다. 30초 동안 안 오면 기기 프로그램이 화면을 스스로 다시 켠다 */
  "app.alive": {
    payload: {
      screen: string
    }
    result: {
      ok: true
    }
  }
  /** 서버가 device.command(RESTART)를 보냈을 때 */
  "app.restart": {
    payload: {
      reason: "STAFF" | "UPDATE"
    }
    result: {
      ok: true
    }
  }
}

export interface BridgeEvents {
  /** 카드가 들어왔거나 나갔다 */
  "terminal.card": {
    state: "INSERTED" | "TAPPED" | "REMOVED"
    attemptId: string | null
  }
  /** 승인 요청이 끝났다 */
  "terminal.finished": {
    attemptId: string
    result: "APPROVED" | "DECLINED" | "TIMEOUT" | "CANCELLED" | "NO_RESULT"
    amountWon: number
    terminalId: string
    terminalTxId: string | null
    approvalNo: string | null
    approvedAt: string | null
    cardName: string | null
    maskedPan: string | null
    declineCode: string | null
  }
  /** 종이가 모자라거나 떨어졌다 */
  "printer.status": {
    status: "READY" | "PAPER_LOW" | "PAPER_OUT" | "ERROR"
  }
  /** 손님이 번호표를 뽑아 갔다 */
  "printer.taken": {
    orderId: string
  }
  /** 이어폰을 꽂거나 뺐다 */
  "headset.changed": {
    connected: boolean
  }
  /** 키패드를 눌렀다 */
  "keypad.pressed": {
    key: "UP" | "DOWN" | "OK" | "BACK" | "AGAIN" | "STAFF"
  }
  /** 휴대폰이 닿았다 */
  "nfc.touched": Record<string, never>
  /** 손님이 댄 QR코드를 읽었다 */
  "qr.scanned": {
    text: string
  }
  /** 기기에 문제가 생겼거나 풀렸다 */
  "device.problem": {
    part: "TERMINAL" | "PRINTER" | "NFC" | "QR" | "KEYPAD" | "HEADSET" | "MIC"
    ok: boolean
    detail: string | null
  }
  /** 듣는 상태가 바뀌었다 */
  "voice.state": {
    state: "LISTENING" | "HEARING" | "WRITING" | "OFF"
  }
  /** 말하는 동안, 지금까지 받아 적은 글이 바뀌었다 */
  "voice.partial": {
    /** 지금까지 받아 적은 글. 메뉴 이름까지 바로잡는다. 뒤에서 바뀔 수 있다 */
    text: string
  }
  /** 한마디를 다 받아 적었다 */
  "voice.heard": {
    utteranceId: string
    /** 메뉴 이름까지 바로잡은 글 */
    text: string | null
    /** 바로잡기 전. 화면에만 두고 서버로 보내지 않는다 */
    rawText: string | null
    /** voice.mjs fixNames 의 ask */
    similar: string | null
    sttMs: number | null
    /** stt 가 CLOUD 일 때만. 16kHz 모노. 나머지는 늘 null */
    audioWavBase64: string | null
  }
}

export type BridgeErrorCode = "BAD_MESSAGE" | "NOT_READY" | "BUSY" | "PAPER_OUT" | "UNSUPPORTED" | "VOICE_NOT_READY"
export type MockScene = "APPROVE" | "DECLINE" | "NO_RESULT_THEN_APPROVED" | "NO_RESULT_THEN_NOT_FOUND" | "CARD_LEFT_IN" | "PAPER_OUT" | "NFC_ONLY" | "QR_ONLY" | "QR_SCAN" | "NFC_ERROR" | "HEADSET_UNPLUGGED" | "DISCONNECT_AFTER_APPROVE" | "VOICE_SCRIPT" | "VOICE_TOO_SLOW"
