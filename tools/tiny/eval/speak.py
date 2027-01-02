"""로컬 Supertonic 3로 각 대사를 서로 다른 두 목소리로 읽는다. WAV는 작업 폴더에만 둔다."""
import argparse
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ['ORT_DISABLE_TELEMETRY'] = '1'
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly
from supertonic import TTS

VOICES = {'train': ['M1', 'F1', 'M2', 'F2', 'M3'], 'test': ['F3', 'M4', 'F4', 'M5', 'F5']}


def init(model):
    global tts
    tts = TTS(model_dir=str(model), auto_download=False, intra_op_num_threads=2)


def render(job):
    r, dest, seed = job
    voice = tts.get_voice_style(r['voice'])
    for attempt in range(5):
        np.random.seed(seed + attempt * 10000)
        sound, _ = tts.synthesize(r['text'], voice, lang='ko', speed=r['speed'], total_steps=8)
        x = resample_poly(sound.flatten(), 16000, tts.sample_rate).astype('float32')
        heard = np.flatnonzero(np.abs(x) > .01)
        if len(heard) and np.isfinite(x).all():
            break
    else:
        raise ValueError(r['id'])
    x = x[max(0, heard[0] - 1600):heard[-1] + 1600]
    x *= .12 / np.sqrt(np.mean(x**2))
    x = np.pad(x, 3200)
    sf.write(dest / (r['id'] + '.wav'), x / max(1, np.max(np.abs(x))), 16000, subtype='PCM_16')
    return r['id']


def babble(rows, dest, rng):
    # 같은 세트의 다른 깨끗한 문장들을 겹쳐 웅성거림을 만든다.
    bank = [sf.read(dest / (r['id'] + '.wav'), dtype='float32')[0][3200:-3200] for r in rows if r['snr'] is None]
    for i, r in enumerate(rows[1::2]):
        assert r['snr'] is not None
        file = dest / (r['id'] + '.wav')
        x, sr = sf.read(file, dtype='float32')
        noise = np.zeros_like(x)
        for j in rng.choice([n for n in range(len(bank)) if n != i], 5, replace=False):
            noise += np.resize(np.roll(bank[j], rng.integers(len(bank[j]))), len(x))
        x += noise * (.12 * 10**(-r['snr'] / 20) / np.sqrt(np.mean(noise**2)))
        sf.write(file, x / max(1, np.max(np.abs(x))), sr, subtype='PCM_16')


def build(pool, path, out):
    name = path.stem
    base = sum((i+1) * ord(c) for i, c in enumerate(name)) * 1000
    rng = np.random.default_rng(base)
    rows = []
    for i, line in enumerate(path.read_text().splitlines()):
        r = json.loads(line)
        voices = rng.choice(VOICES[r['split']], 2, replace=False)
        for j in range(2):
            rows.append({**r, 'id': f'{name}-{i+1}-{j}', 'voice': str(voices[j]),
                         'speed': float(rng.choice([.93, 1.05, 1.18])), 'snr': (6 if i % 2 else 10) if j else None})
    jobs = [(r, out, base + k) for k, r in enumerate(rows)]
    for n, _ in enumerate(pool.map(render, jobs), 1):
        if n % 48 == 0:
            print(name, n, flush=True)
    for split in VOICES:
        babble([r for r in rows if r['split'] == split], out, rng)
    (out / path.name).write_text(''.join(json.dumps(r, ensure_ascii=False) + '\n' for r in rows))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', type=Path, default=Path.home() / '.cache' / 'supertonic3')
    parser.add_argument('--jobs', type=int, default=5)
    parser.add_argument('out', type=Path)
    parser.add_argument('scripts', nargs='+', type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor(args.jobs, initializer=init, initargs=(args.model,)) as pool:
        for script in args.scripts:
            build(pool, script, args.out)
