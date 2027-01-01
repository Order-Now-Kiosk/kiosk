# Order Now 키오스크

매장에 세워 두는 주문 화면입니다. 세로 화면(1080×1920)에 맞춰 만들었고, 브라우저와 안드로이드에서 같은 화면이 돕니다. 글자 크기와 묻는 방법이 다른 네 가지 화면(기본, 편안하게, 크게, 천천히)이 있고, 카메라나 말, 휴대폰 없이 누르기만 해도 주문이 끝납니다.

- **브라우저로 보기**: https://order-now-kiosk.github.io/kiosk/
- **안드로이드 앱**: [order-now-kiosk.apk](https://github.com/Order-Now-Kiosk/kiosk/releases/latest/download/order-now-kiosk.apk) (안드로이드 10부터)

돈은 오가지 않습니다. 지금은 [더미 서버](https://github.com/Order-Now-Kiosk/dummy-api)와 화면 안의 모의 기기로 돌고, 매장 세 곳은 지어낸 곳입니다.

## 실행

```sh
npm ci
npm run dev          # http://localhost:5173
npm run dev:https    # 다른 기기에서 카메라까지 써 볼 때. 인증서 경고가 한 번 뜬다
npm run build        # dist/ 에 만든다. 어느 폴더에 올려도 된다
```

처음 켜면 더미 서버에 스스로 등록하고 커피집을 엽니다. 다른 매장은 주소에 `?store=burger`나 `?store=korean`을 붙입니다. 창이 넓으면 오른쪽에 모의 기기 조작판이 뜨고, 여기서 카드를 넣고 뺍니다.

안드로이드 앱은 `dist/`를 그대로 싣습니다. 만드는 방법은 [기기 연결](docs/devices.md)에 있습니다.

## 배포

main에 올리면 GitHub Actions가 시험하고, 통과하면 웹을 github.io에 올립니다.

APK는 버전을 올렸을 때만 Release에 올라갑니다. 버전은 `package.json`에만 적혀 있고 안드로이드 앱도 이것을 씁니다.

```sh
npm version patch --no-git-tag-version    # 1.0.0 → 1.0.1
git commit -am "1.0.1" && git push         # 시험이 끝나면 v1.0.1 이 생긴다
```

서명 키는 저장소 비밀값 `KEYSTORE`(PKCS12를 base64로)와 `KEYSTORE_PASSWORD`에 있고, 키 이름은 `ordernow`입니다. 키가 바뀌면 이미 깐 앱 위에 새 앱을 깔 수 없습니다.

## 서버 주소 바꾸기

앞에 있는 것이 이깁니다.

1. 주소창의 `?api=https://…` 이 기기에 남습니다. `?api=`처럼 비우면 지웁니다.
2. 안드로이드 앱 설정에 적은 주소
3. 이 기기에 남아 있는 주소
4. 만들 때 준 `VITE_API_BASE`
5. 더미 서버

**더미가 아닌 서버에 붙으면 모의 단말기를 쓰지 않습니다.** 모의 단말기는 돈을 받지 않고 승인을 내므로, 그 승인이 진짜 서버로 가면 안 됩니다. 이때는 카드와 번호표 종이가 없는 기기로 돌고 카메라와 NFC는 그대로 됩니다. 시험용 서버에서 모의 단말기를 써 보려면 주소에 `?device=mock`을 붙이거나 만들 때 `VITE_DEVICE=mock`을 줍니다. 줄마다의 설명은 `.env.example`에 있습니다.

켜지면 `{주소}/ordernow.json`부터 읽습니다. 이 파일이 없으면 실제 서버로 보고, 점주가 만든 8자리 번호를 넣는 등록 화면을 띄웁니다. 화면 코드는 붙은 곳이 더미인지 모릅니다. 더미에만 필요한 코드는 `src/api/dummy/`에 모여 있습니다.

실제 기기 프로그램에 붙이려면 `VITE_BRIDGE_URL`과 `VITE_BRIDGE_SECRET`을 줍니다. 그러면 조작판은 뜨지 않습니다.

## 부품에 따라 달라지는 것

| 부품 | 있으면 | 없으면 |
|---|---|---|
| NFC와 카메라 둘 다 | ‘휴대폰 주문 받기’에서 휴대폰이나 앱의 QR코드를 받는다 | 단추를 감춘다 |
| NFC만 | “휴대폰을 대 주세요” | |
| 카메라만 | “앱의 QR코드를 대 주세요” | |
| 카메라 | 첫 화면에서 글자 크기를 추천한다. 사진은 저장하지도 보내지도 않는다 | 매장이 정한 크기로 시작한다 |
| 마이크 | ‘말로 주문’ | 단추를 감춘다 |
| 이어폰 | 화면을 읽어 주고 키패드로 주문한다 | 소리를 내지 않는다 |
| 카드 단말기 | 카드로 낸다 | 카드 단추를 감추고, 현금은 직원이 받으러 온다 |
| 번호표 종이 | 번호표와 영수증이 나온다 | 번호를 기억해 달라고 한다 |

브라우저는 휴대폰 노릇을 하는 NFC를 쓸 수 없습니다. 그래서 브라우저에서는 카메라로 QR코드를 읽습니다. 자세한 것은 [기기 연결](docs/devices.md)에 있습니다.

## 시험

```sh
npm test                                  # 상태 흐름, 통신, 모의 기기, 카메라
npm run e2e                               # 크롬으로 손님처럼 주문한다. 공개 더미 서버에 붙는다
E2E_API=node npm run e2e                  # 옆 폴더의 dummy-api 를 띄워 같은 것을 한다
E2E_API=https://… npm run e2e             # 다른 서버
E2E_APP=https://order-now-kiosk.github.io/kiosk/ npm run e2e    # 올려 둔 화면을 본다
node tools/compare.mjs                    # 시안과 픽셀 견주기. 시안(../PRD)이 있을 때만 돈다
```

크롬이 깔려 있어야 합니다. 결과는 [요구사항 확인](docs/requirements-check.md)과 [시안과 견주기](docs/design-check.md)에 있습니다.

## 폴더

| 곳 | 있는 것 |
|---|---|
| `src/screens/`, `src/ui/` | 화면. 상태를 받아 그리기만 한다 |
| `src/state/` | 켜기, 주문 흐름, 장바구니, 결제, 휴대폰 주문, 직원 부르기, 인쇄 |
| `src/api/` | 서버와 말하기. 등록과 서명, 다시 보내기, 이벤트 |
| `src/voice/`, `src/read/` | 말로 주문, 소리로 주문 |
| `src/levels/` | 첫 화면의 글자 크기 추천 |
| `src/bridge/`, `src/devices/`, `bridge/` | 단말기, 종이, 불빛, 카메라, NFC, 마이크와 모의 기기 |
| `src/styles/` | `kiosk.css`는 시안 그대로다. 고치지 않는다. 더한 것은 `app.css` |
| `contracts/` | 서버와 기기의 계약, 메뉴판 예시 |
| `android/` | 이 화면을 싣는 안드로이드 앱 |
| `test/` | 시험. `e2e/`는 진짜 브라우저로 한다 |
