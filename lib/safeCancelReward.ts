// 안심취소 리워드 (트랙 A 파일럿) 설정값 — 금액·횟수·문구는 여기서만 바꾼다.
// 클라이언트(전달 모달)와 서버(제출 API 검증)가 함께 쓰므로 서버 전용 모듈을 import하지 않는다.
// CHANGED: 크리에이터 가이드 v93(정본)에 맞춰 용어·조건 전면 정렬 — 문구는 가이드와 글자까지 동일하게 유지
// 가이드: SAFE_CANCEL_GUIDE_URL

import type { SafeCancelRewardSubmission } from '@/types';

// CHANGED: 크리에이터 가이드 — 아티팩트 링크는 로그인 환경이 필요해 일반 웹페이지(Vercel 별도 배포)로 교체. 로그인 없이 열림
export const SAFE_CANCEL_GUIDE_URL: string | null = 'https://camfit-safecancel-guide.vercel.app';

// 안심취소 80 캠핑장 목록 — 대상 확인용 (안심취소+ 캠핑장은 대상 아님)
export const SAFE_CANCEL_80_LIST_URL =
    'https://camfit.co.kr/search/result?adultCnt=2&events=%EC%95%88%EC%8B%AC%EC%B7%A8%EC%86%8C80';

// 리워드 확정 여부 — false면 금액 대신 「금액은 추후 안내」로 노출
export const SAFE_CANCEL_REWARD_CONFIRMED = true;

// CHANGED: 유형별 캠핏 포인트 (슬랙 확정안) — 정성상은 운영이 매달 1명 추가 선정(포털 선택지 없음)
export const SAFE_CANCEL_GRADE_POINTS: { basic: number | null; source: number | null; merit: number | null } = {
    basic: 10000,
    source: 30000,
    merit: 100000,
};

// 크리에이터 1인당 월 리워드 대상 콘텐츠 수 — 전달은 여러 건 가능, 그달 가장 높은 리워드 1개만 지급
// 월은 콘텐츠 전달일(KST) 기준. 월 전체 인원 상한은 없음
export const SAFE_CANCEL_MONTHLY_REWARDED_PER_CREATOR = 1;

// 지급일 — 콘텐츠 전달일 기준 익월 N일
export const SAFE_CANCEL_PAYOUT_DAY_OF_NEXT_MONTH = 10;

// 업로드 후 전달 기한 · 공개 유지 기간
export const SAFE_CANCEL_SUBMIT_DEADLINE_DAYS = 14;
export const SAFE_CANCEL_KEEP_PUBLIC_MONTHS = 3;

// 대시보드 상단 리워드 배너 노출 여부 — 파일럿 종료 시 false로 내림 (채널 무관 전원 노출)
export const SAFE_CANCEL_BANNER_ENABLED = true;

