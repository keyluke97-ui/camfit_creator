/* eslint-disable @typescript-eslint/no-require-imports -- Node CLI 툴(.cjs)은 CommonJS require가 정상 */
// 프리미엄 협찬 월정산 대사 (읽기 전용 — Airtable·구글시트에 아무것도 쓰지 않는다)
//
// 하는 일:
//   ① 지정 월에 "저장(Created)"된 프리미엄 협찬 콘텐츠 건을 전부 뽑는다
//   ② 협찬 종류 오선택 의심 건을 찾는다 — 프리미엄 신청이 있는데 「캠핑장 예약」 등으로 저장 (SOP §3-①-2)
//   ③ 이중 정산 위험(중복 저장)을 검사한다 — 축1~3 + 현행 시트 기지급(축4, SOP §3-②-4)
//   ④ 등급별 협찬비 → 지급액을 계산한다 (개인 ×0.967 / 사업자 ×1.1)
//   ⑤ 계좌/성함/주민번호 결손·오염을 잡아낸다
//   ⑥ 현행 시트 『크리에이터정보』 ↔ Airtable 정산 정보 계좌 대조 (SOP §3-④)
//
// 실행: node tools/settlement/verify-month.cjs 2026-11
//   시트 대조까지 하려면 구글시트를 "파일 → 다운로드 → Microsoft Excel(.xlsx)"로 받아
//   그 경로를 2번째 인자로 넘긴다. (python3 + openpyxl 사용) 탭 이름으로 시트 종류를 알아서 고른다.
//   - 현행 시트(2026-11~)  「프리미엄협찬 정산_2026년」 → 『크리에이터정산』·『크리에이터정보』 탭
//     node tools/settlement/verify-month.cjs 2026-11 ~/Downloads/"프리미엄협찬 정산_2026년.xlsx"
//   - 아카이브 시트(~2026-10) 「프리미엄 협찬 정산(2026년)」 → 『콘텐츠 제작 완료』 탭
//
// ⚠️ 기준 날짜는 반드시 Created(저장일). 업로드 날짜로 필터하면 이중 지급이 난다.
// ⚠️ 시트는 반드시 .xlsx로 읽는다. 드라이브 MCP 텍스트 변환본은 뒤가 잘리고 캐시돼서
//    멀쩡한 행을 "누락"으로 오판한 사고가 있었다(2026-08-03).
// ⚠️ 주민등록번호 열은 시트에서 읽지 않는다 — 헤더 이름으로 필요한 열만 골라 읽는다.
//    계좌번호는 앞 3자리…뒤 4자리만 출력한다(비교는 숫자 전체로).
// 배경/설계: docs/SOP-프리미엄협찬-월정산-대사.md
// 픽스처 테스트: node --test tools/settlement/
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const REPO_ROOT = path.join(__dirname, '..', '..');
const PREMIUM = '프리미엄 협찬';

// ── 공용 헬퍼 ───────────────────────────────────────────
const first = (v) => (Array.isArray(v) ? v[0] : v);
const list = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]);
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const compact = (s) => String(s ?? '').replace(/\s+/g, '');
const digitsOnly = (s) => String(s ?? '').replace(/\D/g, '');
const won = (n) => (n == null ? '?' : Number(n).toLocaleString());
const monthOf = (dateStr) => String(dateStr || '').slice(0, 7);

// 계좌번호 마스킹 — 앞 3자리…뒤 4자리. 비교는 반드시 digitsOnly 전체로 할 것(SOP §4 2026-12 '계좌번호 앞자리만 다른 불일치')
function maskAccount(value) {
    const d = digitsOnly(value);
    if (!d) return '(없음)';
    if (d.length < 8) return `(${d.length}자리)`;
    return `${d.slice(0, 3)}…${d.slice(-4)}`;
}

// 두 숫자열이 처음 달라지는 자리(1부터). 같으면 0
function firstDiffPosition(a, b) {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i + 1;
    return 0;
}

function toNumber(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const n = Number(String(v).replace(/[,\s원]/g, ''));
    return Number.isFinite(n) && String(v).trim() !== '' ? n : null;
}

// 시트 등급 표기 → 3/2/1 (숫자·이름·이모지 모두 허용)
function parseTier(v) {
    if (v == null || v === '') return null;
    const n = toNumber(v);
    if (n != null) return n;
    const s = String(v);
    if (/아이콘|⭐/.test(s)) return 3;
    if (/파트너|✔/.test(s)) return 2;
    if (/라이징|🔥/.test(s)) return 1;
    return null;
}

// 시트 `정산 기준월`(="TEXT(A,"YYYY.MM")" → "2026.11") → "2026-11".
// 숫자로 들어오면 2026.1(1월? 10월?)이 모호하니 콘텐츠 제작 완료일 월로 대신한다.
function parseBasisMonth(basis, dateStr) {
    if (typeof basis === 'string') {
        const m = basis.match(/(\d{4})\D+(\d{1,2})/);
        if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
    }
    const d = String(dateStr || '').match(/^(\d{4})-(\d{2})/);
    return d ? `${d[1]}-${d[2]}` : '';
}

const settleKey = (campId, tier, fee) => `${campId || ''}|${tier ?? ''}|${fee ?? ''}`;

