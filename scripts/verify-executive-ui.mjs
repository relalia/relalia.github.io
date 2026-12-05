import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID,pbkdf2Sync} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright';
import {openTimeline} from './timeline-ui.mjs';
import {executiveOutcome} from '../lib/benchmark-outcomes.mjs';
const id=process.argv[2]||'vadechat-ux-2026-11-02',base=process.env.RELALIA_TEST_URL||'http://127.0.0.1:4185';
const data=JSON.parse(fs.readFileSync('content/reports.json','utf8')),r=data.reports.find(r=>r.id===id),ev=data.evidence.filter(e=>e.reportId===id);
assert(r?.executive,'Select an executive report');
const latest=[...data.reports].sort((a,b)=>b.date.localeCompare(a.date))[0];
const weeklies=data.reports.filter(report=>report.benchmarkSources?.some(source=>source.reportId===id));
const formatMean=(value,digits=2)=>value===null?'Não informada':value.toLocaleString('pt-BR',{minimumFractionDigits:digits,maximumFractionDigits:digits});
function expectedOutcome(mode, benchmark, labels=benchmark.opponent) {
 const outcome=executiveOutcome(mode,benchmark.executionConfirmed);
 const title={vadechat:'Vitória do VadeChat',opponent:`${labels} venceu`,tie:'Empate',none:'Sem embates comparáveis',unknown:'Placar indisponível'}[outcome.winner];
 const record=outcome.record;
 return {
  result:outcome.partial?`${title} · parcial`:title,
  record:record?`${record.wins}–${record.ties}–${record.losses}`:'Indisponível',
 };
}
const before=JSON.parse(execFileSync('git',['show','HEAD:content/reports.json'],{encoding:'utf8'}));
function weeklyBenchmarkFields(report) {
 const { manualLegalTest, summary, title, ...benchmarkFields } = report;
 return benchmarkFields;
}
for(const previous of before.reports.filter(r=>r.id!==id)){
 const current=data.reports.find(r=>r.id===previous.id);
 if(previous.benchmarkSources && current?.manualLegalTest){
  assert.deepEqual(weeklyBenchmarkFields(current),weeklyBenchmarkFields(previous));
 }else assert.deepEqual(current,previous);
}
for(const previous of before.evidence.filter(e=>e.reportId!==id))assert.deepEqual(data.evidence.find(e=>e.id===previous.id),previous);
const hash=b=>createHash('sha256').update(b).digest('hex');
for(const report of before.reports.filter(report=>report.id!==id))for(const f of report.files){assert.equal(hash(fs.readFileSync('public'+f.path)),hash(execFileSync('git',['show','HEAD:public'+f.path],{maxBuffer:40*1024*1024})));}
// Historical inputs may have left Windows Temp; use the hash-registered originals.
const sources=ev.map(e=>'public'+e.path);
for(let i=0;i<ev.length;i++){assert.equal(hash(fs.readFileSync(sources[i])),ev[i].sha256);assert.equal(hash(fs.readFileSync('public'+ev[i].path)),ev[i].sha256);}
const output='tmp/executive-ui/'+id;fs.mkdirSync(output,{recursive:true});
const server=process.env.RELALIA_TEST_URL?null:spawn(process.execPath,['scripts/serve.mjs'],{env:{...process.env,RELALIA_PORT:'4185'},windowsHide:true,stdio:['ignore','pipe','inherit']});if(server)await once(server.stdout,'data');
const browser=await chromium.launch({channel:'chrome',headless:true});
const password=randomBytes(24).toString('base64'),salt=randomBytes(16),config={algorithm:'PBKDF2',hash:'SHA-256',iterations:600000,length:256,salt:salt.toString('base64'),verifier:pbkdf2Sync(password,salt,600000,32,'sha256').toString('base64'),version:randomUUID()};
const errors=[];
try{
 const widths=r.executive.scoreBasis==='final'?[320,390,768,801,1440]:[320,390,768,1440];
 for(const width of widths){
  const mobile=width<=800;
  const ctx=await browser.newContext({viewport:{width,height:1000},hasTouch:mobile,isMobile:mobile,reducedMotion:'reduce',timezoneId:'Pacific/Kiritimati'});await ctx.route('**/access-config.json?*',route=>route.fulfill({json:config}));
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base+'/relatorios/'+id+'/');await page.getByLabel('Senha',{exact:true}).fill(password);await page.getByRole('button',{name:'Entrar',exact:true}).click();
  await page.getByRole('heading',{name:'Resultados do benchmark',exact:true}).waitFor();
  assert.equal(await page.locator('.executive-card').count(),2);
  assert.deepEqual(await page.locator('.meta .tag').allTextContents(),[r.status,r.count]);
  if(r.executive.pendingNotice)await page.getByText(r.executive.pendingNotice,{exact:true}).waitFor();
  if(r.executive.completionNote){await page.getByText(r.executive.completionNote,{exact:true}).waitFor();assert.equal(await page.locator('.meta .tag').first().innerText(),r.status);}
  for(const [i,m] of r.executive.modes.entries()){
   const card=page.locator('.executive-card').nth(i);
   const expected=expectedOutcome(m,r.executive);
   const delta=m.vcMean===null || m.opponentMean===null?null:
    (m.vcMean-m.opponentMean).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'});
   const summaryRow=page.getByRole('region',{name:'Médias e resultados exatos'}).locator('tbody tr').nth(i);
   if(m.vcMean===null)await card.getByText('Média do VadeChat não informada',{exact:true}).waitFor();
   else assert.equal(await card.locator('.executive-score>strong').innerText(),formatMean(m.vcMean));
   if(delta===null)assert.equal(await card.locator('.executive-difference').count(),0);
   else assert.equal(await card.locator('.executive-difference').innerText(),`${delta} pontos na média`);
   assert.deepEqual(await summaryRow.locator('td').allTextContents(),
    [formatMean(m.vcMean),formatMean(m.opponentMean),delta??'Indisponível',expected.record,`${m.n}/${m.coverageTotal}`,expected.result]);
   assert.equal(await card.locator('.benchmark-outcome-title strong').textContent(),expected.result);
   assert.equal(await card.locator('.benchmark-outcome-details dd').first().innerText(),expected.record);
   assert.equal(await card.locator('.benchmark-outcome-details dd').last().innerText(),`${m.n}/${m.coverageTotal}`);
  }
  const tables=page.locator('.executive-results .benchmark-table-wrap');
  for(let i=0;i<2;i++){await tables.nth(i).focus();assert(await tables.nth(i).evaluate(e=>e===document.activeElement));}
  const criteria=page.getByRole('region',{name:'Médias por critério',exact:true});
  if(r.executive.scoreBasis==='final'){
   await tables.first().getByText('Médias e resultados finais',{exact:false}).waitFor();
   assert(await criteria.evaluate(e=>e.scrollWidth<=e.clientWidth+1),`Criterion table clips at ${width}px`);
   for(const [modeIndex,mode] of r.executive.modes.entries()){
    for(const [criterionIndex,value] of mode.criteria.entries()){
     const cell=criteria.getByRole('row').nth(criterionIndex+1).getByRole('cell').nth(modeIndex);
     const baseSize=value.n===mode.n?'':`n = ${value.n}`;
     assert.equal((await cell.textContent()).trim(),`${formatMean(value.vc,1)} / ${formatMean(value.opponent,1)}${baseSize}`);
     const bars=await cell.locator('.executive-track').evaluateAll(tracks=>tracks.map(track=>({
      trackWidth:track.getBoundingClientRect().width,
      barWidth:track.firstElementChild.getBoundingClientRect().width,
     })));
     const pointsByBar=[value.vc,value.opponent].filter(points=>points!==null);
     assert.equal(bars.length,pointsByBar.length);
     for(const [i,points] of pointsByBar.entries()){
      const {trackWidth,barWidth}=bars[i];
      assert(trackWidth>0 && Math.abs(barWidth-trackWidth*points/value.max)<0.5);
     }
    }
   }
   await page.emulateMedia({media:'print'});
   assert.equal(await criteria.locator('.executive-track').first().evaluate(e=>getComputedStyle(e).printColorAdjust),'exact');
   await page.emulateMedia({media:'screen'});
  }else{
   assert.equal(await criteria.locator('.executive-criterion-bars').count(),0);
  }
  for(const detail of await page.locator('.executive-detail').all()){
   assert.equal(await detail.evaluate(e=>e.open),false);await detail.locator('summary').focus();await page.keyboard.press('Enter');assert(await detail.evaluate(e=>e.open));
   if(r.executive.scoreBasis==='final' && await detail.getByRole('region',{name:'Qualidade e revisão',exact:true}).count()){
    for(const [i,mode] of r.executive.modes.entries()){
     const corrections=`${mode.correctedBouts} ${mode.correctedBouts===1?'embate corrigido':'embates corrigidos'}`;
     await detail.getByRole('row').nth(i+1).getByText(corrections,{exact:true}).waitFor();
    }
   }
   if(await detail.getByText('Operação e consumo disponíveis',{exact:true}).count()){
    const operations=detail.getByRole('region',{name:'Consumo por papel',exact:true});
    assert.equal(await operations.getByRole('row').count(),r.executive.operations.rows.length+1);
    const format=(value,digits,suffix='')=>value===null?'Não informado':value.toLocaleString('pt-BR',{
     minimumFractionDigits:digits,maximumFractionDigits:digits,
    })+suffix;
    for(const [i,row] of r.executive.operations.rows.entries()){
     const tokens=[row.tokensIn,row.tokensOut,row.tokensTotal];
     const expectedTokens=tokens.every(value=>value===null)?'Não informado':tokens.map(value=>format(value,0)).join(' / ');
     const renderedRow=operations.getByRole('row').nth(i+1);
     assert.equal(await renderedRow.getByRole('rowheader').innerText(),row.role);
     const cells=renderedRow.getByRole('cell');
     assert.deepEqual(await cells.allTextContents(),[`${row.attempts} / ${row.failedOrUncertain}`,
      expectedTokens,format(row.providerCostUsd,6),format(row.seconds,1,' s')]);
    }
    for(const row of r.executive.operations.generation){
     await detail.getByText(`Geração Tri7 ${row.mode}: ${row.attempts} tentativas; tokens, duração e custo não informados.`,{exact:true}).waitFor();
    }
   }
   await detail.locator('summary').focus();await page.keyboard.press('Enter');assert.equal(await detail.evaluate(e=>e.open),false);
  }
  await page.getByText('Operação e consumo disponíveis',{exact:true}).waitFor();
  await page.locator('.executive-results').screenshot({path:output+'/results-'+width+'.png'});
  if(ev.length){
  await page.evaluate(()=>history.replaceState(null,'','#%E0%A4%A'));
  await page.reload();await page.getByRole('heading',{name:r.title,exact:true}).waitFor();
  const finding=page.locator('#VC-MSG-01');await finding.waitFor();await finding.locator(':scope > summary').focus();await page.keyboard.press('Enter');assert(await finding.evaluate(e=>e.open));
  assert.equal(await page.locator('video').count(),1);const video=page.locator('video');assert.notEqual(await video.getAttribute('controls'),null);await video.evaluate(v=>{v.muted=true;return v.play();});
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>0.3);
  const duration=await video.evaluate(v=>{v.pause();v.currentTime=6;return v.duration;});assert(Math.abs(duration-9.266633)<0.1);
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&!v.seeking&&Math.abs(v.currentTime-6)<0.1&&v.readyState>=2;});
  const trigger=page.getByRole('button',{name:'Ampliar VCUX1102-EV-02',exact:true});await trigger.focus();await page.keyboard.press('Enter');await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});await page.waitForFunction(()=>!document.querySelector('dialog img'));assert(await trigger.evaluate(e=>e===document.activeElement));
  for(const e of ev){const [download]=await Promise.all([page.waitForEvent('download'),page.locator('a.evidence-download[href="'+e.path+'"]').click()]);assert.equal(hash(fs.readFileSync(await download.path())),e.sha256);}
  await finding.screenshot({path:output+'/ux-'+width+'.png'});
  }else{assert.equal(await page.locator('.finding').count(),0);assert.equal(await page.getByRole('heading',{name:'UX do VadeChat',exact:true}).count(),0);}
  const [pdf]=await Promise.all([page.waitForEvent('download'),page.locator('.downloads a[download][href="/reports/'+id+'.pdf"]').click()]);assert.equal(hash(fs.readFileSync(await pdf.path())),hash(fs.readFileSync('public/reports/'+id+'.pdf')));
  const [source]=await Promise.all([page.waitForEvent('download'),page.locator('.downloads a[download][href="'+r.executive.source.path+'"]').click()]);assert.equal(hash(fs.readFileSync(await source.path())),r.executive.source.sha256);
  if(r.responseTimeTest){
   const timing=r.responseTimeTest;
   const benchmarkTab=page.getByRole('tab',{name:'Benchmark',exact:true});
   const timingTab=page.getByRole('tab',{name:'Tempo de resposta',exact:true});
   const benchmarkPanel=page.locator('#benchmark');
   const timingPanel=page.locator('#tempo-de-resposta');
   assert.equal(await benchmarkTab.getAttribute('aria-selected'),'true');
   assert(await timingPanel.isHidden());
   await benchmarkTab.focus();
   await page.keyboard.press('ArrowRight');
   assert.equal(await timingTab.getAttribute('aria-selected'),'true');
   assert(await benchmarkPanel.isHidden());
   const formatTime=ms=>`${(ms/1000).toLocaleString('pt-BR',{minimumFractionDigits:3,maximumFractionDigits:3})} s`;
   const averages=timingPanel.getByRole('region',{name:'Tempo médio até a resposta completa'});
   for(const participant of [timing.vadechat,timing.pleno,timing.opponent]){
    await averages.getByText(formatTime(participant.meanMs),{exact:true}).waitFor();
    await averages.getByText(`${formatTime(participant.totalMs)} no total`,{exact:true}).waitFor();
   }
   const questionRows=timingPanel.getByRole('listitem');
   assert.equal(await questionRows.count(),timing.questions.length);
   for(const [index,question] of timing.questions.entries()){
    const row=questionRows.nth(index);
    const times=[question.vadechatMs,question.plenoMs,question.opponentMs];
    assert.deepEqual(await row.locator('strong').allTextContents(),times.map(formatTime));
    const bars=await row.locator('[aria-hidden="true"] > span').evaluateAll(elements=>elements.map(element=>({
     width:element.getBoundingClientRect().width, track:element.parentElement.clientWidth,
    })));
    assert.equal(bars.length,times.length);
    for(const [series,bar] of bars.entries()){
     assert(bar.track>0 && Math.abs(bar.width-bar.track*times[series]/(timing.scaleSeconds*1000))<1, `Inaccurate response time bar at ${width}px`);
    }
   }
   const latencySource=r.files.find(file=>file.path===timing.source);
   const [timingDownload]=await Promise.all([page.waitForEvent('download'),timingPanel.locator(`a[download][href="${latencySource.path}"]`).click()]);
   assert.equal(hash(fs.readFileSync(await timingDownload.path())),latencySource.sha256);
   if(width===320 || width===1440) await timingPanel.screenshot({path:`${output}/response-time-${width}.png`});
   await page.emulateMedia({media:'print'});
   assert(await benchmarkPanel.isVisible() && await timingPanel.isVisible());
   assert(await timingPanel.getByText('Como foi medido',{exact:true}).filter({visible:true}).isVisible());
   assert.equal(await timingPanel.evaluate(panel=>getComputedStyle(panel).breakBefore),'page');
   const criteriaHeading=benchmarkPanel.getByRole('heading',{name:'Onde os pontos foram obtidos',exact:true});
   assert.equal(await criteriaHeading.evaluate(heading=>getComputedStyle(heading).breakAfter),'avoid');
   assert(await benchmarkPanel.locator('.benchmark-table-wrap').evaluateAll(tables=>
    tables.every(table=>getComputedStyle(table).breakInside==='avoid')));
   await page.emulateMedia({media:'screen'});
   await page.goto(`${base}/relatorios/${id}/#latency-questions`);
   await page.reload();
   await timingPanel.waitFor({state:'visible'});
   await page.waitForFunction(()=>document.activeElement?.id==='latency-questions');
   if(mobile){
    assert(await page.locator('#latency-questions').evaluate(element=>
     element.getBoundingClientRect().top>=document.querySelector('.report-header').getBoundingClientRect().bottom));
   }
   await benchmarkTab.click();
   await benchmarkPanel.waitFor({state:'visible'});
   await page.goBack();
   await timingPanel.waitFor({state:'visible'});
   await page.goForward();
   await benchmarkPanel.waitFor({state:'visible'});
  }
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  await page.reload();await page.getByRole('heading',{name:r.title,exact:true}).waitFor();
  await page.goto(base+'/');await page.getByRole('heading',{name:latest.title,exact:true}).waitFor();
  const drawer=page.getByRole('dialog',{name:'Linha do tempo',exact:true});
  const menu=page.getByRole('button',{name:'Abrir linha do tempo',exact:true});
  if(mobile){
   assert(!(await drawer.isVisible()));
   await page.evaluate(()=>window.scrollTo(0,250));
   assert((await menu.boundingBox()).y>=0 && (await menu.boundingBox()).y<64);
   const beforeOpenY=await page.evaluate(()=>window.scrollY);
   await openTimeline(page,width);
   assert(await drawer.isVisible());
   assert.equal(await menu.getAttribute('aria-expanded'),'true');
   const filter=drawer.getByRole('combobox',{name:'Módulo'});
   await filter.click();await drawer.getByRole('option',{name:'Alia',exact:true}).click();
   assert((await filter.innerText()).includes('Alia'));
   await filter.click();await drawer.getByRole('option',{name:'Todos os módulos',exact:true}).click();
   await page.keyboard.press('Escape');await drawer.waitFor({state:'hidden'});
   assert(await menu.evaluate(el=>el===document.activeElement));
   assert.equal(await page.evaluate(()=>window.scrollY),beforeOpenY);
   await openTimeline(page,width);
   const panel=page.locator('.timeline-drawer-panel');
   const box=await panel.boundingBox();
   await page.mouse.click(Math.round((width+box.width)/2),150);
   await drawer.waitFor({state:'hidden'});
   const nav=await openTimeline(page,width);
   const cdp=await ctx.newCDPSession(page);
   const navBox=await nav.boundingBox();
   const x=Math.round(navBox.x+navBox.width*0.72), y=Math.round(navBox.y+navBox.height*0.55);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(let distance=20;distance<=120;distance+=20)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-distance}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await page.waitForFunction(()=>document.querySelector('.timeline').scrollTop>0);
   assert(await drawer.isVisible());
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   for(let distance=20;distance<=120;distance+=20)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-distance,y}]});
   assert((await panel.boundingBox()).x < -50);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await drawer.waitFor({state:'hidden'});
   assert.equal(await page.evaluate(()=>window.scrollY),beforeOpenY);
  }else assert(!(await menu.isVisible()));
  const timeline=await openTimeline(page,width);
  assert.equal(await timeline.locator('a[aria-current="page"]').getAttribute('href'),'/relatorios/'+latest.id+'/');
  assert((await timeline.locator('a[aria-current="page"] time').innerText()).startsWith(new Date(`${latest.date}T12:00:00Z`).toLocaleDateString('pt-BR',{day:'2-digit',month:'long',year:'numeric',timeZone:'UTC'})));
  if(!mobile)await timeline.evaluate(nav=>nav.scrollIntoView({block:'center',behavior:'instant'}));
  await timeline.evaluate(nav=>{nav.scrollTop=0;});
  await timeline.focus();
  const reportY=await page.evaluate(()=>window.scrollY);
  const panelHeading=page.getByRole('heading',{name:'Linha do tempo',exact:true});
  const headingY=await panelHeading.evaluate(heading=>heading.getBoundingClientRect().top);
  await page.keyboard.press('PageDown');
  await page.waitForFunction(()=>document.querySelector('.timeline').scrollTop>0);
  assert.equal(await page.evaluate(()=>window.scrollY),reportY);
  assert.equal(await panelHeading.evaluate(heading=>heading.getBoundingClientRect().top),headingY);
  await timeline.hover();
  const timelineY=await timeline.evaluate(nav=>nav.scrollTop);
  await page.mouse.wheel(0,120);
  await page.waitForFunction(previous=>document.querySelector('.timeline').scrollTop>previous,timelineY);
  assert.equal(await page.evaluate(()=>window.scrollY),reportY);
  await page.locator(mobile?'.timeline-drawer-panel':'.timeline-pane').screenshot({path:output+'/timeline-'+width+'.png'});
  await page.locator('.timeline a[href="/relatorios/'+id+'/"]').click();await page.getByRole('heading',{name:r.title,exact:true}).waitFor();
  if(mobile)await drawer.waitFor({state:'hidden'});
  for(const weekly of weeklies){
   await page.goto(base+'/relatorios/'+weekly.id+'/');
   const region=page.getByRole('region',{name:'Valores exatos das três rodadas'});
   await region.getByRole('columnheader',{name:'Resultado por vitórias'}).waitFor();
   const sourceLabel=weekly.benchmarkSources.find(source=>source.reportId===id).label;
   for(const mode of r.executive.modes){
    const expected=expectedOutcome(mode,r.executive);
    const row=region.getByRole('row').filter({hasText:sourceLabel}).filter({hasText:mode.label});
    assert.deepEqual(await row.getByRole('cell').allTextContents(),
     [expected.result,expected.record,`${formatMean(mode.vcMean)} × ${formatMean(mode.opponentMean)}`,`${mode.n}/${mode.coverageTotal}`]);
   }
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  }
  await ctx.close();console.log(width+'px: results, keyboard tables/details, PDF downloads, direct route/reload, timeline, homepage and overflow verified'+(ev.length?'; video playback/seek and image zoom verified.':'.'));
 }
 assert.deepEqual(errors,[]);
 if(ev.length){
  const videoPath=base+ev[0].path, video=fs.readFileSync(sources[0]);
  const response=await fetch(videoPath,{headers:{Range:'bytes=0-1023'}});
  assert.equal(response.status,206);assert.equal(response.headers.get('content-range'),`bytes 0-1023/${video.length}`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),video.subarray(0,1024));
  if(server){
   const end=video.length-1, start=end-3;
   const tail=await fetch(videoPath,{headers:{Range:`bytes=${start}-${end+10}`}});
   assert.equal(tail.status,206);assert.equal(tail.headers.get('content-range'),`bytes ${start}-${end}/${video.length}`);
   assert.deepEqual(Buffer.from(await tail.arrayBuffer()),video.subarray(start));
   assert.equal((await fetch(videoPath,{headers:{Range:'bytes=-'}})).status,416);
  }
 }
 const original=await fetch(base+r.executive.source.path);assert.equal(original.status,200);assert.equal(hash(Buffer.from(await original.arrayBuffer())),r.executive.source.sha256);
 console.log('Original PDF SHA-256 verified; earlier catalog records and attachments unchanged.');
}finally{await browser.close();server?.kill();}
