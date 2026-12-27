'use strict';
const Revisions = (() => {
  async function open(id, version) {
    const path = 'revisions/' + id;
    const {
      doc,
      version: v,
      versions,
      run: source,
    } = await api(path + (version ? '?version=' + version : ''));
    const current = doc.current_id === v.id;
    const stamp = { revision: doc.revision, base: doc.current_id };
    const options = Object.fromEntries(
      versions.map((x) => [
        x.id,
        '第 ' +
          x.number +
          ' 版' +
          (x.id === doc.current_id ? ' · 当前' : '') +
          (x.restored_from
            ? ' · 恢复自 v' + versions.find((y) => y.id === x.restored_from).number
            : '') +
          '　' +
          new Date(x.created_at.replace(' ', 'T') + 'Z').toLocaleString('zh-CN', { hour12: false }),
      ]),
    );
    panel(
      '修订历史稿',
      `<div id="rev-work">
 <div class="spread"><h3>${esc(doc.title)}</h3>${tag(current ? '当前稿' : '只读 · 历史版本', current ? 'good' : '')}</div>
 <div class="spread">${select('version', '版本记录', options, v.id)}<div class="row" id="rev-tools"></div></div>
 <div id="rev-view"></div>
 <div class="spread"><small id="rev-status" role="status"></small><div class="row"><button id="rev-submit" type="button" class="primary">${current ? '保存新版' : '恢复为新版'}</button></div></div>
 <div id="rev-notes"></div></div>`,
    );
    const picker = $('rev-work').querySelector('select');
    picker.onchange = () => {
      const next = picker.value;
      picker.value = v.id;
      if (discard()) run(() => open(id, next));
    };
    const view = $('rev-view');
    view.innerHTML = '<textarea id="rev-text" rows="12" aria-label="修订正文"></textarea>';
    const field = $('rev-text');
    field.value = v.body;
    field.readOnly = !current;
    const note = $('rev-status');
    note.textContent = current
      ? '保存会增加版本，外检结果按版登记。'
      : '恢复将追加一版，已有记录会保留。';
    field.oninput = () => {
      dirty = true;
      note.textContent = '尚未保存';
    };
    async function reload(result) {
      dirty = false;
      await refresh();
      await open(id, result.version);
      $('rev-status').textContent = '已保存到本机 · 第 ' + (versions.length + 1) + ' 版';
    }
    $('rev-submit').onclick = () =>
      run(async () => {
        if (!current && !confirm('将第 ' + v.number + ' 版追加为当前稿？已有版本会保留。')) return;
        await reload(
          await api(path, {
            ...stamp,
            ...(current ? { action: 'edit', body: field.value } : { action: 'restore', version: v.id }),
          }),
        );
      });
  }
  return { open };
})();
