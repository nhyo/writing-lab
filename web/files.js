'use strict';
const Files=(()=>{
  function save(name,text,type) {
    const url=URL.createObjectURL(new Blob([text],{type}));
    const a=document.createElement('a');
    a.href=url; a.download=name; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  function csv(name,rows) {
    const quote=v=>{
      let s=String(v??'');
      if(typeof v==='string'&&/^\s*[=+\-@＝＋－＠\t\r\n]/u.test(s)) s="'"+s;
      return '"'+s.replaceAll('"','""')+'"';
    };
    save(name,'\uFEFF'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8');
  }
  const string=x=>typeof x==='string'?x:'';
  function readProject(raw) {
    let {version,data}=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(version===1&&typeof data?.textA==='string') {
      const d=data;
      data={title:d.meta||'旧版实验',refs:[{name:'原始范文',text:string(d.example)}],
        drafts:['原始 AI 稿','普通润色','按范文与规则重写'].map((name,i)=>{
          const k='ABC'[i];
          return {name,role:'AI',text:string(d['text'+k]),verdict:d['verdict'+k],review:d['check'+k]};
        }),notes:[d.facts,d.skill,d.notes].filter(Boolean).join('\n\n')};
    } else if(version!==2) throw Error('不支持的实验版本');
    const docs=xs=>{
      if(!Array.isArray(xs)||!xs.length||xs.some(d=>typeof d?.text!=='string')) throw Error('缺少范文或稿件');
      return xs.map(d=>({name:string(d.name),text:d.text,role:string(d.role),
        verdict:string(d.verdict),review:string(d.review)}));
    };
    return {title:string(data.title),notes:string(data.notes),refs:docs(data.refs),drafts:docs(data.drafts),
      current:Number.isInteger(data.current)?data.current:null,base:Number.isInteger(data.base)?data.base:null};
  }
  // Read only word/document.xml from a standard DOCX ZIP. Never follow relationships.
  async function wordText(buf) {
    const view=new DataView(buf),u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
    const dec=new TextDecoder();
    let end=buf.byteLength-22;
    while(end>=0&&end>buf.byteLength-65558&&u32(end)!==0x06054b50) end--;
    if(end<0||u32(end)!==0x06054b50) throw Error('无法读取 DOCX 目录');
    let pos=u32(end+16);
    for(let i=0;i<u16(end+10);i++) {
      if(u32(pos)!==0x02014b50) break;
      const n=u16(pos+28);
      if(dec.decode(new Uint8Array(buf,pos+46,n))==='word/document.xml') {
        const loc=u32(pos+42),start=loc+30+u16(loc+26)+u16(loc+28);
        const size=u32(pos+20),method=u16(pos+10);
        if(u32(loc)!==0x04034b50||(u16(pos+8)&1)||![0,8].includes(method)) throw Error('不支持加密或特殊压缩的文档');
        if(u32(pos+24)>12000000||start+size>buf.byteLength) throw Error('文档内容太大或已损坏');
        let stream=new Blob([buf.slice(start,start+size)]).stream();
        if(method===8) stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
        const reader=stream.getReader(),chunks=[];
        let bytes=0;
        for(;;) {
          const {value,done}=await reader.read();
          if(done) break;
          bytes+=value.length;
          if(bytes>12000000) {await reader.cancel();throw Error('文档解压后过大')}
          chunks.push(value);
        }
        const xml=await new Blob(chunks).text();
        if(/<!DOCTYPE/i.test(xml)) throw Error('不支持该 XML 格式');
        const doc=new DOMParser().parseFromString(xml,'application/xml');
        if(doc.querySelector('parsererror')) throw Error('Word 正文解析失败');
        const ns=doc.documentElement.namespaceURI;
        return [...doc.getElementsByTagNameNS(ns,'p')].map(p=>
          [...p.getElementsByTagNameNS(ns,'*')].filter(e=>e.closest('p')===p&&['t','br','tab'].includes(e.localName))
            .map(e=>e.localName==='t'?e.textContent:' ').join('')).filter(Boolean).join('\n\n');
      }
      pos+=46+n+u16(pos+30)+u16(pos+32);
    }
    throw Error('找不到 Word 正文');
  }
  async function text(file) {
    if(file.size>20000000) throw Error('请使用 20 MB 以内的文件');
    const content=/\.docx$/i.test(file.name)?await wordText(await file.arrayBuffer()):
      /\.(?:txt|md)$/i.test(file.name)?await file.text():'';
    if(!content.trim()) throw Error('正文为空，请粘贴文本或选择 TXT、MD、DOCX');
    return content;
  }
  return {save,csv,readProject,text};
})();
