"""글자 크기 단계를 고르는 모델(public/models/level.onnx)을 만든다. 나이도 성별도 셈하지 않고 단계 네 칸의 몫만 낸다.

  pip install torch onnx onnxruntime opencv-python-headless pyarrow numpy
  python tools/level-model.py <폴더>

폴더에 넣을 것: FairFace 의 0.25 묶음(train 두 개, validation 하나, parquet). CC BY 4.0
  https://huggingface.co/datasets/HuggingFaceM4/FairFace

얼굴 자리는 화면과 같은 public/models/face.onnx 로 찾는다. 사진은 저장소에 넣지 않는다.
"""
import math
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import onnx
import onnxruntime as ort
import pyarrow.parquet as pq
import torch
import torch.nn as nn
import torch.nn.functional as F
from onnx import numpy_helper

HERE, MODELS = Path(sys.argv[1]), Path(__file__).parent.parent / 'public/models'
SIZE, KEEP = 112, 144  # 모델이 먹는 크기, 움직여 자를 자리를 남긴 크기
WIDER = 1.25  # 얼굴 네모보다 넓게 자르는 몫. src/devices/level.worker.ts 와 같아야 한다
ROOM = 1.5
EPOCHS = 24
GPU = torch.device('mps' if torch.backends.mps.is_available() else 'cuda' if torch.cuda.is_available() else 'cpu')
# 10살 넘은 손님이 단계마다 얼마나 올지 어림한 몫. 우리나라 인구에 맞췄다. 확신은 이 몫에서 맞게 고른다
SHARE = torch.tensor([0.52, 0.18, 0.17, 0.13])
LEVEL = torch.tensor([0, 0, 0, 0, 0, 0, 1, 2, 3])  # 아홉 나이대 → 단계