// CHANGED: 참여 유형 2개 — 「기본형」(1만P) · 「클립형」(3만P). 채널 무관(블로그도 클립형 인정)
// CHANGED: 유형 명칭을 「기본형」 · 「클립형」으로 통일 (사용자 결정) — value는 Airtable 단일 선택 값과 글자까지 같아야 함
// CHANGED: 가이드 v96 — 캠핑장의 안심취소 적용 종료 가능성 고지 문구 추가
// captionText = 가이드의 「안심취소 소개 문구」 (수정 없이 그대로 사용), isClip = 영상 클립 삽입 유형 여부
// CHANGED: 채널 제한 없음 — 인스타 · 블로그 · 유튜브 모두 참여 가능 (링크 형식 검사 제거, 채널 적합성은 검수에서)
// CHANGED: 가이드 11/12 개정 반영 (2026-12-16) — 캡션 소개 문구 2개를 가이드 문구와 글자까지 같게, 기본형에 영상 안내 텍스트 조건 추가
export const SAFE_CANCEL_PARTICIPATION_TYPES = [
    {
        value: '기본형',
        label: '기본형',
        points: SAFE_CANCEL_GRADE_POINTS.basic,
        hint: '캡션에 [광고] · 소개 문구 · #캠핏 #안심취소 + 영상 안내 텍스트',
        captionText: '안심취소 캠핑장으로 취소 수수료를 최대 100%까지 캠핏 포인트로 돌려받아요 (적용 조건 · 지급 시점은 캠핏 앱 확인, 캠핑장 운영 사정에 따라 안심취소 서비스 적용이 종료될 수 있음)',
        isClip: false,
    },
    {
        value: '클립형',
        label: '클립형',
        points: SAFE_CANCEL_GRADE_POINTS.source,
        // CHANGED: 제공 영상 9초 1편 → 4편 중 1편 선택 (2026-12-28) — 고른 영상 전체 삽입이 조건
        hint: '기본형 조건 + 제공 영상 4편 중 1편 전체 삽입',
        captionText:
            '안심취소 캠핑장으로 예약할 때 광고 하나만 보면, 취소해도 수수료를 최대 100%까지 캠핏 포인트로 돌려받아요 (적용 조건 · 지급 시점은 캠핏 앱 확인, 캠핑장 운영 사정에 따라 안심취소 서비스 적용이 종료될 수 있음)',
        isClip: true,
    },
] as const;

export type SafeCancelParticipationType = (typeof SAFE_CANCEL_PARTICIPATION_TYPES)[number]['value'];

export function isSafeCancelParticipationType(value: unknown): value is SafeCancelParticipationType {
    return SAFE_CANCEL_PARTICIPATION_TYPES.some((type) => type.value === value);
}

export function getSafeCancelParticipationType(value: SafeCancelParticipationType) {
    return SAFE_CANCEL_PARTICIPATION_TYPES.find((type) => type.value === value)!;
}

// 캡션 필수 조건 3개 (가이드 「캡션 참여 조건」과 동일)
// CHANGED: 가이드 명칭 「홍보 문구」 → 「소개 문구」에 맞춤
export const SAFE_CANCEL_CAPTION_RULES = [
    '캡션(본문 · 설명란) 맨 앞에 [광고] 표시',
    '해시태그 #캠핏 #안심취소',
    '안심취소 소개 문구를 그대로 사용 (문구 수정 없이)',
] as const;

// CHANGED: 가이드 11/12 개정 — 기본형 4번째 조건 「영상 안내 텍스트」 (클립형도 포함). 두 유형 모두 같은 문구
// 문구 · 조건은 가이드 「영상 안내 텍스트」 카드와 글자까지 동일하게 유지
export const SAFE_CANCEL_VIDEO_TEXT = '안심취소 캠핑장으로 취소 수수료를 최대 100%까지 캠핏 포인트로 돌려받아요';

export const SAFE_CANCEL_VIDEO_TEXT_RULES = [
    '영상 화면에 안내 텍스트를 그대로 넣기 (자막 · 텍스트 스티커 등 방식은 자유, 문구 수정 없이)',
    '시청자가 읽을 수 있게 넣어 주세요. 너무 작거나 빠르게 지나가면 인정되지 않을 수 있어요',
    '영상이 없는 블로그는 본문 사진에 같은 텍스트를 넣어 주세요',
] as const;

// 클립형 조건 (가이드 「클립형 조건」과 동일)
// CHANGED: 제공 영상 4편 중 1편 선택으로 변경 (2026-12-28) — 자르기만 금지, 속도 · 자막 · 음악은 자유 (2026-12-16 결정 유지)
// 고지 문구 위치가 영상마다 달라 「마지막 고지 문구」 → 「고지 문구」
// CHANGED: 영상 안내 텍스트 조건 반영에 맞춰 가이드 4번 조건(안내 텍스트와 클립 함께 넣기)도 추가
export const SAFE_CANCEL_CLIP_RULES = [
    '제공 영상 4편 중 1편을 골라, 자르지 말고 처음부터 끝까지 넣어 주세요',
    '영상 속 내용을 알아볼 수 있게 넣어 주세요. 너무 작게 넣으면 클립형으로 인정되지 않을 수 있어요',
    '영상 속 문구나 고지 문구는 가리거나 바꾸지 말아 주세요',
    '기본형의 영상 안내 텍스트도 함께 넣어 주세요. 클립 속 문구를 가리지 않는 위치면 돼요',
    '속도 조절 · 자막 · 음악은 자유예요',
] as const;

