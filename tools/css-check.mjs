import fs from 'node:fs';
import { JSDOM } from 'jsdom';

const P='/root/workspace/tarek work space/turboo-ai/public';
const dom=new JSDOM(fs.readFileSync(P+'/index.html','utf8'),{url:'http://localhost/app/'});
const {window}=dom, doc=window.document;
const css=fs.readFileSync(P+'/style.css','utf8').replace(/\/\*[\s\S]*?\*\//g,'');

// ---------- parse stylesheet (incl. @media) ----------
const rules=[];
(function parse(text, media){
  let i=0;
  while(i<text.length){
    const open=text.indexOf('{',i);
    if(open===-1) break;
    const prelude=text.slice(i,open).trim();
    let depth=1,j=open+1;
    while(j<text.length&&depth>0){ if(text[j]==='{')depth++; else if(text[j]==='}')depth--; j++; }
    const body=text.slice(open+1,j-1);
    if(/^@media/.test(prelude)) parse(body,prelude);
    else if(/^@keyframes|^@font-face|^@supports/.test(prelude)) { /* skip */ }
    else if(!prelude.startsWith('@')) {
      const decls={};
      body.split(';').forEach(d=>{const k=d.indexOf(':');if(k>0)decls[d.slice(0,k).trim()]=d.slice(k+1).trim();});
      rules.push({selectors:prelude.split(',').map(s=>s.trim()),decls,media});
    }
    i=j;
  }
})(css,null);

function specificity(sel){
  const ids=(sel.match(/#[\w-]+/g)||[]).length;
  const cls=(sel.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g)||[]).length;
  const els=(sel.replace(/[#.\[]/g,' ').match(/\b[a-zA-Z][\w-]*\b/g)||[]).filter(x=>!/^(not|is|where)$/.test(x)).length;
  return ids*1e6+cls*1e3+els;
}
function resolve(el,prop,width=1024){
  let best=null,bestSpec=-1,bestSel='';
  for(const r of rules){
    if(r.media){
      const m=/max-width:\s*(\d+)px/.exec(r.media);
      if(m&&width>+m[1]) continue;
      const mn=/min-width:\s*(\d+)px/.exec(r.media);
      if(mn&&width<+mn[1]) continue;
    }
    if(!(prop in r.decls)) continue;
    for(const sel of r.selectors){
      let ok=false; try{ ok=el.matches(sel); }catch{ ok=false; }
      if(!ok) continue;
      const sp=specificity(sel);
      if(sp>bestSpec){bestSpec=sp;best=r.decls[prop];bestSel=sel;}
      else if(sp===bestSpec){best=r.decls[prop];bestSel=sel;}
    }
  }
  return {value:best,from:bestSel};
}

let pass=0,fail=0;
const ok=(n,c,x='')=>{ c?(pass++,console.log('  ✅ '+n)):(fail++,console.log('  ❌ '+n+(x?'  → '+x:''))); };

console.log('=== menu typography + spacing (computed from the cascade) ===');
const sel=doc.getElementById('providerSelect');
const lbl=doc.querySelector('.quick-menu .select-label');
const fields=doc.querySelector('.quick-menu .qm-fields');
const wrap=doc.querySelector('.quick-menu .select-wrap');

const fs_=resolve(sel,'font-size');
ok('select text size is the original 12.5px', fs_.value==='12.5px', String(fs_.value)+' via '+fs_.from);
const lf=resolve(lbl,'font-size');
ok('label text size is the original 10px', lf.value==='10px', String(lf.value)+' via '+lf.from);
const ls=resolve(lbl,'letter-spacing');
ok('label letter-spacing restored to 0.5px', ls.value==='0.5px', String(ls.value));
const h=resolve(sel,'min-height');
ok('select height stays compact (34px)', h.value==='34px', String(h.value));
const gap=resolve(fields,'gap');
ok('fields gap is 0 (stacked directly)', gap.value==='0', String(gap.value)+' via '+gap.from);
const wgap=resolve(wrap,'gap');
ok('label→select gap is 0', wgap.value==='0', String(wgap.value));

console.log('=== phone width (390px) — where the real bug lived ===');
const flex=resolve(wrap,'flex','390');
ok('menu field does NOT stretch (flex 0 0 auto)', /^0 0 auto$/.test(String(flex.value)),
   String(flex.value)+' via '+flex.from);
const mh=resolve(sel,'min-height','390');
ok('select height is 34px on a phone too', mh.value==='34px', String(mh.value)+' via '+mh.from);
const mf=resolve(sel,'font-size','390');
ok('select text is 12.5px on a phone too', mf.value==='12.5px', String(mf.value));
const ml=resolve(lbl,'font-size','390');
ok('label text is 10px on a phone too', ml.value==='10px', String(ml.value));

console.log('\n'+(fail===0?'🎉 CSS CASCADE OK':'⚠️  FAILURES')+` — ${pass} passed, ${fail} failed`);
process.exit(fail?1:0);
