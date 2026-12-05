import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import path from 'node:path';
import vm from 'node:vm';
import data from '../content/reports.json' with {type:'json'};
import manifest from '../content/originals.sha256.json' with {type:'json'};
import {validateData,verifyOriginals} from './validate-data.mjs';
test('catalog and original attachments have valid links and bytes',()=>{validateData(data);assert.equal(verifyOriginals('public',data),manifest.length);});
test('additional rounds accepted without fixed count or initial/retest logic',()=>{
  const next=structuredClone(data);
  const template=next.reports.find(report=>report.id==='vadechat-2026-10-06');
  next.reports.push({...template,id:'future-round',date:'2026-10-07',findings:[{id:'NEW-001',title:'Novo registro',description:'Observação',status:'Aguardando reteste',evidenceIds:[],retest:{execution:'not-performed'},comparisons:[{reportId:'vadechat-2026-10-06',findingId:'VC-UX-05',label:'Comparar'}]}]});
  assert.doesNotThrow(()=>validateData(next));
});
test('duplicate report IDs and missing comparison targets rejected',()=>{
  const duplicate=structuredClone(data);duplicate.reports.push(duplicate.reports[0]);assert.throws(()=>validateData(duplicate),/Duplicate report/);
  const missing=structuredClone(data);missing.reports[0].findings[0].comparisons[0].findingId='ABSENT';assert.throws(()=>validateData(missing),/Missing comparison/);
});
test('weekly editions reject misdated sources, inconsistent totals and invalid notes',()=>{
  const next=structuredClone(data);
  const edition=next.reports.find(report=>report.id==='resumo-benchmarks-vadechat-2026-11-19');
  const benchmark=next.reports.find(report=>report.id===edition.benchmarkSources[0].reportId);
  const originalDate=benchmark.executive.runDate;
  for(const date of ['2026-11-31','2026-11-20',undefined]){
    benchmark.executive.runDate=date;
    assert.throws(()=>validateData(next),/Invalid benchmark run date/);
  }
  benchmark.executive.runDate=originalDate;
  const originalCount=edition.count;
  edition.count='3 benchmarks · 29 embates comparáveis';
  assert.throws(()=>validateData(next),/Invalid weekly benchmark count/);
  edition.count=originalCount;
  edition.note={text:'Nota inválida'};
  assert.throws(()=>validateData(next),/Invalid weekly benchmark note/);
  edition.note='Observação pertinente à edição.';
  edition.comparisonId='benchmark-comparativo-2026-10-14';
  assert.throws(()=>validateData(next),/Conflicting weekly benchmark layout/);
  delete edition.comparisonId;
  const originalEditionDate=edition.date;
  edition.date='2026-11-31';
  assert.throws(()=>validateData(next),/Invalid date/);
  edition.date=originalEditionDate;
  assert.doesNotThrow(()=>validateData(next));
});
test('the manual legal test preserves its reviewed scores and weekly bouts stay separate',()=>{
  const next=structuredClone(data);
  const report=next.reports.find(report=>report.id==='resumo-benchmarks-vadechat-2026-11-19');
  const manual=report.manualLegalTest;
  assert.equal(report.count,'3 benchmarks · 30 embates comparáveis');
  assert.deepEqual(manual.finalScores,{agil:4.53,pleno:6.6});
  assert.deepEqual(manual.questions.map(({scores})=>[scores.agil,scores.pleno]),
    [[1,1],[8,10],[4.5,7],[4,9],[5,9.5],[7,9],[7.5,8],[2,7],[6,6],[4,6.5]]);
  assert.deepEqual(manual.incidents.map(({counts})=>[counts.agil,counts.pleno]),[[8,3],[3,4],[2,2],[0,3]]);
  assert.equal(manual.recommendations.length,7);
  for(const badScore of [11,7.04]){
    manual.questions[7].scores.pleno=badScore;
    assert.throws(()=>validateData(next),/Invalid manual legal test questions/);
  }
  manual.questions[7].scores.pleno=7;
  manual.questions.reverse();
  assert.throws(()=>validateData(next),/Invalid manual legal test questions/);
  manual.questions.reverse();
  for(const badPages of [[21,18],[18,30],[0]]){
    manual.questions[7].sourcePages=badPages;
    assert.throws(()=>validateData(next),/Invalid manual legal test questions/);
  }
  manual.questions[7].sourcePages=[18,21];
  manual.incidents[0].counts.extra=1000;
  assert.throws(()=>validateData(next),/Invalid manual legal test incidents/);
  delete manual.incidents[0].counts.extra;
  assert.doesNotThrow(()=>validateData(next));
  manual.recommendations[0].acceptance='';
  assert.throws(()=>validateData(next),/Invalid manual legal test recommendations/);
});
test('standalone HTML attachments must be generated inside reports',()=>{
  const copy=structuredClone(data);
  const file=copy.reports.find(report=>report.id==='estrutura-vadechat-2026-11-12').files[0];
  assert.doesNotThrow(()=>validateData(copy));
  file.origin='original';
  assert.throws(()=>validateData(copy),/HTML attachment must be generated/);
  file.origin='generated';file.path='/originals/report.html';
  assert.throws(()=>validateData(copy),/Generated document must stay in/);
  file.path='/reports/%2e%2e/originals/report.html';
  assert.throws(()=>validateData(copy),/Missing\/invalid attachment/);
  file.path='/reports//report.html';
  assert.throws(()=>validateData(copy),/Missing\/invalid attachment/);
});
test('standalone structure report embeds both current prototypes and the original video',()=>{
  const report=fs.readFileSync('public/reports/estrutura-vadechat-2026-11-12.html','utf8');
  const copy=report.match(/<script type="application\/octet-stream" id="prototype-data">([A-Za-z0-9+/=]+)<\/script>/)?.[1];
  const giro=report.match(/<script type="application\/octet-stream" id="giro-data">([A-Za-z0-9+/=]+)<\/script>/)?.[1];
  const video=report.match(/src="data:video\/mp4;base64,([A-Za-z0-9+/=]+)"/)?.[1];
  assert(copy && giro && video);
  assert.deepEqual(Buffer.from(copy,'base64'),fs.readFileSync('public/reports/prototipo-vadechat-estrutura-2026-11-12.html'));
  assert.deepEqual(Buffer.from(giro,'base64'),fs.readFileSync('public/reports/prototipo-giro-estrutura-2026-11-12.html'));
  assert.equal(createHash('sha256').update(Buffer.from(video,'base64')).digest('hex'),'818c7d7115918fda8b7d6798d5a3a1b0561b9928cdb514d9a21f342d7221fcf1');
});
test('standalone documents do not depend on external styles, scripts, images or media',()=>{
  for(const file of [
    'public/reports/estrutura-vadechat-2026-11-12.html',
    'public/reports/prototipo-vadechat-estrutura-2026-11-12.html',
    'public/reports/prototipo-giro-estrutura-2026-11-12.html',
  ]) {
    const html=fs.readFileSync(file,'utf8');
    let inspected=0, styles=0;
    for(const [,,attributes] of html.matchAll(/<(img|video|audio|source|iframe|script|link)\b([^>]*)>/gi)) {
      inspected++;
      for(const [,name,value] of attributes.matchAll(/\b(src|srcset|poster|href)\s*=\s*["']([^"']*)["']/gi)) {
        assert(value.startsWith('data:'),`${file} has external ${name}: ${value.slice(0,100)}`);
      }
    }
    for(const [,style] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
      styles++;
      for(const [,target] of style.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/gi)) {
        assert(target.startsWith('data:') || target.startsWith('#'),`${file} has external CSS resource: ${target}`);
      }
    }
    assert(inspected>0 && styles>0,`${file} did not expose the expected embedded resources`);
    for(const [,attributes,source] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if(!/type="application\/octet-stream"/i.test(attributes)) {
        assert(!/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\s*\(/.test(source),`${file} contains a network API`);
      }
    }
  }
});
test('embedded HTML byte equality is preserved across Git checkouts',()=>{
  const attributes=fs.readFileSync('.gitattributes','utf8').split(/\r?\n/);
  const git=spawnSync('git',['rev-parse','--is-inside-work-tree'],{encoding:'utf8'});
  for(const file of [
    'public/reports/estrutura-vadechat-2026-11-12.html',
    'public/reports/prototipo-vadechat-estrutura-2026-11-12.html',
    'public/reports/prototipo-giro-estrutura-2026-11-12.html',
  ]) {
    assert(attributes.includes(`${file} -text`),`Missing byte-preserving rule for ${file}`);
    if(git.status===0 && git.stdout.trim()==='true') {
      assert.match(execFileSync('git',['check-attr','text','--',file],{encoding:'utf8'}),/: text: unset\s*$/);
    }
  }
});
test('prototype synchronization updates both copies and preserves the report on invalid input',()=>{
  const tmpRoot=path.resolve('tmp');fs.mkdirSync(tmpRoot,{recursive:true});
  const fixture=fs.mkdtempSync(path.join(tmpRoot,'sync-prototype-'));
  const reports=path.join(fixture,'public','reports');fs.mkdirSync(reports,{recursive:true});
  const target=path.join(reports,'estrutura-vadechat-2026-11-12.html');
  const script=path.resolve('scripts/sync-estrutura-prototipo.mjs');
  try {
    fs.writeFileSync(target,'<script type="application/octet-stream" id="prototype-data">b2xk</script><script type="application/octet-stream" id="giro-data">b2xk</script>');
    if(process.platform!=='win32') fs.chmodSync(target,0o644);
    fs.writeFileSync(path.join(reports,'prototipo-vadechat-estrutura-2026-11-12.html'),'Chat atualizado');
    fs.writeFileSync(path.join(reports,'prototipo-giro-estrutura-2026-11-12.html'),'GIRO atualizado');
    const previousMask=process.platform!=='win32' ? process.umask(0o077) : null;
    try { execFileSync(process.execPath,[script],{cwd:fixture}); }
    finally { if(previousMask!==null) process.umask(previousMask); }
    const updated=fs.readFileSync(target,'utf8');
    if(process.platform!=='win32') assert.equal(fs.statSync(target).mode & 0o777,0o644);
    assert(updated.includes(Buffer.from('Chat atualizado').toString('base64')));
    assert(updated.includes(Buffer.from('GIRO atualizado').toString('base64')));
    execFileSync(process.execPath,[script],{cwd:fixture});
    assert.equal(fs.readFileSync(target,'utf8'),updated);
    fs.writeFileSync(path.join(reports,'prototipo-giro-estrutura-2026-11-12.html'),'');
    assert.throws(()=>execFileSync(process.execPath,[script],{cwd:fixture,stdio:'pipe'}));
    assert.equal(fs.readFileSync(target,'utf8'),updated);
    const invalid=updated.replace('id="giro-data"','id="outro"');
    fs.writeFileSync(target,invalid);
    assert.throws(()=>execFileSync(process.execPath,[script],{cwd:fixture,stdio:'pipe'}));
    assert.equal(fs.readFileSync(target,'utf8'),invalid);
    assert(!fs.readdirSync(reports).some(name=>name.endsWith('.tmp')));
  } finally {
    assert(path.resolve(fixture).startsWith(tmpRoot+path.sep));
    fs.rmSync(fixture,{recursive:true,force:true});
  }
});
test('Chat dialog traps keyboard focus without selecting disabled or hidden controls',()=>{
  const html=fs.readFileSync('public/reports/prototipo-vadechat-estrutura-2026-11-12.html','utf8');
  const start=html.indexOf('document.addEventListener("keydown", function(e) {');
  const end=html.indexOf('    // Botão "Ir para o fim da conversa"',start);
  assert(start>=0 && end>start,'Missing Chat keyboard controller');
  let handler,closedModal=0,closedSidebar=0;
  const doc={activeElement:null,addEventListener:(type,fn)=>{if(type==='keydown')handler=fn;}};
  function control(disabled=false,tabIndex=0,hidden=false) {
    return {disabled,tabIndex,closest:()=>hidden?{}:null,getClientRects:()=>[{}],focus(){doc.activeElement=this;}};
  }
  const disabled=control(true),first=control(),hidden=control(false,0,true),last=control();
  const controls=[disabled,first,hidden,last];
  const modal={hidden:false,querySelectorAll:()=>controls,contains:el=>controls.includes(el)};
  const sidebar={classList:{contains:()=>false}};
  vm.runInNewContext(html.slice(start,end),{
    document:doc,modal,sidebar,
    hideModal:()=>{closedModal++;modal.hidden=true;},
    closeSidebar:()=>{closedSidebar++;},
    getComputedStyle:()=>({visibility:'visible'}),
  });
  assert.equal(typeof handler,'function');
  function key(shiftKey=false) {let prevented=false;handler({key:'Tab',shiftKey,preventDefault:()=>{prevented=true;}});assert(prevented);}
  doc.activeElement={};key();assert.equal(doc.activeElement,first);
  doc.activeElement=first;key(true);assert.equal(doc.activeElement,last);
  doc.activeElement=last;key();assert.equal(doc.activeElement,first);
  handler({key:'Escape'});assert.equal(closedModal,1);assert.equal(closedSidebar,0);
  handler({key:'Escape'});assert.equal(closedSidebar,1);
});
test('duplicate findings and evidence IDs rejected',()=>{
  const duplicate=structuredClone(data);duplicate.reports[0].findings.push(duplicate.reports[0].findings[0]);assert.throws(()=>validateData(duplicate),/Duplicate finding/);
  const ev=structuredClone(data);ev.evidence.push(ev.evidence[0]);assert.throws(()=>validateData(ev),/Duplicate\/invalid evidence/);
});
test('executive reports reject wrong totals, reordered criteria and broken sources',()=>{
  const next=structuredClone(data);
  const report=next.reports.find(report=>report.executive);
  const mode=report.executive.modes[0];
  mode.wins++;
  assert.throws(()=>validateData(next),/Invalid benchmark coverage or outcomes/);
  mode.wins--;
  mode.criteria.reverse();
  assert.throws(()=>validateData(next),/Mismatched benchmark criteria/);
  mode.criteria.reverse();
  report.executive.source.conclusionsPage=report.executive.source.pages+1;
  assert.throws(()=>validateData(next),/Invalid benchmark source pages/);
  const summary=next.reports.find(report=>report.benchmarkSources);
  summary.benchmarkSources.pop();
  report.executive.source.conclusionsPage=report.executive.source.pages;
  assert.throws(()=>validateData(next),/Expected three benchmark sources/);
});
test('final benchmark scores require a valid count of corrected bouts for each mode',()=>{
  const next=structuredClone(data);
  const {executive}=next.reports.find(report=>report.executive?.scoreBasis==='final');
  const [mode]=executive.modes;
  const original=mode.correctedBouts;
  for (const invalid of [undefined, null, -1, 1.5, mode.n+1]) {
    mode.correctedBouts=invalid;
    assert.throws(()=>validateData(next),/Invalid corrected bout count/);
  }
  mode.correctedBouts=original;
  delete executive.scoreBasis;
  assert.throws(()=>validateData(next),/Invalid corrected bout count/);
  executive.scoreBasis='unknown';
  assert.throws(()=>validateData(next),/Invalid benchmark score basis/);
});

