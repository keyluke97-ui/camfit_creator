// stayRules.ts - 스테이 협찬 신청·표시 판정 (순수 함수)
// ⚠️ **크리에이터에게 나가는 문구는 전부 이 파일에 있다.** 카피 수정은 여기서만 한다.
// ⚠️ React·Airtable SDK에 의존하지 않는다 (tools/stay/verify-stay-rules.ts가 tsx로 직접 돌린다).
// 스펙: docs/superpowers/specs/2026-12-16-stay-friendly-portal-design.md §9·§10

import type { StayApplicationStatus, StayStatusView } from '@/types';

export type StayApplyError =
    | 'NOT_ELIGIBLE'
    | 'CAMPAIGN_FULL'
    | 'COUPON_NOT_FOUND'
    | 'ALREADY_APPLIED'
    | 'PENDING_EXISTS';

/** 신청 후 이 일수 안에 입실일을 등록하지 않으면 자동 취소 (Airtable 자동화가 실행). 신청일+7일이 마지막 등록일(D-0). */
export const STAY_AUTO_CANCEL_DAYS = 7;
/**
 * CHANGED (2026-12-16 최종 리뷰 I2): Airtable 자동 취소 자동화(매일 00:30 KST)의 필터 `신청 시각 ≤ N일 전`의 N.
 * 마지막 등록일(D-0) 하루가 끝난 다음 날 실행에서 취소되도록 STAY_AUTO_CANCEL_DAYS + 1.
 * ⚠️ 자동화 「스테이 신청 — 7일 미등록 자동 취소」의 필터 일수와 반드시 같아야 한다 — 바꾸면 둘 다 바꾼다.
 */
export const STAY_AUTO_CANCEL_FILTER_DAYS_AGO = STAY_AUTO_CANCEL_DAYS + 1;
/** 남은 일수가 이 값 이하일 때부터 카드에 D-N 경고를 띄운다 (= 신청 5일째). */
export const STAY_AUTO_CANCEL_WARN_DAYS = 2;

/** 스테이 협찬은 아이콘('3')·파트너('2')만. 라이징('1')·미지정은 목록·신청 모두 막는다. */
export function isStayEligibleTier(tier: string | null | undefined): boolean {
    return tier === '2' || tier === '3';
}

interface MyActiveApplication {
    stayCampaignId: string;
    status: StayApplicationStatus;
}

/**
 * 신청 전 차단 판정. 순서가 곧 사용자에게 보일 사유의 우선순위다.
 * 노쇼·직전 취소 이력은 여기서 보지 않는다 — 기록만 남기고 그로스가 건별로 판단 (12-16 결정).
 */
export function resolveStayApplyBlock(input: {
    tier: string | null;
    campaignState: '' | '모집중' | '마감';
    couponCode: string;
    stayCampaignId: string;
    myActive: MyActiveApplication[];
}): StayApplyError | null {
    if (!isStayEligibleTier(input.tier)) return 'NOT_ELIGIBLE';
    if (input.campaignState !== '모집중') return 'CAMPAIGN_FULL';
    if (!input.couponCode.trim()) return 'COUPON_NOT_FOUND';
    const live = input.myActive.filter((application) => application.status !== '취소');
    if (live.some((application) => application.stayCampaignId === input.stayCampaignId)) return 'ALREADY_APPLIED';
    if (live.some((application) => application.status === '예약 전')) return 'PENDING_EXISTS';
    return null;
}

/** 사후 검증용 신청 행 — 신청 번호(autoNumber)는 생성 순서대로 증가하고 겹치지 않는다. */
export interface StayPostCheckRow {
    id: string;
    seq: number;
    stayCampaignId: string;
    status: StayApplicationStatus;
}

/**
 * 생성 직후 재조회 결과로 내리는 판정. Airtable엔 트랜잭션이 없어 동시 신청(마지막 한 자리 / 같은 사람 연타)은
 * 저장 후에야 드러난다. null이 아니면 방금 만든 레코드를 지운다.
 * 다시 읽은 실제 행으로 승자를 정한다. 동시에 들어온 신청들이 모두 같은 결론을 내도록
 * "개수"가 아니라 "신청 번호 순위"로 판정한다 — 개수로 보면 둘 다 초과로 보고 둘 다 롤백해 자리가 빈다.
 *  - 자리: 이 업체의 취소 아닌 신청 중 내 순위 < 계약 횟수
 *  - 같은 업체: 나보다 먼저 만든 내 취소 아닌 신청이 있으면 이미 신청
 *  - 다른 업체 예약 전: 나보다 먼저 만든 내 예약 전이 다른 업체에 있으면 차단
 */
