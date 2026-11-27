import { parseQuery, answerQuery } from './engine/query';
import { demoSignals } from './data/demoSeed';
import * as fs from 'fs';
const NOW=new Date('2026-11-25T12:00:00+05:30').getTime();
const sig=demoSignals();
const qs=JSON.parse(fs.readFileSync(process.env.QS!,'utf8'));
const out=qs.map((q:any)=>{const p=parseQuery(q.q,NOW);const a=answerQuery(q.q,sig,NOW);const pool=sig.map((s,i)=>({s,i})).filter(x=>p.dayFrom==null||(x.s.timestamp>=p.dayFrom!&&x.s.timestamp<p.dayTo!)).map(x=>x.i);return {...q,rules:a.matched.map(m=>parseInt(m.id.slice(5),10)),unsup:a.unsupported,pool,kw:p.keywords,hasDate:p.dayFrom!=null}});
fs.writeFileSync(process.env.OUT!,JSON.stringify({out,recs:sig.map(s=>`${s.type}: ${s.title}. ${s.detail??''} ${s.place??''}`)}));
