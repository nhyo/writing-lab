"""Run only the pinned Chinese text classifier. No document data goes to the installer."""
from pathlib import Path
import hashlib
import json
import sys

ROOT = Path(__file__).resolve().parents[1] / "private" / "models" / "aigc-zh-v3"
REVISION = "e6c77fd62955fac134e76deb5396806f6d35fd30"
BASE = "https://huggingface.co/Eslzzyl/aigc-detector-zh-onnx/resolve/" + REVISION + "/"
FILES = {
    "tokenizer.json": "e3664152464ac6604e88e0b5348cb0819f5e2b75dc0a3f976dd4ab5058441b01",
    "onnx/model_quantized.onnx": "57e5ec316f7ce764e94ba4f301cf492f3f22f22ea0cd3b385ebad847a42de40c"
}


def assets(install):
    for name, digest in FILES.items():
        path = ROOT / Path(name).name
        if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest:
            continue
        if not install:
            raise RuntimeError("Missing or invalid model")
        import urllib.request
        ROOT.mkdir(parents=True, exist_ok=True)
        with urllib.request.urlopen(BASE + name, timeout=90) as response:
            data = response.read(105000000)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError("Unexpected file checksum: " + name)
        tmp = path.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(path)
        print("Verified", name)


def predict(text):
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer
    tokenizer = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    ids = tokenizer.encode(text, add_special_tokens=False).ids
    if not ids or len(ids) > 510 * 32:
        return {"error": "length"}
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    session = ort.InferenceSession(str(ROOT / "model_quantized.onnx"), opts,
                                   providers=["CPUExecutionProvider"])
    # Balance window sizes so that the final token never gets a window of its own.
    windows = (len(ids) + 509) // 510
    scores = []
    for i in range(windows):
        chunk = ids[i * len(ids) // windows:(i + 1) * len(ids) // windows]
        x = np.array([[tokenizer.token_to_id("[CLS]"), *chunk,
                       tokenizer.token_to_id("[SEP]")]], dtype=np.int64)
        logits = session.run(None, {"input_ids": x, "attention_mask": np.ones_like(x),
                                    "token_type_ids": np.zeros_like(x)})[0][0]
        p = np.exp(logits - logits.max())
        scores.append(float(p[0] / p.sum()))
    return {"tokens": len(ids), "scores": scores, "model": REVISION}


if __name__ == "__main__":
    setup = sys.argv[1:] == ["--install"]
    assets(setup)
    if not setup:
        print(json.dumps(predict(sys.stdin.buffer.read().decode("utf8")), allow_nan=False))
