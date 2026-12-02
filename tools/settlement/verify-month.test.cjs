/* eslint-disable @typescript-eslint/no-require-imports -- Node 내장 테스트(.cjs)는 CommonJS require가 정상 */
// verify-month.cjs 픽스처 테스트 — 네트워크·Airtable·구글시트 접근 없음
// 실행: node --test tools/settlement/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
    maskAccount, parseBasisMonth, parseTier, campNamesOverlap, bankKey,
    findMisclassified, reconcileCurrentSheet, compareAccounts,
    readWorkbook, toSheetRows, toInfoRows,
} = require('./verify-month.cjs');

test('계좌 마스킹은 앞 3자리…뒤 4자리만 남긴다', () => {
    assert.equal(maskAccount('123-456789-01234'), '123…1234');
    assert.equal(maskAccount('3333158546978 카카오뱅크'), '333…6978');
    assert.equal(maskAccount(''), '(없음)');
    assert.equal(maskAccount('12345'), '(5자리)');
});

test('정산 기준월 파싱 — 문자열 "2026.10", 모호한 숫자는 완료일로', () => {
    assert.equal(parseBasisMonth('2026.10', null), '2026-10');
    assert.equal(parseBasisMonth('2026.1', null), '2026-01');
    assert.equal(parseBasisMonth(2026.1, '2026-10-31'), '2026-10');
    assert.equal(parseBasisMonth('', ''), '');
    assert.equal(parseTier('파트너'), 2);
    assert.equal(parseTier(1), 1);
});

test('캠핑장명 겹침 — 공백·접미어 무시, 다른 캠핑장은 아님', () => {
    assert.ok(campNamesOverlap('가델 캠핑장', '가델캠핑장'));
    assert.ok(campNamesOverlap('가델', '가델 오토캠핑장'));
    assert.ok(!campNamesOverlap('탄도호캠핑장', '가델 캠핑장'));
    assert.ok(!campNamesOverlap('캠핑장', '가델 캠핑장'));
});

// 2026-11 실측 사례(채널A @ 가델)를 정정 전 값으로 구성. 레코드는 이미 프리미엄으로 정정됐으므로 로직으로만 확인한다.
const CREATOR_A = 'recCreatorListA0';
const USER_A = 'recUserTableA000';
const GADEL_CAMPAIGN = 'recCampaignGadel';
const applicationsA = [
    { id: 'recApplicationA1', userIds: [USER_A], creatorIds: [CREATOR_A], channel: '채널A', campaignId: GADEL_CAMPAIGN, campaignName: '가델 캠핑장', appliedAt: '2026-09-28', cancelled: false },
    { id: 'recApplicationA2', userIds: [USER_A], creatorIds: [CREATOR_A], channel: '채널A', campaignId: 'recCampaignSeosa', campaignName: '서산노을빛바다캠핑장', appliedAt: '2026-02-02', cancelled: false },
    { id: 'recOtherCreator', userIds: ['recOtherUser'], creatorIds: ['recOtherCreatorList'], channel: '다른채널', campaignId: GADEL_CAMPAIGN, campaignName: '가델 캠핑장', appliedAt: '2026-09-30', cancelled: false },
];

test('협찬 종류 오선택 — 채널A 「캠핑장 예약」 가델 저장건이 프리미엄 신청과 매칭된다', () => {
    const contents = [
        { id: 'recContentA00001', created: '2026-11-24', kind: '캠핑장 예약', creatorIds: [CREATOR_A], channel: '채널A', campNames: ['가델캠핑장'] },
        // 같은 크리에이터의 진짜 일반 예약(신청 없는 캠핑장) → 잡히면 안 됨
        { id: 'recAOther', created: '2026-11-10', kind: '캠핑장 예약', creatorIds: [CREATOR_A], channel: '채널A', campNames: ['탄도호캠핑장'] },
        // 다른 크리에이터가 가델을 일반 예약 → 다른채널 신청과는 링크가 달라 안 잡힘
        { id: 'recStranger', created: '2026-11-11', kind: '캠핑장 예약', creatorIds: ['recStrangerList'], channel: '낯선채널', campNames: ['가델 캠핑장'] },
    ];
    const found = findMisclassified({ contents, applications: applicationsA });
    assert.equal(found.length, 1);
    assert.equal(found[0].content.id, 'recContentA00001');
    assert.equal(found[0].application.id, 'recApplicationA1');
    assert.equal(found[0].matchedBy, '크리에이터 명단 링크');
    assert.equal(found[0].alreadyHasPremium, false);
});

