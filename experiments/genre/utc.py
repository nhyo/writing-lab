"""Score the synthetic articles with PaddleNLP's UTC model, on this computer only.

node experiments/genre/export.cjs --edges > private/genre.json
<utc env>/python experiments/genre/utc.py <model folder> private/genre.json private/utc.json

Uses the official model, tokenizer and template classes. Reads nothing but the given file.
"""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import utc_stubs  # noqa: E402,F401
import numpy as np  # noqa: E402
import paddle  # noqa: E402
from paddlenlp.prompt import PromptDataCollatorWithPadding, UTCTemplate  # noqa: E402
from paddlenlp.transformers.ernie.configuration import ErnieConfig  # noqa: E402
from paddlenlp.transformers.ernie.modeling import UTC  # noqa: E402
from paddlenlp.transformers.ernie.tokenizer import ErnieTokenizer  # noqa: E402

folder, source, target = sys.argv[1:4]
paddle.set_device("cpu")
paddle.set_num_threads(4) if hasattr(paddle, "set_num_threads") else None
started = time.perf_counter()
config = ErnieConfig.from_dict(json.load(open(Path(folder) / "config.json", encoding="utf-8")))
model = UTC(config)
state = paddle.load(str(Path(folder) / "model_state.pdparams"))
wanted = model.state_dict()
assert set(state) == set(wanted), (set(state) ^ set(wanted))
assert all(tuple(state[k].shape) == tuple(wanted[k].shape) for k in wanted)
model.set_state_dict(state)
model.eval()
tokenizer = ErnieTokenizer.from_pretrained(folder)
template = UTCTemplate(tokenizer, 512)
collate = PromptDataCollatorWithPadding(tokenizer, return_tensors="np")
assert tokenizer.convert_tokens_to_ids("[O-MASK]") != tokenizer.unk_token_id
probe = template({"text_a": "正文", "text_b": "", "choices": ["甲", "乙"]})
print(tokenizer.convert_ids_to_tokens(probe["input_ids"]))
load_time = time.perf_counter() - started
kinds = dict(input_ids="int64", token_type_ids="int64", position_ids="int64", attention_mask="float32", omask_positions="int64", cls_positions="int64")


@paddle.no_grad()
def logits(items, choices, batch=8):
    out = []
    for i in range(0, len(items), batch):
        rows = [template({"text_a": a, "text_b": b, "choices": choices}) for a, b in items[i : i + batch]]
        data = collate(rows)
        result = model(**{k: paddle.to_tensor(np.asarray(data[k]).astype(t)) for k, t in kinds.items()})
        out += np.asarray(result.numpy())[:, : len(choices)].tolist()
    return out


# The example in PaddleNLP's own documentation. The answer there is 指标解读.
check = ["病情诊断", "治疗方案", "病因分析", "指标解读", "就医建议", "疾病表述", "后果表述", "注意事项", "功效作用", "医疗费用", "其他"]
row = logits([("中性粒细胞比率偏低", "")], check)[0]
print("官方示例", check[int(np.argmax(row))], round(float(1 / (1 + np.exp(-max(row)))), 3))

data = json.load(open(source, encoding="utf-8"))
names = ["散文随笔", "技术笔记", "实验报告", "个人日记", "读书笔记", "观点评论", "学术论文", "项目总结", "申请文书", "书信邮件"]
wording = {
    "名称": names,
    "句子": ["这是一篇" + n for n in names],
    # The names a user might type for the same ten kinds of writing.
    "别名": ["抒情小品", "开发记录", "实验记录", "日常流水账", "读后感", "时评", "研究论文", "复盘", "个人陈述", "写给别人的信"],
}


def parts(d):
    body = d["body"]
    pieces = [body[:300], body[-300:]] if len(body) > 360 else [body]
    return pieces


result = {"names": names, "scores": {}}
for label, choices in wording.items():
    t = time.perf_counter()
    result["scores"][label + "·整篇"] = logits([(d["title"] + "\n" + d["body"], "") for d in data], choices)
    print(label, "整篇", f"{(time.perf_counter() - t) / len(data) * 1000:.0f} ms/篇")
    flat = [(i, p) for i, d in enumerate(data) for p in [d["title"], *parts(d)]]
    rows = np.array(logits([(p, "") for _, p in flat], choices))
    result["scores"][label + "·分段"] = [rows[[j for j, (k, _) in enumerate(flat) if k == i]].mean(0).tolist() for i in range(len(data))]
result["load"] = load_time
json.dump(result, open(target, "w", encoding="utf-8"), ensure_ascii=False)
print("载入", f"{load_time:.1f} 秒", "使用的空模块", sorted(utc_stubs.used))
