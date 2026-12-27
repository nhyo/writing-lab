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
  function reportText(report) {
    const parts = [];
    if (report?.gptzero) parts.push('GPTZero ' + report.gptzero);
    if (report?.turnitin) parts.push('Turnitin ' + (report.turnitin === 'pass' ? '通过' : '未通过'));
    return parts.join(' · ') || '外检未登记';
  }
  function edit({ doc, version: v, report }) {
    panel(
      '核对外检报告',
      `<form id="version-report">
    <h3>${esc(doc.title)} · 第 ${v.number} 版</h3>
    <div class="note">${esc(v.body.slice(0, 100))}</div>
    <p>请按这版正文的实际报告填写。只在本机保存选择，不上传、不代查。</p>
    ${select('gptzero', 'GPTZero · 全文分类', { '': '未登记', Human: 'Human', Mixed: 'Mixed', AI: 'AI' }, report?.gptzero || '')}
    ${select('turnitin', 'Turnitin · AI 写作报告', { '': '未登记', pass: '已核对，符合我的通过标准', fail: '已核对，未通过' }, report?.turnitin || '')}
    <small>请勿用相似度报告代替 AI 写作报告。${doc.language === 'zh-CN' ? 'Turnitin 官方支持的 AI 写作报告语言未列中文。' : ''}没有对应报告请留为“未登记”。</small>
    <p>GPTZero 全文为 Human 或 Turnitin 通过，任一满足即可。将两项都设为“未登记”可撤回。</p>
    <div class="actions"><button class="primary">保存外检结果</button>${button('report-back', '返回文章')}</div></form>`,
    );
    $('version-report').onsubmit = (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.target));
      run(async () => {
        await api('documents/' + doc.id + '/report', { ...data, version: v.id, revision: doc.revision });
        dirty = false;
        await refresh();
        await openDocument(doc.id, v.id);
      });
    };
  }
  function compare(a, b, from, to) {
    const old = remaining(a, b),
      added = remaining(b, a);
    const flip =
      (['AI', 'Mixed'].includes(from?.gptzero) && to?.gptzero === 'Human') ||
      (from?.turnitin === 'fail' && to?.turnitin === 'pass');
    const list = (lines) => (lines.length ? lines.map((s) => `<p>${esc(s)}</p>`).join('') : '<p>无</p>');
    return `<details class="revision-diff" ${flip ? 'open' : ''}><summary>${esc(reportText(from))} → ${esc(reportText(to))} · 前稿独有 ${old.length} 句，后稿独有 ${added.length} 句</summary>
    <small>按完整句子比对，移动不计。外检由用户登记，无法证明哪处修改改变了结果。</small>
    <div class="grid"><section><strong>前稿 · 删去或修改</strong>${list(old)}</section><section><strong>后稿 · 新增或修改</strong>${list(added)}</section></div></details>`;
  }
  const sentences = (d) =>
    d.segments.filter((s) => s.kind === 'sentence').map((s) => d.version.body.slice(s.start, s.end));
  async function render(d) {
    const { doc, version: v, review: r } = d;
    if (doc.area === 'legacy') return '';
    const learns =
      doc.language === 'zh-CN' && ['ai', 'unknown'].includes(doc.origin) && doc.current_id === v.id;
    let diff = '';
    if (v.parent_id) {
      const prior = await api('documents/' + doc.id + '?version=' + v.parent_id);
      diff = compare(sentences(prior), sentences(d), prior.report, d.report);
    }
    const external = `<section class="note local-review"><div class="spread"><strong>${esc(reportText(d.report))}</strong>
    ${button('report-edit', d.report ? '修改外检结果' : '登记外检结果', v.id, 'compact')}</div>
    <small>${learns ? (d.report?.passed ? '外检条件已满足，仍按启用和排除设置使用风格样本。' : '需 GPTZero 全文 Human 或 Turnitin 通过，才可作为人类风格样本。') : '报告仅关联这一版正文。'}</small>
    ${diff}</section>`;
    if (doc.language !== 'zh-CN') return external;
    return `${external}<section class="note local-review"><div class="spread">
    <strong>本机自检 ${r ? tag(r.label, r.label === 'Human' ? 'good' : '') : ''}</strong>
    <div class="actions">${button('inspect', r ? '重新自检' : '开始自检', v.id, 'compact')}${r ? button('clear-review', '清除结果', v.id, 'compact') : ''}</div></div>
    ${r ? `<p>Human 得分 ${(r.human * 100).toFixed(1)} / 100 · ${r.tokens} 词元 · ${JSON.parse(r.scores).length} 窗口</p>` : ''}
    <small>中文 BERT v3 · 仅供参考，不影响风格样本资格。短文尤其容易误判。</small></section>`;
  }
  return { compare, render, reportText, edit };
})();
