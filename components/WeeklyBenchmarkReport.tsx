import Link from 'next/link';
import { getReport } from '@/lib/reports';
import type { Report } from '@/lib/types';
import { executiveOutcome } from '@/lib/benchmark-outcomes.mjs';
import { outcomeCoverage, outcomeLabel, outcomeMean as score, outcomeRecord } from './BenchmarkOutcome';
import ManualLegalTest from './ManualLegalTest';
import ReportTabs from './ReportTabs';

type Sources = NonNullable<Report['benchmarkSources']>;
const modes = [{ key: 'agil', label: 'Ágil' }, { key: 'pleno', label: 'Pleno' }];
const shortDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

function loadRounds(sources: Sources) {
  return sources.map(source => {
    const report = getReport(source.reportId);
    if (!report?.executive) throw new Error(`Missing executive benchmark ${source.reportId}`);
    return { ...source, date: report.executive.runDate, benchmark: report.executive };
  }).sort((a, b) => a.date.localeCompare(b.date));
}

function modeResults(rounds: ReturnType<typeof loadRounds>, key: string) {
  return rounds.map(round => {
    const result = round.benchmark.modes.find(mode => mode.key === key);
    if (!result) throw new Error(`Missing benchmark mode ${round.reportId}/${key}`);
    return { ...round, result };
  });
}

function MeanChart({ mode, rows }: { mode: string; rows: ReturnType<typeof modeResults> }) {
  const x = (index: number) => 46 + index * 216 / (rows.length - 1);
  const y = (value: number) => 192 - 15.4 * value;
  const description = rows.map(({ label, date, result }) =>
    `${shortDate(date)}, ${label}: VadeChat ${score(result.vcMean)}, adversário ${score(result.opponentMean)}, cobertura ${result.n} de ${result.coverageTotal}.`).join(' ');

  return <figure className="weekly-chart">
    <figcaption><h4>VadeChat {mode}</h4><span>{rows.reduce((n, { result }) => n + result.n, 0)} embates</span></figcaption>
    <svg viewBox="0 0 304 250" role="img" aria-label={`Notas médias no modo ${mode}. Escala de 0 a 10. ${description}`}>
      {[0, 2, 4, 6, 8, 10].map(tick => <g key={tick}>
        <line className="weekly-gridline" x1="34" x2="278" y1={y(tick)} y2={y(tick)}/>
        <text className="weekly-axis" x="26" y={y(tick) + 4} textAnchor="end">{tick}</text>
      </g>)}
      {(['vcMean', 'opponentMean'] as const).map(metric => <path key={metric}
        className={`weekly-line ${metric === 'vcMean' ? 'weekly-vc' : 'weekly-opponent'}`}
        d={rows.map(({ result }, i) => {
          const value = result[metric];
          if (value === null) return '';
          const command = i > 0 && rows[i - 1].result[metric] !== null ? 'L' : 'M';
          return `${command}${x(i)} ${y(value)}`;
        }).join(' ')}/>)}
      {rows.map(({ reportId, date, label, result }, i) => {
        const vcY = result.vcMean === null ? null : y(result.vcMean);
        const opponentY = result.opponentMean === null ? null : y(result.opponentMean);
        const at = x(i);
        const vcAbove = vcY !== null && (opponentY === null || vcY <= opponentY);
        const available = vcY ?? opponentY ?? 0;
        const upper = Math.min(vcY ?? available, opponentY ?? available);
        const lower = Math.max(vcY ?? available, opponentY ?? available);
        const nearAxis = lower + 21 > 200;
        const stackAbove = vcY !== null && opponentY !== null && nearAxis && lower - upper < 25;
        const lowerLabel = stackAbove ? upper - 11 : lower + (nearAxis ? -11 : 21);
        const upperLabel = upper - (stackAbove ? 27 : 11);
        const diamond = vcY === opponentY ? 3 : 4.5;
        return <g key={reportId} textAnchor="middle">
          {vcY !== null && <>
            <circle className="weekly-marker weekly-vc" cx={at} cy={vcY} r="5.5"/>
            <text className="weekly-value weekly-vc" x={at} y={vcAbove ? upperLabel : lowerLabel}>{score(result.vcMean)}</text>
          </>}
          {opponentY !== null && <>
            <path className="weekly-marker weekly-opponent" d={`M ${at} ${opponentY - diamond} l ${diamond} ${diamond} -${diamond} ${diamond} -${diamond} -${diamond} Z`}/>
            <text className="weekly-value weekly-opponent" x={at} y={vcAbove ? lowerLabel : upperLabel}>{score(result.opponentMean)}</text>
          </>}
          <text className="weekly-category" x={at} y="211">{label.split(' ')[0]}</text>
          <text className="weekly-axis" x={at} y="228">{shortDate(date)}</text>
          <text className={result.n < result.coverageTotal ? 'weekly-coverage' : 'weekly-axis'} x={at} y="244">{result.n}/{result.coverageTotal}</text>
        </g>;
      })}
    </svg>
  </figure>;
}