// 리워드 선정 · 지급 · 유의사항 (가이드 「포인트 지급 안내」 · 「유의사항」 요약)
export const SAFE_CANCEL_SELECTION_NOTICES = [
    `콘텐츠 업로드 후 ${SAFE_CANCEL_SUBMIT_DEADLINE_DAYS}일 안에 전달해 주세요.`,
    '한 달에 여러 개를 전달해도 가장 높은 리워드 1개만 지급돼요 (기본형 · 클립형 합산 없음).',
    '정성상(+10만P)은 매달 우수 콘텐츠 1명을 내부 검토로 골라 추가로 드려요. 대상자가 없는 달은 지급하지 않아요.',
    // CHANGED: 가이드 11/12 개정 — 유지 대상에 영상 안내 텍스트 추가
    `게시물은 업로드 후 ${SAFE_CANCEL_KEEP_PUBLIC_MONTHS}개월 공개 유지해 주세요. [광고] 표시 · 소개 문구 · 해시태그 · 영상 안내 텍스트(클립형은 영상 클립까지)도 함께 유지해야 해요. 그 전에 삭제 · 숨김 · 보관 처리하면 리워드에서 제외되고, 지급된 포인트는 회수될 수 있어요.`,
    // CHANGED: 가이드 v102 유의사항 — 지급 계정 · 검수 보완
    '크리에이터 가입 연락처와 캠핏 앱 가입 연락처가 같은지 확인해 주세요. 다르면 지급되지 않을 수 있어요.',
    '전달 후 검수해서 지급해요. 보완이 필요하면 등록된 연락처로 안내드리고, 기한 안에 보완되지 않으면 지급이 보류되거나 제외될 수 있어요.',
    '부정한 방법으로 참여한 콘텐츠는 리워드 대상에서 제외되고, 지급된 포인트는 회수될 수 있어요.',
] as const;

// CHANGED: 「촬영 전에 꼭 지켜주세요」 박스 → 가이드 맨 위 「리워드 종류」 카드로 교체 (사용자 결정)
// 기본형 조건 — 가이드 리워드 종류 카드와 동일 (클립형 = 이 조건 전부 + 영상 클립 삽입)
// CHANGED: 가이드 11/12 개정 — 3가지 → 4가지 (영상 안내 텍스트 추가). 개수는 화면에서 length로 계산하므로 여기만 고치면 됨
export const SAFE_CANCEL_REWARD_BASE_STEPS = [
    '캡션 맨 앞에 [광고] 표시',
    '캡션에 안심취소 소개 문구 사용',
    '해시태그 #캠핏 #안심취소',
    '영상 화면에 안내 텍스트 삽입',
] as const;

