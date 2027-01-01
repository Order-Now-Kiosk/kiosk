//! 화면(src/devices/tiny.ts)이 부르는 창구. 넘길 것을 room 이 준 자리에 적고 부르면, 글은 said 가 가리키는 자리에 남는다.
use std::cell::{Cell, RefCell};
use tinyasr::{Ear, Heard, Hints};

thread_local! {
    static ROOM: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
    static EAR: RefCell<Option<Ear>> = const { RefCell::new(None) };
    static HINTS: RefCell<Option<Hints>> = const { RefCell::new(None) };
    static HEARD: RefCell<Option<Heard>> = const { RefCell::new(None) };
    static SAID: RefCell<String> = const { RefCell::new(String::new()) };
    static ROOM_BYTES: Cell<usize> = const { Cell::new(0) };
}

/// 넘길 것을 적을 자리
#[unsafe(no_mangle)]
pub extern "C" fn room(bytes: usize) -> *mut f32 {
    ROOM_BYTES.set(bytes);
    ROOM.with_borrow_mut(|room| {
        room.clear();
        room.resize(bytes.div_ceil(4), 0.0);
        room.as_mut_ptr()
    })
}

fn given<T>(read: impl FnOnce(&[u8]) -> T) -> T {
    ROOM.with_borrow(|room| {
        // SAFETY: room 이 이만큼 잡아 두었고, 어떤 바이트든 u8 로 읽을 수 있다
        read(unsafe { std::slice::from_raw_parts(room.as_ptr().cast(), ROOM_BYTES.get()) })
    })
}

/// 모델 파일(.tzf)을 켠다. 됐으면 1
#[unsafe(no_mangle)]
pub extern "C" fn load() -> i32 {
    let ear = given(|file| Ear::load(file).ok());
    ROOM.take();
    EAR.set(ear);
    EAR.with_borrow(|ear| ear.is_some().into())
}

/// 점수를 더 줄 말. 한 줄에 하나씩
#[unsafe(no_mangle)]
pub extern "C" fn hint(score: f32) {
    HINTS.set(given(|text| {
        let words: Vec<&str> = std::str::from_utf8(text).unwrap_or("").lines().collect();
        EAR.with_borrow(|ear| ear.as_ref()?.hints(&words, score))
    }));
}

/// 소리(16kHz, f32)를 듣고 글로 적는다. 글의 길이(바이트)를 준다
#[unsafe(no_mangle)]
pub extern "C" fn write(beam: usize) -> usize {
    let heard = ROOM.with_borrow(|pcm| EAR.with_borrow(|ear| ear.as_ref()?.hear(pcm)));
    let text = EAR.with_borrow(|ear| HINTS.with_borrow(|hints| Some(ear.as_ref()?.write(heard.as_ref()?, hints.as_ref(), beam))));
    HEARD.set(heard);
    SAID.set(text.unwrap_or_default());
    SAID.with_borrow(String::len)
}

#[unsafe(no_mangle)]
pub extern "C" fn said() -> *const u8 {
    SAID.with_borrow(|text| text.as_ptr())
}

/// 방금 들은 소리가 이 글일 로그 확률. 적을 수 없는 글이면 음의 무한대
#[unsafe(no_mangle)]
pub extern "C" fn odds() -> f32 {
    given(|text| EAR.with_borrow(|ear| HEARD.with_borrow(|heard| ear.as_ref()?.odds(heard.as_ref()?, std::str::from_utf8(text).ok()?)))).unwrap_or(f32::NEG_INFINITY)
}
