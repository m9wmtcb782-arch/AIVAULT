#!/usr/bin/env python3
"""Extract NAO audit findings (審核意見) from the official Word versions of the reports,
and locate each finding's page in the official PDF (pdftotext -layout).
Text in excerpts is copied verbatim from the official .docx paragraphs (whitespace only trimmed);
nothing is paraphrased. Page numbers come from matching the excerpt against the PDF text."""
import docx, re, json, hashlib, subprocess, sys, os

BASE = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../..'))
RAW = os.path.join(BASE, 'data/national-audit/baseline/raw')
W = sys.argv[1] if len(sys.argv) > 1 else '/tmp/w'

L1 = re.compile(r'^[一二三四五六七八九十]+、')
L2 = re.compile(r'^（[一二三四五六七八九十]+）')
L3 = re.compile(r'^\d+\.\s*')
WS = re.compile(r'[\s\u3000]+')

def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    return h.hexdigest()

def paras(path):
    return [WS.sub(lambda m: '' if m.group(0) in ('\u3000',) else m.group(0), p.text).strip()
            for p in docx.Document(path).paragraphs]

def clean(t):
    t = t.replace('\u3000', '')
    t = re.sub(r'^(（[一二三四五六七八九十]+）|\d+\.)\s+', r'\1', t)
    return t.strip()

def split_heading(t):
    """heading = text before first full-width colon that is not inside 「」; else whole para if short."""
    depth = 0
    for i, ch in enumerate(t):
        if ch == '「': depth += 1
        elif ch == '」': depth = max(0, depth - 1)
        elif ch == '：' and depth == 0:
            return t[:i], t[i + 1:]
    return t, ''