def crop(jobs):
    """사진에서 얼굴을 찾아 가운데에 놓고 정사각형으로 자른다. 하나가 아니면 버린다."""
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    net = ort.InferenceSession(MODELS / 'face.onnx', options)
    names = [o.name for o in net.get_outputs()]
    out = []
    for data, label in jobs:
        image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        small = cv2.resize(image, (320, 320))
        got = dict(zip(names, net.run(None, {'input': small.transpose(2, 0, 1)[None].astype(np.float32)})))
        best = (0.6, None)
        for step in (8, 16, 32):
            score = np.sqrt(np.clip(got[f'cls_{step}'][0, :, 0], 0, 1) * np.clip(got[f'obj_{step}'][0, :, 0], 0, 1))
            i = int(score.argmax())
            if score[i] > best[0]:
                x, y, w, h = got[f'bbox_{step}'][0, i]
                columns = 320 // step
                best = (score[i], ((i % columns + x) * step, (i // columns + y) * step, math.exp(w) * step, math.exp(h) * step))
        if best[1] is None:
            continue
        x, y, w, h = (v * image.shape[0] / 320 for v in best[1])
        k = KEEP / (max(w, h) * ROOM)
        move = np.float32([[k, 0, KEEP / 2 - x * k], [0, k, KEEP / 2 - y * k]])
        out.append((cv2.warpAffine(image, move, (KEEP, KEEP), flags=cv2.INTER_AREA, borderMode=cv2.BORDER_REPLICATE), label))
    return out


def faces(part):
    """잘라 둔 얼굴과 나이대. 5GB쯤 되므로 메모리에 다 올리지 않고 파일에서 그때그때 읽는다."""
    x, y = HERE / f'{part}-x.npy', HERE / f'{part}-y.npy'
    if not y.exists():
        jobs = []
        for file in sorted(HERE.glob(f'*{part}-*.parquet')):
            table = pq.read_table(file, columns=['image', 'age'])
            jobs += [(i['bytes'], a) for i, a in zip(table['image'].to_pylist(), table['age'].to_pylist())]
        with ProcessPoolExecutor() as pool:
            done = [x for chunk in pool.map(crop, [jobs[i::64] for i in range(64)]) for x in chunk]
        np.save(x, np.stack([d[0] for d in done]))
        np.save(y, np.array([d[1] for d in done]))
    return np.load(x, mmap_mode='r'), torch.from_numpy(np.load(y))


def picture(x, rows):
    return torch.from_numpy(x[np.sort(rows.numpy())]).permute(0, 3, 1, 2).to(GPU)


class Block(nn.Module):
    def __init__(self, a, b, stride):
        super().__init__()
        self.main = nn.Sequential(nn.Conv2d(a, b, 3, stride, 1, bias=False), nn.BatchNorm2d(b), nn.ReLU(True), nn.Conv2d(b, b, 3, 1, 1, bias=False), nn.BatchNorm2d(b))
        self.side = nn.Identity() if a == b and stride == 1 else nn.Sequential(nn.AvgPool2d(stride) if stride > 1 else nn.Identity(), nn.Conv2d(a, b, 1, bias=False), nn.BatchNorm2d(b))

    def forward(self, x):
        return F.relu(self.main(x) + self.side(x))


class Net(nn.Module):
    def __init__(self, w=(32, 48, 96, 192)):
        super().__init__()
        layers, a = [nn.Conv2d(3, w[0], 3, 2, 1, bias=False), nn.BatchNorm2d(w[0]), nn.ReLU(True)], w[0]
        for i, b in enumerate(w):
            layers += [Block(a, b, 2 if i else 1), Block(b, b, 1)]
            a = b
        self.body = nn.Sequential(*layers, nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Dropout(0.3))
        self.head = nn.Linear(a, 9)

    def forward(self, x):
        return self.head(self.body(x))


def view(x, wild):
    """KEEP 크기 사진 묶음을 SIZE 로 자른다. wild 면 자리·크기·기울기·밝기·흐림을 흔든다."""
    n, r = len(x), lambda low, high: torch.empty(len(x), device=x.device).uniform_(low, high)
    x = x.float()
    zoom, turn, dx, dy = (torch.exp(r(-0.13, 0.13)), r(-0.22, 0.22), r(-0.09, 0.09), r(-0.09, 0.09)) if wild else (torch.ones(n, device=x.device), *(torch.zeros(n, device=x.device) for _ in range(3)))
    k, flip = WIDER / ROOM * zoom, torch.sign(r(-1, 1)) if wild else 1
    move = torch.stack([torch.stack([k * torch.cos(turn) * flip, -k * torch.sin(turn), dx], 1), torch.stack([k * torch.sin(turn) * flip, k * torch.cos(turn), dy], 1)], 1)
    x = F.grid_sample(x, F.affine_grid(move, (n, 3, SIZE, SIZE), align_corners=False), align_corners=False, padding_mode='border')
    if wild:
        wide = lambda v: v[:, None, None, None]
        if torch.rand(()) < 0.35:  # 멀리 있어 작게 찍힌 얼굴
            small = int(torch.randint(40, 100, ()))
            x = F.interpolate(F.interpolate(x, (small, small), mode='area'), (SIZE, SIZE), mode='bilinear')
        x = (x - 128) * wide(torch.exp(r(-0.4, 0.3))) + 128 + wide(r(-40, 40)) + torch.empty(n, 3, 1, 1, device=x.device).uniform_(-12, 12)
        x = torch.where(wide(r(0, 1)) < 0.1, x.mean(1, keepdim=True), x) + torch.randn_like(x) * wide(r(0, 9))
        x = x.clamp(0, 255)
    return x


def train():
    x, y = faces('train')
    print('학습에 쓰는 얼굴', len(y), torch.bincount(y).tolist(), flush=True)
    net = Net().to(GPU)
    weight = torch.bincount(y).float()[y] ** -0.5  # 드문 나이대를 더 자주 본다
    steps = len(y) // 256 * EPOCHS
    best = torch.optim.AdamW(net.parameters(), 3e-3, weight_decay=0.05)
    pace = torch.optim.lr_scheduler.OneCycleLR(best, 3e-3, steps, pct_start=0.15)
    for epoch in range(EPOCHS):
        net.train()
        total = 0
        for rows in torch.multinomial(weight, len(y) // 256 * 256, replacement=True).split(256):
            label = y[rows.sort().values].to(GPU)
            loss = F.cross_entropy(net(view(picture(x, rows), True) / 128 - 1), label, label_smoothing=0.05)
            best.zero_grad()
            loss.backward()
            best.step()
            pace.step()
            total += loss.detach()
        print(epoch, float(total) * 256 / len(y), flush=True)
    return net.eval()


def levels(logits):
    """아홉 나이대의 점수를 단계 네 칸의 로그 몫으로 모은다."""
    p = F.log_softmax(logits, 1)
    return torch.stack([torch.logsumexp(p[:, LEVEL.to(p.device) == k], 1) for k in range(4)], 1)


class Ready(nn.Module):
    """화면이 쓰는 모양: 0~255 파랑·초록·빨강 → 단계 네 칸의 몫. 확신이 맞도록 온도와 치우침을 맞췄다."""
    def __init__(self, net, heat, lean):
        super().__init__()
        self.net, self.heat, self.lean = net, nn.Parameter(heat), nn.Parameter(lean)

    def forward(self, x):
        p = F.softmax(self.net(x / 128 - 1), 1)
        four = torch.stack([p[:, :6].sum(1), p[:, 6], p[:, 7], p[:, 8]], 1)
        return F.softmax(torch.log(four + 1e-6) * self.heat + self.lean, 1)


def table(p, truth):
    """화면(src/devices/level.ts)과 같은 규칙으로 정한 단계를 맞는 단계와 견준다. 한 장씩 본 값이다."""
    up = p.flip(1).cumsum(1).flip(1)  # up[:, k] 는 k 단계 이상일 몫
    said = torch.where(p[:, 0] >= 0.7, 0, -1)
    for k in (1, 2, 3):
        said = torch.where(up[:, k] >= 0.7, k, said)
    print('맞는 단계 | 수 | 맞게 | 한 단계 작게 | 한 단계 크게 | 두 단계 넘게 작게 | 두 단계 넘게 크게 | 추천 안 함')
    for k in range(4):
        s = said[truth == k]
        off = s[s >= 0] - k
        print(k + 1, len(s), *(int(n.sum()) for n in (off == 0, off == -1, off == 1, off <= -2, off >= 2, s < 0)))


def main():
    net = train()
    x, y = faces('validation')
    keep = torch.nonzero(y >= 2).flatten()  # 10살부터
    truth = LEVEL[y[keep]]
    with torch.no_grad():
        logits = torch.cat([net(view(picture(x, rows), False) / 128 - 1) for rows in keep.split(256)])
    four = torch.log(levels(logits).exp() + 1e-6).cpu()
    # 확인 묶음의 짝수 번째로 확신을 맞추고 홀수 번째로 잰다
    half = torch.arange(len(truth)) % 2 == 0
    weigh = lambda t: (SHARE / torch.bincount(t, minlength=4).float() * len(t))[t]
    heat, lean = torch.ones(1, requires_grad=True), torch.zeros(4, requires_grad=True)
    fit = torch.optim.LBFGS([heat, lean], max_iter=200)

    def closure():
        fit.zero_grad()
        loss = (F.cross_entropy(four[half] * heat + lean, truth[half], reduction='none') * weigh(truth[half])).mean()
        loss.backward()
        return loss
    fit.step(closure)
    p = F.softmax(four[~half] * heat.detach() + lean.detach(), 1)
    print('온도', heat.item(), '치우침', lean.tolist())
    table(p, truth[~half])

    out = MODELS / 'level.onnx'
    torch.onnx.export(Ready(net.cpu(), heat.detach(), lean.detach()).eval(), torch.zeros(1, 3, SIZE, SIZE), out, input_names=['face'], output_names=['level'], opset_version=17, dynamo=False)
    # 무게를 16비트로 적고 켤 때 되돌린다
    model = onnx.load(out)
    for t in list(model.graph.initializer):
        value = numpy_helper.to_array(t)
        if value.dtype == np.float32 and value.size > 64:
            model.graph.initializer.remove(t)
            model.graph.initializer.append(numpy_helper.from_array(value.astype(np.float16), f'{t.name}.half'))
            model.graph.node.insert(0, onnx.helper.make_node('Cast', [f'{t.name}.half'], [t.name], to=onnx.TensorProto.FLOAT))
    onnx.checker.check_model(model, full_check=True)
    onnx.save(model, out)
    print(out.name, out.stat().st_size)


if __name__ == '__main__':
    main()