// 필수 체크 — kind 'check' = 가이드 체크리스트, 'consent' = 참여 동의. 해당 유형 항목을 전부 체크해야 전달 가능
// onlyFor가 있으면 그 참여 유형을 골랐을 때만 표시·검증. 가이드 체크리스트 3번(포털에서 리워드 참여)은 토글이 대신함
export const SAFE_CANCEL_CHECKLIST: readonly {
    key: string;
    kind: 'check' | 'consent';
    label: string;
    hint: string;
    onlyFor?: SafeCancelParticipationType;
}[] = [
    { key: 'isSafeCancel80Campsite', kind: 'check', label: '안심취소 80 캠핑장 협찬인지 확인했어요', hint: '안심취소+ 캠핑장은 대상이 아니에요' },
    // CHANGED: 가이드 명칭 「홍보 문구」 → 「소개 문구」
    { key: 'addedCaptionRules', kind: 'check', label: '캡션(본문 · 설명란)에 [광고] 표시 · 안심취소 소개 문구 · #캠핏 #안심취소를 모두 넣었어요', hint: '' },
    // CHANGED: 가이드 11/12 개정 — 영상 안내 텍스트 체크 추가 (두 유형 공통). 새 key라 배포 직전에 열어 둔 화면은 새로고침해야 전달됨
    { key: 'addedVideoText', kind: 'check', label: '영상 화면에 안내 텍스트를 넣었어요', hint: SAFE_CANCEL_VIDEO_TEXT },
    // CHANGED: 제공 영상 4편 중 1편 전체 삽입 기준으로 문구 교체. key는 그대로 둠 — 배포 직후 열려 있던 옛 화면이 보내는 key와 서버 검증이 어긋나지 않게 (Airtable엔 key가 저장되지 않음)
    { key: 'includedStep2Clip', kind: 'check', label: '제공 영상 4편 중 1편을 자르지 않고 처음부터 끝까지 넣었어요', hint: '영상 속 문구 · 고지 문구는 가리거나 바꾸지 않았어요', onlyFor: '클립형' },
    { key: 'agreedRevisionRequest', kind: 'consent', label: `업로드 후 ${SAFE_CANCEL_KEEP_PUBLIC_MONTHS}개월 공개를 유지하고, 안심취소 표현이 사실과 다르거나 안심취소 정책이 바뀌면 캠핏의 수정 · 삭제 요청에 협조해요.`, hint: '' },
];

export type SafeCancelChecklistKey = string;

// 선택한 참여 유형에 해당하는 체크 항목만 (유형 미선택이면 공통 항목만)
export function getApplicableSafeCancelChecklist(participationType: SafeCancelParticipationType | null) {
    return SAFE_CANCEL_CHECKLIST.filter((item) => !item.onlyFor || item.onlyFor === participationType);
}

function formatPoints(points: number): string {
    return `${(points / 10000).toLocaleString('ko-KR')}만P`;
}

// 리워드 안내 문구 — 미확정이면 「금액은 추후 안내」
export function formatSafeCancelRewardSummary(): string {
    const { basic, source, merit } = SAFE_CANCEL_GRADE_POINTS;
    if (!SAFE_CANCEL_REWARD_CONFIRMED || basic === null || source === null) return '금액은 추후 안내';
    const meritText = merit === null ? '' : ` · 정성상 +${formatPoints(merit)}`;
    return `기본형 ${formatPoints(basic)} · 클립형 ${formatPoints(source)}${meritText}`;
}

// 제출 API의 안심취소 리워드 페이로드 검증 — 실패 시 에러 메시지, 통과 시 정규화된 값 (순수 함수라 단위 검증 가능)
export function parseSafeCancelReward(raw: unknown): { value?: SafeCancelRewardSubmission; error?: string } {
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== 'object') return { error: '안심취소 리워드 정보가 올바르지 않습니다.' };
    const input = raw as { checklist?: Record<string, unknown>; participationType?: unknown };

    if (!isSafeCancelParticipationType(input.participationType)) {
        return { error: '안심취소 리워드 참여 유형을 선택해주세요.' };
    }
    const checklist = Object.fromEntries(
        getApplicableSafeCancelChecklist(input.participationType).map((item) => [item.key, input.checklist?.[item.key] === true])
    );
    if (Object.values(checklist).some((checked) => !checked)) {
        return { error: '안심취소 리워드 참여 조건을 모두 확인해주세요.' };
    }
    return {
        value: {
            checklist,
            participationType: input.participationType,
        },
    };
}
