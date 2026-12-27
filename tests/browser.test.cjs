'use strict';
// Optional browser smoke test. Set CHROME_PATH if Chrome is outside the usual location.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {pathToFileURL}=require('node:url');
let chromium;
try {({chromium}=require('playwright-core'))} catch(e) {if(e.code!=='MODULE_NOT_FOUND') throw e}

test('离线演示、移动布局、导入导出与版本切换',{skip:!chromium},async()=>{
  const browser=await chromium.launch(process.env.CHROME_PATH?
    {executablePath:process.env.CHROME_PATH}:{channel:'chrome'});
  try {
    const p=await browser.newPage(),errors=[],network=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('request',req=>{if(/^https?:/.test(req.url()))network.push(req.url())});
    p.on('dialog',d=>d.accept());
    p.setDefaultTimeout(4000);
    const click=selector=>p.locator(selector).first().click();
    async function download(selector) {
      const [file]=await Promise.all([p.waitForEvent('download'),click(selector)]);
      return fs.readFileSync(await file.path(),'utf8');
    }
    await p.goto(pathToFileURL(path.join(__dirname,'..','web','index.html')).href);
    for(const width of [320,390,768,820,1024,1380]){
      await p.setViewportSize({width,height:900});
      for(const tab of ['trace','style','diff']){
        await click('[data-tab='+tab+']');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
      }
    }
    await click('[data-tab=trace]');
    await click('[data-filter=exact]');
    assert.equal(await p.locator('[data-sid]').count(),7);
    await click('[data-step="1"]');
    await p.selectOption('#base','0');
    await click('#download');
    assert.match(await download('[data-download=stats]'),/对照稿保留率/);
    await click('#download');
    assert.match(await download('[data-download=trace]'),/局部相似/);
    await p.evaluate(()=>{window.print=()=>{}});
    await click('#download');await click('[data-download=report]');
    assert.equal(await p.locator('#print article').count(),15);
    await click('#new');
    await p.fill('#body','今天我走到车站。一路上都在下雨。');
    await click('[data-list=drafts]');
    await p.fill('#body','今天我走到车站。下午雨停了。');
    await p.selectOption('#role','人工');
    await click('#duplicate');
    await p.fill('#body','今天我走到车站。等了很久，雨才停。');
    await p.selectOption('#role','人机协作');
    await click('#run');
    assert.equal(await p.locator('.metric strong').nth(1).innerText(),'1');
    const json=await download('#save');
    await click('#example');
    const load=async(data,title)=>{
      await p.setInputFiles('#json',{name:'lab.json',mimeType:'application/json',buffer:Buffer.from(data)});
      await p.getByRole('heading',{name:title,exact:true}).waitFor();
    };
    await load(json,'新写作实验');
    await load(JSON.stringify({version:1,data:{meta:'旧版',example:'Hello.',textA:'Hello.'}}),'旧版');
    assert.deepEqual(errors,[]);assert.deepEqual(network,[]);
  }finally{await browser.close()}
});

