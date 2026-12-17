// tools/stay/verify-stay-rules.ts
// 스테이 협찬 순수 판정 로직 재현 검증. 이 레포엔 테스트 러너가 없어 node로 직접 돌린다.
// 실행: npx tsx tools/stay/verify-stay-rules.ts
// 스펙: docs/superpowers/specs/2026-12-16-stay-friendly-portal-design.md §9·§10

import {
    isStayEligibleTier, resolveStayApplyBlock, resolveStayPostCheck, kstYmd, autoCancelDaysLeft,
    resolveStayStatusView, resolveStayTrack, STAY_ERROR_MESSAGES, STAY_ERROR_STATUS,
    isStayApplyError, isValidYmd, isAirtableRecordId, countStayActive, STAY_INVALID_STATE_MESSAGE,
    STAY_NOTICE_LINES, STAY_APPLY_CONFIRMS, STAY_CODE_HINT, STAY_CANCEL_REASONS, stayAutoCancelWarning, stayDiscountLabel,
    STAY_AUTO_CANCEL_DAYS, STAY_AUTO_CANCEL_WARN_DAYS,
    STAY_AUTO_CANCEL_FILTER_DAYS_AGO, isStayAutoCancelDue, isStayCheckInDateAllowed, STAY_PAST_CHECKIN_MESSAGE,
} from '../../lib/stayRules';

let pass = 0;
let fail = 0;

function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) {
        pass++;
    } else {
        fail++;
        console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
    }
}

// ── 등급 자격 ──
check('아이콘 자격', isStayEligibleTier('3'), true);
check('파트너 자격', isStayEligibleTier('2'), true);
check('라이징 자격 없음', isStayEligibleTier('1'), false);
check('등급 없음', isStayEligibleTier(null), false);
check('등급 undefined', isStayEligibleTier(undefined), false);

