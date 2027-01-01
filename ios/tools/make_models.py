"""말한 사람 나누기 모델 두 개를 애플 기기용(Core ML)으로 바꿔 ios/Sorigul/Models 에 둔다.

    python3 -m venv v && v/bin/pip install "coremltools==9.0" "torch==2.8.0" onnx onnx2torch onnxruntime numpy
    v/bin/python ios/tools/make_models.py 내려받을_폴더

원본은 웹판(web/spk-worker.js)이 쓰는 것과 같은 두 파일이다. 크기와 SHA-256 이 다르면 멈춘다.
바꾼 뒤에는 아무 소리(난수)로 원본과 답을 견주고, 다르면 멈춘다.
"""
import hashlib, os, sys, urllib.request

import coremltools as ct
import coremltools.optimize.coreml as cto
import numpy as np
import onnx
import onnxruntime as ort
import torch
from onnx import numpy_helper
from onnx2torch import convert
from torch import nn
from torch.nn import functional as F

HF = "https://huggingface.co/"
FILES = {
    "seg.onnx": (HF + "onnx-community/pyannote-segmentation-3.0/resolve/main/onnx/model.onnx", 5986908, "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25"),
    "emb.onnx": (HF + "Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/voxceleb_resnet34_LM.onnx", 26530309, "7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068"),
}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "Sorigul", "Models")
SIZES = (400, 60, 100, 150, 200, 300, 600)      # Voices.swift 의 sizes 와 같아야 한다


def fetch(folder, name):
    url, size, sha = FILES[name]
    path = os.path.join(folder, name)
    if not os.path.exists(path):
        urllib.request.urlretrieve(url, path)
    data = open(path, "rb").read()
    if len(data) != size or hashlib.sha256(data).hexdigest() != sha:
        raise SystemExit(name + ": 크기나 SHA-256 이 다릅니다. 지우고 다시 받아 주세요.")
    return path


def weights(path):
    return {i.name: numpy_helper.to_array(i) for i in onnx.load(path).graph.initializer}


class Turns(nn.Module):
    """pyannote segmentation 3.0. 양방향 LSTM 은 변환 도구가 그대로 옮기지 못해 같은 짜임으로 다시 쓴다."""

    def __init__(self, path):
        super().__init__()
        w = weights(path)
        t = lambda k: torch.tensor(w[k])
        self.register_buffer("sinc", t("/sincnet/conv1d.0/Concat_2_output_0"))
        self.c1, self.c2 = nn.Conv1d(80, 60, 5), nn.Conv1d(60, 60, 5)
        for c, i in ((self.c1, 1), (self.c2, 2)):
            c.weight.data, c.bias.data = t(f"sincnet.conv1d.{i}.weight"), t(f"sincnet.conv1d.{i}.bias")
        for i, k in enumerate(("wav_norm1d", "norm1d.0", "norm1d.1", "norm1d.2")):
            self.register_buffer(f"w{i}", t(f"sincnet.{k}.weight").view(1, -1, 1))
            self.register_buffer(f"b{i}", t(f"sincnet.{k}.bias").view(1, -1, 1))
        self.rnn = nn.LSTM(60, 128, 4, batch_first=True, bidirectional=True)
        for layer, n in enumerate((783, 826, 869, 912)):
            b, wi, wh = (w[f"onnx::LSTM_{n + k}"] for k in range(3))
            for d, end in enumerate(("", "_reverse")):
                # ONNX 의 문 차례(i, o, f, c)를 PyTorch 의 차례(i, f, c, o)로
                g = lambda a: torch.tensor(np.concatenate([a[d].reshape(4, 128, *a.shape[2:])[p] for p in (0, 2, 3, 1)]).copy())
                getattr(self.rnn, f"weight_ih_l{layer}{end}").data = g(wi)
                getattr(self.rnn, f"weight_hh_l{layer}{end}").data = g(wh)
                getattr(self.rnn, f"bias_ih_l{layer}{end}").data = g(b[:, :512])
                getattr(self.rnn, f"bias_hh_l{layer}{end}").data = g(b[:, 512:])
        self.l0, self.l1, self.l2 = nn.Linear(256, 128), nn.Linear(128, 128), nn.Linear(128, 7)
        for l, n, b in ((self.l0, 915, "linear.0.bias"), (self.l1, 916, "linear.1.bias"), (self.l2, 917, "classifier.bias")):
            l.weight.data, l.bias.data = t(f"onnx::MatMul_{n}").T.contiguous(), t(b)

    def norm(self, x, i):
        m = x.mean(-1, keepdim=True)
        v = ((x - m) ** 2).mean(-1, keepdim=True)
        return (x - m) / torch.sqrt(v + 1e-5) * getattr(self, f"w{i}") + getattr(self, f"b{i}")

    def forward(self, x):
        a = lambda y: F.leaky_relu(y, 0.01)
        x = self.norm(x, 0)
        x = a(self.norm(F.max_pool1d(F.conv1d(x, self.sinc, stride=10).abs(), 3, 3), 1))
        x = a(self.norm(F.max_pool1d(self.c1(x), 3, 3), 2))
        x = a(self.norm(F.max_pool1d(self.c2(x), 3, 3), 3))
        x, _ = self.rnn(x.transpose(1, 2))
        return self.l2(a(self.l1(a(self.l0(x)))))


