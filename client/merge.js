'use strict';
const DraftMerge = (() => {
  const request = (data) => api('writing/merge', data);
  const marked = (text) => esc(text).replaceAll('\n', '<span class="merge-break">↵</span>\n');
  function delta(p, left = '', right = '') {
    return `<div class="patch-text">
      ${p.before ? `<div class="minus"><b>−</b><div>${esc(left)}<del>${marked(p.before)}</del>${esc(right)}</div></div>` : ''}
      ${p.after ? `<div class="plus"><b>+</b><div>${esc(left)}<ins>${marked(p.after)}</ins>${esc(right)}</div></div>` : ''}
    </div>`;
  }
  function change(p, i, body, line) {
    const end = p.at + p.before.length;
    const left = body
      .slice(Math.max(0, p.at - 48), p.at)
      .split('\n')
      .pop();
    const right = body.slice(end, end + 48).split('\n')[0];
    const kind = !p.before ? '新增' : !p.after ? '删除' : '替换';
    return `<section class="patch">
      <div class="spread"><strong>第 ${line} 行 · ${kind}</strong><div class="row">
      <label><input type="radio" name="patch-${i}" checked>保留原文</label>
      <label><input type="radio" name="patch-${i}" value="${i}" class="accept-patch">接受${kind}</label></div></div>
      ${delta(p, left, right)}</section>`;
  }
  async function review(info, runId, done, append = false) {
    const target = $('merge-review');
    const base = { ...info, run: runId, append };
    const { patches, token, body, coarse, local } = await request({ ...base, action: 'preview' });
    let line = 1,
      cursor = 0;
    const cards = patches.map((p, i) => {
      for (; cursor < p.at; cursor++) if (body[cursor] === '\n') line++;
      return change(p, i, body, line);
    });
    target.innerHTML = `<section class="card merge-card">
      <div class="spread"><h2>合并到正文 · ${patches.length} 处差异</h2>
      <div class="row">${!local && body ? `<button id="merge-mode">${append ? '逐处对比' : '改为文末追加'}</button>` : ''}
      <button id="skip-merge">全部保留原文</button></div></div>
      <p>${patches.length ? '红色为拟删除内容，绿色为拟加入内容。只有选中并确认的改动才会写入正文。' : '内容相同，正文无需改动。'}</p>
      ${coarse ? '<div class="note">文字差异较大，部分改动按整块展示。请仔细核对替换范围。</div>' : ''}
      ${cards.join('')}
      <details><summary>预览合并后的正文</summary><div id="merged-preview" class="prose"></div></details>
      <div class="spread"><small id="merge-count" role="status"></small><button class="primary" id="accept-merge" disabled>合并所选改动</button></div>
    </section>`;
    if ($('merge-mode'))
      $('merge-mode').onclick = () => run(() => review(info, runId, done, !append));
    $('skip-merge').onclick = () => run(() => done('已保留原文，建议仍可从写作历史查看'));
    const selected = () =>
      Array.from(target.querySelectorAll('.accept-patch:checked'), (el) => Number(el.value));
    function update() {
      const chosen = new Set(selected());
      $('accept-merge').disabled = !chosen.size;
      $('merge-count').textContent =
        '接受 ' + chosen.size + ' 处 · 保留原文 ' + (patches.length - chosen.size) + ' 处';
      let at = 0;
      const text = [];
      patches.forEach((p, i) => {
        if (!chosen.has(i)) return;
        text.push(body.slice(at, p.at), p.after);
        at = p.at + p.before.length;
      });
      $('merged-preview').textContent = text.join('') + body.slice(at);
    }
    target.onchange = update;
    update();
    $('accept-merge').onclick = () =>
      run(async () => {
        await request({ ...base, action: 'apply', token, selected: selected() });
        await done('已写入正文，可在「合并记录」查看或撤销');
      });
    target.scrollIntoView({ block: 'start' });
  }
  async function log(info, done) {
    const records = await request({ ...info, action: 'log' });
    panel(
      '合并记录',
      records
        .map(
          (r, i) => `<details ${i ? '' : 'open'}>
      <summary>${esc(new Date(r.created.replace(' ', 'T') + 'Z').toLocaleString('zh-CN'))} · ${r.patches.length} 处${r.undone ? ' · 已撤销' : ''}</summary>
      ${r.patches.map((p) => delta(p)).join('')}
      ${r.canUndo ? `<button id="undo-merge" value="${r.edit}">撤销这次合并</button>` : r.undone ? '' : '<p>正文已有后续修改，为保留新内容，不能直接撤销。</p>'}
      </details>`,
        )
        .join('') || '<p>暂无已合并的改动。</p>',
    );
    const undo = $('undo-merge');
    if (undo)
      undo.onclick = () =>
        run(async () => {
          await request({ ...info, action: 'undo', edit: Number(undo.value) });
          modal.close();
          await done('已恢复合并前的正文');
        });
  }
  return { review, log };
})();