test('협찬 종류 오선택 — 링크가 없으면 채널명 정규화로 매칭, 프리미엄 기제출이면 표시', () => {
    const contents = [{ id: 'recX', created: '2026-11-24', kind: '캠핑장 예약', creatorIds: [], channel: ' 채널 A ', campNames: ['가델 캠핑장'] }];
    const applications = [{ ...applicationsA[0], creatorIds: [] }];
    const premiumPairs = new Set([`${USER_A}|${GADEL_CAMPAIGN}`]);
    const found = findMisclassified({ contents, applications, premiumPairs });
    assert.equal(found.length, 1);
    assert.equal(found[0].matchedBy, '채널명');
    assert.equal(found[0].alreadyHasPremium, true);
});

// 2026-11 실측 사례(치악신림): AT 11월분 구명의B / 시트 2026.10분 신명의B로 이미 지급
const CHIAK = { campId: 'recCampaignChiak', tier: 1, fee: 70000 };
const sheetBase = [
    { date: '2026-10-31', basisMonth: '2026-10', name: '신명의B', camp: '치악신림', ...CHIAK, pay: 67690 },
    { date: '2026-11-24', basisMonth: '2026-11', name: '크리에이터A', camp: '가델 캠핑장', campId: GADEL_CAMPAIGN, tier: 2, fee: 80000, pay: 88000 },
    { date: '2026-11-20', basisMonth: '2026-11', name: '시트전용', camp: '어딘가', campId: 'recSheetOnly', tier: 3, fee: 150000, pay: 145050 },
];
const targetBase = [
    { id: 'recB', created: '2026-11-02', camp: '치악신림', channel: '채널B(사용x)', name: '구명의B', ...CHIAK, pay: 67690 },
    { id: 'recA', created: '2026-11-24', camp: '가델 캠핑장', channel: '채널A', name: '크리에이터A', campId: GADEL_CAMPAIGN, tier: 2, fee: 80000, pay: 88000 },
    { id: 'recNew', created: '2026-11-28', camp: '새캠핑장', channel: '새채널', name: '신규', campId: 'recNewCamp', tier: 1, fee: 70000, pay: 67690 },
];

test('기지급 — 같은 캠핑장 id+등급+협찬비가 다른 정산기준월에 있으면 성함이 달라도 제외', () => {
    const r = reconcileCurrentSheet({ month: '2026-11', targetRows: targetBase, otherMonthRows: [], sheetRows: sheetBase });
    assert.equal(r.alreadyPaid.length, 1);
    assert.equal(r.alreadyPaid[0].at.id, 'recB');
    assert.equal(r.alreadyPaid[0].sheetRows[0].basisMonth, '2026-10');
    assert.equal(r.alreadyPaid[0].sheetRows[0].name, '신명의B');
    assert.deepEqual(r.matched.map((m) => m.at.id), ['recA']);
    assert.deepEqual(r.matched[0].diffs, []);
    assert.deepEqual(r.missing.map((x) => x.id), ['recNew']);
    assert.deepEqual(r.sheetOnly.map((s) => s.campId), ['recSheetOnly']);
    assert.equal(r.sameKeyElsewhere.length, 0);
});

