"""Check extractable generated PDF content and protect original paths."""
from pathlib import Path
from executive_values import fmt as executive_fmt, outcome_record
import hashlib
import io
import json
import re
from pypdf import PdfReader
from importlib.util import spec_from_file_location, module_from_spec
from latency_pdf import multiplier, percentage, seconds as latency_seconds, timing_fields
root=Path(__file__).resolve().parents[1]
spec=spec_from_file_location('pdf_generator',root/'scripts/generate-public-pdfs.py')
generator=module_from_spec(spec)
spec.loader.exec_module(generator)
for bad in [dict(origin='original',path='/originals/reports/original.pdf'),dict(origin='generated',path='/reports/../originals/original.pdf')]:
    try:
        generator.generated_target(bad)
    except ValueError:
        pass
    else:
        raise AssertionError('Generator could overwrite original')
data=json.loads((root/'content/reports.json').read_text(encoding='utf-8'))
normalize=lambda s:' '.join(s.split())
evidence = {item['id']: item for item in data['evidence']}

def verify_latency_source(report):
    data = report['latency']
    original = next(file for file in report['files'] if file['origin'] == 'original' and file['kind'] == 'pdf')
    source = '\n'.join(page.extract_text() for page in PdfReader(root/'public'/original['path'].lstrip('/')).pages)
    source_line = normalize(source)
    assert report['date'][8:10] + '/' + report['date'][5:7] + '/' + report['date'][:4] in source_line
    questions = data['questions']
    count = len(questions)
    assert f'{2 * count}/{2 * count} tentativas encerradas' in source_line
    for key, source_label in [('vadechat', data['vadechat']['label']), ('opponent', data['opponent']['model'])]:
        participant = data[key]
        total, mean = latency_seconds(participant['totalMs']), latency_seconds(participant['meanMs'])
        assert f'{source_label} {total} {mean} {count}/{count}' in source_line, f'Invalid source aggregate for {source_label}'

    blocks = re.split(r'\n(\d+) · ID [^\n]+\n', source)
    assert len(blocks) == 2 * count + 1
    for index, (number, block, question) in enumerate(zip(blocks[1::2], blocks[2::2], questions), 1):
        pair = [latency_seconds(question[key]) for key in ('vadechatMs', 'opponentMs')]
        assert number == str(index) and pair == re.findall(r'^([\d.]+,\d{3} s)\nCompleta$', block, re.M), f'Invalid source times for question {number}'
    chart_fields = timing_fields(data)
    for finding in report['findings']:
        for field in finding.get('sourceFields', []):
            if field['label'] in chart_fields:
                assert field['value'] == chart_fields[field['label']], 'Searchable finding times differ from the chart'


def verify_response_time_test(report):
    data = report['responseTimeTest']
    attachment = next((file for file in report['files'] if file['path'] == data['source']), None)
    assert attachment and attachment['kind'] == 'pdf' and attachment['origin'] == 'original', 'Missing original response time PDF'
    path = (root/'public'/attachment['path'].lstrip('/')).resolve()
    assert path.is_relative_to((root/'public'/'originals').resolve()), 'Response time PDF path escapes the originals directory'
    original = path.read_bytes()
    assert hashlib.sha256(original).hexdigest() == attachment['sha256'], 'Response time PDF digest differs from the catalog'
    source = '\n'.join(page.extract_text() for page in PdfReader(io.BytesIO(original)).pages)
    summary = normalize(source)
    count = len(data['questions'])
    year, month, day = report['date'].split('-')
    attempts = 3 * count
    assert re.search(rf'^{day}/{month}/{year}, \d{{2}}:\d{{2}}:\d{{2}} · Encerrado · {attempts}/{attempts} tentativas encerradas$', source, re.M)
    assert f'Perguntas comparáveis: {count}/{count}.' in summary
    executions = re.findall(r'^Execução ([\da-f-]+)$', source, re.M)
    assert executions == [data['executionId']], 'Response time execution differs from the source'
    for key, label in [('vadechat', data['vadechat']['label']), ('pleno', data['pleno']['label']), ('opponent', f"OpenRouter · {data['opponent']['model']}")]:
        result = data[key]
        assert f"{label} {latency_seconds(result['meanMs'])} {count}/{count} {latency_seconds(result['totalMs'])}" in summary, label
    blocks = re.split(r'\n(\d+) · ID ([\da-f-]+) · [A-Z]+\n', source)
    assert len(blocks) == count * 3 + 1
    for index, question in enumerate(data['questions']):
        number, source_id, question_text = blocks[1 + index * 3:4 + index * 3]
        assert number == str(index + 1) and source_id == question['id']
        observed = re.findall(r'^([\d.]+,\d{3} s)\nCompleta$', question_text, re.M)
        assert observed == [latency_seconds(question[key]) for key in ('vadechatMs', 'plenoMs', 'opponentMs')], source_id