test('executive catalog accepts explicit unknown aggregates and rejects inconsistent pending work',()=>{
  const next = structuredClone(data);
  const report = next.reports.find(report => report.executive?.executionConfirmed);
  const [mode] = report.executive.modes;
  mode.vcMean = null;
  mode.criteria[0].vc = null;
  mode.ties = null;
  delete mode.losses;
  assert.doesNotThrow(() => validateData(next));

  mode.vcMean = undefined;
  assert.throws(() => validateData(next), /Invalid benchmark mean/);
  mode.vcMean = null;
  mode.pendingJudgments = -1;
  assert.throws(() => validateData(next), /Invalid benchmark judgment counts/);
  mode.pendingJudgments = 0;

  report.status = 'Rodada parcial';
  assert.throws(() => validateData(next), /Invalid execution confirmation/);
  report.status = 'Execução finalizada';
  mode.pendingReviews = 1;
  mode.reviewsCompleted -= 1;
  assert.throws(() => validateData(next), /Pending work in completed benchmark/);
});
test('benchmark operations distinguish unknown values from missing fields and zero counts',()=>{
  const next=structuredClone(data);
  const {rows}=next.reports.find(report=>report.id==='benchmark-sabia-5-2026-11-17').executive.operations;
  const [opponent,judge]=rows;
  assert.doesNotThrow(()=>validateData(next));
  delete opponent.seconds;
  assert.throws(()=>validateData(next),/Invalid benchmark operation cost or duration/);
  opponent.seconds=0;
  assert.doesNotThrow(()=>validateData(next));
  opponent.seconds=null;
  opponent.tokensOut='0';
  assert.throws(()=>validateData(next),/Invalid benchmark operation tokens/);
  opponent.tokensOut=null;
  opponent.failedOrUncertain=1;
  assert.throws(()=>validateData(next),/Invalid benchmark operation counts/);
  opponent.failedOrUncertain=0;
  judge.tokensTotal++;
  assert.throws(()=>validateData(next),/Inconsistent benchmark operation token total/);
  judge.tokensTotal--;
  rows.push({...opponent});
  assert.throws(()=>validateData(next),/Invalid or duplicate benchmark operation role/);
});
test('benchmark generation preserves a valid record for each mode',()=>{
  const next=structuredClone(data);
  const {generation}=next.reports.find(report=>report.id==='benchmark-deepseek-v4-1-flash-2026-11-18').executive.operations;
  const pleno=generation.pop();
  assert.throws(()=>validateData(next),/Invalid benchmark generation modes/);
  generation.push({...generation[0]});
  assert.throws(()=>validateData(next),/Invalid benchmark generation modes/);
  generation[1]=pleno;
  delete pleno.seconds;
  assert.throws(()=>validateData(next),/Invalid benchmark generation metrics/);
  pleno.seconds=null;
  pleno.attempts=-1;
  assert.throws(()=>validateData(next),/Invalid benchmark generation metrics/);
});
test('the companion response time test preserves its own PDF, model and comparable totals',()=>{
  const next=structuredClone(data);
  const report=next.reports.find(report=>report.id==='benchmark-chatgpt-6-2-sol-2026-12-04');
  const timing=report.responseTimeTest;
  assert.doesNotThrow(()=>validateData(next));
  const executionId=timing.executionId;
  timing.executionId=executionId.slice(0,8);
  assert.throws(()=>validateData(next),/Invalid response time execution/);
  timing.executionId=executionId;
  timing.opponent.totalMs+=1;
  assert.throws(()=>validateData(next),/Invalid response time totals/);
  timing.opponent.totalMs-=1;
  const model=timing.opponent.model;
  timing.opponent.model='openai/gpt-6.1-sol';
  assert.throws(()=>validateData(next),/Response time opponent differs/);
  timing.opponent.model=model;
  timing.source=report.executive.source.path;
  assert.throws(()=>validateData(next),/Missing response time PDF/);
});
test('original Atlas images and description-only EV-27 preserved',()=>{
  const atlas=data.evidence.filter(e=>e.reportId==='atlas');assert.equal(atlas.filter(e=>e.kind==='image').length,43);assert.equal(atlas.find(e=>e.id==='EV-27').path,null);
  assert.equal(data.reports.find(r=>r.id==='today').findings.length,4);
  assert.deepEqual(data.reports.find(r=>r.id==='today').findings.find(f=>f.id==='VC-CHAT-03').evidenceIds,['VC-EV-01']);
  const newRound=data.reports.find(r=>r.id==='vadechat-2026-10-06');assert.equal(newRound.findings.length,8);assert.equal(newRound.findings.filter(f=>f.status==='Proposta de melhoria').length,5);
});
test('performed retest can retain persistent failures and probable cause remains hypothesis',()=>{
  const retest=data.reports.find(r=>r.id==='retest').findings[0];assert.equal(retest.retest.execution,'performed');assert.equal(retest.retest.result,'Persistência');
  const ac22=data.reports.find(r=>r.id==='atlas').findings.find(f=>f.id==='AC-022');assert.match(ac22.hypothesis,/causa provável/);assert.match(ac22.originalRecord.descricao,/Causa provável/);
});