test('기지급 — 다른 크리에이터의 정상 지급 행(9월 크리에이터C)은 빼고 대신 지급한 행(10월 신명의B)만 짚는다', () => {
    // 2026-11 실측: 같은 키가 시트 9월(크리에이터C, AT 9월 저장건 있음)·10월(신명의B, AT 10월 저장건 없음)에 있음
    const sheetRows = [{ date: '2026-09-03', basisMonth: '2026-09', name: '크리에이터C', camp: '치악신림', ...CHIAK, pay: 67690 }, ...sheetBase];
    const otherMonthRows = [{ ...CHIAK, created: '2026-09-03' }];
    const r = reconcileCurrentSheet({ month: '2026-11', targetRows: targetBase, otherMonthRows, sheetRows });
    assert.equal(r.alreadyPaid.length, 1);
    assert.deepEqual(r.alreadyPaid[0].sheetRows.map((s) => `${s.basisMonth} ${s.name}`), ['2026-10 신명의B']);
});

test('기지급 — 그 달 AT에 같은 키 저장건이 있어 설명되면 단정하지 않고 확인으로만 표시', () => {
    // 10월에 다른 라이징 크리에이터가 치악신림 콘텐츠를 저장 → 시트 10월 행은 그 사람 몫
    const otherMonthRows = [{ ...CHIAK, created: '2026-10-15' }];
    const r = reconcileCurrentSheet({ month: '2026-11', targetRows: targetBase, otherMonthRows, sheetRows: sheetBase });
    assert.equal(r.alreadyPaid.length, 0);
    assert.deepEqual(r.sameKeyElsewhere.map((p) => p.at.id), ['recB']);
});

test('시트 대조 — 같은 키 행에서 성함·지급액 차이를 알려준다', () => {
    const sheetRows = [{ date: '2026-11-24', basisMonth: '2026-11', name: '크리에이터A', camp: '가델', campId: GADEL_CAMPAIGN, tier: 2, fee: 80000, pay: 77360 }];
    const targetRows = [{ ...targetBase[1], name: '크리에이터AA' }];
    const r = reconcileCurrentSheet({ month: '2026-11', targetRows, otherMonthRows: [], sheetRows });
    assert.equal(r.matched.length, 1);
    assert.ok(r.matched[0].diffs.some((d) => d.includes('성함')));
    assert.ok(r.matched[0].diffs.some((d) => d.includes('지급액 시트 77,360 vs 기대 88,000')));
});

test('계좌 대조 — 앞자리만 다른 계좌를 숫자 전체 비교로 잡고, 출력은 마스킹', () => {
    // 2026-12 실측 패턴(앞 세 자리 중 한 자리만 다르고 뒷자리 동일)을 가짜 숫자로 재현
    const sheetAcct = '123-000111-22233';
    const atAcct = '13300011122233';
    const infoRows = [
        { channel: '채널A', type: '사업자', name: '크리에이터A', bizNo: '123-45-67890', bank: '기업', holder: '크리에이터A', acct: sheetAcct },
        { channel: '일치채널', type: '개인', name: '일치님', bizNo: '', bank: 'KB국민은행', holder: '일치님', acct: '111-222-333444' },
    ];
    const people = [
        { name: '크리에이터A', channels: ['채널A'], bank: 'IBK기업은행', holder: '크리에이터A', acct: atAcct, bizType: '사업자', bizNo: '1234567890' },
        { name: '일치님', channels: ['일치채널'], bank: '국민', holder: '일치님', acct: '111222333444', bizType: '개인', bizNo: '' },
        { name: '서류없음', channels: ['새채널'], bank: '신한', holder: '서류없음', acct: '110-000-000000', bizType: '개인', bizNo: '' },
    ];
    const r = compareAccounts({ people, infoRows });
    assert.equal(r.okCount, 1);
    assert.deepEqual(r.notFound.map((p) => p.name), ['서류없음']);
    assert.equal(r.mismatches.length, 1);
    const text = r.mismatches[0].diffs.join(' / ');
    assert.equal(text, '계좌 시트 123…2233 vs AT 133…2233 (2번째 자리부터 다름)');
    assert.ok(!text.includes(digits(sheetAcct)) && !text.includes(atAcct), '계좌 전체 숫자가 출력에 나오면 안 됨');
});

