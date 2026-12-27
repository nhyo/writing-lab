'use strict';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={
  shield:'M12 3 4 6v6q0 6 8 9 8-3 8-9V6z M9 12l2 2 4-5',
  open:'M3 18V5h7l2 3h8v3 M3 19l3-8h16l-3 8z',
  save:'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
  plus:'M12 5v14 M5 12h14', down:'M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5',
  pen:'M4 20l5-1L21 7l-4-4L5 15z M14 6l4 4',
  chart:'M4 20V9 M10 20V4 M16 20v-7 M22 20V7',
  trace:'M9 4H4v5 M15 4h5v5 M4 15v5h5 M20 15v5h-5 M8 10h8 M8 14h5',
  edit:'M5 7h14l-4-4 M19 17H5l4 4', arrow:'M5 12h14 M14 7l5 5-5 5',
  doc:'M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6 M9 16h4',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 16v-5 M12 7.8v.2',
  up:'M5 12l7-7 7 7 M12 5v14', close:'M5 5l14 14M19 5 5 19'
};
function icon(name,n=17) {
  return '<svg aria-hidden="true" width="'+n+'" height="'+n+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[name]+'"/></svg>';
}
$('local').innerHTML=icon('shield')+'仅本地';
$('open').insertAdjacentHTML('afterbegin',icon('open'));
$('save').insertAdjacentHTML('afterbegin',icon('save'));
const kinds={exact:'整句复用',partial:'局部相似',none:'未匹配'};
const roles=['未标注','人工','AI','人机协作'];
const verdicts=['','Human','Mixed','AI','AI Polished','AI Paraphrased','Uncertain'];
const reviews=['','保真且可用','事实有误','表达变差'];
const fmt=x=>x==null?'—':x.toFixed(1);
const pct=x=>x==null?'—':fmt(x)+'%';
const name=d=>esc(d.name||'未命名');
const plus=x=>(x>0?'+':'')+fmt(x);
const docLabel=i=>'V'+(i+1)+' · '+name(project.drafts[i]);
const btn=(id,label,cls='btn')=>'<button class="'+cls+'" id="'+id+'">'+label+'</button>';
const options=(xs,sel)=>xs.map(v=>'<option value="'+esc(v)+'" '+(sel===v?'selected':'')+'>'+esc(v||'未记录')+'</option>').join('');
let project,dirty=false,cache,page,tab,current,base,editing,idx,chosen,filter,hit,changes,timer;
function note(t) {
  $('notice').textContent=t;clearTimeout(timer);
  timer=setTimeout(()=>$('notice').textContent='',4000);
}
function defaultView(){
  const s=cache?.results[current]?.traces;
  chosen=Math.max(0,s?.findIndex(t=>t.kind==='partial')??0);hit=0;filter='all';
}
function replaceProject(data) {
  if(dirty&&!confirm('当前修改尚未导出。确定替换整个实验吗？')) return;
  project=structuredClone(data);cache=null;dirty=false;
  current=project.drafts[data.current]?.text.trim()?data.current:Math.max(0,project.drafts.findLastIndex(d=>d.text.trim()));
  base=project.drafts[data.base]?data.base:current>0?current-1:(project.drafts.length>1?1:-1);
  editing='refs';idx=0;tab='trace';chosen=-1;filter='all';hit=0;
  navigate(project.refs.some(d=>d.text.trim())&&project.drafts[current].text.trim()?'lab':'edit');
}
function navigate(next) {page=next;render();window.scrollTo(0,0)}
function mark() {
  dirty=true;project.demo=false;cache=null;chosen=-1;
  $('save').classList.add('dirty');
}
function title() {
  return '<div class="headline"><div class="title"><h1>'+esc(project.title||'未命名实验')+'</h1>'+(project.demo?'<span class="badge">示例实验</span>':'')+'</div><div class="actions">'+
  btn('new',icon('plus')+'新建实验')+(page==='edit'?btn('run',icon('chart')+'查看分析','btn primary'):
  btn('download',icon('down')+'导出报告','btn primary'))+'</div></div>';
}
function compute() {
  if(cache) return;
  const parse=d=>{
    if(d.text.length>100000) throw Error('文本过长，请分章节导入');
    const doc=Lab.parse(d.text);
    if(doc.count>6000) throw Error('每份材料最多 6,000 个分析单位，请分章节比较');
    return doc;
  };
  const refs=project.refs.map(parse),drafts=project.drafts.map(parse);
  if(!drafts[current]?.count) current=Math.max(0,drafts.findLastIndex(d=>d.count));
  if(!refs.some(r=>r.count)||!drafts[current]?.count) throw Error('请先添加至少一篇范文和一份含正文的稿件。');
  const index=Lab.indexRefs(refs);
  cache={refs,drafts,results:drafts.map(d=>Lab.analyze(d,refs,index)),
    baseline:{zh:Lab.baseline(refs,'zh'),en:Lab.baseline(refs,'en')}};
}
function render() {
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===page));
  $('save').classList.toggle('dirty',dirty);
  if(page==='help') {$('app').innerHTML=help();return}
  if(page==='edit') {$('app').innerHTML=title()+editor();return}
  try {compute()} catch(e) {
    $('app').innerHTML=title()+'<section class="empty">'+esc(e.message)+btn('toEdit','管理实验材料')+'</section>';
    $('download').disabled=true;return;
  }
  if(chosen<0) defaultView();
  const d=cache.drafts[current],r=cache.results[current];
  if(base===current||!cache.drafts[base]?.count) {
    const others=cache.drafts.map((doc,i)=>i!==current&&doc.count?i:-1).filter(i=>i>=0);
    base=others.filter(i=>i<current).at(-1)??others[0]??-1;
  }
  changes=base>=0?Lab.diff(cache.drafts[base].text,d.text):null;
  $('app').innerHTML=title()+
    '<div class="toolbar"><div class="versions">'+project.drafts.map((v,i)=>'<button data-version="'+i+'" class="'+(i===current?'active':'')+'" '+(!cache.drafts[i].count?'disabled':'')+'><b>V'+(i+1)+'</b>'+name(v)+'</button>').join('')+'</div>'+
    '<div class="small">'+cache.refs.filter(o=>o.count).length+' 篇范文 <i>·</i> '+d.count+' '+(d.lang==='zh'?'单位':'词')+' <i>·</i> '+d.sentences.length+' 句 <i>·</i> '+d.lines.length+' 段</div></div>'+
    cards(d,r)+'<section class="workspace"><div class="tabs">'+[['trace','原句溯源','trace'],['style','风格特征','chart'],['diff','版本对比','edit']].map(([id,label,ic])=>
    '<button data-tab="'+id+'" class="'+(tab===id?'active':'')+'">'+icon(ic)+label+'</button>').join('')+'</div><div id="detail"></div></section>';
  detail();
}
function ring(value) {
  const fill=value??0;
  return '<svg viewBox="0 0 100 100" width="106" height="106" aria-hidden="true"><defs><linearGradient id="ink" x1="0" x2="1" y1="1" y2="0"><stop stop-color="#9386ff"/><stop offset="1" stop-color="#4849eb"/></linearGradient></defs><g fill="none" stroke-width="9"><circle cx="50" cy="50" r="42" stroke="#eeeffb"/><circle cx="50" cy="50" r="42" stroke="url(#ink)" pathLength="100" stroke-dasharray="'+fill+' 100" transform="rotate(-90 50 50)"/></g><path d="M34 51h2m5-7v15m6-23v32m6-27v21m6-16v10m6-6v2" fill="none" stroke="#6664ee" stroke-width="3.4" stroke-linecap="round"/></svg>';
}
function cards(d,r) {
  const n=d.sentences.length,s=r.style,delta=base>=0&&s.score!=null&&cache.results[base].style.score!=null&&cache.drafts[base].lang===d.lang?s.score-cache.results[base].style.score:null;
  return '<div class="metrics"><section class="metric tone"><div><h3>风格相似度 <button data-page="help" aria-label="查看计算方法">'+icon('info',15)+'</button></h3><strong>'+fmt(s.score)+'</strong><small> / 100</small><div class="small">'+
    (s.score==null?'缺少同语种范文':delta!=null?'较 V'+(base+1)+' <b class="'+(delta>=0?'pos':'neg')+'">'+plus(delta)+' 分</b>':'基于 '+s.refCount+' 篇同语种范文')+'</div></div>'+ring(s.score)+'</section>'+
    '<section class="metric"><h3>范文整句复用</h3><strong>'+r.exact+'</strong><small> / '+n+' 句</small><div class="meter">'+Object.keys(kinds).map(k=>'<span class="'+k+'" style="width:'+r[k]/n*100+'%"></span>').join('')+'</div>'+
    '<div class="counts">'+Object.keys(kinds).map(k=>'<span><em class="'+k+'"></em>'+({exact:'整句',partial:'局部',none:'未匹配'})[k]+' '+r[k]+'</span>').join('')+'</div></section>'+
    '<section class="metric"><h3>版本修改量 '+baseSelect()+'</h3>'+(changes?'<div class="edits"><span class="pos">+'+changes.added+'</span><span class="neg">−'+changes.removed+'</span><small> '+(d.lang==='zh'?'单位':'词')+'</small></div><div class="small">对照稿保留率　<b>'+pct(changes.retained)+'</b></div>':'<p>添加第二份稿件后即可对比。</p>')+'</section></div>';
}
function baseSelect() {
  return base<0?'':'<select id="base" aria-label="选择对照版本">'+project.drafts.map((v,i)=>i!==current&&cache.drafts[i].count?'<option value="'+i+'" '+(i===base?'selected':'')+'>对比 V'+(i+1)+' · '+name(v)+'</option>':'').join('')+'</select>';
}
function detail(){
  const d=cache.drafts[current],r=cache.results[current];
  $('detail').innerHTML=tab==='trace'?traceView(d,r):tab==='style'?styleView(d,r):diffView(d);
}
function marked(text,tokens,selected,tag='mark') {
  let end=0,html='',start=-1;
  for(let i=0;i<=tokens.length;i++) {
    if(i<tokens.length&&selected.has(i)) {if(start<0) start=tokens[i].start}
    else if(start>=0) {
      html+=esc(text.slice(end,start))+'<'+tag+'>'+esc(text.slice(start,tokens[i-1].end))+'</'+tag+'>';
      end=tokens[i-1].end;start=-1;
    }
  }
  return html+esc(text.slice(end));
}
function traceView(d,r) {
  const visible=i=>filter==='all'||r.traces[i].kind===filter;
  const options=['all',...Object.keys(kinds)].map(k=>'<button data-filter="'+k+'" class="'+(k===filter?'on':'')+'" '+(k!=='all'&&!r[k]?'disabled':'')+'>'+(k==='all'?'全部':('<em class="'+k+'"></em>'+kinds[k]))+'</button>').join('');
  return '<div class="split"><div class="reading"><div class="filters">'+options+'</div><div class="prose">'+d.lines.map((line,i)=>{
    const items=line.filter(s=>visible(s.id));
    if(!items.length)return '';
    return '<div class="para"><sup>'+String(i+1).padStart(2,'0')+'</sup><div>'+items.map(s=>'<button aria-pressed="'+(s.id===chosen)+'" data-sid="'+s.id+'" class="sentence '+r.traces[s.id].kind+(s.id===chosen?' picked':'')+'">'+esc(s.text)+'</button>').join(d.lang==='zh'?'':' ')+'</div></div>';
  }).join('')+'</div></div><aside id="source">'+source(d,r)+'</aside></div>';
}
function source(d,r) {
  const s=d.sentences[chosen],t=r.traces[chosen],h=t.hits[hit];
  const highlight=(sentence,j)=>!h?esc(sentence.text):h.pairs?
    marked(sentence.text,sentence.tokens,new Set(h.pairs.map(p=>p[j]))):'<mark>'+esc(sentence.text)+'</mark>';
  return '<div class="sourceTop"><h3>'+icon('doc',18)+'来源详情</h3><span class="tag '+t.kind+'">'+kinds[t.kind]+'</span></div>'+
    '<p class="cap">当前稿 · 第 '+(chosen+1)+' 句</p><div class="excerpt">'+highlight(s,0)+'</div>'+
    (h?'<div class="divider"></div><div class="sourceTop"><span class="cap">匹配范文</span><b>'+pct(h.sim)+'</b></div>'+
    (t.hits.length>1?'<select aria-label="切换匹配原句" id="hit">'+t.hits.map((o,k)=>'<option value="'+k+'" '+(k===hit?'selected':'')+'>'+name(project.refs[o.r])+' · 第 '+(o.s.id+1)+' 句</option>').join('')+'</select>':
    '<h4>'+name(project.refs[h.r])+'</h4>')+
    '<div class="small">第 '+(h.s.para+1)+' 段 · 第 '+(h.s.id+1)+' 句</div><div class="excerpt">'+highlight(h.s,1)+'</div>'+
    '<p class="small">'+(h.span?'整句相似度未达阈值，连续重合 '+h.span.length+' 个单位。':'高亮为按顺序匹配的文字。')+'常用表达也可能匹配。</p>':
    '<p>在已提供的范文中未找到达到阈值的句子。含义相近的改写仍可能漏掉。</p>')+
    '<div class="sourceTop"><button data-step="-1">← 上一句</button><button data-step="1">下一句 →</button></div>';
}
function styleView(d,r) {
  const s=r.style,res=r.residual;
  const ref=cache.baseline[d.lang];
  const short=s.n<10||cache.refs.some(o=>o.lang===d.lang&&o.sentences.length<10);
  return '<div class="pad"><h2>写作习惯与范文均值</h2><p>采用 '+s.refCount+' 篇以'+(d.lang==='zh'?'中文':'英文')+'为主的范文，每篇等权。'+
    (s.refCount<cache.refs.length?'其他语种或空白范文已排除。':'')+(short?'有材料不足 10 句，分数容易波动。':'')+'</p>'+
    '<div class="callout">全文 <b>'+fmt(s.score)+'</b>　　排除整句复用后 <b>'+fmt(res.score)+'</b>　　剩余 '+res.n+' 句'+(res.n<10?'，样本较少':'')+'</div>'+
    '<p>'+(ref?'范文之间的平均相似度为 <b>'+fmt(ref.avg)+'</b> 分。逐篇取出一份范文，与其余范文比较'+(s.refCount>2?'，得分范围为 '+fmt(ref.low)+' 至 '+fmt(ref.high):'')+'。此值仅作参照。':'添加至少两篇同语种范文，可以查看范文之间的相似度。')+'</p>'+
    '<div class="scroll"><table><thead><tr><th>特征</th><th>范文均值</th><th>当前稿</th><th>排除整句后</th><th>全文相似度</th></tr></thead><tbody>'+
    Lab.features.map(([label,unit],i)=>'<tr><td>'+label+' <small>'+unit+'</small></td><td>'+fmt(s.target?.[i])+'</td><td>'+fmt(s.values[i])+'</td><td>'+fmt(res.values?.[i])+'</td><td><progress max="100" value="'+(s.similarity?.[i]??0)+'"></progress> '+fmt(s.similarity?.[i])+'</td></tr>').join('')+
    '</tbody></table></div><p class="small">相似度描述可观察的语言习惯。短文本、题材和范文选择均会影响分数，无法据此认定作者身份。</p></div>';
}
function summaryTable() {
  return '<div class="scroll"><table><thead><tr><th>稿件</th><th>创作方式</th><th>风格分</th><th>排除整句后</th><th>整句 / 总句</th><th>局部相似</th><th>外部判定</th><th>人工复核</th></tr></thead><tbody>'+
    cache.results.map((r,i)=>'<tr class="'+(i===current?'selected':'')+'"><td>'+docLabel(i)+'</td><td>'+esc(project.drafts[i].role||'未标注')+'</td><td>'+fmt(r.style.score)+'</td><td>'+fmt(r.residual.score)+'</td><td>'+r.exact+' / '+r.traces.length+'</td><td>'+r.partial+'</td><td>'+esc(project.drafts[i].verdict||'—')+'</td><td>'+esc(project.drafts[i].review||'—')+'</td></tr>').join('')+'</tbody></table></div>';
}
function diffView(d) {
  const c=changes;
  const markup=(t,tokens,k)=>{
    const keep=new Set(c.pairs.map(p=>p[k]));
    return marked(t,tokens,new Set(tokens.map((_,i)=>i).filter(i=>!keep.has(i))),k?'ins':'del');
  };
  return '<div class="pad"><h2>各版本的实验结果</h2>'+summaryTable()+
  (c?'<p>对照稿保留 '+pct(c.retained)+'。忽略大小写、标点和空格，移动的文字可能同时计入增删。</p><div class="pair"><div><h3>'+docLabel(base)+' <b class="neg">−'+c.removed+'</b></h3><div class="copy">'+markup(cache.drafts[base].text,c.a,0)+'</div></div>'+
  '<div><h3>'+docLabel(current)+' <b class="pos">+'+c.added+'</b></h3><div class="copy">'+markup(d.text,c.b,1)+'</div></div></div>':'<p>在材料管理中添加第二份稿件即可比较增删。</p>')+'</div>';
}
function editor() {
  const doc=project[editing][idx],isDraft=editing==='drafts';
  return '<section class="editor"><div class="list"><label>实验名称<input id="projectTitle" value="'+esc(project.title)+'" placeholder="给实验起个名字"></label>'+
    ['refs','drafts'].map(k=>'<h3>'+(k==='refs'?'个人范文':'实验稿件')+'<button data-add="'+k+'" aria-label="新增'+(k==='refs'?'范文':'稿件')+'">'+icon('plus')+'添加</button></h3>'+
    project[k].map((v,i)=>'<button data-list="'+k+'" data-index="'+i+'" class="item '+(editing===k&&idx===i?'selected':'')+'">'+(k==='refs'?icon('doc'):'V'+(i+1))+' <span>'+name(v)+'</span></button>').join('')).join('')+
    '<label>实验备注<textarea id="notes" rows="4" placeholder="记录模型、提示词、实验条件等">'+esc(project.notes)+'</textarea></label></div>'+
    '<div class="form"><div class="sourceTop"><h2>'+(isDraft?'稿件 V'+(idx+1):'个人范文 '+(idx+1))+'</h2>'+btn('upload',icon('open')+'导入文档')+'</div>'+
    '<p>'+(isDraft?'每个写作阶段保存为独立稿件，可手动标注参与方式。':'选择同语种、相近体裁的本人作品作为对照。')+' 支持 TXT、Markdown 和 DOCX 正文。</p>'+
    '<label>材料名称<input id="docName" value="'+esc(doc.name)+'"></label>'+
    '<label>正文<textarea id="body" rows="15" placeholder="在这里粘贴正文，每个自然段另起一行。">'+esc(doc.text)+'</textarea></label>'+
    '<div class="sourceTop"><span id="counter" class="small">'+doc.text.length+' 字符</span><div class="actions">'+(isDraft?btn('duplicate','复制为新版本',''):'')+
    (project[editing].length>1?btn('remove','删除材料','neg'):'')+'</div></div>'+
    (isDraft?'<div class="fields">'+[['role','创作方式',roles],['verdict','外部检测记录',verdicts],['review','人工复核',reviews]].map(([key,title,vals])=>'<label>'+title+'<select id="'+key+'">'+options(vals,doc[key]||'')+'</select></label>').join('')+'</div>':'')+
    '<p class="small">本页只在内存中编辑。离开前请点击「保存实验」下载 JSON，下次选择「打开」继续。</p></div></section>';
}
function help() {
  return '<article class="guide"><h1>计算方法</h1><p>Writing Lab · 方法版本 2.0　所有计算在浏览器中完成。</p>'+
  '<h2>先确定比较对象</h2><p>范文用来描述你的个人写作习惯。稿件可以来自人、AI 或协作，创作方式由你记录。溯源始终查找全部范文，版本修改量只比较选定的两份稿件。外部检测记录不参与任何分数计算。</p>'+
  '<h2>文本如何划分</h2><p>每个非空行算一段，用浏览器 Intl.Segmenter 分句，合并部分英文缩写。汉字按字计，英文与数字按词计，统一大小写、全角形式和弯引号后比较。汉字超过一半按中文处理，其余按英文。仅针对中英文设计，建议每篇至少 10 句。标题、引文和列表会参与计算，建议导入前清理。</p>'+
  '<h2>原句与相似片段</h2><p>句子单位序列完全相同计为整句复用。其余句子按共有的不重复相邻单位对数选出前 12 个候选，至少共用一对。按顺序匹配的最长公共子序列长度为 L，相似度为 2L / (两句总长度)。达到 55% 且至少匹配 4 个英文单位或 6 个中文单位，标作局部相似。连续重合至少 6 个英文或 10 个中文单位也计入局部相似，此时只高亮最长连续片段。重复来源只计一次，可展开核查多个候选。未匹配的句子仍可能存在意译，常用短句也可能偶然命中。</p>'+
  '<h2>风格相似度</h2><p>每篇同语种范文各计算 8 个特征，逐项取算术平均作为基准 y，当前稿的对应值为 x。单项分数为 100 × (1 − |x − y| / max(x, y, 尺度下限))，8 项等权平均。尺度下限用于减轻稀有特征的波动。两边都为零时该项得满分。排除整句后重算剩余句子的特征，无句子时显示横线。</p>'+
  '<div class="scroll"><table><thead><tr><th>特征</th><th>单位</th><th>下限（英 / 中）</th></tr></thead><tbody>'+Lab.features.map(f=>'<tr><td>'+f[0]+'</td><td>'+f[1]+'</td><td>'+f[2]+' / '+f[3]+'</td></tr>').join('')+'</tbody></table></div>'+
  '<p>句长标准差使用总体公式。英文短句不超过 10 词，中文不超过 15 单位。停顿计逗号、顿号、冒号、分号、长破折号。问句按是否包含问号统计。人称与连接词按固定词表计数，具体词表见 engine.js 中的 profile 函数。</p>'+
  '<h2>如何理解差异</h2><p>对照稿保留率为两稿最长公共子序列长度除以对照稿长度。未对齐单位分别计新增与删除。同一文字可能有多种合理对齐。分数是未校准的描述性指标，不能用于鉴定作者、推断 AI 占比或判定学术诚信。对比实验应尽量固定主题、篇幅与写作任务，并保留未参与改写的同作者作品作为参照。</p>'+
  '<button class="btn primary" data-page="lab">返回分析</button></article>';
}
function download(kind) {
  if(kind==='json') {
    Files.save('writing-lab.json',JSON.stringify({version:2,data:{...project,current,base}},null,2),'application/json');
    dirty=false;$('save').classList.remove('dirty');note('已请求下载实验 JSON，请确认文件已保存。');return;
  }
  const d=cache.drafts[current],r=cache.results[current];
  if(kind==='stats') Files.csv('metrics.csv',[
    ['版本','名称','创作方式','分析单位','句数','风格分','排除整句后','剩余句数','整句','局部','未匹配','外部记录','复核','同语种范文数','范文互比分','对照版本','新增','删除','对照稿保留率(%)',...Lab.features.map(f=>f[0])],
    ...cache.results.map((v,i)=>{
      const doc=project.drafts[i];
      const delta=base<0||i===base||!v.traces.length?null:i===current?changes:Lab.diff(cache.drafts[base].text,doc.text);
      return [i+1,doc.name,doc.role,cache.drafts[i].count,v.traces.length,v.style.score,v.residual.score,v.residual.n,v.exact,v.partial,v.none,doc.verdict,doc.review,
        v.style.refCount,cache.baseline[cache.drafts[i].lang]?.avg,delta?base+1:null,delta?.added,delta?.removed,delta?.retained,...(v.style.values||Lab.features.map(()=>null))];
    })]);
  if(kind==='trace') Files.csv('sources.csv',[
    ['版本','段','句','当前文本','分类','匹配排名','范文编号','范文名','原段','原句号','原句','相似度(%)','匹配依据'],
    ...r.traces.flatMap((t,i)=>(t.hits.length?t.hits:[null]).map((h,j)=>[current+1,d.sentences[i].para+1,i+1,d.sentences[i].text,kinds[t.kind],...(h?[j+1,h.r+1,project.refs[h.r].name,h.s.para+1,h.s.id+1,h.s.text,h.sim,h.span?'连续重合 '+h.span.length+' 单位':'整句序列相似度']:Array(8).fill(''))]))]);
  if(kind==='report') {
    $('print').innerHTML='<h1>'+esc(project.title)+'</h1><p>Writing Lab 2.0 · '+docLabel(current)+' · '+new Date().toLocaleDateString()+'</p><p>'+esc(project.notes)+'</p>'+
      styleView(d,r)+diffView(d)+'<h2>逐句溯源</h2>'+r.traces.map((t,i)=>'<article><b>'+(i+1)+' · '+kinds[t.kind]+'</b> '+esc(d.sentences[i].text)+t.hits.map(h=>'<p>'+name(project.refs[h.r])+' · 第 '+(h.s.id+1)+' 句 · '+pct(h.sim)+'　'+esc(h.s.text)+'</p>').join('')+'</article>').join('');
    window.print();
  }
}
function selectSentence(i,scroll) {
  chosen=i;hit=0;
  const b=document.querySelector('[data-sid="'+i+'"]');
  document.querySelectorAll('[data-sid]').forEach(el=>{
    el.classList.toggle('picked',el===b);el.setAttribute('aria-pressed',el===b?'true':'false');
  });
  $('source').innerHTML=source(cache.drafts[current],cache.results[current]);
  if(!scroll&&matchMedia('(max-width: 800px)').matches) $('source').scrollIntoView({block:'nearest'});
  else if(scroll&&!matchMedia('(max-width: 800px)').matches)b.scrollIntoView({block:'nearest'});
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(!b)return;
  const a=b.dataset;
  if(a.page) return navigate(a.page);
  if(a.download) { $('export').close();return download(a.download) }
  if(a.version!==undefined) {
    const old=current;current=+a.version;
    if(current!==old)base=old;
    defaultView();render();return;
  }
  if(a.tab){tab=a.tab;render();return}
  if(a.filter){
    filter=a.filter;hit=0;
    chosen=cache.results[current].traces.findIndex(t=>filter==='all'||t.kind===filter);
    detail();return;
  }
  if(a.sid!==undefined)return selectSentence(+a.sid,false);
  if(a.step) {
    const visible=[...document.querySelectorAll('[data-sid]')].map(b=>+b.dataset.sid);
    return selectSentence(visible[(visible.indexOf(chosen)+Number(a.step)+visible.length)%visible.length],true);
  }
  if(a.list){editing=a.list;idx=+a.index;render();return}
  if(a.add||b.id==='duplicate'){
    editing=a.add||'drafts';
    const group=project[editing],prefix=editing==='refs'?'范文 ':'稿件 ';
    const doc=b.id==='duplicate'?{name:group[idx].name+' · 副本',text:group[idx].text}:{name:prefix+(group.length+1),text:''};
    group.push(doc);idx=group.length-1;
    if(editing==='drafts'){base=current;current=idx}
    mark();render();$('docName').select();return;
  }
  switch(b.id){
    case 'example':return replaceProject(sample);
    case 'new':return replaceProject({title:'新写作实验',notes:'',refs:[{name:'范文 1',text:''}],drafts:[{name:'初稿',text:''}]});
    case 'open':return $('json').click();
    case 'save':return download('json');
    case 'download':return $('export').showModal();
    case 'upload':return $('file').click();
    case 'toEdit':return navigate('edit');
    case 'run':return navigate('lab');
    case 'remove':
      if(!confirm('确定移除这份材料吗？')) return;
      project[editing].splice(idx,1);idx=Math.max(0,idx-1);
      if(editing==='drafts'){current=idx;base=-1}
      mark();render();return;
  }
});
function updateDoc(text) {
  const doc=project[editing][idx];
  doc.text=text;
  if(editing==='drafts'){
    current=idx;
    doc.verdict='';doc.review='';$('verdict').value='';$('review').value='';
  }
  $('counter').textContent=text.length+' 字符';
}
$('app').addEventListener('input',e=>{
  if(page!=='edit')return;
  const {value,id}=e.target,doc=project[editing][idx];
  mark();
  if(id==='projectTitle'){project.title=value;document.querySelector('h1').textContent=value||'未命名实验'}
  if(id==='notes')project.notes=value;
  if(id==='body')updateDoc(value);
  if(id==='docName'){doc.name=value;document.querySelector('.item.selected span').textContent=value||'未命名'}
  if(['role','review','verdict'].includes(id))doc[id]=value;
  document.querySelector('.badge')?.remove();
});
$('app').addEventListener('change',e=>{
  if(e.target.id==='base'){base=+e.target.value;render()}
  if(e.target.id==='hit'){hit=+e.target.value;$('source').innerHTML=source(cache.drafts[current],cache.results[current])}
});
$('json').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  try{replaceProject(Files.readProject(await file.text()))}
  catch{note('无法读取实验，请选择 Writing Lab 保存的 JSON。')}
};
$('file').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  const target=project[editing][idx];
  try{
    const text=await Files.text(file);
    if(target!==project[editing][idx]||page!=='edit')return;
    if(target.text.trim()&&!confirm('将用导入文档替换当前正文，确认继续吗？'))return;
    target.name=file.name.replace(/\.[^.]+$/,'');mark();updateDoc(text);render();note('已提取正文，请核对分段和内容。');
  }catch(err){note('导入失败，请尝试粘贴正文。'+err.message)}
};
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
window.addEventListener('afterprint',()=>$('print').replaceChildren());
replaceProject(sample);