def verify_latency_pdf(report, visual, page_count):
    data = report['latency']
    questions = data['questions']
    assert 'Tempo por pergunta' in visual and f"{data['scaleSeconds']} s" in visual
    assert data['opponent']['model'] in visual
    if len(questions) == 5:
        assert page_count <= (2 if report['findings'] else 1), 'Latency summary exceeded its page budget'
    for key in ('vadechat', 'opponent'):
        participant = data[key]
        mean, total = latency_seconds(participant['meanMs']), latency_seconds(participant['totalMs'])
        assert f"{participant['label']} {mean} {total} no total" in visual, f'Missing chart aggregate for {key}'
    for question in questions:
        pair = ' '.join(latency_seconds(question[key]) for key in ('vadechatMs', 'opponentMs'))
        assert f"{question['label']} {pair}" in visual, f"Missing chart values for {question['label']}"

    faster, slower = sorted(('vadechat', 'opponent'), key=lambda key: data[key]['meanMs'])
    minimum, maximum = data[faster]['meanMs'], data[slower]['meanMs']
    assert f'Diferença média de {latency_seconds(maximum - minimum)} por pergunta.' in visual
    if maximum > minimum:
        assert f"{data[faster]['label']} teve o menor tempo médio" in visual
        if minimum:
            assert f'{multiplier(maximum, minimum)} Maior média ÷ menor média' in visual
        assert f"{percentage(maximum - minimum, maximum)} Menos tempo que {data[slower]['label']}" in visual
        first = sum(q[f'{faster}Ms'] < q[f'{slower}Ms'] for q in questions)
        assert f'{percentage(first, len(questions))} Terminou primeiro em {first} de {len(questions)} perguntas' in visual

