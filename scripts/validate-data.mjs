import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import manifest from '../content/originals.sha256.json' with {type:'json'};

const assert = (condition,message) => {if (!condition) throw Error(message);};
const text = value => typeof value === 'string' && value.trim().length > 0;
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value;
};
const assetPath = value => text(value) && value.startsWith('/') && !value.includes('..') &&
  !value.includes('//') && !value.split('/').includes('.') && !/[?#\\%\x00-\x1f\x7f]/.test(value);
const natural = value => Number.isSafeInteger(value) && value >= 0;
const score = (value, max) => Number.isFinite(value) && value >= 0 && value <= max;
const reportedScore = (value, max) => value === null || score(value, max);

function validateExecutive(report) {
  const {scaleMax, questions, modes, source, scoreBasis, operations, runDate} = report.executive;
  assert(validDate(runDate) && runDate<=report.date,`Invalid benchmark run date ${report.id}`);
  assert(scaleMax===10 && natural(questions) && questions>0,`Invalid benchmark scale or question count ${report.id}`);
  assert(scoreBasis===undefined || scoreBasis==='final',`Invalid benchmark score basis ${report.id}`);
  assert(report.executive.executionConfirmed===undefined ||
    (report.executive.executionConfirmed===true && report.status==='Execução finalizada' &&
      text(report.executive.completionNote) && text(report.executive.sourceStatusNote) && !report.executive.pendingNotice),
    `Invalid execution confirmation ${report.id}`);
  assert(Array.isArray(modes) && modes.length===2 && ['agil','pleno'].every(key=>modes.some(mode=>mode.key===key)),`Invalid benchmark modes ${report.id}`);
  assert(source && report.files.some(file=>file.origin==='original' && file.kind==='pdf' && file.path===source.path && file.sha256===source.sha256),`Invalid benchmark PDF source ${report.id}`);
  assert(natural(source.pages) && [source.qualityPage ?? 2,source.conclusionsPage ?? 3].every(page=>natural(page) && page>=1 && page<=source.pages),`Invalid benchmark source pages ${report.id}`);

  for(const mode of modes) {
    const label=`${report.id}/${mode.key}`;
    const counts = [mode.wins, mode.ties, mode.losses].filter(value => value != null);
    assert([mode.n, mode.coverageTotal, ...counts].every(natural) &&
      mode.n<=mode.coverageTotal && mode.coverageTotal<=questions,`Invalid benchmark coverage or outcomes ${label}`);
    const knownOutcomes = counts.reduce((sum, count) => sum + count, 0);
    assert(counts.length===3 ? knownOutcomes===mode.n : knownOutcomes<=mode.n,`Invalid benchmark coverage or outcomes ${label}`);
    assert(reportedScore(mode.vcMean,scaleMax) && reportedScore(mode.opponentMean,scaleMax),`Invalid benchmark mean ${label}`);
    assert([mode.pendingJudgments,mode.inconclusive,mode.outdated].every(natural) &&
      mode.pendingJudgments+mode.inconclusive<=mode.coverageTotal-mode.n && mode.outdated<=mode.inconclusive,
      `Invalid benchmark judgment counts ${label}`);
    assert(scoreBasis==='final' ? natural(mode.correctedBouts) && mode.correctedBouts<=mode.n : mode.correctedBouts===undefined,
      `Invalid corrected bout count ${label}`);
    assert([mode.reviewsCompleted,mode.reviewsTotal,mode.pendingReviews,mode.contests,mode.pendingDecisions].every(natural) &&
      mode.reviewsCompleted+mode.pendingReviews===mode.reviewsTotal && mode.contests<=mode.reviewsCompleted && mode.pendingDecisions<=mode.contests,`Invalid benchmark review counts ${label}`);
    if (report.status==='Rodada final' || report.executive.executionConfirmed) {
      assert(mode.pendingJudgments===0 && mode.pendingReviews===0 &&
        (mode.pendingDecisions===0 || report.executive.executionConfirmed),`Pending work in completed benchmark ${label}`);
    }
    assert(Array.isArray(mode.criteria) && mode.criteria.length>0 && mode.criteria.every(criterion=>
      text(criterion.code) && text(criterion.label) && natural(criterion.max) && criterion.max>0 && natural(criterion.n) && (criterion.n>0 || mode.n===0) && criterion.n<=mode.n &&
      reportedScore(criterion.vc,criterion.max) && reportedScore(criterion.opponent,criterion.max)),`Invalid benchmark criteria ${label}`);
    assert(new Set(mode.criteria.map(criterion=>criterion.code)).size===mode.criteria.length &&
      mode.criteria.reduce((total,criterion)=>total+criterion.max,0)===scaleMax,`Invalid benchmark criterion scale ${label}`);
  }
  const criteriaSignature=mode=>mode.criteria.map(({code,label,max})=>JSON.stringify([code,label,max])).join('|');
  assert(criteriaSignature(modes[0])===criteriaSignature(modes[1]),`Mismatched benchmark criteria ${report.id}`);

  assert(Array.isArray(operations?.rows) && operations.rows.length>0,`Missing benchmark operations ${report.id}`);
  const roles = new Set();
  for (const row of operations.rows) {
    assert(row && text(row.role) && !roles.has(row.role),`Invalid or duplicate benchmark operation role ${report.id}`);
    roles.add(row.role);
    const {attempts, failedOrUncertain, tokensIn, tokensOut, tokensTotal, providerCostUsd, seconds} = row;
    const label = `${report.id}/${row.role}`;
    assert(natural(attempts) && natural(failedOrUncertain) && failedOrUncertain<=attempts,`Invalid benchmark operation counts ${label}`);
    const tokens = [tokensIn,tokensOut,tokensTotal];
    assert(tokens.every(value=>value===null || natural(value)),`Invalid benchmark operation tokens ${label}`);
    if (tokens.every(value=>value!==null)) {
      assert(tokensIn+tokensOut===tokensTotal,`Inconsistent benchmark operation token total ${label}`);
    }
    assert([providerCostUsd,seconds].every(value=>value===null || (Number.isFinite(value) && value>=0)),
      `Invalid benchmark operation cost or duration ${label}`);
  }
  assert(Array.isArray(operations.generation) && operations.generation.length===modes.length &&
    modes.every(mode=>operations.generation.some(row=>row?.mode===mode.label)),`Invalid benchmark generation modes ${report.id}`);
  for (const row of operations.generation) {
    assert(natural(row.attempts) && [row.tokensIn,row.tokensOut,row.costUsd,row.seconds].every(value=>value===null),
      `Invalid benchmark generation metrics ${report.id}/${row.mode}`);
  }
}

function validateLatency(report) {
  const { vadechat, opponent, scaleSeconds, questions } = report.latency;
  assert(!['executive', 'benchmarkSources', 'overviewId', 'comparisonId', 'benchmarkId'].some(key => report[key]), `Conflicting latency layout ${report.id}`);
  assert([vadechat, opponent].every(participant => participant && text(participant.label) &&
    natural(participant.meanMs) && natural(participant.totalMs)), `Invalid latency participants ${report.id}`);
  assert(text(opponent.model) && natural(scaleSeconds) && scaleSeconds > 0 && scaleSeconds % 4 === 0, `Invalid latency model or scale ${report.id}`);
  assert(Array.isArray(questions) && questions.length > 0 && questions.every(question =>
    text(question.label) && [question.vadechatMs, question.opponentMs].every(ms => natural(ms) && ms <= scaleSeconds * 1000)), `Invalid latency questions ${report.id}`);
  assert(new Set(questions.map(question => question.label)).size === questions.length, `Duplicate latency questions ${report.id}`);
  assert(report.files.some(file => file.kind === 'pdf' && file.origin === 'original'), `Missing latency source ${report.id}`);
}

function validateResponseTimeTest(report) {
  const test = report.responseTimeTest;
  assert(test && report.executive && report.module === 'VadeChat' &&
    !['latency', 'benchmarkSources', 'overviewId', 'comparisonId', 'benchmarkId'].some(key => report[key]),
    `Response time test needs a VadeChat executive benchmark ${report.id}`);
  assert(text(test.source) && test.source.startsWith('/originals/') && test.source !== report.executive.source.path && report.files.some(file =>
    file.path === test.source && file.kind === 'pdf' && file.origin === 'original'), `Missing response time PDF ${report.id}`);
  assert(typeof test.executionId === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(test.executionId) &&
    natural(test.scaleSeconds) && test.scaleSeconds > 0 && test.scaleSeconds % 4 === 0,
    `Invalid response time execution or scale ${report.id}`);
  const series = [['vadechat', 'vadechatMs'], ['pleno', 'plenoMs'], ['opponent', 'opponentMs']];
  const {questions} = test;
  assert(Array.isArray(questions) && questions.length > 0 && questions.every(question =>
    text(question?.id) && text(question.label) && series.every(([,time]) => natural(question[time]) && question[time] <= test.scaleSeconds * 1000)),
    `Invalid response time questions ${report.id}`);
  assert(new Set(questions.map(question => question.id)).size === questions.length, `Duplicate response time question ${report.id}`);
  for (const [key, time] of series) {
    const participant = test[key];
    const total = questions.reduce((sum, question) => sum + question[time], 0);
    // The PDF displays individual times, totals and means rounded to milliseconds.
    assert(participant && text(participant.label) && natural(participant.totalMs) && natural(participant.meanMs) &&
      Math.abs(participant.totalMs - total) <= Math.floor(questions.length / 2) &&
      2 * Math.abs(participant.meanMs * questions.length - participant.totalMs) <= questions.length + 1,
      `Invalid response time totals for ${key} in ${report.id}`);
  }
  const opponent = report.executive.roles.find(role => role.role === 'Adversário');
  assert(text(test.opponent.model) && test.opponent.model === opponent?.model && test.opponent.label === report.executive.opponent,
    `Response time opponent differs from the benchmark ${report.id}`);
}

function validateManualLegalTest(report) {
  const test = report.manualLegalTest;
  assert(test && report.benchmarkSources && report.module === 'VadeChat', `Manual legal test needs a VadeChat weekly report ${report.id}`);
  const hasModes = (values, valid) => values && typeof values === 'object' && !Array.isArray(values) &&
    Object.keys(values).length === 2 && ['agil', 'pleno'].every(mode => Object.hasOwn(values, mode) && valid(values[mode]));
  const hasUniqueEntries = (entries, key) => Array.isArray(entries) && entries.length > 0 &&
    entries.every(entry => text(entry?.[key])) && new Set(entries.map(entry => entry[key])).size === entries.length;
  const validScore = (value, precision) => score(value, 10) && Number(value.toFixed(precision)) === value;
  const validPages = pages => Array.isArray(pages) && [1, 2].includes(pages.length) &&
    pages.every(page => natural(page) && page >= 1 && page <= test.sourcePageCount) && (pages.length === 1 || pages[0] < pages[1]);
  assert([test.source, test.methodology, test.scoringNote, test.evidenceNote, test.retest].every(text) &&
    natural(test.sourcePageCount) && test.sourcePageCount > 0 && hasModes(test.finalScores, value => validScore(value, 2)),
    `Invalid manual legal test summary ${report.id}`);
  assert(hasUniqueEntries(test.incidents, 'label') && test.incidents.every(incident => hasModes(incident.counts, natural)),
    `Invalid manual legal test incidents ${report.id}`);
  assert(hasUniqueEntries(test.questions, 'title') && test.questions.every((question, index) => question.number === index + 1 &&
    hasModes(question.scores, value => validScore(value, 1)) && hasModes(question.findings, text) && text(question.expected) && validPages(question.sourcePages)),
    `Invalid manual legal test questions ${report.id}`);
  assert(hasUniqueEntries(test.recommendations, 'title') && test.recommendations.every(item => text(item.change) && text(item.acceptance)),
    `Invalid manual legal test recommendations ${report.id}`);
}

export function validateData(data,assetExists=()=>true) {
  assert(Array.isArray(data.reports) && data.reports.length>0,'Catalog needs reports');
  assert(Array.isArray(data.evidence),'Catalog needs evidence');
  const reports = new Map();
  for(const report of data.reports) {
    assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(report.id),'Invalid report ID');
    assert(!reports.has(report.id),`Duplicate report ${report.id}`);
    reports.set(report.id,report);
    for(const key of ['title','summary','status','count']) assert(text(report[key]),`Missing ${report.id}.${key}`);
    assert(validDate(report.date),`Invalid date ${report.id}`);
    assert(['Atlas','VadeChat','Base de Conhecimento','Alia'].includes(report.module),`Invalid module ${report.id}`);
    assert(Array.isArray(report.highlights) && report.highlights.every(text),`Invalid highlights ${report.id}`);
    assert(Array.isArray(report.findings) && Array.isArray(report.files) && (report.benchmarkSources || report.files.some(f=>['pdf','html'].includes(f.kind))),`Missing findings/document ${report.id}`);
    const ids=new Set();
    for(const finding of report.findings) {
      assert(/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(finding.id),`Invalid finding ID ${finding.id}`);
      assert(!ids.has(finding.id),`Duplicate finding ${report.id}/${finding.id}`); ids.add(finding.id);
      for(const key of ['title','description','status']) assert(text(finding[key]),`Missing ${report.id}/${finding.id}.${key}`);
      assert(Array.isArray(finding.evidenceIds),`Invalid evidence links ${finding.id}`);
      assert(['not-performed','performed','not-applicable'].includes(finding.retest?.execution),`Invalid retest ${finding.id}`);
      if(finding.retest.execution==='performed') assert(text(finding.retest.result),`Retest needs result ${finding.id}`);
    }
    const filePaths=new Set();
    for(const file of report.files) {
      assert(text(file.label) && ['pdf','xlsx','html'].includes(file.kind) && ['original','generated'].includes(file.origin),`Invalid attachment ${report.id}`);
      assert(assetPath(file.path) && assetExists(file.path),`Missing/invalid attachment ${file.path}`);
      assert(!filePaths.has(file.path),`Duplicate attachment ${file.path}`); filePaths.add(file.path);
      assert(file.path.endsWith(`.${file.kind}`),`Attachment type mismatch ${file.path}`);
      if(file.origin==='generated') assert(file.path.startsWith('/reports/') && ['pdf','html'].includes(file.kind),`Generated document must stay in /reports/: ${file.path}`);
      if(file.kind==='html') assert(file.origin==='generated',`HTML attachment must be generated: ${file.path}`);
      if(file.origin==='original') assert(/^[a-f0-9]{64}$/.test(file.sha256) && text(file.originalName),`Original needs SHA-256 and name ${file.path}`);
    }
    if(report.executive) validateExecutive(report);
    if(report.latency) validateLatency(report);
    if(report.responseTimeTest !== undefined) validateResponseTimeTest(report);
    if(report.manualLegalTest !== undefined) validateManualLegalTest(report);
  }
  for(const report of data.reports.filter(report=>report.benchmarkSources)) {
    const sources=report.benchmarkSources;
    assert(!['executive', 'latency', 'overviewId', 'comparisonId', 'benchmarkId'].some(key=>report[key]), `Conflicting weekly benchmark layout ${report.id}`);
    assert(report.note == null || text(report.note), `Invalid weekly benchmark note ${report.id}`);
    assert(Array.isArray(sources) && sources.length===3,`Expected three benchmark sources ${report.id}`);
    assert(sources.every(source=>text(source?.reportId) && text(source.label)), `Invalid benchmark source in ${report.id}`);
    assert(new Set(sources.map(source=>source.reportId)).size===sources.length,`Duplicate benchmark source ${report.id}`);
    let comparable=0;
    for(const source of sources) {
      const benchmark=reports.get(source.reportId);
      assert(source.reportId!==report.id && benchmark?.executive && benchmark.date<=report.date,`Invalid benchmark source ${report.id}/${source.reportId}`);
      comparable+=benchmark.executive.modes.reduce((total, mode)=>total+mode.n,0);
    }
    const bouts=comparable===1?'embate comparável':'embates comparáveis';
    assert(report.count===`${sources.length} benchmarks · ${comparable} ${bouts}`, `Invalid weekly benchmark count ${report.id}`);
  }
  const evidence = new Map();
  for(const item of data.evidence) {
    assert(text(item.id) && !evidence.has(item.id),`Duplicate/invalid evidence ${item.id}`);evidence.set(item.id,item);
    assert(reports.has(item.reportId) && text(item.description) && Array.isArray(item.findingIds),`Invalid evidence ${item.id}`);
    for(const id of item.findingIds) assert(reports.get(item.reportId).findings.some(f=>f.id===id),`Missing evidence finding ${item.reportId}/${id}`);
    assert(['image','video','description'].includes(item.kind),`Invalid evidence type ${item.id}`);
    if(item.kind==='description') assert(item.path===null,`Description evidence has file ${item.id}`);
    else assert(assetPath(item.path) && assetExists(item.path) && text(item.originalName) && /^[a-f0-9]{64}$/.test(item.sha256),`Missing/invalid evidence file ${item.id}`);
  }
  for(const report of data.reports) for(const finding of report.findings) {
    for(const id of finding.evidenceIds) assert(evidence.get(id)?.reportId===report.id,`Missing evidence ${id} for ${report.id}`);
    for(const id of finding.relatedIds || []) assert(report.findings.some(f=>f.id===id),`Missing linked finding ${report.id}/${id}`);
    for(const comparison of finding.comparisons || []) assert(text(comparison.label) && reports.get(comparison.reportId)?.findings.some(f=>f.id===comparison.findingId),`Missing comparison ${comparison.reportId}/${comparison.findingId}`);
  }
}