// ── 신청 차단 판정 (순서: 자격 → 상태 → 코드 → 같은 업체 → 예약 전 보유) ──
const ok = {
    tier: '2' as string | null,
    campaignState: '모집중' as '' | '모집중' | '마감',
    couponCode: 'STAYTEST',
    stayCampaignId: 'recA',
    myActive: [] as { stayCampaignId: string; status: '예약 전' | '방문 예정' | '취소' | '노쇼' }[],
};
check('정상 통과', resolveStayApplyBlock(ok), null);
check('라이징 차단', resolveStayApplyBlock({ ...ok, tier: '1' }), 'NOT_ELIGIBLE');
check('등급 null 차단', resolveStayApplyBlock({ ...ok, tier: null }), 'NOT_ELIGIBLE');
check('마감 상태', resolveStayApplyBlock({ ...ok, campaignState: '마감' }), 'CAMPAIGN_FULL');
check('숨김 상태', resolveStayApplyBlock({ ...ok, campaignState: '' }), 'CAMPAIGN_FULL');
check('코드 공백', resolveStayApplyBlock({ ...ok, couponCode: '  ' }), 'COUPON_NOT_FOUND');
check('코드 빈 값', resolveStayApplyBlock({ ...ok, couponCode: '' }), 'COUPON_NOT_FOUND');
check('같은 업체 방문 예정', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recA', status: '방문 예정' }] }), 'ALREADY_APPLIED');
check('같은 업체 예약 전 = 이미 신청이 먼저', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recA', status: '예약 전' }] }), 'ALREADY_APPLIED');
check('같은 업체 노쇼도 이미 신청', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recA', status: '노쇼' }] }), 'ALREADY_APPLIED');
check('같은 업체 취소 건은 재신청 허용', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recA', status: '취소' }] }), null);
check('다른 업체 예약 전', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recB', status: '예약 전' }] }), 'PENDING_EXISTS');
check('다른 업체 방문 예정은 통과', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recB', status: '방문 예정' }] }), null);
check('노쇼 이력 있어도 통과', resolveStayApplyBlock({ ...ok, myActive: [{ stayCampaignId: 'recB', status: '노쇼' }] }), null);
check('자격이 마감보다 먼저', resolveStayApplyBlock({ ...ok, tier: '1', campaignState: '마감' }), 'NOT_ELIGIBLE');
check('마감이 코드보다 먼저', resolveStayApplyBlock({ ...ok, campaignState: '마감', couponCode: '' }), 'CAMPAIGN_FULL');

// ── 사후 검증 (신청 번호 순서로 승자 결정 — 동시 신청 모두가 같은 결론을 낸다) ──
// row(seq, campaign, status) — 신청 번호(autoNumber)는 생성 순서대로 증가
const row = (id: string, seq: number, stayCampaignId = 'recA', status: '예약 전' | '방문 예정' | '취소' | '노쇼' = '예약 전') =>
    ({ id, seq, stayCampaignId, status });
check('사후 자리 안: 통과',
    resolveStayPostCheck({ myApplicationId: 'a2', capacity: 2, campaignRows: [row('x1', 1, 'recA', '방문 예정'), row('a2', 2)], myRows: [row('a2', 2)] }), null);
check('사후 마지막 자리 동시: 먼저 만든 쪽 통과',
    resolveStayPostCheck({ myApplicationId: 'a2', capacity: 2, campaignRows: [row('x1', 1, 'recA', '방문 예정'), row('a2', 2), row('b3', 3)], myRows: [row('a2', 2)] }), null);
check('사후 마지막 자리 동시: 늦게 만든 쪽 마감',
    resolveStayPostCheck({ myApplicationId: 'b3', capacity: 2, campaignRows: [row('x1', 1, 'recA', '방문 예정'), row('a2', 2), row('b3', 3)], myRows: [row('b3', 3)] }), 'CAMPAIGN_FULL');
check('사후 취소 건은 자리 계산에서 제외',
    resolveStayPostCheck({ myApplicationId: 'b3', capacity: 2, campaignRows: [row('x1', 1, 'recA', '취소'), row('a2', 2), row('b3', 3)], myRows: [row('b3', 3)] }), null);
check('사후 노쇼는 자리 차지',
    resolveStayPostCheck({ myApplicationId: 'b3', capacity: 2, campaignRows: [row('x1', 1, 'recA', '노쇼'), row('a2', 2), row('b3', 3)], myRows: [row('b3', 3)] }), 'CAMPAIGN_FULL');
check('사후 같은 사람 연타: 첫 건 통과',
    resolveStayPostCheck({ myApplicationId: 'a2', capacity: 5, campaignRows: [row('a2', 2), row('a3', 3)], myRows: [row('a2', 2), row('a3', 3)] }), null);
check('사후 같은 사람 연타: 둘째 건 이미 신청',
    resolveStayPostCheck({ myApplicationId: 'a3', capacity: 5, campaignRows: [row('a2', 2), row('a3', 3)], myRows: [row('a2', 2), row('a3', 3)] }), 'ALREADY_APPLIED');
check('사후 다른 업체 동시 예약 전: 늦은 쪽 차단',
    resolveStayPostCheck({ myApplicationId: 'a3', capacity: 5, campaignRows: [row('a3', 3)], myRows: [row('a2', 2, 'recB'), row('a3', 3)] }), 'PENDING_EXISTS');
check('사후 다른 업체 동시 예약 전: 이른 쪽 통과',
    resolveStayPostCheck({ myApplicationId: 'a2', capacity: 5, campaignRows: [row('a2', 2)], myRows: [row('a2', 2), row('a3', 3, 'recC')] }), null);
check('사후 내 신청이 목록에 없으면(이미 지워짐) 마감 처리',
    resolveStayPostCheck({ myApplicationId: 'zz', capacity: 5, campaignRows: [row('a2', 2)], myRows: [row('a2', 2)] }), 'CAMPAIGN_FULL');

// ── KST 날짜 ──
check('KST 자정 직전 신청', kstYmd('2026-12-16T14:50:00Z'), '2026-12-16');
check('KST 자정 직후 신청', kstYmd('2026-12-16T15:10:00Z'), '2026-12-17');
check('+09:00 표기', kstYmd('2026-12-17T00:10:00+09:00'), '2026-12-17');

// ── 자동 취소까지 남은 일수 ──
check('자동 취소 기간 7일', STAY_AUTO_CANCEL_DAYS, 7);
check('경고 시작 D-2', STAY_AUTO_CANCEL_WARN_DAYS, 2);
check('D-7 당일', autoCancelDaysLeft('2026-12-16T14:50:00Z', '2026-12-16T23:55:00+09:00'), 7);
check('KST 자정 넘김 = 하루 경과', autoCancelDaysLeft('2026-12-16T14:50:00Z', '2026-12-17T00:10:00+09:00'), 6);
check('D-2', autoCancelDaysLeft('2026-12-16T01:00:00Z', '2026-12-21T09:00:00+09:00'), 2);
check('D-0', autoCancelDaysLeft('2026-12-16T01:00:00Z', '2026-12-23T09:00:00+09:00'), 0);
check('기한 지나도 음수 아님', autoCancelDaysLeft('2026-12-16T01:00:00Z', '2026-12-30T09:00:00+09:00'), 0);

// ── 표시 상태 ──
check('예약 전', resolveStayStatusView({ status: '예약 전', checkInDate: '', contentCount: 0, todayYmd: '2026-12-22' }), '예약 전');
check('방문 예정(미래)', resolveStayStatusView({ status: '방문 예정', checkInDate: '2026-12-25', contentCount: 0, todayYmd: '2026-12-22' }), '방문 예정');
check('입실 당일은 방문 예정', resolveStayStatusView({ status: '방문 예정', checkInDate: '2026-12-22', contentCount: 0, todayYmd: '2026-12-22' }), '방문 예정');
check('콘텐츠 대기', resolveStayStatusView({ status: '방문 예정', checkInDate: '2026-12-20', contentCount: 0, todayYmd: '2026-12-22' }), '콘텐츠 대기');
check('완료', resolveStayStatusView({ status: '방문 예정', checkInDate: '2026-12-20', contentCount: 1, todayYmd: '2026-12-22' }), '완료');
check('노쇼', resolveStayStatusView({ status: '노쇼', checkInDate: '2026-12-20', contentCount: 0, todayYmd: '2026-12-22' }), '노쇼');
check('노쇼가 완료보다 먼저', resolveStayStatusView({ status: '노쇼', checkInDate: '2026-12-20', contentCount: 1, todayYmd: '2026-12-22' }), '노쇼');

// ── 대시보드 진입 카드 ──
check('카드 숨김', resolveStayTrack({ tier: '2', openCount: 0, myActiveCount: 0 }), null);
check('카드 라이징 숨김', resolveStayTrack({ tier: '1', openCount: 3, myActiveCount: 0 }), null);
check('카드 문구', resolveStayTrack({ tier: '3', openCount: 7, myActiveCount: 0 }), { title: '스테이 협찬', subtitle: '펜션·글램핑 1박 무료 · 7곳 모집중' });
check('모집 없어도 내 신청 있으면 표시', resolveStayTrack({ tier: '2', openCount: 0, myActiveCount: 1 }), { title: '스테이 협찬', subtitle: '내 스테이 신청 1건' });

// ── 에러 문구·상태 코드 ──
check('문구 NOT_ELIGIBLE', STAY_ERROR_MESSAGES.NOT_ELIGIBLE, '스테이 협찬은 아이콘·파트너 등급만 신청할 수 있어요.');
check('문구 CAMPAIGN_FULL', STAY_ERROR_MESSAGES.CAMPAIGN_FULL, '모집이 마감됐어요.');
check('문구 COUPON_NOT_FOUND', STAY_ERROR_MESSAGES.COUPON_NOT_FOUND, '쿠폰을 준비하고 있어요. 잠시 후 다시 시도해 주세요.');
check('문구 ALREADY_APPLIED', STAY_ERROR_MESSAGES.ALREADY_APPLIED, '이미 신청한 업체예요. 내 스테이 신청에서 코드를 확인해 주세요.');
check('문구 PENDING_EXISTS', STAY_ERROR_MESSAGES.PENDING_EXISTS, '먼저 신청한 업체의 입실일을 등록해 주세요.');
check('상태 NOT_ELIGIBLE 403', STAY_ERROR_STATUS.NOT_ELIGIBLE, 403);
check('상태 CAMPAIGN_FULL 409', STAY_ERROR_STATUS.CAMPAIGN_FULL, 409);
check('상태 PENDING_EXISTS 409', STAY_ERROR_STATUS.PENDING_EXISTS, 409);

// ── 라우트 입력 판정 ──
check('에러 코드 인식', isStayApplyError('PENDING_EXISTS'), true);
check('에러 코드 아님: 임의 문자열', isStayApplyError('INVALID_STATE'), false);
check('에러 코드 아님: 프로토타입 키', isStayApplyError('toString'), false);
check('에러 코드 아님: 빈 값', isStayApplyError(''), false);
check('날짜 정상', isValidYmd('2027-01-20'), true);
check('날짜 윤일', isValidYmd('2028-02-29'), true);
check('날짜 없는 날', isValidYmd('2027-02-29'), false);
check('날짜 형식 틀림', isValidYmd('2027-1-20'), false);
check('날짜 시각 포함', isValidYmd('2027-01-20T00:00:00Z'), false);
check('날짜 문자열 아님', isValidYmd(20270120), false);

check('레코드 ID 정상', isAirtableRecordId('recbXJVMHqhGx9hqp'), true);
check('레코드 ID 길이 틀림', isAirtableRecordId('recbXJVMHqhGx9hq'), false);
check('레코드 ID 수식 주입', isAirtableRecordId("rec' OR 1=1 --xx"), false);
check('레코드 ID 문자열 아님', isAirtableRecordId(null), false);
const app = (status: '예약 전' | '방문 예정' | '취소' | '노쇼', contentCount = 0) => ({ status, contentCount });
check('진행 중 신청 수: 예약 전·방문 예정만, 콘텐츠 낸 건 제외',
    countStayActive([app('예약 전'), app('방문 예정'), app('방문 예정', 1), app('노쇼'), app('취소')]), 2);

check('문구 INVALID_STATE', STAY_INVALID_STATE_MESSAGE, '이미 취소됐거나 처리가 끝난 신청이에요.');

// ── 화면 고정 문구 ──
check('안내 3줄', STAY_NOTICE_LINES, ['노쇼·직전 취소 1회 = 다음 신청 제한', '예약 요청사항에 [캠핏 인플루언서 협찬] 필수', '추가 인원·바비큐 등은 현장 결제']);
check('모달 확인 3개', STAY_APPLY_CONFIRMS, [
    '퇴실 후 14일 안에 콘텐츠를 올리고 포털에 제출할게요.',
    '노쇼·직전 취소(입실 3일 전부터) 1회면 다음 신청이 제한돼요.',
    '예약 요청사항에 [캠핏 인플루언서 협찬]을 꼭 적을게요.',
]);
check('코드 아래 안내', STAY_CODE_HINT, '7일 안에 입실일을 등록해 주세요. 등록하지 않으면 자동 취소돼요.');
check('D-N 3일 남음은 경고 없음', stayAutoCancelWarning(3), null);
check('D-N 2일', stayAutoCancelWarning(2), 'D-2 안에 입실일을 등록하지 않으면 자동 취소돼요');
check('D-N 1일', stayAutoCancelWarning(1), 'D-1 안에 입실일을 등록하지 않으면 자동 취소돼요');
check('D-N 당일', stayAutoCancelWarning(0), '오늘 입실일을 등록하지 않으면 자동 취소돼요');
check('할인 주말 개방', stayDiscountLabel(true), '평일·주말 1박 100%');
check('할인 평일만', stayDiscountLabel(false), '평일 1박 100%');
check('취소 사유 마지막은 기타', STAY_CANCEL_REASONS[STAY_CANCEL_REASONS.length - 1], '기타');

// ── 최종 리뷰 픽스 (2026-12-16) ──
// I1: 강등돼도 진행 중 신청이 있으면 대시보드 카드로 들어갈 수 있어야 한다 (코드·입실일·취소 관리)
check('강등 + 진행 중 신청 → 카드', resolveStayTrack({ tier: '1', openCount: 3, myActiveCount: 1 }), { title: '스테이 협찬', subtitle: '내 스테이 신청 1건' });
check('등급 모름 + 진행 중 신청 → 카드', resolveStayTrack({ tier: null, openCount: 0, myActiveCount: 2 }), { title: '스테이 협찬', subtitle: '내 스테이 신청 2건' });
// I2: Airtable 자동 취소(매일 00:30 KST, 신청 시각 ≤ N일 전)와 포털 D-N이 한 규칙 — 마감일(+7) 하루는 살아 있다
check('자동 취소 필터 일수 = 마감일 다음 날', STAY_AUTO_CANCEL_FILTER_DAYS_AGO, 8);
check('마감일(+7) 23:59 KST는 D-0', autoCancelDaysLeft('2026-12-16T05:00:00Z', '2026-12-23T23:59:00+09:00'), 0);
check('마감일(+7) 23:59 KST는 아직 취소 대상 아님', isStayAutoCancelDue('2026-12-16T05:00:00Z', '2026-12-23T23:59:00+09:00'), false);
check('다음 날 00:30 KST 자동화 실행 시 취소 대상', isStayAutoCancelDue('2026-12-16T05:00:00Z', '2026-12-24T00:30:00+09:00'), true);
check('KST 00:10 신청(UTC로는 전날)은 KST 날짜 기준 — 12-24엔 아직', isStayAutoCancelDue('2026-12-16T15:10:00Z', '2026-12-24T00:30:00+09:00'), false);
check('KST 00:10 신청은 12-25 00:30에 취소', isStayAutoCancelDue('2026-12-16T15:10:00Z', '2026-12-25T00:30:00+09:00'), true);
// M4(상향): 지난 날짜 입실일은 받지 않는다 — 잘못 고르면 콘텐츠 대기로 넘어가 변경·취소가 막힌다
check('지난 날 입실일 거부', isStayCheckInDateAllowed('2026-12-15', '2026-12-16'), false);
check('오늘 입실일 허용', isStayCheckInDateAllowed('2026-12-16', '2026-12-16'), true);
check('미래 입실일 허용', isStayCheckInDateAllowed('2027-01-20', '2026-12-16'), true);
check('없는 날짜 거부', isStayCheckInDateAllowed('2027-02-29', '2026-12-16'), false);
check('문구 지난 입실일', STAY_PAST_CHECKIN_MESSAGE, '입실일은 오늘이나 그 이후 날짜로 골라 주세요.');

console.log(`\n${pass} pass, ${fail} fail`);
if (fail > 0) process.exit(1);