for report in data['reports']:
    latency = report.get('latency')
    if latency:
        verify_latency_source(report)
    if report.get('responseTimeTest'):
        verify_response_time_test(report)
    chart_fields = timing_fields(latency) if latency else {}
    for file in report['files']:
        if file['origin']!='generated' or file['kind']!='pdf':continue
        reader=PdfReader(root/'public'/file['path'].lstrip('/'))
        text=normalize(' '.join(re.sub(r'Relalia: O Relatório da Alia\s+Página \d+','',p.extract_text() or '') for p in reader.pages))
        if report.get('overviewId'):
            overview=json.loads((root/f"content/{report['overviewId']}.json").read_text(encoding='utf8'))
            assert normalize(overview['title'].replace('—','-')) in text
            assert len(reader.pages)<=5,'Visual synthesis should fit five readable pages'
            assert sum(len(p.images) for p in reader.pages)==6,'Expected six original screenshots'
            for b in overview['benchmarks']:
                assert b['label'] in text and normalize(b['concentration'].replace('−','-')) in text
                for s in b['series']:
                    assert s['label'] in text
                    for score in s['values']:assert f'{score:.1f}'.replace('.',',') in text
                for r in b['rows']:
                    for run in ['old','new']:assert f"{r[run]['vc']['total']:.1f}".replace('.',',') in text
            for item in overview['improvements']:
                assert item['id'] in text and normalize(item['description']) in text
            for image in overview['images']:assert image['id'] in text and image['sha256'][:16] in text
            assert overview['id']+'-dados.json' in text and overview['id']+'-fontes.json' in text
            print(f"{report['id']}: {len(reader.pages)} pages, six screenshots, eight series and UI captions verified")
            continue
        if report.get('comparisonId'):
            c=json.loads((root/f"content/{report['comparisonId']}.json").read_text(encoding='utf8'))
            assert normalize(c['title'].replace('—','-')) in text
            for row in c['rows']:
                assert normalize(row['question']+' · '+('Ágil' if row['mode']=='agil' else 'Pleno')) in text
                assert normalize(row['review'].replace('→',' > ').replace('—','-').replace('–','-').replace('‑','-')) in text
            for highlight in c['highlights']:
                assert normalize(highlight.replace('→',' > ').replace('—','-').replace('–','-')) in text
            if c.get('alternativeLabel'):
                assert c['alternativeLabel'] in text and 'ChatGPT Grátis' in text
                assert 'modelo não identificado' in text
                assert len(reader.pages)<=3,'Succinct comparison exceeded three pages'
                assert normalize(c['editorial']['outcomeNote'].replace('→',' > ')) in text
            else:
                assert 'inconclusividade global em Q05' in text
            assert 'campos estruturados vazios' in text
            assert 'https://relalia.github.io/relatorios/'+c['id']+'/' in text
            assert c['related'][0]['id'] in text
            assert 'NÃO PUBLICADO' not in text and 'Revisão local' not in text
            print(f"{report['id']}: {len(reader.pages)} pages, all ten review summaries, highlights and evidence URLs verified")
            continue
        if not report.get('executive') and not report.get('benchmarkId'):
            expected = [] if report.get('latency') else [report['summary'], *report['highlights']]
            if report.get('note'):
                expected.append(report['note'])
            for finding in report['findings']:
                expected.extend(f"{field['label']}: {field['value']}" for field in finding.get('sourceFields', [])
                                if chart_fields.get(field['label']) != field['value'])
                expected.extend(evidence[evidence_id]['description'] for evidence_id in finding['evidenceIds'])
            for paragraph in expected:
                assert normalize(paragraph) in text, f"Stale or incomplete PDF {report['id']}: {paragraph}"
        if latency:
            verify_latency_pdf(report, text, len(reader.pages))
        for finding in report['findings']:
            for key in ['id','description','expected','verification','severity','hypothesis']:
                if finding.get(key):
                    assert normalize(finding[key]) in text,f"Missing PDF {report['id']}/{finding['id']}.{key}"
            if finding['retest'].get('result'):
                assert normalize(finding['retest']['result']) in text
            for evidence_id in finding['evidenceIds']:
                assert evidence_id in text
        if report.get('executive'):
            source_spec=spec_from_file_location('executive_source',root/'scripts/verify-executive-source.py')
            source_module=module_from_spec(source_spec)
            source_spec.loader.exec_module(source_module)
            source_module.verify(report)
            executive=report['executive']
            assert len(reader.pages)<=4,'Executive results and UX should fit four pages'
            assert normalize(executive['caveat']) in text
            final_scores = executive.get('scoreBasis') == 'final'
            if final_scores:
                assert normalize(f"{report['module']} · {report['date']} · {report['status']}") in text
                assert 'Médias e resultados finais com correções validadas.' in text
                assert 'As notas finais incluem as correções validadas.' in text
                assert 'Médias e resultados originais do juiz.' not in text
                generation = '; '.join(f"{row['mode']} {row['attempts']} tentativas" for row in executive['operations']['generation'])
                assert f'Geração Tri7: {generation}.' in text
                assert normalize(executive['operations']['note']) in text
                for index, criterion in enumerate(executive['modes'][0]['criteria']):
                    cells = [f"{criterion['code']} · {criterion['label']}", str(criterion['max'])]
                    for mode in executive['modes']:
                        values = mode['criteria'][index]
                        cell = f"{source_module.fmt(values['vc'])} / {source_module.fmt(values['opponent'])}"
                        if values['n'] != mode['n']:
                            cell += f" · n = {values['n']}"
                        cells.append(cell)
                    assert normalize(' '.join(cells)) in text, f"Wrong criterion row for {criterion['code']}"
            if executive.get('completionNote'):
                assert normalize(executive['completionNote']) in text
                assert normalize(executive['sourceStatusNote']) in text
                assert normalize(report['status']) in text
                assert not executive.get('pendingNotice')
                assert len(reader.pages)<=2
            if executive.get('pendingNotice'):
                assert normalize(executive['pendingNotice']) in text
                assert len(reader.pages)<=2,'Results-only executive should fit two pages'
                for mode in executive['modes']:
                    assert f"contestações {mode['contests']}; decisões pendentes {mode['pendingDecisions']}" in text
            assert executive['source']['path'] in text
            assert normalize(report['summary']) in text
            for mode in executive['modes']:
                vc,opponent=(executive_fmt(mode[key], 2) for key in ('vcMean','opponentMean'))
                assert f"{mode['label']} {vc} {opponent} {outcome_record(mode)} {mode['n']}/{mode['coverageTotal']}" in text
                review_prefix=f"{mode['label']} · registro do PDF: Revisões"
                if review_prefix in text:
                    review = f"{review_prefix} {mode['reviewsCompleted']}/{mode['reviewsTotal']} ({mode['pendingReviews']} pendentes); contestações {mode['contests']}; decisões pendentes {mode['pendingDecisions']}"
                    if final_scores:
                        review += f". {source_module.corrected_label(mode['correctedBouts'])}."
                    assert review in text
                else:
                    assert not final_scores, f"Missing review record for {mode['label']}"
                    assert mode['pendingReviews']==mode['contests']==mode['pendingDecisions']==0
                    assert f"Revisões: {mode['reviewsCompleted']}/{mode['reviewsTotal']} por modo; nenhuma pendente." in text
                    assert 'Contestações, decisões pendentes e julgamentos pendentes, inconclusivos ou desatualizados: 0.' in text
                for criterion in mode['criteria']:
                    assert f"{executive_fmt(criterion['vc'])} / {executive_fmt(criterion['opponent'])}" in text
            for row in executive['operations']['rows']:
                tokens='Não informado' if row['tokensTotal'] is None else f"{row['tokensTotal']:,}".replace(',','.')
                cost='Não informado' if row['providerCostUsd'] is None else source_module.fmt(row['providerCostUsd'],6)
                duration='Não informado' if row['seconds'] is None else source_module.fmt(row['seconds'])+' s'
                assert f"{row['role']} {row['attempts']} / {row['failedOrUncertain']} {tokens} {cost} {duration}" in text
            for insight in executive['insights']:
                assert normalize(insight['text']) in text
            for role in executive['roles']:
                if role['model']:assert role['model'] in text
        if report['id']=='vadechat-2026-10-06':
            assert sum(len(p.images) for p in reader.pages)>=7,'Missing new screenshots in PDF'
            assert 'WhatsApp Video 2026-10-06 at 09.56.57.mp4' in text,'Missing video reference'
        if report.get('benchmarkId'):
            b=json.loads((root/f"content/{report['benchmarkId']}.json").read_text(encoding='utf8'))
            docs=[b['protocol'],b['alternation']]
            for q in b['questions']:
                docs += [q['question'],q['human'],q['alternative'] if 'alternative' in q else q['chatgpt']]
                for mode in ['agil','pleno']:
                    docs += [q['comparisons'][mode][field] for field in ['response','document','review']]
            compact=lambda s:re.sub(r'\s|\ufe0f','',s)
            for source in docs:
                assert compact(source['text']) in compact(text),f"Missing integral benchmark source: {source['path']}"
                assert source['sha256'] in text,f"Missing benchmark hash {source['path']}"
            if 'alternativeLabel' in b:
                assert 'Claude gratuito' in text and 'ChatGPT Grátis' in text and 'GPT-6.1 Alta' in text
                assert 'Sonnet 5.5 Médio' in text and 'modelo não identificado' in text
                assert 'Índice das 47 evidências' in text
                for q in b['questions']:
                    for mode in ['agil','pleno']:
                        for field in ['reviewSummary','reviewImpact','reviewAction']:
                            assert normalize(q['comparisons'][mode][field]) in text
            else:
                assert 'ChatGPT gratuito' in text and 'modelo não identificado' in text
            print(f"Benchmark: {len(docs)} integral source texts and hashes verified")
        print(f"{report['id']}: {len(reader.pages)} pages, extractable fields verified")