export function verifyOriginals(directory,data) {
  const entries=new Map();
  for(const item of manifest) {
    assert(!entries.has(item.path),`Duplicate manifest path ${item.path}`);entries.set(item.path,item);
    assert(assetPath(item.path),`Invalid manifest path ${item.path}`);
    const file=path.join(directory,item.path.slice(1));
    assert(fs.existsSync(file),`Original absent ${item.originalName}`);
    const bytes=fs.readFileSync(file);
    assert(bytes.length===item.bytes && createHash('sha256').update(bytes).digest('hex')===item.sha256,`SHA-256 mismatch ${item.path}`);
  }
  if(data) for(const file of [...data.reports.flatMap(r=>r.files.filter(f=>f.origin==='original')), ...data.evidence.filter(e=>e.path)]) {
    assert(entries.get(file.path)?.sha256===file.sha256,`Missing/mismatched manifest record ${file.path}`);
  }
  const checksums=fs.readFileSync(path.join(directory,'originals','SHA256SUMS.txt'),'utf8').replaceAll('\r\n','\n');
  const expected=manifest.map(item=>`${item.sha256}  ${item.path.slice('/originals/'.length)}`).join('\n')+'\n';
  assert(checksums===expected,'Published SHA-256 list differs from the catalog manifest');
  return manifest.length;
}