// 캠핑장명 핵심어 — 공백·기호·흔한 접미어(캠핑장/오토캠핑장/글램핑…)를 떼고 비교한다
const CAMP_SUFFIXES = ['오토캠핑장', '캠핑장', '글램핑장', '글램핑', '카라반', '야영장', '캠핑', '캠프'];
function campCore(name) {
    const base = String(name ?? '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
    let core = base;
    for (let changed = true; changed;) {
        changed = false;
        for (const suffix of CAMP_SUFFIXES) {
            if (core.length > suffix.length && core.endsWith(suffix)) {
                core = core.slice(0, -suffix.length);
                changed = true;
            }
        }
    }
    return core || base;
}

function campNamesOverlap(a, b) {
    const ca = campCore(a);
    const cb = campCore(b);
    if (ca.length < 2 || cb.length < 2) return false;
    return ca.includes(cb) || cb.includes(ca);
}

// 채널명 비교 키 — 대소문자·공백·기호 무시. "채널명(사용x)" → "채널명사용x"
const channelKey = (s) => String(s ?? '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

// 은행명 비교 키 — "IBK기업은행"·"기업" / "카카오뱅크"·"카카오" / "KB국민"·"국민은행"을 같게 본다
function bankKey(s) {
    return String(s ?? '').replace(/\s+/g, '').toUpperCase()
        .replace(/^(KB|NH|IBK|SC|BNK|DGB|KDB)/, '')
        .replace(/(은행|뱅크)$/, '');
}

// ── 검사 ① 협찬 종류 오선택 (SOP §3-①-2) ─────────────────
// contents:     지정 월 Created, 협찬 종류 ≠ 프리미엄 협찬 [{id, created, kind, creatorIds, channel, campNames}]
// applications: 프리미엄 신청 [{id, creatorIds, userIds, channel, campaignId, campaignName, appliedAt, cancelled}]
//               creatorIds = 신청 → 정산(유저) → `크리에이터 채널명 (크리에이터 명단)` 링크 id
// premiumPairs: 이미 프리미엄 콘텐츠가 있는 `${userId}|${campaignId}` 집합 (참고 표시용)
function findMisclassified({ contents, applications, premiumPairs = new Set() }) {
    const out = [];
    for (const content of contents) {
        const contentChannel = channelKey(content.channel);
        for (const application of applications) {
            // 같은 크리에이터: `크리에이터 명단` 링크 id 우선, 안 되면 채널명 정규화 일치
            let matchedBy = '';
            if (content.creatorIds.some((id) => application.creatorIds.includes(id))) matchedBy = '크리에이터 명단 링크';
            else if (contentChannel && contentChannel === channelKey(application.channel)) matchedBy = '채널명';
            if (!matchedBy) continue;
            if (!content.campNames.some((n) => campNamesOverlap(n, application.campaignName))) continue;
            out.push({
                content,
                application,
                matchedBy,
                alreadyHasPremium: application.userIds.some((u) => premiumPairs.has(`${u}|${application.campaignId}`)),
            });
        }
    }
    return out.sort((a, b) => a.content.created.localeCompare(b.content.created));
}

// ── 검사 ② 현행 시트 『크리에이터정산』 대조 + 기지급 (SOP §3-②-4) ──
// 키 = 캠핑장 레코드 id + 등급 + 협찬비. 성함은 키에 넣지 않는다 — 명의 교체(SOP §4 2026-12 치악신림 사례 — AT와 시트 성함이 다름)를 잡기 위해.
// 같은 캠페인에 같은 등급 크리에이터가 여럿이면 키가 겹치므로, "다른 달 시트 행 수 > 그 달들의 AT 저장 수"일 때만
// 기지급으로 단정하고, 아니면 "같은 키가 다른 달에도 있음(확인)"으로만 표시한다.
//
// targetRows:     AT 지정 월 프리미엄 [{id, created, camp, channel, name, campId, tier, fee, pay}]
// otherMonthRows: AT 다른 달 프리미엄 [{campId, tier, fee, created}]
// sheetRows:      시트 전체 행 [{date, basisMonth, name, camp, campId, tier, fee, pay}]
function reconcileCurrentSheet({ month, targetRows, otherMonthRows, sheetRows }) {
    const keyOf = (r) => settleKey(r.campId, r.tier, r.fee);
    const sheetMonths = new Set(sheetRows.map((s) => s.basisMonth).filter(Boolean));

    const monthPool = new Map();
    for (const s of sheetRows) {
        if (s.basisMonth !== month) continue;
        if (!monthPool.has(keyOf(s))) monthPool.set(keyOf(s), []);
        monthPool.get(keyOf(s)).push(s);
    }

    const matched = [];
    const leftovers = [];
    for (const at of [...targetRows].sort((a, b) => a.created.localeCompare(b.created))) {
        const pool = monthPool.get(keyOf(at)) || [];
        if (!pool.length) { leftovers.push(at); continue; }
        // 같은 키가 여러 행이면 성함이 같은 행부터 짝짓는다
        const idx = Math.max(0, pool.findIndex((s) => compact(s.name) === compact(at.name)));
        const [sheet] = pool.splice(idx, 1);
        const diffs = [];
        if (compact(sheet.name) !== compact(at.name)) diffs.push(`성함 시트 ${sheet.name || '(빈칸)'} vs AT ${at.name || '(빈칸)'}`);
        if (sheet.pay != null && at.pay != null && sheet.pay !== at.pay) diffs.push(`지급액 시트 ${won(sheet.pay)} vs 기대 ${won(at.pay)}`);
        if (sheet.date && sheet.date !== at.created) diffs.push(`완료일 시트 ${sheet.date} vs Created ${at.created}`);
        matched.push({ at, sheet, diffs });
    }

    const alreadyPaid = [];
    const sameKeyElsewhere = [];
    const missing = [];
    const byKey = new Map();
    for (const at of leftovers) {
        if (!byKey.has(keyOf(at))) byKey.set(keyOf(at), []);
        byKey.get(keyOf(at)).push(at);
    }
    for (const [key, ats] of byKey) {
        const otherSheet = sheetRows.filter((s) => keyOf(s) === key && s.basisMonth && s.basisMonth !== month);
        const otherAt = otherMonthRows.filter((r) => keyOf(r) === key
            && monthOf(r.created) !== month && sheetMonths.has(monthOf(r.created)));
        let excess = otherSheet.length - otherAt.length;
        // 표시용: 같은 달 AT 저장건으로 설명되는 시트 행(그 달 본인 몫)을 빼고 남는 행이 "이번 건을 대신 지급한 행" 후보
        const unexplained = [...otherSheet];
        for (const r of otherAt) {
            const i = unexplained.findIndex((s) => s.basisMonth === monthOf(r.created));
            if (i >= 0) unexplained.splice(i, 1);
        }
        const paidAs = unexplained.length ? unexplained : otherSheet;
        for (const at of ats) {
            if (excess > 0) { alreadyPaid.push({ at, sheetRows: paidAs }); excess--; }
            else if (otherSheet.length) sameKeyElsewhere.push({ at, sheetRows: otherSheet });
            else missing.push(at);
        }
    }

    const sheetOnly = [...monthPool.values()].flat();
    return { matched, alreadyPaid, sameKeyElsewhere, missing, sheetOnly };
}

// ── 검사 ③ 계좌 대조 (SOP §3-④) ─────────────────────────
// people:   지정 월 정산 대상자 [{name, channels:[], bank, holder, acct, bizType, bizNo}] — Airtable 정산(유저) 값
// infoRows: 시트 『크리에이터정보』 [{channel, type, name, bizName, bizNo, bank, holder, acct, acctWasNumber}]
// 반환 문자열엔 계좌 전체 숫자를 넣지 않는다(마스킹).
function findInfoRow(person, infoRows) {
    const byName = infoRows.filter((i) => compact(i.name) && compact(i.name) === compact(person.name));
    const personChannels = person.channels.map(channelKey).filter((c) => c.length >= 2);
    const channelHit = (i) => {
        const c = channelKey(i.channel);
        return c.length >= 2 && personChannels.some((p) => p.includes(c) || c.includes(p));
    };
    if (byName.length) return { info: byName.find(channelHit) || byName[0], matchedBy: '이름', sameName: byName.length };
    const byChannel = infoRows.find(channelHit);
    if (byChannel) return { info: byChannel, matchedBy: '채널명', sameName: 1 };
    const bizNo = digitsOnly(person.bizNo);
    const byBizNo = bizNo && infoRows.find((i) => digitsOnly(i.bizNo) === bizNo);
    if (byBizNo) return { info: byBizNo, matchedBy: '사업자번호', sameName: 1 };
    return null;
}

function compareAccounts({ people, infoRows }) {
    const mismatches = [];
    const notFound = [];
    let okCount = 0;
    for (const person of people) {
        const hit = findInfoRow(person, infoRows);
        if (!hit) { notFound.push(person); continue; }
        const { info } = hit;
        const diffs = [];
        if (bankKey(info.bank) !== bankKey(person.bank)) diffs.push(`은행 시트 ${info.bank || '(빈칸)'} vs AT ${person.bank || '(빈칸)'}`);
        if (compact(info.holder) !== compact(person.holder)) diffs.push(`예금주 시트 ${info.holder || '(빈칸)'} vs AT ${person.holder || '(빈칸)'}`);
        const sheetAcct = digitsOnly(info.acct);
        const atAcct = digitsOnly(person.acct);
        if (sheetAcct !== atAcct) {
            let note = `${firstDiffPosition(sheetAcct, atAcct)}번째 자리부터 다름`;
            if (info.acctWasNumber && atAcct.endsWith(sheetAcct) && /^0+$/.test(atAcct.slice(0, atAcct.length - sheetAcct.length))) {
                note = '시트 셀이 숫자형이라 앞자리 0이 빠졌을 수 있음';
            }
            diffs.push(`계좌 시트 ${maskAccount(sheetAcct)} vs AT ${maskAccount(atAcct)} (${note})`);
        }
        if (compact(info.type) && compact(person.bizType) && compact(info.type) !== compact(person.bizType)) {
            diffs.push(`구분 시트 ${info.type} vs AT ${person.bizType}`);
        }
        if (compact(person.bizType) === '사업자' && digitsOnly(info.bizNo) && digitsOnly(person.bizNo)
            && digitsOnly(info.bizNo) !== digitsOnly(person.bizNo)) {
            diffs.push('사업자번호 시트 ≠ AT');
        }
        if (diffs.length) mismatches.push({ person, info, matchedBy: hit.matchedBy, sameName: hit.sameName, diffs });
        else okCount++;
    }
    return { mismatches, notFound, okCount };
}

// ── .xlsx 읽기 (python3 + openpyxl) ─────────────────────
// 현행 시트면 {kind:'current', settle:{rows}, info:{rows}|null}, 아카이브면 {kind:'archive', rows}
// 현행 시트는 헤더 이름으로 필요한 열만 골라 읽는다 → 주민등록번호·연락처·이메일 열은 건드리지 않는다.
const XLSX_READER = `
import openpyxl, datetime, json, re, sys
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
ym = sys.argv[2]

def key(h):
    return re.sub(r'\\s+', '', str(h or ''))

def val(v):
    if isinstance(v, datetime.datetime): return v.strftime('%Y-%m-%d')
    if isinstance(v, datetime.date): return v.isoformat()
    if isinstance(v, float) and v.is_integer(): return int(v)
    if isinstance(v, str): return v.strip()
    return v

def pick(ws, required, wanted, text_cols=()):
    for hr in range(1, 6):
        hdr = {}
        for c in range(1, ws.max_column + 1):
            hdr.setdefault(key(ws.cell(row=hr, column=c).value), c)
        if all(k in hdr for k in required):
            break
    else:
        return None
    cols = {}
    for name, alts in wanted:
        c = next((hdr[a] for a in alts if a in hdr), None)
        if c: cols[name] = c
    rows = []
    for r in range(hr + 1, ws.max_row + 1):
        rec = {}
        for name, c in cols.items():
            v = ws.cell(row=r, column=c).value
            if name in text_cols and isinstance(v, (int, float)) and not isinstance(v, bool):
                rec[name + 'WasNumber'] = True
                v = str(int(v))
            rec[name] = val(v)
        if all(rec.get(n) in (None, '') for n in cols):
            continue
        rows.append(rec)
    return {'headerRow': hr, 'columns': sorted(cols), 'rows': rows}

SETTLE = [('date', ['콘텐츠제작완료일']), ('basis', ['정산기준월']), ('name', ['성함']), ('bizName', ['사업자명']),
          ('bizType', ['개인/사업자']), ('camp', ['캠핑장이름']), ('campId', ['캠핑장레코드id']),
          ('tier', ['크리에이터등급']), ('support', ['지원여부']), ('fee', ['협찬비(크리에이터)', '협찬비']),
          ('pay', ['지급액']), ('commission', ['캠핏수수료']), ('confirmed', ['정산정보확인'])]
INFO = [('channel', ['크리에이터명/채널명']), ('type', ['구분']), ('name', ['이름']), ('bizName', ['사업자명']),
        ('bizNo', ['사업자등록번호']), ('bank', ['은행명']), ('holder', ['예금주']), ('acct', ['계좌번호'])]

settle_ws = next((w for w in wb.worksheets if w.title.strip() == '크리에이터정산'), None)
settle = pick(settle_ws, ['정산기준월', '캠핑장레코드id'], SETTLE) if settle_ws else None
if settle:
    info_ws = next((w for w in wb.worksheets if w.title.strip() == '크리에이터정보'), None)
    info = pick(info_ws, ['이름', '계좌번호'], INFO, text_cols=('acct', 'bizNo')) if info_ws else None
    print(json.dumps({'kind': 'current', 'settle': settle, 'info': info}, ensure_ascii=False, default=str))
    sys.exit()

ws = next((w for w in wb.worksheets if '콘텐츠 제작 완료' in w.title), None)
if ws is None:
    print(json.dumps({'error': '현행 『크리에이터정산』·아카이브 『콘텐츠 제작 완료』 탭을 모두 찾지 못했습니다. 탭 목록=' + str(wb.sheetnames)}, ensure_ascii=False)); sys.exit()
out = []
for r in ws.iter_rows(min_row=2, values_only=True):
    d = r[0]
    if not isinstance(d, datetime.datetime) or d.strftime('%Y-%m') != ym:
        continue
    out.append({'date': d.strftime('%Y-%m-%d'), 'camp': str(r[8] or '').strip(), 'channel': str(r[9] or '').strip(),
                'name': str(r[2] or '').strip(), 'tier': r[12], 'fee': r[13], 'commission': r[14],
                'pay': r[15], 'basisDate': r[1], 'bizNo': r[21], 'confirmed': r[22]})
print(json.dumps({'kind': 'archive', 'rows': out}, ensure_ascii=False, default=str))
`;

// CHANGED: 현행 시트(『크리에이터정산』·『크리에이터정보』) 지원 추가 — 아카이브 『콘텐츠 제작 완료』 읽기는 그대로 유지
function readWorkbook(xlsxPath, ym) {
    const raw = execFileSync('python3', ['-c', XLSX_READER, xlsxPath, ym], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const parsed = JSON.parse(raw);
    if (parsed.error) throw new Error(parsed.error);
    return parsed;
}

function toSheetRows(settle) {
    return settle.rows.map((r) => ({
        date: typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : '',
        basisMonth: parseBasisMonth(r.basis, r.date),
        name: norm(r.name),
        bizType: norm(r.bizType),
        camp: norm(r.camp),
        campId: norm(r.campId),
        tier: parseTier(r.tier),
        support: norm(r.support),
        fee: toNumber(r.fee),
        pay: toNumber(r.pay),
        commission: toNumber(r.commission),
        confirmed: norm(r.confirmed),
    })).filter((r) => r.campId || r.camp || r.fee != null);
}

function toInfoRows(info) {
    return (info?.rows || []).map((r) => ({
        channel: norm(r.channel),
        type: norm(r.type),
        name: norm(r.name),
        bizName: norm(r.bizName),
        bizNo: String(r.bizNo ?? ''),
        bank: norm(r.bank),
        holder: norm(r.holder),
        acct: String(r.acct ?? ''),
        acctWasNumber: Boolean(r.acctWasNumber),
    })).filter((r) => r.name || r.channel);
}

// ── Airtable ────────────────────────────────────────────
function loadEnv() {
    const env = {};
    for (const line of fs.readFileSync(path.join(REPO_ROOT, '.env.local'), 'utf8').split('\n')) {
        const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    return env;
}

// 등급별 협찬비: 3=⭐️아이콘 / 2=✔️파트너 / 1=🔥라이징
function tierFee(r) {
    const t = first(r.get('등급화 (from 크리에이터 명단)'));
    const field = t === 3 ? '⭐️ 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)'
        : t === 2 ? '✔️ 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)'
        : t === 1 ? '🔥 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)' : null;
    return { tier: t, fee: field ? first(r.get(field)) : null };
}

// 개인: 원천징수 3.3% 공제 / 사업자: 부가세 10% 가산
function payout(fee, bizType) {
    if (fee == null) return null;
    return bizType === '사업자' ? Math.round(fee * 1.1) : Math.round(fee * 0.967);
}

// CHANGED: 행 변환을 함수로 분리 — 다른 달 프리미엄 건도 같은 모양으로 만들어 기지급 판정(축4)에 쓴다
function toRow(r) {
    const { tier, fee } = tierFee(r);
    const bizType = first(r.get('개인 / 사업자 (from 프리미엄 협찬을 신청했나요?)')) || '';
    return {
        id: r.id,
        created: String(r.get('Created') || '').slice(0, 10),
        uploaded: String(r.get('업로드 날짜') || '').slice(0, 10),
        camp: norm(first(r.get('숙소 이름을 적어주세요. (from 캠지기 모집 폼)'))),
        campId: first(r.get('캠핑장 레코드 id (from 프리미엄 협찬 캠핑장 이름) 2')) || '',
        channel: norm(first(r.get('크리에이터 채널명 (from 크리에이터 명단)'))),
        userId: first(r.get('프리미엄 협찬을 신청했나요?')) || '',
        name: norm(first(r.get('이름 (from 프리미엄 협찬을 신청했나요?)'))),
        holder: norm(first(r.get('예금주 (from 프리미엄 협찬을 신청했나요?)'))),
        rrn: first(r.get('주민등록번호 (from 프리미엄 협찬을 신청했나요?)')) || '',
        bank: first(r.get('은행 (from 프리미엄 협찬을 신청했나요?)')) || '',
        acct: String(first(r.get('계좌번호 (from 프리미엄 협찬을 신청했나요?)')) || ''),
        bizNo: String(first(r.get('사업자 번호 (from 프리미엄 협찬을 신청했나요?)')) || ''),
        phone: first(r.get('연락처 (from 프리미엄 협찬을 신청했나요?)')) || '',
        link: norm(r.get('콘텐츠 링크')),
        bizType, tier, fee,
        commission: first(r.get('캠핏수수료 (from 프리미엄 협찬 캠핑장 이름)')),
        pay: payout(fee, bizType),
    };
}

async function main() {
    const month = process.argv[2];
    const sheetFile = process.argv[3];
    if (!/^\d{4}-\d{2}$/.test(month || '')) {
        console.error('사용법: node tools/settlement/verify-month.cjs YYYY-MM [정산시트.xlsx]');
        process.exit(1);
    }

    const Airtable = require(path.join(REPO_ROOT, 'node_modules/airtable'));
    const env = loadEnv();
    const base = new Airtable({ apiKey: env.AIRTABLE_ACCESS_TOKEN }).base(env.AIRTABLE_BASE_ID);

    // 시트를 먼저 읽는다 — 파일 문제면 Airtable 조회 전에 바로 멈춘다
    const workbook = sheetFile ? readWorkbook(sheetFile, month) : null;

    // CHANGED: 오선택 검사용으로 신청·정산(유저)·캠페인 테이블도 함께 읽는다(읽기 전용)
    const [records, applicationRecords, userRecords, campaignRecords] = await Promise.all([
        base(env.AIRTABLE_CONTENT_UPLOAD_TABLE_ID).select().all(),
        base(env.AIRTABLE_APPLICATION_TABLE_ID).select({
            fields: ['크리에이터 채널명', '크리에이터 채널명(프리미엄 협찬 신청)', '숙소 이름 (유료 오퍼)', '예약 취소/변경', '신청 날짜'],
        }).all(),
        base(env.AIRTABLE_USER_TABLE_ID).select({ fields: ['크리에이터 채널명 (크리에이터 명단)'] }).all(),
        base(env.AIRTABLE_CAMPAIGN_TABLE_ID).select({ fields: ['숙소 이름을 적어주세요.'] }).all(),
    ]);

    const premium = records.filter((r) => r.get('협찬의 종류를 골라주세요') === PREMIUM);
    const allPremiumRows = premium.map(toRow);
    const rows = allPremiumRows.filter((x) => monthOf(x.created) === month).sort((a, b) => a.created.localeCompare(b.created));
    const otherMonthRows = allPremiumRows.filter((x) => monthOf(x.created) !== month);

    // 인별 최초 저장월
    const firstSeen = new Map();
    for (const x of allPremiumRows) {
        if (!x.name) continue;
        if (!firstSeen.has(x.name) || x.created < firstSeen.get(x.name)) firstSeen.set(x.name, x.created);
    }

    console.log(`\n=== ${month} 정산 대상 (Created 기준) — ${rows.length}건 ===\n`);
    for (const x of rows) {
        console.log(`${x.created} | ${x.camp} / ${x.channel} | ${x.name}(${x.bizType}) | 등급${x.tier} | 협찬비 ${won(x.fee)} | 수수료 ${won(x.commission)} | 지급액 ${won(x.pay)}`);
    }

    // ── ① 협찬 종류 오선택 (SOP §3-①-2) ────────────────────
    console.log('\n=== 🔎 협찬 종류 오선택 의심 (프리미엄 신청이 있는데 다른 종류로 저장) ===');
    const recentMonths = [...new Set(premium.map((r) => monthOf(r.get('Created'))))].filter((m) => m && m <= month).sort().slice(-4);
    console.log(`월별 프리미엄 저장 건수: ${recentMonths.map((m) => `${m} ${premium.filter((r) => monthOf(r.get('Created')) === m).length}건`).join(' · ')}  ← 갑자기 줄면 특히 의심`);
    const userCreatorIds = new Map(userRecords.map((u) => [u.id, list(u.get('크리에이터 채널명 (크리에이터 명단)'))]));
    const campaignNames = new Map(campaignRecords.map((c) => [c.id, norm(c.get('숙소 이름을 적어주세요.'))]));
    const applications = applicationRecords.map((a) => {
        const userIds = list(a.get('크리에이터 채널명(프리미엄 협찬 신청)'));
        const campaignId = first(a.get('숙소 이름 (유료 오퍼)')) || '';
        return {
            id: a.id,
            userIds,
            creatorIds: [...new Set(userIds.flatMap((u) => userCreatorIds.get(u) || []))],
            channel: norm(a.get('크리에이터 채널명')),
            campaignId,
            campaignName: campaignNames.get(campaignId) || '',
            appliedAt: String(a.get('신청 날짜') || '').slice(0, 10),
            cancelled: a.get('예약 취소/변경') === '취소',
        };
    }).filter((a) => a.campaignId);
    const otherKindContents = records
        .filter((r) => monthOf(r.get('Created')) === month && r.get('협찬의 종류를 골라주세요') !== PREMIUM)
        .map((r) => ({
            id: r.id,
            created: String(r.get('Created') || '').slice(0, 10),
            kind: r.get('협찬의 종류를 골라주세요') || '(빈칸)',
            creatorIds: list(r.get('크리에이터 명단')),
            channel: norm(r.get('채널명')) || norm(first(r.get('크리에이터 채널명 (from 크리에이터 명단)'))),
            campNames: list(r.get('캠핑장명 (from 캠핑장 이름 OR 캠핑 용품 이름)')).map(norm),
        }));
    const premiumPairs = new Set(allPremiumRows.filter((x) => x.userId && x.campId).map((x) => `${x.userId}|${x.campId}`));
    const misclassified = findMisclassified({ contents: otherKindContents, applications, premiumPairs });
    for (const m of misclassified) {
        const notes = [`매칭: ${m.matchedBy}`];
        if (m.application.cancelled) notes.push('신청 취소됨');
        if (m.alreadyHasPremium) notes.push('이 신청 건 프리미엄 콘텐츠 이미 있음 — 일반 예약일 수 있음');
        console.log(`- ${m.content.created} 「${m.content.kind}」 ${m.content.channel} @ ${m.content.campNames.join(', ')} ↔ 프리미엄 신청 ${m.application.campaignName}(신청 ${m.application.appliedAt || '?'}) | 콘텐츠 ${m.content.id} / 신청 ${m.application.id} (${notes.join(', ')})`);
    }
    console.log(misclassified.length
        ? '→ 크리에이터 확인 후 기존 콘텐츠 레코드를 정정(재제출 X, SOP §3-①-2). 정정 전 원래 값 기록'
        : `(이상 없음 — 다른 종류 저장 ${otherKindContents.length}건 대조)`);

    // ── 현행 시트 대조는 축4·계좌 대조에 쓰이므로 먼저 계산 ──
    const current = workbook?.kind === 'current' ? workbook : null;
    const sheetRows = current ? toSheetRows(current.settle) : [];
    const recon = current ? reconcileCurrentSheet({ month, targetRows: rows, otherMonthRows, sheetRows }) : null;
    const excludedIds = new Set((recon?.alreadyPaid || []).map((p) => p.at.id));

    // ── 중복 저장 검사 (이중 정산 방지) ─────────────────────────
    console.log('\n=== 🚨 중복 저장 검사 ===');
    let dup = 0;

    // 축1: 동일 크리에이터 + 동일 캠페인 레코드 (전체 기간)
    const pair = new Map();
    for (const r of premium) {
        const ch = norm(first(r.get('크리에이터 채널명 (from 크리에이터 명단)')));
        const cid = first(r.get('캠핑장 레코드 id (from 프리미엄 협찬 캠핑장 이름) 2')) || '(없음)';
        const k = ch + '||' + cid;
        if (!pair.has(k)) pair.set(k, []);
        pair.get(k).push(r);
    }
    for (const [, group] of pair) {
        if (group.length < 2) continue;
        if (!group.some((r) => monthOf(r.get('Created')) === month)) continue;
        dup++;
        console.log(`[동일 크리에이터+캠페인] ${norm(first(group[0].get('크리에이터 채널명 (from 크리에이터 명단)')))} @ ${norm(first(group[0].get('숙소 이름을 적어주세요. (from 캠지기 모집 폼)')))}`);
        for (const r of group) console.log(`   · ${String(r.get('Created')).slice(0, 10)} | ${r.get('콘텐츠 링크')} | ${r.id}`);
    }

    // 축2: 동일 콘텐츠 링크
    const byLink = new Map();
    for (const r of premium) {
        const l = norm(r.get('콘텐츠 링크'));
        if (!l) continue;
        if (!byLink.has(l)) byLink.set(l, []);
        byLink.get(l).push(r);
    }
    for (const [l, group] of byLink) {
        if (group.length < 2) continue;
        if (!group.some((r) => monthOf(r.get('Created')) === month)) continue;
        dup++;
        console.log(`[동일 링크] ${l}`);
        for (const r of group) console.log(`   · ${String(r.get('Created')).slice(0, 10)} | ${r.id}`);
    }

    // 축3: 월 경계 — Created와 업로드 날짜의 월이 다른 건 (지난달 정산분과 겹칠 수 있음)
    const edge = rows.filter((x) => x.uploaded && monthOf(x.uploaded) !== month);
    if (edge.length) {
        dup++;
        console.log('[월 경계 주의] Created와 업로드 날짜의 월이 다름 — 지난달 원장에 이미 있는지 직접 확인할 것');
        for (const x of edge) console.log(`   · 저장 ${x.created} / 업로드 ${x.uploaded} | ${x.camp} / ${x.channel}`);
    }

    // CHANGED: 축4 — 현행 시트에 같은 캠핑장 레코드 id + 등급 + 협찬비가 다른 정산기준월로 이미 있음 (SOP §3-②-4)
    if (recon) {
        for (const p of recon.alreadyPaid) {
            dup++;
            const paid = p.sheetRows.map((s) => `${s.basisMonth}분 ${s.name || '(성함 빈칸)'}(완료일 ${s.date || '?'})`).join(', ');
            console.log(`[이미 다른 달 지급 → 제외] ${p.at.created} ${p.at.camp} / ${p.at.channel} (${p.at.name}) 등급${p.at.tier} ${won(p.at.fee)} → 시트 ${paid}`);
        }
        for (const p of recon.sameKeyElsewhere) {
            dup++;
            const rowsText = p.sheetRows.map((s) => `${s.basisMonth}분 ${s.name || '(성함 빈칸)'}`).join(', ');
            console.log(`[같은 키가 다른 달에도 있음 — 다른 크리에이터일 수 있어 확인] ${p.at.created} ${p.at.camp} / ${p.at.channel} (${p.at.name}) 등급${p.at.tier} ${won(p.at.fee)} → 시트 ${rowsText}`);
        }
    } else {
        console.log('(축4 기지급 검사는 현행 시트 .xlsx를 2번째 인자로 줄 때 수행)');
    }
    if (!dup) console.log('(이상 없음)');

    // ── 데이터 결손·오염 ────────────────────────────────────
    console.log('\n=== ⚠️ 지급정보 점검 ===');
    let bad = 0;
    for (const x of rows) {
        const issues = [];
        if (!x.campId) issues.push('캠핑장 레코드 id 없음');
        if (x.fee == null) issues.push(`협찬비 산출 불가(등급=${x.tier})`);
        if (!x.rrn) issues.push('주민등록번호 없음');
        if (!x.bank) issues.push('은행 없음');
        if (!x.acct) issues.push('계좌번호 없음');
        // CHANGED: 계좌 원문 대신 마스킹 + 섞인 문자만 표시
        if (/[가-힣]/.test(x.acct)) issues.push(`계좌번호에 한글 포함 (${maskAccount(x.acct)} + "${x.acct.replace(/[\d\s-]/g, '')}")`);
        if (x.name && x.holder && x.name !== x.holder) issues.push(`성함(${x.name}) ≠ 예금주(${x.holder})`);
        if (issues.length) { bad++; console.log(`- ${x.camp} / ${x.channel}: ${issues.join(' / ')}`); }
    }
    if (!bad) console.log('(이상 없음)');

    // ── 인별 집계 ───────────────────────────────────────────
    console.log('\n=== 👤 인별 합계 (시트 『크리에이터정산 요약』 대조용) ===');
    const byPerson = new Map();
    for (const x of rows) {
        if (!byPerson.has(x.name)) {
            byPerson.set(x.name, {
                name: x.name, fee: 0, pay: 0, biz: x.bizType, bank: x.bank, acct: x.acct, holder: x.holder,
                bizNo: x.bizNo, channels: new Set(), camps: [], payable: 0,
            });
        }
        const e = byPerson.get(x.name);
        e.channels.add(x.channel);
        e.camps.push(excludedIds.has(x.id) ? `${x.camp}(기지급 제외)` : x.camp);
        if (excludedIds.has(x.id)) continue;
        e.payable++;
        e.fee += x.fee || 0;
        e.pay += x.pay || 0;
    }
    for (const [nm, e] of byPerson) {
        // CHANGED: 첫 정산자(통장사본) 판단은 2026-12부터 드라이브 폴더 기준(SOP §3-④) → 표시만 "첫 프리미엄 저장"으로 바꿈
        const isFirst = monthOf(firstSeen.get(nm)) === month;
        // CHANGED: 계좌번호는 마스킹 출력
        console.log(`${isFirst ? '🆕첫 프리미엄 저장 ' : '                   '}${nm}(${e.biz}) | 협찬비 ${won(e.fee)} → 지급액 ${won(e.pay)} | ${e.bank} ${maskAccount(e.acct)} 예금주 ${e.holder} | ${e.camps.join(', ')}`);
    }
    console.log('※ 정산 서류 요청 (a)/(b) 갈래는 드라이브 「크리에이터 정산 정보」 성함 폴더 유무로 판단 (SOP §3-④)');

    // ── 시트 대조 (선택) ────────────────────────────────────
    if (workbook?.kind === 'archive') {
        console.log('\n=== 📄 아카이브 정산시트(.xlsx) 『콘텐츠 제작 완료』 대조 ===');
        const archiveRows = workbook.rows;
        console.log(`시트 ${archiveRows.length}행 vs 에어테이블 ${rows.length}건`);

        const pool = new Map();
        for (const s of archiveRows) pool.set(norm(s.camp) + '||' + norm(s.channel), s);

        const missing = [];
        let mismatch = 0;
        for (const x of rows) {
            const k = x.camp + '||' + x.channel;
            const s = pool.get(k);
            if (!s) { missing.push(x); continue; }
            const p = [];
            if (Number(s.fee) !== Number(x.fee)) p.push(`협찬비 시트 ${won(s.fee)} vs AT ${won(x.fee)}`);
            if (Number(s.commission) !== Number(x.commission)) p.push(`수수료 시트 ${won(s.commission)} vs AT ${won(x.commission)}`);
            if (Number(s.tier) !== Number(x.tier)) p.push(`등급 시트 ${s.tier} vs AT ${x.tier}`);
            if (s.date !== x.created) p.push(`저장일 시트 ${s.date} vs AT ${x.created}`);
            if (p.length) { mismatch++; console.log(`⚠ 값 불일치 ${x.camp} / ${x.channel}: ${p.join(', ')}`); }
            pool.delete(k);
        }
        console.log('\n[시트에 누락 — 시트에 추가할 것]');
        console.log(missing.length ? missing.map((x) => `- ${x.created} ${x.camp} / ${x.channel} (${x.name}) 지급액 ${won(x.pay)}`).join('\n') : '(없음)');
        console.log('\n[시트에만 있음 — 원인 확인 전 지급 금지]');
        console.log(pool.size ? [...pool.keys()].map((k) => '- ' + k).join('\n') : '(없음)');
        if (!missing.length && !pool.size && !mismatch) console.log('\n✅ 행·값 전부 일치');

        // 파생 열 공란 점검 — 행이 있어도 이게 비면 이체 금액이 없다
        console.log('\n[파생 열 공란 점검]');
        const cols = [['pay', '지급액'], ['basisDate', '정산 기준일'], ['bizNo', '사업자번호(캠핑장)'], ['confirmed', '정산 정보 확인']];
        for (const [k, label] of cols) {
            const empty = archiveRows.filter((s) => s[k] === null || s[k] === '' || s[k] === 'None').length;
            console.log(`  ${empty ? '⚠' : ' '} ${label}: 공란 ${empty}/${archiveRows.length}`);
        }
    } else if (current) {
        // CHANGED: 현행 시트 『크리에이터정산』 대조 — 키는 캠핑장 레코드 id + 등급 + 협찬비 (성함은 명의 교체 때문에 키에서 뺌)
        const monthLabel = month.replace('-', '.');
        const monthSheet = sheetRows.filter((s) => s.basisMonth === month);
        console.log(`\n=== 📄 현행 시트 『크리에이터정산』 대조 (키: 캠핑장 레코드 id + 등급 + 협찬비) ===`);
        console.log(`시트 정산기준월 ${monthLabel} ${monthSheet.length}행 vs 에어테이블 ${rows.length}건 (시트 전체 ${sheetRows.length}행, 헤더 ${current.settle.headerRow}행)`);
        const withDiffs = recon.matched.filter((m) => m.diffs.length);
        console.log(`\n[일치] ${recon.matched.length}건${withDiffs.length ? ` — 그중 값 차이 ${withDiffs.length}건` : ''}`);
        for (const m of withDiffs) console.log(`⚠ ${m.at.camp} / ${m.at.channel}: ${m.diffs.join(', ')}`);
        console.log('\n[이미 다른 달 지급 → 이번 달 제외]');
        console.log(recon.alreadyPaid.length ? recon.alreadyPaid.map((p) => `- ${p.at.created} ${p.at.camp} / ${p.at.channel} (${p.at.name}) → 시트 ${p.sheetRows.map((s) => `${s.basisMonth}분 ${s.name}`).join(', ')}`).join('\n') : '(없음)');
        console.log('\n[시트에 없음 — 시트에 추가할 것]');
        console.log(recon.missing.length ? recon.missing.map((x) => `- ${x.created} ${x.camp} / ${x.channel} (${x.name}) ${x.campId} 등급${x.tier} 협찬비 ${won(x.fee)} 지급액 ${won(x.pay)}`).join('\n') : '(없음)');
        if (recon.sameKeyElsewhere.length) {
            console.log('\n[시트에 없지만 같은 키가 다른 달에 있음 — 확인 후 추가 또는 제외]');
            console.log(recon.sameKeyElsewhere.map((p) => `- ${p.at.created} ${p.at.camp} / ${p.at.channel} (${p.at.name}) → 시트 ${p.sheetRows.map((s) => `${s.basisMonth}분 ${s.name}`).join(', ')}`).join('\n'));
        }
        console.log(`\n[시트 ${monthLabel}분에만 있음 — 원인 확인 전 지급 금지]`);
        console.log(recon.sheetOnly.length ? recon.sheetOnly.map((s) => `- ${s.date} ${s.camp} / ${s.name} ${s.campId} 등급${s.tier} 협찬비 ${won(s.fee)}`).join('\n') : '(없음)');

        console.log(`\n[${monthLabel}분 시트 행 공란 점검]`);
        for (const [k, label] of [['pay', '지급액(N)'], ['campId', '캠핑장 레코드 id(H)'], ['confirmed', '정산 정보 확인(Q)']]) {
            const empty = monthSheet.filter((s) => s[k] == null || s[k] === '').length;
            console.log(`  ${empty ? '⚠' : ' '} ${label}: 공란 ${empty}/${monthSheet.length}`);
        }

        // ── 계좌 대조 (SOP §3-④) ─────────────────────────────
        console.log('\n=== 🏦 계좌 대조 (『크리에이터정보』 ↔ Airtable 정산 정보, 숫자 전체 비교 · 출력은 마스킹) ===');
        if (!current.info) {
            console.log('⚠ 『크리에이터정보』 탭(이름·계좌번호 헤더)을 찾지 못해 건너뜀');
        } else {
            const people = [...byPerson.values()].filter((e) => e.payable > 0).map((e) => ({
                name: e.name, channels: [...e.channels], bank: e.bank, holder: e.holder, acct: e.acct, bizType: e.biz, bizNo: e.bizNo,
            }));
            const accounts = compareAccounts({ people, infoRows: toInfoRows(current.info) });
            for (const m of accounts.mismatches) {
                const via = m.matchedBy === '이름' ? (m.sameName > 1 ? `, 동명 ${m.sameName}행` : '') : `, ${m.matchedBy}으로 매칭 — 시트 이름 ${m.info.name || '(빈칸)'}`;
                console.log(`🚨 ${m.person.name}(${m.person.channels.join('/')}${via}): ${m.diffs.join(' / ')}`);
            }
            if (accounts.mismatches.length) console.log('→ 통장사본 기준으로 확정 → 정산 담당자·재무에게 알림, Airtable도 정정 (SOP §3-④)');
            for (const p of accounts.notFound) {
                console.log(`ℹ️ 『크리에이터정보』에 없음: ${p.name}(${p.channels.join('/')}) → 정산 서류 (b) 대상일 수 있음 — 드라이브 폴더 확인`);
            }
            console.log(`(일치 ${accounts.okCount}명 / 불일치 ${accounts.mismatches.length}명 / 시트에 없음 ${accounts.notFound.length}명)`);
        }
    } else {
        console.log('\n(정산시트를 .xlsx로 받아 2번째 인자로 주면 시트 대조·기지급·계좌 대조까지 수행합니다)');
    }

    const sum = (xs) => xs.reduce((a, x) => ({ fee: a.fee + (x.fee || 0), pay: a.pay + (x.pay || 0), com: a.com + (x.commission || 0) }), { fee: 0, pay: 0, com: 0 });
    const t = sum(rows);
    console.log(`\n=== 합계 ===\n건수 ${rows.length} / 협찬비 ${won(t.fee)} / 지급액 ${won(t.pay)} / 캠핏수수료 ${won(t.com)}`);
    if (excludedIds.size) {
        const payable = rows.filter((x) => !excludedIds.has(x.id));
        const p = sum(payable);
        const people = new Set(payable.map((x) => x.name)).size;
        console.log(`기지급 ${excludedIds.size}건 제외 후 (슬랙 공유용): 인원 ${people}명 / 건수 ${payable.length} / 협찬비 ${won(p.fee)} / 지급액 ${won(p.pay)} / 캠핏수수료 ${won(p.com)}`);
    }
}

if (require.main === module) {
    main().catch((e) => { console.error('조회 실패:', e.message); process.exit(1); });
}

module.exports = {
    maskAccount,
    firstDiffPosition,
    parseBasisMonth,
    parseTier,
    toNumber,
    campCore,
    campNamesOverlap,
    channelKey,
    bankKey,
    findMisclassified,
    reconcileCurrentSheet,
    compareAccounts,
    readWorkbook,
    toSheetRows,
    toInfoRows,
};
