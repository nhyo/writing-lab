'use strict';
const Blind = (() => {
  const votes = { left: '更愿意用左稿', right: '更愿意用右稿', tie: '平局', neither: '都不采用' };
  const methods = {
    plain: '普通生成',
    example: '仅范文',
    profile: '仅档案',
    combined: '范文加档案',
    edited: '人工修订',
    unknown: '其他或未知',
  };
  function setup(history, pairs) {
    const list = history.filter((r) => r.output && !r.settings.span);
    const opts = Object.fromEntries(
      list.map((r, i) => [r.id, '首稿 ' + (list.length - i) + ' · 任务 v' + r.revision]),
    );
    return `<section class="card"><h2>首稿盲评</h2>
 <p>选择同一任务版本的两份首稿，随机排列后隐藏组别。关键句稿取配对时已补完的版本。结果独立保存，原稿和个人档案不会改变。每对首稿只能揭晓一次。</p>
 ${
   list.length < 2
     ? '需要至少两份首稿。'
     : `<div class="grid">${select('blind-a', '候选一', opts, list[0].id)}${select('blind-b', '候选二', opts, list[1].id)}</div>
 ${button('write-blind', '开始盲评', '', 'primary')}`
 }
 ${pairs.map((p, i) => `<div class="spread piece">第 ${pairs.length - i} 组　${p.created} UTC ${button('write-blind', p.revealed ? '查看结果' : '继续盲评', p.id)}</div>`).join('')}</section>`;
  }
  async function start(id) {
    const pick = (n) => document.querySelector('[name=blind-' + n + ']').value;
    const p = await api('pairs/start', id ? { id } : { a: pick('a'), b: pick('b') });
    if (p.result) return reveal(p);
    panel(
      '首稿盲评',
      `<form id="blind-form"><p>先阅读并选择，再分别修到可交付状态。聚焦编辑区时计时，离开页面或移开焦点暂停。提交前关闭页面会丢失本次修改，左右顺序保留。</p>
 <div class="grid">${p.arms
   .map(
     (
       a,
       i,
     ) => `<section><label>${i ? '右' : '左'}稿<textarea rows="11" aria-label="${i ? '右' : '左'}稿正文"></textarea></label>
 <small>已编辑 <span>0</span> 秒</small>
 <label>初稿事实错误数<input type="number" min="0" step="1" required value="0"></label>
 <label><input type="checkbox">已完成修订</label></section>`,
   )
   .join('')}</div>
 <label>选择<select name="vote" required><option value="">请选择</option>${Object.entries(votes)
   .map(([v, t]) => `<option value="${v}">${t}</option>`)
   .join('')}</select></label>
 <label>自然度、个人风格或未完成原因<textarea name="notes" rows="2" maxlength="2000"></textarea></label>
 <button class="primary">提交并揭晓</button></form>`,
    );
    const form = $('blind-form');
    const data = [...form.querySelectorAll('section')].map((s, i) => {
      const el = s.querySelector('textarea');
      el.value = p.arms[i].body;
      let ms = 0,
        last = null,
        actions = 0;
      const tick = () => {
        const now = performance.now();
        if (last !== null) ms += now - last;
        last = document.activeElement === el && document.hasFocus() && !document.hidden ? now : null;
        s.querySelector('span').textContent = Math.floor(ms / 1000);
      };
      el.oninput = () => actions++;
      el.onfocus = el.onblur = tick;
      const timer = setInterval(tick, 500);
      const stop = () => {
        last = null;
      };
      window.addEventListener('blur', stop);
      modal.addEventListener(
        'close',
        () => {
          window.removeEventListener('blur', stop);
          clearInterval(timer);
        },
        { once: true },
      );
      return () => {
        tick();
        return {
          ms: Math.round(ms),
          text: el.value,
          actions,
          complete: s.querySelector('[type=checkbox]').checked,
          errors: s.querySelector('[type=number]').valueAsNumber,
        };
      };
    });
    form.onsubmit = (e) => {
      e.preventDefault();
      run(async () => {
        const saved = await api('pairs/finish', {
          id: p.id,
          arms: data.map((f) => f()),
          ...Object.fromEntries(new FormData(form)),
        });
        reveal(saved);
        await refresh();
      });
    };
    await refresh();
  }
  function reveal(p) {
    panel(
      '盲评结果',
      `<h3>${votes[p.result.vote]}</h3><p>${esc(p.result.notes)}</p>
 <div class="note">${p.sampling ? '已记录的请求仅改变 ' + p.sampling + '，服务端实际采样过程不可见。' : p.strict ? '范文、事实和已记录的配置相同，仅增加档案写法。' : '条件不同或记录不足，仅作探索性对照。'} 用时按编辑区获得焦点估计，未完成和超出计算预算的修改量显示为未测。</div>
 <div class="grid">${p.arms
   .map((a, i) => {
     const r = p.result.arms[i];
     return `<section><h3>${i ? '右' : '左'}稿 · ${methods[a.condition]}</h3><p>${esc(a.model || '手动导入')} · 输入 / 输出 token　${a.usage?.input ?? '未知'} / ${a.usage?.output ?? '未知'}</p>
 <p>${r.complete ? '完成' : '未完成'} · ${(r.ms / 1000).toFixed(1)} 秒 · ${r.actions} 次输入 · 每百字修改 ${r.burden ?? '未测'} · 事实错误 ${r.errors}</p>
 <details><summary>原稿及参数</summary><div class="prose">${esc(a.body)}</div><small>${esc(JSON.stringify(a.settings))}</small></details>
 <div class="prose">${esc(r.text)}</div>${button('write-review', '核对参评版本', a.run + '|' + a.version)}</section>`;
   })
   .join('')}</div>`,
    );
  }
  return { setup, start };
})();