export function resolveStayPostCheck(input: {
    myApplicationId: string;
    capacity: number;
    campaignRows: StayPostCheckRow[];
    myRows: StayPostCheckRow[];
}): StayApplyError | null {
    const mine = input.myRows.find((row) => row.id === input.myApplicationId);
    if (!mine) return 'CAMPAIGN_FULL';

    const activeInCampaign = input.campaignRows
        .filter((row) => row.status !== '취소')
        .sort((a, b) => a.seq - b.seq);
    const rank = activeInCampaign.findIndex((row) => row.id === mine.id);
    if (rank === -1 || rank >= input.capacity) return 'CAMPAIGN_FULL';

    const earlierMine = input.myRows.filter((row) => row.id !== mine.id && row.seq < mine.seq);
    if (earlierMine.some((row) => row.stayCampaignId === mine.stayCampaignId && row.status !== '취소')) return 'ALREADY_APPLIED';
    if (earlierMine.some((row) => row.stayCampaignId !== mine.stayCampaignId && row.status === '예약 전')) return 'PENDING_EXISTS';
    return null;
}

const KST_DATE = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
});

/** ISO 시각 → 한국 날짜 'YYYY-MM-DD'. 서버(Vercel)는 UTC라 toISOString().slice(0,10)을 쓰면 오전 9시 전 신청이 전날로 잡힌다. */
export function kstYmd(iso: string): string {
    return KST_DATE.format(new Date(iso));
}

const DAY_MS = 24 * 60 * 60 * 1000;

function ymdToUtcMs(ymd: string): number {
    const [year, month, day] = ymd.split('-').map(Number);
    return Date.UTC(year, month - 1, day);
}

/** 신청일부터 지난 날짜 수(KST 달력 기준). 신청 당일 0. */
function kstElapsedDays(appliedAtIso: string, nowIso: string): number {
    return Math.round((ymdToUtcMs(kstYmd(nowIso)) - ymdToUtcMs(kstYmd(appliedAtIso))) / DAY_MS);
}

/** 입실일 등록 마감까지 남은 날짜 수(KST 달력 기준). 신청 당일 7 → 7일째 0(오늘이 마지막 날). 음수는 0으로. */
export function autoCancelDaysLeft(appliedAtIso: string, nowIso: string): number {
    // CHANGED (2026-12-16 최종 리뷰 I2): 경과 일수 계산을 kstElapsedDays로 분리 — 자동 취소 판정과 같은 기준을 쓴다
    return Math.max(0, STAY_AUTO_CANCEL_DAYS - kstElapsedDays(appliedAtIso, nowIso));
}

/** Airtable 자동 취소 자동화가 이 시각에 실행되면 취소할 신청인지 (필터 `신청 시각 ≤ N일 전`의 코드 쪽 거울). */
export function isStayAutoCancelDue(appliedAtIso: string, nowIso: string): boolean {
    return kstElapsedDays(appliedAtIso, nowIso) >= STAY_AUTO_CANCEL_FILTER_DAYS_AGO;
}

/** 저장 상태 → 화면 표시 상태. '취소'는 내 신청 목록에서 빠지므로 호출 대상이 아니다. */
export function resolveStayStatusView(input: {
    status: StayApplicationStatus;
    checkInDate: string;
    contentCount: number;
    todayYmd: string;
}): StayStatusView {
    if (input.status === '노쇼') return '노쇼';
    if (input.contentCount > 0) return '완료';
    if (input.status === '방문 예정' && input.checkInDate && input.checkInDate < input.todayYmd) return '콘텐츠 대기';
    return input.status === '방문 예정' ? '방문 예정' : '예약 전';
}

/**
 * 대시보드 3번째 진입 카드. 모집도 내 신청도 없으면 카드를 숨긴다 (빈 카드로 실망시키지 않기).
 * 자격 등급이 아니어도(강등) 진행 중 신청이 있으면 "내 스테이 신청 N건"으로 남긴다 — 코드 확인·입실일·취소는 계속돼야 한다.
 */
export function resolveStayTrack(input: {
    tier: string | null;
    openCount: number;
    myActiveCount: number;
}): { title: string; subtitle: string } | null {
    // CHANGED (2026-12-16 최종 리뷰 I1): 강등돼도 진행 중 신청이 있으면 카드 유지 (모집 목록 문구는 자격 등급만)
    if (!isStayEligibleTier(input.tier)) {
        return input.myActiveCount > 0 ? { title: '스테이 협찬', subtitle: `내 스테이 신청 ${input.myActiveCount}건` } : null;
    }
    if (input.openCount === 0 && input.myActiveCount === 0) return null;
    const subtitle = input.openCount > 0
        ? `펜션·글램핑 1박 무료 · ${input.openCount}곳 모집중`
        : `내 스테이 신청 ${input.myActiveCount}건`;
    return { title: '스테이 협찬', subtitle };
}

export const STAY_ERROR_MESSAGES: Record<StayApplyError, string> = {
    NOT_ELIGIBLE: '스테이 협찬은 아이콘·파트너 등급만 신청할 수 있어요.',
    CAMPAIGN_FULL: '모집이 마감됐어요.',
    COUPON_NOT_FOUND: '쿠폰을 준비하고 있어요. 잠시 후 다시 시도해 주세요.',
    ALREADY_APPLIED: '이미 신청한 업체예요. 내 스테이 신청에서 코드를 확인해 주세요.',
    PENDING_EXISTS: '먼저 신청한 업체의 입실일을 등록해 주세요.',
};