class Voice(nn.Module):
    """WeSpeaker ResNet34-LM. 길이가 달라도 되도록 끝의 평균·표준편차만 다시 쓴다."""

    def __init__(self, path):
        super().__init__()
        body = path + ".body"
        onnx.utils.extract_model(path, body, ["feats"], ["343"])
        self.body = convert(onnx.load(body)).eval()
        w = weights(path)
        a = w["model.seg_1.weight"]
        self.last = nn.Linear(a.shape[1], a.shape[0])
        self.last.weight.data, self.last.bias.data = torch.tensor(a), torch.tensor(w["model.seg_1.bias"])
        self.register_buffer("mean_vec", torch.tensor(w["mean_vec"]))

    def forward(self, x):
        h = self.body(x)
        n = h.shape[-1]
        m = h.mean(-1, keepdim=True)
        v = ((h - m) ** 2).mean(-1) * n / (n - 1)
        return self.last(torch.cat([m.squeeze(-1).flatten(1), torch.sqrt(v + 1e-7).flatten(1)], 1)) - self.mean_vec


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    folder = sys.argv[1]
    os.makedirs(folder, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    torch.set_grad_enabled(False)
    rng = np.random.default_rng(1)
    common = dict(minimum_deployment_target=ct.target.iOS18, compute_precision=ct.precision.FLOAT16)

    path = fetch(folder, "seg.onnx")
    x = (rng.standard_normal((1, 1, 160000)) * 0.05).astype(np.float32)
    m = ct.convert(torch.jit.trace(Turns(path).eval(), torch.tensor(x)), inputs=[ct.TensorType(name="sound", shape=x.shape)], outputs=[ct.TensorType(name="who")], **common)
    m.author, m.license = "pyannote segmentation 3.0 (CNRS)", "MIT"
    m.save(os.path.join(OUT, "Turns.mlpackage"))       # 더 줄이면(8비트) 답이 흔들려서 이대로 둔다
    a, b = m.predict({"sound": x})["who"], ort.InferenceSession(path, providers=["CPUExecutionProvider"]).run(None, {"input_values": x})[0]
    same = float((a.argmax(-1) == b.argmax(-1)).mean())
    print("Turns 같은 답", same)
    assert same > 0.98

    path = fetch(folder, "emb.onnx")
    shapes = [(1, n, 80) for n in SIZES]
    m = ct.convert(torch.jit.trace(Voice(path).eval(), torch.zeros(shapes[0])), inputs=[ct.TensorType(name="feats", shape=ct.EnumeratedShapes(shapes=shapes, default=shapes[0]))], outputs=[ct.TensorType(name="voice")], **common)
    m = cto.linear_quantize_weights(m, cto.OptimizationConfig(global_config=cto.OpLinearQuantizerConfig(mode="linear_symmetric", granularity="per_channel")))
    m.author, m.license = "WeSpeaker ResNet34-LM", "CC BY 4.0"
    m.save(os.path.join(OUT, "Voice.mlpackage"))
    s = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
    for n in SIZES:
        x = (rng.standard_normal((1, n, 80)) * 2).astype(np.float32)
        a, b = m.predict({"feats": x})["voice"].ravel(), s.run(None, {"feats": x})[0].ravel()
        near = float(a @ b / np.linalg.norm(a) / np.linalg.norm(b))
        print("Voice", n, "닮음", round(near, 5))
        assert near > 0.99


if __name__ == "__main__":
    main()
