"""Compare rules with help from the author's own confirmed articles.

node experiments/genre/export.cjs > private/genre.json
python experiments/genre/personal.py private/genre.json

Every prediction only sees articles about other topics. A topic never appears on both sides.
"""
import json
import re
import sys
from itertools import combinations

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics import f1_score
from sklearn.svm import LinearSVC

sys.stdout.reconfigure(encoding="utf-8")
data = json.load(open(sys.argv[1], encoding="utf-8"))
labels = sorted({d["truth"] for d in data})
groups = list(dict.fromkeys(d["group"] for d in data))


def grams(d):
    out = []
    for run in re.findall(r"[\u4e00-\u9fff]+", d["title"] + "\n" + d["body"]):
        for n in (2, 3):
            out += [run[i : i + n] for i in range(len(run) - n + 1)]
    return out


def similar(train, test, how):
    """Returns the class scores of each test article. Classes are averaged, so size does not matter."""
    vec = TfidfVectorizer(analyzer=grams, sublinear_tf=True)
    x = vec.fit_transform(train)
    y = np.array([d["truth"] for d in train])
    q = vec.transform(test)
    present = sorted(set(y))
    if how == "svc":
        model = LinearSVC(C=1.0, class_weight="balanced").fit(x, y)
        score = model.decision_function(q)
        return [dict(zip(model.classes_, row)) for row in score]
    sims = (q @ x.T).toarray()
    result = []
    for row in sims:
        s = {}
        for c in present:
            own = np.sort(row[y == c])[::-1]
            s[c] = float(own[: 1 if how == "nearest" else 3 if how == "top3" else None].mean())
        result.append(s)
    return result


def best(scores):
    # Decision values may all be negative. Only the order matters.
    return max(scores, key=scores.get) if scores else None


def clear(scores, threshold=3.0, margin=1.25):
    order = sorted(scores.items(), key=lambda kv: -kv[1])
    if not order or order[0][1] < threshold:
        return None
    return order[0][0] if len(order) == 1 or order[0][1] - order[1][1] >= margin else None


def fuse(rules, sims, weight):
    """Similarity adds at most `weight`, in proportion to how far a class exceeds the average class."""
    values = np.array(list(sims.values()))
    spread = values.max() - values.mean()
    if spread <= 0:
        return rules
    total = dict(rules)
    for c, v in sims.items():
        gain = max(0.0, (v - values.mean()) / spread)
        total[c] = total.get(c, 0) + weight * gain
    return total


def report(name, rows):
    n = len(rows)
    given = [r for r in rows if r[1]]
    right = sum(r[0] == r[1] for r in given)
    f1 = f1_score([r[0] for r in rows], [r[1] or "无建议" for r in rows], labels=labels, average="macro", zero_division=0)
    precision = right / len(given) if given else 0
    print(f"{name:<22} 覆盖率 {len(given)/n:6.1%}　首选准确率 {precision:6.1%}　总体命中 {right/n:6.1%}　宏平均 F1 {f1:.3f}")


print("一、最后写成的两个主题（图书馆、搬家），规则未据此扩充线索")
target = [d for d in data if d["split"] == "holdout"]
report("旧规则", [(d["truth"], d["legacy"]) for d in target])
report("新规则", [(d["truth"], clear(d["rules"])) for d in target])
for k in (1, 3, 8):
    pool = [g for g in groups if g not in {d["group"] for d in target}]
    choices = list(combinations(pool, k))
    choices = choices[:: max(1, len(choices) // 12)][:12]
    sums = {h: [] for h in ("centroid", "nearest", "top3", "svc")}
    fused = {w: [] for w in (1.0, 2.0)}
    for chosen in choices:
        train = [d for d in data if d["group"] in chosen]
        for how in sums:
            sims = similar(train, target, how)
            sums[how] += [(d["truth"], best(s)) for d, s in zip(target, sims)]
            if how == "centroid":
                for w in fused:
                    fused[w] += [(d["truth"], clear(fuse(d["rules"], s, w))) for d, s in zip(target, sims)]
    print(f"每类 {k} 篇本人样本，{len(choices)} 种组合")
    for how, name in (("centroid", "按类取均值"), ("nearest", "最近一篇"), ("top3", "最近三篇均值"), ("svc", "LinearSVC")):
        report("  仅" + name, sums[how])
    for w in fused:
        report(f"  新规则 + 相似度≤{w:g}", fused[w])

print("二、最不利的样本。每种体裁只写过一个题材，待判断文章的题材属于另一种体裁")
rng = np.random.default_rng(7)
stats = {(h, w): [] for h in ("centroid", "top3") for w in (0.0, 1.0, 2.0)}
for _ in range(20):
    topic = dict(zip(labels, rng.permutation(groups)))
    train = [d for d in data if topic[d["truth"]] == d["group"]]
    test = [d for d in data if topic[d["truth"]] != d["group"]]
    for how in ("centroid", "top3"):
        for d, s in zip(test, similar(train, test, how)):
            for w in (0.0, 1.0, 2.0):
                stats[how, w].append((d["truth"], clear(fuse(d["rules"], s, w))))
            stats.setdefault((how, "仅相似度"), []).append((d["truth"], best(s)))
for (how, w), rows in stats.items():
    report(f"  {how} {w}", rows)

print("三、数量悬殊。一类有 9 篇，其余各 1 篇，最后写成的两个主题")
rows = {(h, w): [] for h in ("centroid", "top3") for w in ("仅相似度", 2.0)}
base = [g for g in groups if g not in {d["group"] for d in target}]
for big in labels:
    train = [d for d in data if d["group"] in base and (d["truth"] == big or d["group"] == base[labels.index(big) % len(base)])]
    for how in ("centroid", "top3"):
        for d, s in zip(target, similar(train, target, how)):
            rows[how, "仅相似度"].append((d["truth"], best(s)))
            rows[how, 2.0].append((d["truth"], clear(fuse(d["rules"], s, 2.0))))
for (how, w), r in rows.items():
    report(f"  {how} {w}", r)

print("四、自定义体裁。逐个把一类当作规则不认识的新体裁，留出一个主题")
hit, false, total, others = 0, 0, 0, 0
for c in labels:
    for g in groups:
        train = [d for d in data if d["group"] != g]
        test = [d for d in data if d["group"] == g]
        for d, s in zip(test, similar(train, test, "centroid")):
            rules = {k: v for k, v in d["rules"].items() if k != c}
            guess = clear(fuse(rules, s, 2.0))
            if d["truth"] == c:
                total += 1
                hit += guess == c
                others += best(s) == c
            else:
                false += guess == c
print(f"  融合后突出新体裁 {hit}/{total}，误推给其他文章 {false}。只看相似度排第一 {others}/{total}")

print("五、题材干扰。训练里有同主题但不同体裁的文章时，最相近的一篇是否只是题材相同")
same = 0
for d in data:
    train = [x for x in data if x is not d]
    vec = TfidfVectorizer(analyzer=grams, sublinear_tf=True)
    x = vec.fit_transform(train)
    top = train[int(np.argmax((vec.transform([d]) @ x.T).toarray()))]
    same += top["group"] == d["group"] and top["truth"] != d["truth"]
print(f"  {same}/{len(data)} 篇的最近邻是同题材的另一种体裁")