export const STAY_ERROR_STATUS: Record<StayApplyError, number> = {
    NOT_ELIGIBLE: 403,
    CAMPAIGN_FULL: 409,
    COUPON_NOT_FOUND: 409,
    ALREADY_APPLIED: 409,
    PENDING_EXISTS: 409,
};


/** throw된 메시지가 스테이 신청 에러 코드인지 — own property만 본다 (`in`은 'toString' 같은 프로토타입 키도 참). */
export function isStayApplyError(message: string): message is StayApplyError {
    return Object.prototype.hasOwnProperty.call(STAY_ERROR_STATUS, message);
}

/** 'YYYY-MM-DD' 형식이고 달력에 있는 날짜인지 (2027-02-29 같은 날짜는 거른다). */
export function isValidYmd(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * 입실일로 받을 수 있는 날짜인지 — 달력에 있고 오늘(KST) 이후.
 * 지난 날짜를 받으면 카드가 곧바로 '콘텐츠 대기'로 넘어가 변경·취소 버튼이 사라진다 (최종 리뷰 M4).
 */
export function isStayCheckInDateAllowed(value: unknown, todayYmd: string): value is string {
    return isValidYmd(value) && value >= todayYmd;
}

export const STAY_PAST_CHECKIN_MESSAGE = '입실일은 오늘이나 그 이후 날짜로 골라 주세요.';

/** Airtable 레코드 ID 형식 — 라우트가 body의 ID를 lib로 넘기기 전에 거른다. */
export function isAirtableRecordId(value: unknown): value is string {
    return typeof value === 'string' && /^rec[A-Za-z0-9]{14}$/.test(value);
}

/** 아직 할 일이 남은 신청 수 (예약 전 · 방문 예정 중 콘텐츠 미제출). 대시보드 입구 카드 "내 스테이 신청 N건". */
export function countStayActive(applications: { status: StayApplicationStatus; contentCount: number }[]): number {
    return applications.filter((application) =>
        (application.status === '예약 전' || application.status === '방문 예정') && application.contentCount === 0
    ).length;
}

/** 취소·노쇼 건에 입실일 등록·취소를 시도했을 때 (INVALID_STATE, 409). */
export const STAY_INVALID_STATE_MESSAGE = '이미 취소됐거나 처리가 끝난 신청이에요.';

// ── 스테이 페이지 고정 문구 (스펙 §9, 12-16 결정) ──

/** 페이지 상단 안내. "다음 신청 제한" 문구는 유지 — 실제 차단은 없고 그로스가 건별 판단 (12-16 결정). */
export const STAY_NOTICE_LINES = [
    '노쇼·직전 취소 1회 = 다음 신청 제한',
    '예약 요청사항에 [캠핏 인플루언서 협찬] 필수',
    '추가 인원·바비큐 등은 현장 결제',
] as const;

/** 신청 모달 확인 3개 — 전부 체크해야 쿠폰 받기가 열린다. */
export const STAY_APPLY_CONFIRMS = [
    '퇴실 후 14일 안에 콘텐츠를 올리고 포털에 제출할게요.',
    '노쇼·직전 취소(입실 3일 전부터) 1회면 다음 신청이 제한돼요.',
    '예약 요청사항에 [캠핏 인플루언서 협찬]을 꼭 적을게요.',
] as const;

/** 쿠폰코드 아래 안내. */
export const STAY_CODE_HINT = `${STAY_AUTO_CANCEL_DAYS}일 안에 입실일을 등록해 주세요. 등록하지 않으면 자동 취소돼요.`;

/** 본인 취소 사유 선택지 — Airtable `취소 사유`에 그대로 저장된다. */
export const STAY_CANCEL_REASONS = ['일정이 바뀌었어요', '원하는 날짜에 객실이 없어요', '개인 사정이 생겼어요', '기타'] as const;

/** 예약 전 카드의 자동 취소 경고. 남은 일수가 STAY_AUTO_CANCEL_WARN_DAYS 이하일 때만, 당일(0)은 "오늘". */
export function stayAutoCancelWarning(daysLeft: number): string | null {
    if (daysLeft > STAY_AUTO_CANCEL_WARN_DAYS) return null;
    if (daysLeft <= 0) return '오늘 입실일을 등록하지 않으면 자동 취소돼요';
    return `D-${daysLeft} 안에 입실일을 등록하지 않으면 자동 취소돼요`;
}

/** 업체 카드 할인 표기 — 쿠폰 1장 = 1박 무료. 주말 100% 개방 업체만 주말 포함. */
export function stayDiscountLabel(weekendOpen: boolean): string {
    return weekendOpen ? '평일·주말 1박 100%' : '평일 1박 100%';
}
