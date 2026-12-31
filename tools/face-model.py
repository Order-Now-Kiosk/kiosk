"""public/models/face.onnx 를 만든다.  pip install onnx  /  python tools/face-model.py face_detection_yunet_2023mar.onnx

원본: OpenCV Zoo 의 YuNet (MIT License, Copyright (c) 2020 Shiqi Yu)
바꾼 것: 입력 크기를 640 에서 320 으로 줄였다. 쓰지 않는 갈래(눈·코·입 점)를 떼어 냈다.
"""
import sys
from pathlib import Path

import onnx

model = onnx.load(sys.argv[1])
graph = model.graph
for d in graph.input[0].type.tensor_type.shape.dim[2:]:
    d.dim_value = 320
keep = [o for o in graph.output if not o.name.startswith('kps')]
for o in keep:
    o.type.tensor_type.shape.dim[1].dim_value = (320 // int(o.name.split('_')[1])) ** 2
del graph.output[:]
graph.output.extend(keep)
del graph.value_info[:]
while True:
    used = {name for n in graph.node for name in n.input} | {o.name for o in keep}
    idle = [n for n in graph.node if not used & set(n.output)]
    if not idle:
        break
    for n in idle:
        graph.node.remove(n)
for t in [t for t in graph.initializer if t.name not in used]:
    graph.initializer.remove(t)
onnx.checker.check_model(model, full_check=True)
onnx.save(model, Path(__file__).parent.parent / 'public/models/face.onnx')
