'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parse,style,align,baseline,analyze,diff}=require('../web/engine');
test('过滤片段后沿用原句 ID，整句复用全部排除',()=>{
  const doc=parse('我去了。今天下雨。');
  const result=analyze({...doc,sentences:doc.sentences.slice(1)},[parse('今天下雨。')]);
  assert.equal(result.exact,1);
  assert.equal(result.residual.n,0);
  assert.equal(result.residual.score,null);
});
test('中英文分句、段落以及常见缩写',()=>{
  const doc=parse('Dr. Han came home. Why?\n\n我走过校园。门锁了！');
  assert.deepEqual(doc.lines.map(l=>l.length),[2,2]);
  assert.equal(doc.sentences[2].words.length,5);
  assert.equal(doc.sentences[3].para,1);
});
test('大小写、弯引号和标点，多个来源只计一次',()=>{
  const r=analyze(parse("I didn't go!"),[parse('I didn’t go.'),parse("I DIDN'T GO.")]);
  assert.equal(r.exact,1);
  assert.equal(r.traces[0].hits.length,2);
  assert.equal(r.residual.score,null);
});
test('中文局部重合可回溯至原段原句',()=>{
  const r=analyze(parse('今天我在操场外看见了一只白猫。'),[parse('下课了。\n今天我在操场外看见了一只黑猫。')]);
  const h=r.traces[0].hits[0];
  assert.equal(r.partial,1);assert.equal(h.s.id,1);assert.equal(h.s.para,1);
  assert.ok(h.sim>80&&h.sim<100);
});
test('长句中连续的短语可以单独命中',()=>{
  const r=analyze(parse('A different phrase here with the old door beside the river still closed until tomorrow.'),[
    parse('Nothing unusual about the old door beside the river in this small town in winter.')]);
  assert.equal(r.partial,1);assert.equal(r.traces[0].hits[0].span.length,6);
});
test('没有相似候选时不归因',()=>{
  const r=analyze(parse('I left.'),[parse('I went home.')]);
  assert.equal(r.none,1);
  assert.equal(r.traces[0].hits.length,0);
});
test('同语种范文等权、完全相同得满分、跨语种无分数',()=>{
  const a=parse('I got home. It was dark.'),b=parse('A very short sentence.');
  assert.equal(style(a,[a]).score,100);
  assert.equal(style(a,[a,b]).target[0],3.5);
  assert.equal(style(a,[parse('我回家了。')]).score,null);
  assert.equal(baseline([a],'en'),null);
  assert.equal(baseline([a,a],'en').avg,100);
});
test('对照稿保留率与增删数的分母',()=>{
  const d=diff('The door was closed.','The door was wide open.');
  assert.deepEqual([d.removed,d.added,d.retained],[1,2,75]);
  assert.equal(diff('HELLO!','hello').retained,100);
  assert.equal(diff('','x').retained,null);
});
test('回溯结果和独立的穷举公共子序列一致',()=>{
  function brute(a,b){
    if(!a.length||!b.length)return 0;
    if(a[0]===b[0])return 1+brute(a.slice(1),b.slice(1));
    return Math.max(brute(a.slice(1),b),brute(a,b.slice(1)));
  }
  for(let i=0;i<32;i++)for(let j=0;j<32;j++){
    const a=i.toString(2),b=j.toString(2),p=align(a,b);
    assert.equal(p.length,brute(a,b));
    p.forEach(([x,y],k)=>{
      assert.equal(a[x],b[y]);
      if(k)assert.ok(x>p[k-1][0]&&y>p[k-1][1]);
    });
  }
});

