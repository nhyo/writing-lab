'use strict';
const Lab = (() => {
  const segmenter = new Intl.Segmenter('en', {granularity:'sentence'});
  const han = /\p{Script=Han}/u;
  const tokenRE = /\p{Script=Han}|[\p{Script=Latin}\p{M}\p{N}]+(?:['’][\p{Script=Latin}\p{M}\p{N}]+)*|[\p{L}]+?/gu;
  const sum = xs => xs.reduce((a,b)=>a+b,0);
  const mean = xs => sum(xs)/xs.length;
  const key = s => s.normalize('NFKC').toLowerCase().replaceAll('’',"'");
  function tokenize(text) {
    return Array.from(text.matchAll(tokenRE),m=>({start:m.index,end:m.index+m[0].length,k:key(m[0])}));
  }
  function parse(text) {
    const lines=[], sentences=[];
    let offset=0, count=0, cn=0;
    for(const raw of text.split('\n')) {
      const line=raw.trim(), start=offset+raw.indexOf(line);
      offset+=raw.length+1;
      if(!line) continue;
      let carry='', pos=0;
      const group=[];
      function emit() {
        const str=carry.trim();
        const tokens=tokenize(str);
        if(tokens.length) {
          const words=tokens.map(t=>t.k);
          group.push({text:str,tokens,words,id:sentences.length+group.length,para:lines.length,
            start:start+pos+carry.indexOf(str),key:words.join(' ')});
          count+=words.length;
          cn+=words.filter(w=>han.test(w)).length;
        }
        carry='';
      }
      for(const {segment,index} of segmenter.segment(line)) {
        if(!carry) pos=index;
        carry+=segment;
        if(!/\b(?:Mr|Mrs|Ms|Dr|Prof|Jr|Sr|St|e\.g|i\.e|Ph\.D)\.\s*$/i.test(carry)) emit();
      }
      if(carry) emit();
      if(group.length) {lines.push(group);sentences.push(...group)}
    }
    return {text,lines,sentences,count,lang:cn>count/2?'zh':'en'};
  }
  // Each feature has a scale floor, preventing a rare event from dominating a distance.
  const features=[
    ['平均句长','单位 / 句',10,15],['句长标准差','单位',5,8],['短句占比','%',25,25],
    ['平均段落句数','句 / 段',3,3],['句内停顿','次 / 100 单位',4,5],
    ['第一人称','次 / 100 单位',3,2],['连接词','次 / 100 单位',3,2],['问句占比','%',15,15]
  ];
  const markers=[/[,，、:：;；—]/gu,/我们|咱们|我/gu,/因为|所以|但是|然而|于是|如果|虽然|而且|因此|不过|并且|然后|尽管/gu];
  function profile(sentences,lang) {
    if(!sentences.length) return null;
    const lengths=sentences.map(s=>s.words.length), n=sum(lengths), avg=mean(lengths);
    const zh=lang==='zh', pct=f=>100*sentences.filter(f).length/sentences.length;
    const rate=re=>100*sum(sentences.map(s=>(s.text.match(re)||[]).length))/n;
    return [avg,Math.sqrt(mean(lengths.map(l=>(l-avg)**2))),
      pct(s=>s.words.length<=(zh?15:10)),sentences.length/new Set(sentences.map(s=>s.para)).size,
      rate(markers[0]),
      rate(zh?markers[1]:/\b(?:i|me|my|mine|myself|we|us|our|ours|ourselves)\b/gi),
      rate(zh?markers[2]:/\b(?:and|but|or|so|because|although|however|while|if|then|therefore|though|yet|since|when)\b/gi),
      pct(s=>/[?？]/.test(s.text))];
  }
  function style(doc,refs,omit=new Set()) {
    const subset=doc.sentences.filter(s=>!omit.has(s.id));
    const profiles=refs.filter(r=>r.lang===doc.lang&&r.count).map(r=>profile(r.sentences,doc.lang));
    const values=profile(subset,doc.lang);
    const target=profiles.length?features.map((_,i)=>mean(profiles.map(p=>p[i]))):null;
    const similarity=values&&target?values.map((x,i)=>{
      const y=target[i], floor=features[i][doc.lang==='zh'?3:2];
      return 100*(1-Math.abs(x-y)/Math.max(x,y,floor));
    }):null;
    return {values,target,similarity,score:similarity?mean(similarity):null,
      n:subset.length,refCount:profiles.length};
  }

  // LCS with two score rows and one byte of traceback per pair.
  function align(a,b) {
    const m=a.length,n=b.length;
    if(m*n>36000000) throw Error('两段文本过长，请分章节比较。');
    let prev=new Uint32Array(n+1), cur=new Uint32Array(n+1);
    const back=new Uint8Array(m*n);
    for(let i=1;i<=m;i++) {
      for(let j=1;j<=n;j++) {
        const k=(i-1)*n+j-1;
        if(a[i-1]===b[j-1]) {cur[j]=prev[j-1]+1;back[k]=1}
        else if(prev[j]>=cur[j-1]) {cur[j]=prev[j];back[k]=2}
        else cur[j]=cur[j-1];
      }
      [prev,cur]=[cur,prev];
    }
    const pairs=[];
    let i=m,j=n;
    while(i&&j) {
      const d=back[(i-1)*n+j-1];
      if(d===1) pairs.push([--i,--j]);
      else if(d===2) i--;
      else j--;
    }
    return pairs.reverse();
  }
  function indexRefs(refs) {
    const exact=new Map(),grams=new Map();
    const add=(map,k,v)=>{if(!map.has(k)) map.set(k,[]);map.get(k).push(v)};
    refs.forEach((doc,r)=>doc.sentences.forEach(s=>{
      const entry={r,s};
      add(exact,s.key,entry);
      for(const g of bigrams(s.words)) add(grams,g,entry);
    }));
    return {exact,grams};
  }
  function bigrams(ws) { return new Set(ws.slice(1).map((w,i)=>ws[i]+' '+w)) }
  function longestSpan(a,b) {
    const lengths=new Uint32Array(b.length+1);
    let length=0,x=0,y=0;
    for(let i=0;i<a.length;i++) for(let j=b.length;j>0;j--) {
      lengths[j]=a[i]===b[j-1]?lengths[j-1]+1:0;
      if(lengths[j]>length) {
        length=lengths[j];x=i-length+1;y=j-length;
      }
    }
    return {length,x,y};
  }
  function trace(s,index,lang) {
    const full=index.exact.get(s.key);
    if(full) return {kind:'exact',hits:full.map(e=>({...e,sim:100,pairs:null}))};
    const min=lang==='zh'?6:4;
    const votes=new Map();
    if(s.words.length>=min) for(const g of bigrams(s.words)) {
      for(const e of index.grams.get(g)||[]) votes.set(e,(votes.get(e)||0)+1);
    }
    const hits=[];
    for(const [entry] of [...votes].sort((a,b)=>b[1]-a[1]).slice(0,12)) {
      const pairs=align(s.words,entry.s.words);
      const sim=200*pairs.length/(s.words.length+entry.s.words.length);
      if(pairs.length>=min && sim>=55) hits.push({...entry,sim,pairs});
      else if(pairs.length>=(lang==='zh'?10:6)) {
        const span=longestSpan(s.words,entry.s.words);
        if(span.length>=(lang==='zh'?10:6)) hits.push({...entry,sim,span,
          pairs:Array.from({length:span.length},(_,i)=>[span.x+i,span.y+i])});
      }
    }
    hits.sort((a,b)=>b.sim-a.sim);
    return {kind:hits.length?'partial':'none',hits};
  }
  // Each reference takes one turn as the held-out text.
  function baseline(refs,lang) {
    const docs=refs.filter(d=>d.count&&d.lang===lang);
    if(docs.length<2) return null;
    const scores=docs.map((d,i)=>style(d,docs.filter((_,j)=>j!==i)).score);
    return {avg:mean(scores),low:Math.min(...scores),high:Math.max(...scores)};
  }
  function analyze(doc,refs,index=indexRefs(refs)) {
    const traces=doc.sentences.map(s=>trace(s,index,doc.lang));
    const exact=new Set(traces.flatMap((t,i)=>t.kind==='exact'?[doc.sentences[i].id]:[]));
    const partial=traces.filter(t=>t.kind==='partial').length;
    return {traces,exact:exact.size,partial,none:traces.length-exact.size-partial,
      style:style(doc,refs),residual:style(doc,refs,exact)};
  }
  function diff(before,after) {
    const a=tokenize(before),b=tokenize(after);
    const pairs=align(a.map(x=>x.k),b.map(x=>x.k));
    return {a,b,pairs,added:b.length-pairs.length,removed:a.length-pairs.length,
      retained:a.length?100*pairs.length/a.length:null};
  }
  return {parse,tokenize,markers,profile,features,style,align,indexRefs,analyze,diff,baseline};
})();
if(typeof module!=='undefined') module.exports=Lab;