class PDF:
    def __init__(self, path):
        self.path = path
        out = subprocess.run(['pdftotext', '-layout', path, '-'], capture_output=True, text=True).stdout
        self.pages = out.split('\f')
        self.norm = [WS.sub('', p) for p in self.pages]
        self.labels = []
        for p in self.pages:
            lab = None
            for line in reversed([l.strip() for l in p.split('\n') if l.strip()]):
                m = re.match(r'^([前言甲乙丙丁戊己]+)\s*－\s*(\d+)$', line)
                if m: lab = f'{m.group(1)}－{m.group(2)}'; break
            self.labels.append(lab)
    def hits(self, snip):
        return [i + 1 for i, t in enumerate(self.norm) if snip in t]
    def find(self, text, lo=1, hi=None, prefer='unique'):
        """return 1-based PDF page containing text (whitespace-insensitive match).
        Tries progressively shorter windows; among candidate pages restricted to [lo, hi],
        returns a unique hit, else (prefer='last') the last hit <= hi."""
        n = WS.sub('', text)
        hi = hi or len(self.norm)
        fallback = None
        for L in (60, 40, 28, 20, 14):
            if len(n) < L and L != 14: continue
            step = max(1, L // 2)
            for start in range(0, max(1, len(n) - L + 1), step):
                snip = n[start:start + L]
                hs = [h for h in self.hits(snip) if lo <= h <= hi]
                if len(hs) == 1: return hs[0]
                if hs and fallback is None: fallback = hs
        if fallback and prefer == 'last': return fallback[-1]
        return None

AMT = re.compile(r'(?:\d[\d,]*(?:\.\d+)?兆)?(?:\d[\d,]*(?:\.\d+)?億)?(?:\d[\d,]*(?:\.\d+)?萬)?(?:\d[\d,]*(?:\.\d+)?)?餘?元|\d+(?:\.\d+)?％|\d+(?:\.\d+)?個百分點')
def to_yuan(s):
    if not s.endswith('元'): return None
    core = s[:-1].replace('餘', '').replace(',', '')
    total = 0.0; rest = core
    for unit, mul in (('兆', 1e12), ('億', 1e8), ('萬', 1e4)):
        if unit in rest:
            a, rest = rest.split(unit, 1)
            if not a: return None
            total += float(a) * mul
    if rest:
        try: total += float(rest)
        except ValueError: return None
    return int(round(total))
def amounts(text):
    out = []
    for m in AMT.finditer(text):
        s = m.group(0)
        if not re.search(r'\d', s) or s in ('元',): continue
        if re.fullmatch(r'\d[\d,]*元', s) and len(s) < 3: continue
        unit = '％' if s.endswith('％') else ('個百分點' if s.endswith('個百分點') else '新臺幣元')
        ctx = text[max(0, m.start() - 24):m.start()]
        out.append({'text': s, 'unit': unit, 'value_yuan_floor': to_yuan(s) if unit == '新臺幣元' else None,
                    'approx_餘': '餘' in s, 'context_before': ctx})
    return out

AGENCY_VERBS = r'(?:協同|督促|督導|研謀|研議|檢討|持續|秉持|分年|加強|審慎|積極|妥|儘速|切實|落實|釐清|通盤|強化|確實|依|參酌|就|針對|評估|賡續|適時|覈實|善用|謹慎|會同|協調|定期|建立|重新|促請|盤點|追蹤|協助|整合|探究|優化|考量|重行|洽|輔導|提升|掌握|蒐集|透過|配合|納入|全面|審視|把關|主動|衡酌|精進|完善|運用|及早|於|加速|預為|檢視|確保|改善|速謀|速)'
def agency_of(rec):
    m = re.search(r'函請(.{2,40}?)' + AGENCY_VERBS, rec)
    return m.group(1) if m else None
def agency_from_title(title):
    m = re.match(r'^(?:（[一二三四五六七八九十]+）|\d+\.|[一二三四五六七八九十]+、)?(.{2,14}?)(?:為|辦理|推動|補助|持續|建置|透過|規劃)', title or '')
    return m.group(1) if m else None

def sentence_with(t, idx):
    s = max(t.rfind('。', 0, idx), t.rfind('；', 0, idx)) + 1
    e = t.find('。', idx)
    e = len(t) if e < 0 else e + 1
    return s, e

def units_request(ps, lo, hi):
    """one unit per paragraph containing 經函請 (an audit opinion formally sent to the agency)."""
    h = {1: None, 2: None, 3: None}
    units = []
    for i in range(lo, hi):
        t = clean(ps[i])
        if not t: continue
        lvl = 1 if L1.match(t) else 2 if L2.match(t) else 3 if L3.match(t) else 0
        own_head = None
        if not lvl and len(t) < 250 and '允宜' in t and t.endswith('。') and '函請' not in t and '：' not in t:
            lvl = 2  # unnumbered finding heading (e.g. 前瞻 甲參八 食品安全建設)
        if lvl:
            head, body = split_heading(t)
            if lvl == 3 and not body: lvl = 0  # numbered body sentence, not a heading
            else:
                h[lvl] = head
                for k in range(lvl + 1, 4): h[k] = None
                own_head = head
        if '函請' not in t: continue
        cut_resp = t.find('據復')
        idxs = []; recs = []
        for m in re.finditer('函請', t):
            ix = m.start()
            if cut_resp >= 0 and ix > cut_resp: continue
            s_, e = sentence_with(t, ix)
            c = max(t.rfind('，', 0, ix), t.rfind('。', 0, ix), t.rfind('；', 0, ix)) + 1
            if not t[c:ix].startswith('經'):
                c2 = max(t.rfind('，', 0, c - 1), t.rfind('。', 0, c - 1), t.rfind('；', 0, c - 1)) + 1
                if t[c2:c].startswith('經依'): c = c2
            clause = t[c:ix]
            # keep only requests issued by the NAO itself: 經函請 / 經本部函請 / 經依…規定，於…函請
            if not (clause in ('經', '經本部') or clause.startswith('經依') or re.fullmatch(r'經本部於.{0,20}', clause) or re.fullmatch(r'經於.{0,20}', clause)):
                continue
            idxs.append(ix); recs.append(t[c:e])
        if not idxs: continue
        s0, e0 = sentence_with(t, idxs[-1])
        start = len(own_head) + 1 if own_head and len(own_head) < len(t) else 0
        excerpt = t[start:e0]
        trunc = False
        if len(excerpt) > 700:
            cut = len(excerpt) - 700
            b = excerpt.find('。', cut)
            b2 = excerpt.find('；', cut)
            cands = [x for x in (b, b2) if x >= 0 and x < len(excerpt) - 1]
            cut = (min(cands) + 1) if cands else cut
            excerpt = excerpt[cut:]; trunc = True
        resp = None
        r = t.find('據復', e0 - 1)
        if r >= 0: resp = t[r:]
        else:
            for j in range(i + 1, min(i + 3, hi)):
                tj = clean(ps[j])
                if tj.startswith('據復') or '據復：' in tj[:10]:
                    resp = tj; break
                if L1.match(tj) or L2.match(tj): break
        deepest = h[3] or h[2] or h[1]
        units.append({'para': i, 'headings': [x for x in (h[1], h[2], h[3]) if x], 'title': deepest,
                      'excerpt': excerpt, 'excerpt_truncated_start': trunc, 'recommendations': recs,
                      'response': resp})
    return units

def units_summary(ps, lo, hi):
    """vol.1 甲壹 summary items: 'N、heading：body ... 允宜 ... 【詳…】' (no 經函請)."""
    units = []
    for i in range(lo, hi):
        t = clean(ps[i])
        if not L1.match(t): continue
        head, body = split_heading(t)
        if not body: continue
        recs = []
        for m in re.finditer('允宜', body):
            s, e = sentence_with(body, m.start()); recs.append(body[s:e])
        ref = re.search(r'【[^】]*】', body)
        units.append({'para': i, 'headings': [head], 'title': head, 'excerpt': body.split('【')[0],
                      'excerpt_truncated_start': False, 'recommendations': recs, 'response': None,
                      'cross_reference': ref.group(0) if ref else None})
    return units

def find_idx(ps, pred, start=0):
    for i in range(start, len(ps)):
        if pred(clean(ps[i])): return i
    raise ValueError('anchor not found')

def main():
    srcs = {
        'covid': ('NAO-112-114-疫後強化經濟與社會韌性特別決算審核報告.pdf', 'NAO-112-114-疫後強化經濟與社會韌性特別決算審核報告-Word.zip'),
        'fi5': ('NAO-114-前瞻基礎建設計畫第5期特別決算審核報告.pdf', 'NAO-114-前瞻基礎建設計畫第5期特別決算審核報告-Word.zip'),
        'v1': ('NAO-114-中央政府總決算審核報告-第1冊.pdf', 'NAO-114-中央政府總決算審核報告-第1冊-Word.zip'),
        'v2': ('NAO-114-中央政府總決算審核報告-第2冊.pdf', 'NAO-114-中央政府總決算審核報告-第2冊-Word.zip'),
    }
    pdfs = {k: PDF(os.path.join(RAW, v[0])) for k, v in srcs.items()}
    hashes = {k: sha(os.path.join(RAW, v[0])) for k, v in srcs.items()}
    zh = {k: sha(os.path.join(RAW, v[1])) for k, v in srcs.items()}
    jobs = []
    # 1. 疫後特別決算 甲參 重要審核意見 (all)
    p = os.path.join(W, 'covid/6-甲參_重要審核意見.docx'); ps = paras(p)
    jobs.append(('covid', 'pandemic_recovery_special_budget', '112-114', p, ps, units_request(ps, 0, len(ps)),
                 '甲、參、重要審核意見', None))
    # 2. 前瞻第5期 甲參 一~九 (all)
    order='一二三四五六七八九'
    def k(fn):
        m=re.match(r'G5-甲參([一二三四五六七八九])',fn); return order.index(m.group(1)) if m else 99
    for fn in sorted(os.listdir(os.path.join(W, 'fi5')), key=k):
        if fn.startswith('G5-甲參') and fn.endswith('.docx'):
            p = os.path.join(W, 'fi5', fn); ps = paras(p)
            sec = clean(ps[0]) if ps else fn
            jobs.append(('fi5', 'forward_looking_infrastructure', '114', p, ps, units_request(ps, 0, len(ps)),
                         '甲、參、重要審核意見／' + sec, None))
    # 3. vol1 甲壹 summary items
    p = os.path.join(W, 'v1/第一冊/甲篇/docx/114總甲壹(0712-2).docx'); ps = paras(p)
    a = find_idx(ps, lambda t: t.startswith('茲將年來本部審核政府預算'))
    jobs.append(('v1', None, '114', p, ps, units_summary(ps, a + 1, len(ps)), '甲、壹、總預算執行之審核（審核意見摘述）', None))
    # 4. vol2 財政部主管 重要審核意見 (一)(二)
    p = os.path.join(W, 'v2/第二冊/docx/114總丙拾-0707-完成3校.docx'); ps = paras(p)
    a = find_idx(ps, lambda t: t.startswith('四、重要審核意見'))
    b = find_idx(ps, lambda t: t.startswith('（三）'), a)
    jobs.append(('v2', 'central_fiscal_structure', '114', p, ps, units_request(ps, a, b), '丙、拾、財政部主管、四、重要審核意見', '財政部主管'))
    # 5. vol2 行政院主管 (二十三)
    p = os.path.join(W, 'v2/第二冊/docx/114總丙貳(0712-2).docx'); ps = paras(p)
    a = find_idx(ps, lambda t: t.startswith('（二十三）'))
    b = find_idx(ps, lambda t: t.startswith('（二十四）'), a)
    jobs.append(('v2', 'central_fiscal_structure', '114', p, ps, units_request(ps, a, b), '丙、貳、行政院主管、四、重要審核意見（二十三）', '行政院主管'))
    # 6. vol2 直轄市及縣市政府 (一)
    p = os.path.join(W, 'v2/第二冊/docx/114總丙貳拾陸（0702-3）.docx'); ps = paras(p)
    a = find_idx(ps, lambda t: t.startswith('（一）') and '計畫型補助款' in t)
    b = find_idx(ps, lambda t: t.startswith('（二）'), a)
    jobs.append(('v2', 'central_fiscal_structure', '114', p, ps, units_request(ps, a, b), '丙、貳拾陸、直轄市及縣市政府、二、重要審核意見（一）', '直轄市及縣市政府'))

    findings = []; counters = {}
    for key, area, year, docpath, ps, units, section, sect_agency in jobs:
        pdf = pdfs[key]
        for u in units:
            fa = area
            if fa is None:  # vol1 summary items: classify by NAO cross-reference / heading wording only
                t = u['title']
                if '前瞻' in t: fa = 'forward_looking_infrastructure'
                elif any(k in t for k in ('歲計賸餘', '舉債', '預備金', '保留', '跨年度')): fa = 'central_fiscal_structure'
                else: fa = 'out_of_scope'
            if fa == 'out_of_scope':
                u['skipped_reason'] = 'outside the three focus areas'; continue
            # page location: heading page and recommendation page
            tail = u['excerpt'][-160:]
            page = pdf.find(tail)
            hpage = pdf.find(u['title'][:70], hi=page, prefer='last') if (u['title'] and page) else (pdf.find(u['title'][:70]) if u['title'] else None)
            if page and hpage and hpage > page: hpage = None
            ag = None; ag_src = None
            for r in reversed(u['recommendations']):
                a_ = agency_of(r)
                if a_ and not a_.startswith('該'):
                    ag = a_; ag_src = 'parsed from the 函請… recommendation sentence (verbatim substring)'; break
            if not ag and key != 'v1':
                ag = agency_from_title(u['title']); ag_src = 'parsed from the finding heading (verbatim substring)' if ag else None
            if not ag and key == 'v1':
                m = re.match(r'^(.{2,20}?)允宜', u['recommendations'][0]) if u['recommendations'] else None
                ag = m.group(1) if m else None
                ag_src = 'parsed from the …允宜 sentence (verbatim substring)' if ag else None
            counters[fa] = counters.get(fa, 0) + 1
            prefix = {'pandemic_recovery_special_budget': 'PRSB', 'forward_looking_infrastructure': 'FLI',
                      'central_fiscal_structure': 'CFS'}[fa]
            src_pdf, src_zip = srcs[key]
            findings.append({
                'finding_id': f'NAO-{year}-{prefix}-{counters[fa]:03d}',
                'report_year_label': year,
                'year_note': {'covid': '特別決算涵蓋112至114年度（3個年度合計），於115年(2026)7月24日發布；非僅114年度。',
                              'fi5': '前瞻基礎建設計畫第5期特別決算，執行期程為114年度。',
                              'v1': '114年度中央政府總決算審核報告第1冊。', 'v2': '114年度中央政府總決算審核報告第2冊。'}[key],
                'focus_area': fa,
                'agency': ag,
                'agency_source': ag_src,
                'report_section': section,
                'section_agency': sect_agency,
                'headings_verbatim': u['headings'],
                'finding_title_verbatim': u['title'],
                'excerpt_verbatim': u['excerpt'],
                'excerpt_truncated_start': u['excerpt_truncated_start'],
                'amounts': [dict(a, found_in='finding_title') for a in amounts(u['title'] or '')] + [dict(a, found_in='excerpt') for a in amounts(u['excerpt'])],
                'risk_or_importance_verbatim': u['title'],
                'risk_or_importance_note': 'NAO\'s own finding heading, copied verbatim; no grading added.',
                'nao_recommendation_verbatim': u['recommendations'],
                'agency_response_verbatim': u['response'],
                'cross_reference_verbatim': u.get('cross_reference'),
                'source_pdf': src_pdf, 'source_pdf_sha256': hashes[key],
                'pdf_page_heading': hpage, 'pdf_page_recommendation': page,
                'printed_page_heading': pdf.labels[hpage - 1] if hpage else None,
                'printed_page_recommendation': pdf.labels[page - 1] if page else None,
                'text_source_word_zip': src_zip, 'text_source_word_zip_sha256': zh[key],
                'text_source_docx_member': os.path.relpath(docpath, os.path.join(W, key)),
                'text_source_docx_paragraph_index': u['para'],
                'page_verified': bool(page),
            })
    json.dump(findings, open(os.path.join(BASE, 'work/findings_raw.json'), 'w'), ensure_ascii=False, indent=1)
    print(counters, len(findings))
    print('missing pages:', [f['finding_id'] for f in findings if not f['pdf_page_recommendation']])
    print('missing heading pages:', [f['finding_id'] for f in findings if not f['pdf_page_heading']])
    print('missing agency:', [f['finding_id'] for f in findings if not f['agency']])
main()