export default function WeeklyBenchmarkReport({ report, sources }: { report: Report; sources: Sources }) {
  const rounds = loadRounds(sources);
  const results = modes.map(mode => ({ ...mode, rows: modeResults(rounds, mode.key) }));
  const summary = <>
    <div className="meta"><span className="tag">{report.status}</span><span className="tag">{report.count}</span></div>
    <section aria-labelledby="weekly-means">
      <h3 id="weekly-means">Notas médias por rodada</h3>
      <div className="weekly-legend">
        <span><i className="weekly-key weekly-vc" aria-hidden="true"/> VadeChat</span>
        <span><i className="weekly-key weekly-opponent" aria-hidden="true"/> Adversário da rodada</span>
        <span className="weekly-scale">Escala 0–10</span>
      </div>
      <div className="weekly-charts">{results.map(mode => <MeanChart key={mode.key} mode={mode.label} rows={mode.rows}/>)}</div>
      <p className="weekly-reading">{report.note ?? 'As linhas conectam os resultados das rodadas. A cobertura aparece abaixo de cada data.'}</p>
    </section>
    <section aria-labelledby="weekly-outcomes">
      <h3 id="weekly-outcomes">Resultados por rodada e modo</h3>
      <div className="benchmark-table-wrap" role="region" tabIndex={0} aria-label="Valores exatos das três rodadas">
        <table className="weekly-values">
          <caption>V / E / D são vitórias, empates e derrotas do VadeChat</caption>
          <thead><tr><th scope="col">Modelo e modo</th><th scope="col">Resultado por vitórias</th><th scope="col">V / E / D</th><th scope="col">Média VadeChat × concorrente</th><th scope="col">Cobertura</th></tr></thead>
          <tbody>{results.flatMap(mode => mode.rows.map(({ reportId, label, date, result, benchmark }) => {
            const outcome = executiveOutcome(result, benchmark.executionConfirmed);
            return <tr key={`${mode.key}-${reportId}`}>
              <th scope="row">{label}<small>{mode.label} · {shortDate(date)}</small></th>
              <td>{outcomeLabel({result: outcome, opponent: benchmark.opponent})}</td>
              <td>{outcomeRecord(outcome)}</td><td>{score(result.vcMean)} × {score(result.opponentMean)}</td><td>{outcomeCoverage(outcome)}</td>
            </tr>;
          }))}</tbody>
        </table>
      </div>
    </section>
    <section className="weekly-sources" aria-labelledby="weekly-sources">
      <h3 id="weekly-sources">Benchmarks completos</h3>
      <ul>{rounds.map(round => <li key={round.reportId}><Link href={`/relatorios/${round.reportId}/`}>
        <span><small>{shortDate(round.date)}</small><strong>{round.label}</strong></span><span aria-hidden="true">↗</span>
      </Link></li>)}</ul>
    </section>
  </>;
  return <div className="benchmark weekly-benchmark">
    {report.manualLegalTest
      ? <ReportTabs expandDetailsForPrint="teste-manual-cartorario" tabs={[
        { panelId: 'resumo-da-semana', label: 'Resumo da semana', content: summary },
        { panelId: 'teste-manual-cartorario', label: 'Teste jurídico cartorário manual', content: <ManualLegalTest test={report.manualLegalTest}/> },
      ]}/>
      : summary}
  </div>;
}
