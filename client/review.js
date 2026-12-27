'use strict';

const ReviewUI = (() => {
  function remaining(lines, other) {
    const counts = new Map();
    const key = (s) => s.trim().normalize('NFC');
    for (const text of other) counts.set(key(text), (counts.get(key(text)) || 0) + 1);
    return lines.filter((text) => {
      const k = key(text),
        n = counts.get(k);
      if (!n) return true;
      counts.set(k, n - 1);
      return false;
    });
  }
  function compare(a, b, from, to) {
    const old = remaining(a, b),
      added = remaining(b, a);
    const flip = from === 'AI' && to === 'Human';
    const list = (lines) => (lines.length ? lines.map((s) => `<p>${esc(s)}</p>`).join('') : '<p>无</p>');
    return `<details class="revision-diff" ${flip ? 'open' : ''}><summary>${esc(from || '未自检')} → ${esc(to || '未自检')} · 前稿独有 ${old.length} 句，后稿独有 ${added.length} 句</summary>
    <small>按完整句子比对，移动不计。标签适用于整篇，无法证明哪处修改改变了结果。</small>
    <div class="grid"><section><strong>前稿 · 删去或修改</strong>${list(old)}</section><section><strong>后稿 · 新增或修改</strong>${list(added)}</section></div></details>`;
  }
  const sentences = (d) =>
    d.segments.filter((s) => s.kind === 'sentence').map((s) => d.version.body.slice(s.start, s.end));
  async function render(d) {
    const { doc, version: v, review: r } = d;
    if (doc.language !== 'zh-CN' || doc.area === 'legacy') return '';
    const learns = ['ai', 'unknown'].includes(doc.origin) && doc.current_id === v.id;
    let diff = '';
    if (v.parent_id) {
      const prior = await api('documents/' + doc.id + '?version=' + v.parent_id);
      diff = compare(sentences(prior), sentences(d), prior.review?.label, r?.label);
    }
    return `<section class="note local-review"><div class="spread">
    <strong>本机自检 ${r ? tag(r.label, r.label === 'Human' ? 'good' : '') : ''}</strong>
    <div class="actions">${button('inspect', r ? '重新自检' : '开始自检', v.id, 'compact')}${r ? button('clear-review', '清除结果', v.id, 'compact') : ''}</div></div>
    ${r ? `<p>Human 得分 ${(r.human * 100).toFixed(1)} / 100 · ${r.tokens} 词元 · ${JSON.parse(r.scores).length} 窗口</p>` : ''}
    <small>中文 BERT v3 · 仅供参考，短文尤其容易误判。${learns ? '判为 Human 后按人类来源参与风格分析，仍遵守禁用和排除设置。清除结果可撤回。' : '不更改创作记录。'}</small>
    ${diff}</section>`;
  }
  return { compare, render };
})();
