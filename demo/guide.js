// What only the demo has: the menu in the header, the guided tour, and notes where a real model would answer.
(() => {
  const { ui, tour: ids } = DemoContent;
  const zh = DemoConfig.lang === 'zh';
  const find = (selector) => (selector ? document.querySelector(selector) : null);
  const pause = (ms) => new Promise((done) => setTimeout(done, ms));
  const memory = {
    get: (k) => { try { return localStorage.getItem('writing-lab-demo.' + k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem('writing-lab-demo.' + k, v); } catch { /* storage is off */ } },
  };

  // The page ignores clicks while it is busy, so the tour waits for its turn.
  async function until(test, limit = 9000) {
    for (const end = Date.now() + limit; Date.now() < end; await pause(40)) {
      const value = !busy && test();
      if (value) return value;
    }
    throw Error('The page did not get ready');
  }
  async function press(selector) {
    (await until(() => find(selector))).click();
    await pause(30);
    await until(() => true);
  }
  async function close() {
    if (modal.open) await press('#panel [data-act=close]');
  }
  async function open(name) {
    await until(() => find('nav:not([hidden])'));
    await close();
    if (find(`[data-nav=${name}]`).getAttribute('aria-current') !== 'true') await press(`[data-nav=${name}]`);
  }
  async function desk(tab) {
    await open('writing');
    const list = await until(() => find('#writing-task'));
    if (list.value !== ids.task && list.querySelector(`[value="${ids.task}"]`)) {
      list.value = ids.task;
      list.dispatchEvent(new Event('change', { bubbles: true }));
      await pause(30);
      await until(() => find('#writing-task')?.value === ids.task);
    }
    if (!find(`[data-act=write-tab][data-value=${tab}].chosen`)) await press(`[data-act=write-tab][data-value=${tab}]`);
  }
  async function request() {
    if (find('#permit-once')) return;
    await desk('sources');
    await press('[data-act=write-preview]');
    await until(() => find('#permit-once'));
  }
  async function merging() {
    if (find('.merge-card')) return;
    if (find('#permit-once')) await press('[data-act=write-send]');
    else {
      await desk('history');
      await press('[data-act=write-merge]');
    }
    await until(() => find('.merge-card'));
  }
  async function style(tab) {
    await open('profiles');
    const picker = await until(() => find('#style-profile'));
    if (picker.value !== ids.style && picker.querySelector(`[value="${ids.style}"]`)) {
      picker.value = ids.style;
      picker.dispatchEvent(new Event('change', { bubbles: true }));
      await pause(30);
      await until(() => find('#style-profile')?.value === ids.style);
    }
    if (!find(`.style-tabs button:nth-child(${tab}).chosen`)) await press(`.style-tabs button:nth-child(${tab})`);
  }

  // `arrive` brings the page to the step from anywhere, which is also what makes "back" work.
  // `act` marks a step whose highlighted button the visitor may click instead of "next".
  // Each page is introduced by its button at the top, seen from the page before it, then shown in a few steps.
  const steps = [
    { key: 'welcome' },
    { key: 'deskTab', page: 'writing', element: '[data-nav=writing]', act: true, arrive: () => open('library') },
    { key: 'draft', element: '.manuscript', arrive: () => desk('editor') },
    { key: 'sourcesTab', element: '[data-act=write-tab][data-value=sources]', act: true, arrive: () => desk('editor') },
    { key: 'advice', element: '[data-group=advice] .writing-source', arrive: () => desk('sources') },
    { key: 'preview', element: '[data-act=write-preview]', act: true, arrive: () => desk('sources') },
    { key: 'request', element: '.request-preview', arrive: request },
    {
      key: 'send', element: '[data-act=write-send]', act: true,
      async arrive() {
        await request();
        find('#permit-once').checked = true;
      },
    },
    { key: 'patch', element: '.merge-card .patch:last-of-type', arrive: merging },
    {
      key: 'merge', element: '#accept-merge', act: true,
      async arrive() {
        await merging();
        if (!find('.accept-patch:checked')) [...document.querySelectorAll('.accept-patch')].at(-1)?.click();
      },
    },
    {
      key: 'merged', element: '.draft-assist',
      async arrive() {
        if (find('.accept-patch:checked')) {
          await press('#accept-merge');
          await until(() => find('.draft-assist'));
        } else await desk('editor');
      },
    },
    { key: 'libraryTab', page: 'library', element: '[data-nav=library]', act: true, arrive: () => desk('editor') },
    { key: 'add', element: '#app .spread .actions', arrive: () => open('library') },
    { key: 'article', element: '#results .entry', arrive: () => open('library') },
    {
      key: 'versions', element: '#rev-diff',
      async arrive() {
        if (find('#rev-delta .prose')) return;
        await open('library');
        const opener = Object.assign(document.createElement('button'), { hidden: true });
        Object.assign(opener.dataset, { act: 'revise', value: ids.draft });
        document.body.append(opener);
        opener.click();
        opener.remove();
        await press('#rev-compare');
        await until(() => find('#rev-delta .prose'));
      },
    },
    { key: 'profilesTab', page: 'profiles', element: '[data-nav=profiles]', act: true, arrive: () => open('library') },
    { key: 'profile', element: '.style-tabs + *', arrive: () => style(1) },
    { key: 'rules', element: '[data-rule]', arrive: () => style(3) },
    { key: 'distill', element: '.style-tabs + *', arrive: () => style(6) },
    { key: 'materialsTab', page: 'materials', element: '[data-nav=materials]', act: true, arrive: () => style(1) },
    { key: 'materials', element: '#app .card', arrive: () => open('materials') },
    { key: 'end', page: '', element: '#demo-menu' },
  ];

  let guide, moving = false;
  async function go(index) {
    if (moving) return;
    moving = true;
    const button = find('.driver-popover-next-btn');
    if (button) button.disabled = true;
    try {
      const step = steps[index];
      await step.arrive?.();
      if (step.key === 'end') await close();
      if (step.element) {
        const target = await until(() => find(step.element));
        target.scrollIntoView({ block: target.offsetHeight > innerHeight * 0.6 ? 'start' : 'center' });
      }
      if (guide?.isActive()) guide.moveTo(index);
    } catch (e) {
      console.warn(e);
      guide?.destroy();
      message(ui.tour.stopped);
    } finally {
      moving = false;
    }
  }
  function begin() {
    memory.set('toured', '1');
    find('#demo-menu').open = false;
    const { next, previous, done, start, skip, progress } = ui.tour;
    let page = '';
    const pages = steps.map((step) => (page = step.page ?? page));
    guide = window.driver.js.driver({
      steps: steps.map(({ key, element, act }, i) => ({
        ...(element ? { element } : {}),
        disableActiveInteraction: !act && key !== 'patch',
        popover: {
          title: (pages[i] ? `<small>${find(`[data-nav=${pages[i]}]`).textContent}</small>` : '') + ui.tour.steps[key][0],
          description: ui.tour.steps[key][1],
          ...(i ? {} : { nextBtnText: start, prevBtnText: skip, disableButtons: [] }),
          onNextClick: () => (i === steps.length - 1 ? guide.destroy() : go(i + 1)),
          onPrevClick: () => (i ? go(i - 1) : guide.destroy()),
        },
      })),
      showProgress: true,
      progressText: progress,
      nextBtnText: next,
      prevBtnText: previous,
      doneBtnText: done,
      popoverClass: 'demo-tour',
      overlayClickBehavior: 'none',
      overlayOpacity: 0.45,
      stagePadding: 6,
      stageRadius: 10,
      smoothScroll: false,
      animate: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
    guide.drive();
  }
  document.addEventListener('click', (e) => {
    if (!guide?.isActive() || moving) return;
    const index = guide.getActiveIndex();
    const step = steps[index];
    if (step?.act && e.isTrusted && e.target.closest(step.element)) setTimeout(() => go(index + 1));
  });

  const menu = document.createElement('div');
  menu.id = 'demo';
  menu.innerHTML = `<details id="demo-menu"><summary>${ui.badge}</summary><div class="demo-panel">
    ${ui.about.map((x) => `<p>${x}</p>`).join('')}
    <div class="demo-actions"><button type="button" id="demo-tour" class="primary">${ui.tour.open}</button><button type="button" id="demo-reset">${ui.reset}</button></div>
    <a href="${zh ? '' : '../'}assets/LICENSES.txt" target="_blank" rel="noopener">${ui.licenses}</a>
  </div></details><a id="demo-language" href="${zh ? 'en/' : '../'}" lang="${zh ? 'en' : 'zh-CN'}">${zh ? 'English' : '中文'}</a>`;
  find('#identity').before(menu);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#demo-menu')) find('#demo-menu').open = false;
  });
  find('#demo-language').onclick = () => memory.set('language', zh ? 'en' : 'zh');
  find('#demo-tour').onclick = begin;
  find('#demo-reset').onclick = () => {
    if (confirm(ui.resetConfirm)) Demo.reset();
  };

  // Notes and one shortcut are added after the page has drawn itself.
  function annotate() {
    const permit = find('#permit-once');
    if (permit && !find('.demo-note') && find('#panel h3')?.textContent.startsWith(DemoContent.model.name))
      permit.closest('label').insertAdjacentHTML('beforebegin', `<div class="note demo-note">${ui.simulated}</div>`);
    const reply = find('#study-reply');
    if (reply && !find('#demo-fill')) {
      const fill = Object.assign(document.createElement('button'), { type: 'button', id: 'demo-fill', textContent: ui.fill });
      fill.onclick = () => {
        const text = Demo.model.distil(find('#study-text').value);
        if (!text) return message(DemoContent.model.noRules);
        reply.value = text;
        reply.dispatchEvent(new Event('input', { bubbles: true }));
      };
      reply.nextElementSibling.append(fill);
    }
  }
  new MutationObserver(annotate).observe(document.body, { childList: true, subtree: true });

  if (!memory.get('toured'))
    until(() => find('nav:not([hidden])') && !modal.open, 30000).then(begin, () => {});
})();