test('계좌 대조 — 성함이 달라도 채널명으로 찾아 예금주·은행 차이를 보여준다', () => {
    const infoRows = [{ channel: '채널B', type: '개인', name: '신명의B', bizNo: '', bank: '카카오', holder: '신명의B', acct: '3333000011112' }];
    const people = [{ name: '구명의B', channels: ['채널B(사용x)'], bank: '카카오뱅크', holder: '구명의B', acct: '3333000011112', bizType: '개인', bizNo: '' }];
    const r = compareAccounts({ people, infoRows });
    assert.equal(r.mismatches.length, 1);
    assert.equal(r.mismatches[0].matchedBy, '채널명');
    assert.deepEqual(r.mismatches[0].diffs, ['예금주 시트 신명의B vs AT 구명의B']);
    assert.equal(bankKey('카카오뱅크'), bankKey('카카오'));
});

function digits(s) { return s.replace(/\D/g, ''); }

// 현행 시트 레이아웃(1행 비어 있음, 2행 헤더)의 .xlsx를 만들어 읽는다. 주민번호 열엔 센티널을 넣어 새어 나오는지 본다.
test('xlsx 읽기 — 헤더 이름으로 필요한 열만 읽고 주민번호·연락처 열은 건드리지 않는다', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-month-'));
    const file = path.join(dir, 'current.xlsx');
    const build = `
import openpyxl, datetime, sys
wb = openpyxl.Workbook()
ws = wb.active; ws.title = '크리에이터정산'
ws.append([])
ws.append(['콘텐츠 제작 완료일','정산 기준월','성함','사업자명','개인/ 사업자','주민등록번호/사업자등록번호','캠핑장 이름','캠핑장 레코드 id','크리에이터 등급','지원여부','협찬비(크리에이터)','예수금','부가세','지급액','캠핏 수수료','협찬비(캠지기)','정산 정보 확인 '])
ws.append([datetime.datetime(2026,10,31),'2026.10','신명의B','','개인','RRN-SENTINEL-111','치악신림','recCampaignChiak',1,'',70000,2310,0,67690,20000,90000,'확인완료'])
ws.append([datetime.datetime(2026,11,24),'2026.11','크리에이터A','상호A','사업자','RRN-SENTINEL-222','가델 캠핑장','recCampaignGadel',2,'',80000,0,8000,88000,20000,100000,''])
info = wb.create_sheet('크리에이터정보')
info.append(['크리에이터명/채널명','구분','이름','사업자명','주민등록번호','사업자등록번호','대표자','업태','종목','은행명','예금주','계좌번호','연락처','세금계산서 이메일','정산정보','비고'])
info.append(['채널A','사업자','크리에이터A','상호A','RRN-SENTINEL-333',1234567890,'크리에이터A','','','기업','크리에이터A',12300011122233,'PHONE-SENTINEL','MAIL-SENTINEL','',''])
wb.save(sys.argv[1])
`;
    execFileSync('python3', ['-c', build, file]);
    try {
        const wbData = readWorkbook(file, '2026-11');
        const raw = JSON.stringify(wbData);
        assert.equal(wbData.kind, 'current');
        assert.ok(!/SENTINEL/.test(raw), `주민번호·연락처·이메일 열 값이 새어 나옴: ${raw}`);
        assert.equal(wbData.settle.headerRow, 2);

        const sheetRows = toSheetRows(wbData.settle);
        assert.deepEqual(sheetRows.map((s) => [s.basisMonth, s.campId, s.tier, s.fee, s.confirmed]), [
            ['2026-10', 'recCampaignChiak', 1, 70000, '확인완료'],
            ['2026-11', 'recCampaignGadel', 2, 80000, ''],
        ]);
        const infoRows = toInfoRows(wbData.info);
        assert.equal(infoRows[0].acct, '12300011122233');
        assert.equal(infoRows[0].acctWasNumber, true);
        assert.equal(infoRows[0].bizNo, '1234567890');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
