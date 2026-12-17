export type TierLevel = '1' | '2' | '3'; // 1: Rising, 2: Partner, 3: Icon

export type ChannelType = '인스타' | '블로그' | '유튜브';

// CHANGED: 로그인 소스를 크리에이터 명단 테이블로 전환 — creatorId/premiumId 분리
export interface Influencer {
  creatorId: string;
  channelName: string;
  tier: TierLevel;
  channelTypes: ChannelType[];
  premiumId: string | null; // 프리미엄 협찬 신청 테이블 record ID (미등록이면 null)
  notificationEnabled: boolean; // CHANGED: 캠페인 알림 상태 추가
}

// CHANGED: 크리에이터 명단 테이블(tblkuPln7nquA3dLA) Airtable 레코드 타입
export interface AirtableCreatorRecord {
  id: string;
  fields: {
    '크리에이터 채널명': string;
    '연락처': string;
    '채널 종류': string[];
    '등급화': number; // rating 1~3
    '휴먼 상태 '?: boolean; // CHANGED: Airtable 필드명 끝에 공백 포함
    '프리미엄 협찬 신청 인플루언서'?: string[]; // multipleRecordLinks → tblDOC7jcmeuQzNJY
    '캠페인 알림'?: boolean; // CHANGED: 캠페인 알림 토글 필드 추가
    // CHANGED: 2026-08-27 로그인 3요소 — 이메일 앞 3자리 검증용.
    // 포털에서 입력한 값이 우선이고, 없으면 신청 폼 원본(룩업)을 본다. 둘 다 없으면 관문을 적용하지 않는다.
    '크리에이터 이메일'?: string;
    '협찬 관련 내용을 전달 받고 싶은 이메일을 적어주세요. (from 협찬을 희망해요.)'?: string[] | string;
  };
}

export interface CampaignTierData {
  price: number;
  totalCount: number;
  availableCount: number;
}

// CHANGED: 쿠폰 적용 요일 정식 타입 — 프리미엄·파트너 통합으로 PartnerStayType는 이 타입의 별칭
export type CouponApplyDays = '평일전용' | '평일+주말(금토)' | '평일+주말+공휴일';

// CHANGED: 프리미엄·파트너 통합 — 프리미엄 캠페인이 쿠폰 이벤트를 함께 진행할 때의 조건 블록.
// 쿠폰이벤트희망=true인 캠페인에만 존재. (브리프 2026-05 통합)
export interface CouponEvent {
  discount: number;              // 할인 금액 (1장당, 원)
  couponApplyDays: CouponApplyDays;
  couponPerCreator: number;      // 인당 팔로워 쿠폰
  totalFollowerCoupon: number;   // 총 팔로워 쿠폰 수 (Formula)
  visitStartDate: string;        // 크리에이터 방문 가능 시작일
  visitEndDate: string;          // 크리에이터 방문 가능 종료일
  couponStartDate: string;       // 쿠폰 유효 시작일
  couponEndDate: string;         // 쿠폰 유효 종료일
  // CHANGED: 팔로워 쿠폰 사용 박수 조건 — 발행된 쿠폰의 minBookingDays/maxBookingDays와 동일.
  //          미설정(0/누락)이면 undefined → 메시지에 미노출. 1박 예약엔 할인 미적용 문의 방지용.
  minBookingNights?: number;     // 사용가능 최소 예약 박수
  maxBookingNights?: number;     // 사용가능 최대 예약 박수
}

// CHANGED: 캠페인 목록 정렬 키 — 대시보드 정렬 메뉴와 sortCampaigns()가 공유
export type CampaignSortKey = 'recent' | 'priceDesc' | 'availableDesc' | 'deadlineAsc';

export interface Campaign {
  id: string;
  accommodationName: string;
  location: string;
  deadline: string;
  // CHANGED: D-day 계산용 date 필드. deadline(문자열)은 표시 전용이라 비교가 불가능하다.
  deadlineDate?: string;
  createdTime: string; // CHANGED: Airtable 'Created' 필드 — 최신등록순 정렬용 (ISO 문자열)
  detailUrl: string;
  applicationUrl: string;
  tierData: CampaignTierData;
  isClosed: boolean;
  siteTypes?: string[]; // CHANGED: 제공 가능한 사이트 종류 추가
  highlights?: string; // CHANGED: 숙소의 특장점 필드 추가
  hostInstagram?: string; // CHANGED: 캠지기 인스타그램 계정 필드 추가
  couponEvent?: CouponEvent; // CHANGED: 통합 — 쿠폰이벤트희망=true이면 채워짐. "팔로워 쿠폰 협찬" 뱃지 트리거.
}

export interface AirtableUserRecord {
  id: string;
  fields: {
    '크리에이터 채널명': string | string[];
    '크리에이터 채널명 (크리에이터 명단)': string | string[]; // CHANGED: Link to Another Record 필드 추가
    '생년월일': string;
    '연락처': string;
    '등급화 (from 크리에이터 채널명 (크리에이터 명단))': TierLevel | TierLevel[];
    '채널 종류 (from 크리에이터 채널명 (크리에이터 명단))'?: string[] | string[][]; // CHANGED: 파트너 접근 제어용 Lookup 필드 추가
  };
}

export interface AirtableCampaignRecord {
  id: string;
  fields: {
    '숙소 이름을 적어주세요.': string;
    '숙소 위치': string;
    '⏰ 콘텐츠 제작 기한': string;
    // CHANGED: 같은 수식의 date 타입 쌍둥이 필드(fldMp3ZWeMq9Xnnpv). 문자열 필드는 날짜 비교가 안 된다.
    '콘텐츠 제작 기한 (날짜)'?: string;
    'Created'?: string; // CHANGED: 레코드 생성 시각(ISO) — 최신등록순 정렬용
    '숙소 링크 (캠핏 내 상세페이지만 삽입 가능)': string;
    '신청 링크': string;
    '쿠폰코드'?: string;
    '유료 오퍼 신청 인플루언서'?: string[];

    // Tier 3
    '⭐️ 협찬 제안 금액'?: number;
    '⭐️ 모집 희망 인원'?: number;
    '⭐️ 신청 가능 인원'?: number;

    // Tier 2
    '✔️ 협찬 제안 금액'?: number;
    '✔️ 모집 인원'?: number;
    '✔️ 신청 가능 인원'?: number;

    // Tier 1
    '🔥 협찬 제안 금액'?: number;
    '🔥 모집 인원'?: number;
    '🔥 신청 가능 인원'?: number;

    // CHANGED: 사이트 종류 Multiple Select 필드 추가
    '제공 가능한 사이트 종류'?: string[];
    // CHANGED: 숙소의 특장점 Long Text 필드 추가
    '숙소의 특장점'?: string;
    // CHANGED: 캠지기 인스타그램 계정 필드 추가
    '캠지기인스타그램'?: string;

    // CHANGED: 통합 — 쿠폰 이벤트 필드 (캠지기 모집 폼에 직접 적재). 쿠폰이벤트희망=true일 때 의미.
    '쿠폰이벤트희망'?: boolean;
    '할인 금액'?: number;
    '인당 팔로워 쿠폰'?: number;
    '쿠폰 적용 요일'?: string;
    '총 팔로워 쿠폰 수'?: number;
    '크리에이터 방문 가능 시작일'?: string;
    '크리에이터 방문 가능 종료일'?: string;
    '쿠폰 유효 시작일'?: string;
    '쿠폰 유효 종료일'?: string;
    // CHANGED: 팔로워 쿠폰 사용 박수 조건 (발행 쿠폰 minBookingDays/maxBookingDays 소스)
    '사용가능 최소 예약 박수'?: number;
    '사용가능 최대 예약 박수'?: number;
    // CHANGED: 통합 분배 — 어드민 자동 발행이 N줄로 채우는 풀(applyCampaign 신청 시 첫 줄 슬라이싱)
    '팔로워 쿠폰 코드'?: string;
    // CHANGED: 분배된 코드 이력 누적 (Long text, race 검증 소스)
    '배포 완료된 쿠폰'?: string;
    // CHANGED: 운영 상태 (single select, 현재 옵션 '미운영' 하나) — 미운영이면 포털 목록·신청에서 제외
    'Select'?: string;
    // CHANGED: 신청 시 입금 가드 — 목록 필터와 같은 조건 (checkbox)
    '입금내역 확인'?: boolean;
    // CHANGED: 같은 캠핑장 중복 신청 판정 키 (캠지기 입력 텍스트, 하이픈 포함 가능 → 숫자만 비교)
    '사업자 번호'?: string;
    // CHANGED: 포털 노출 판정 단일 소스 (formula, 1/0) — 입금·모집 시작일·미운영·쿠폰 발행을 Airtable이 계산
    '포털 노출'?: number;
    // CHANGED: 부분 환불 자리 수 (number) — 신청 가능 인원 수식이 차감, 표시용 total에서도 뺀다
    '⭐️ 환불 인원'?: number;
    '✔️ 환불 인원'?: number;
    '🔥 환불 인원'?: number;
  };
}

export interface AirtableApplicationRecord {
  id: string;
  fields: {
    '크리에이터 채널명': string;
    '크리에이터 채널명(프리미엄 협찬 신청)': string[]; // Linked Record
    '이메일': string;
    '숙소 이름 (유료 오퍼)': string[]; // Linked Record
    '입실일'?: string;
    '입실 사이트'?: string;
    'Status'?: string;
    '예약 취소/변경'?: string; // New
    '입금내역 확인'?: boolean; // New
    // CHANGED: 통합 — 신청 시 분배된 본인 팔로워 쿠폰 코드 (자체 single line, lookup 아님)
    '팔로워 쿠폰 코드'?: string;
  };
}

// Frontend Application Type
export interface Application {
  id: string; // Record ID
  campaignId: string;
  accommodationName: string;
  checkInDate: string;
  checkInSite: string;
  status: string;
  couponCode?: string;     // New
  reservationStatus?: string; // New
  isDepositConfirmed?: boolean; // New
  detailUrl?: string; // CHANGED: 협찬 조건 복사용 숙소 링크
  highlights?: string; // CHANGED: 협찬 조건 복사용 캠지기 포인트
  deadline?: string; // CHANGED: 제작 기한
  deadlineDate?: string; // CHANGED: D-day 계산용 date 필드
  followerCouponCode?: string; // CHANGED: 통합 — 신청 시 분배된 본인 팔로워 쿠폰 코드 (couponEvent 캠페인만)
  couponEvent?: CouponEvent; // CHANGED: 통합 — 신청 내역 화면에서 쿠폰 조건 재확인용 (enrich 단계에서 캠페인 조인)
}

// ──────────────────────────────────────────────
// 파트너 협찬 전용 타입
// ──────────────────────────────────────────────

export type PartnerRecruitmentStatus = '오픈전' | '모집중' | '마감';
// v3: '쿠폰 적용 요일' 필드 옵션 — CHANGED: 통합으로 CouponApplyDays의 별칭 (레거시 호환)
export type PartnerStayType = CouponApplyDays;

export interface PartnerCampaign {
  id: string;
  accommodationName: string;
  location: string;
  couponApplyDays: PartnerStayType; // v3: 숙박 타입 → 쿠폰 적용 요일
  discount: number;                 // v3: 단일 할인 금액
  accommodationDescription: string;
  recruitmentStatus: PartnerRecruitmentStatus;

  // v3: 등급별 모집 & 잔여
  iconRecruitCount: number;
  partnerRecruitCount: number;
  risingRecruitCount: number;
  iconAvailable: number;
  partnerAvailable: number;
  risingAvailable: number;

  // v3: 쿠폰
  couponPerCreator: number;         // 인당 팔로워 쿠폰 (10/20/30)
  totalFollowerCoupon: number;      // Formula: 등급별 모집 희망 인원 × 인당 팔로워 쿠폰

  creatorCouponCode: string;
  // CHANGED: 캠페인 풀 전체 노출 차단 — 신청 안 한 사람도 N개 코드를 받게 되는 보안 이슈 방지.
  // 캠페인 단계에서는 항상 빈 string. 신청자 본인 코드는 PartnerApplication.followerCouponCode 사용.
  followerCouponCode: string;
  visitStartDate: string;
  visitEndDate: string;
  couponStartDate: string;
  couponEndDate: string;
  camfitLink: string;
  siteTypes: string[];
  creatorStayNights: number;
  isClosed: boolean;
}

export interface PartnerApplication {
  id: string;
  campaignId: string;
  accommodationName: string;
  checkInDate: string;
  checkInSite: string;
  applicationStatus: string;
  reservationStatus: string;
  creatorCouponCode: string;
  followerCouponCode: string;
  visitStartDate: string;
  visitEndDate: string;
  couponStartDate: string;
  couponEndDate: string;

  // v3: 캠페인 상세 조인 (enrichPartnerApplications에서 채워짐)
  discount: number;
  couponApplyDays: string;
  siteTypes: string[];
  accommodationDescription: string;
  couponPerCreator: number;
  totalFollowerCoupon: number;
  creatorStayNights: number;
}

// ──────────────────────────────────────────────
// 프리미엄 협찬 신청 폼 타입
// ──────────────────────────────────────────────

/** 은행 singleSelect 옵션 — Airtable 실제 값과 정확히 일치해야 함 */
export type BankOption =
  | '국민은행' | '신한은행' | '우리은행' | '농협' | '하나은행'
  | '카카오뱅크' | '토스뱅크' | '기업은행' | 'sc제일은행' | '기타(직접입력)';

/** 개인/사업자 singleSelect 옵션 */
export type BusinessType = '개인' | '사업자';

/** 프리미엄 협찬 신청 폼 데이터 (크리에이터 입력) */
export interface PremiumRegisterFormData {
  name: string;
  birthDate: string;           // YYYY-MM-DD
  phone: string;
  bank: BankOption | '';
  customBank: string;          // 은행 = '기타(직접입력)' 시
  accountHolder: string;
  accountNumber: string;
  residentNumber: string;
  address: string;
  businessType: BusinessType | '';
  taxEmail: string;            // 사업자 선택 시
  businessNumber: string;      // 사업자 선택 시
  consentPrivacy: boolean;
  consentContent: boolean;
  consentPayment: boolean;     // CHANGED: 원천징수 동의(consentTax) 제거 — 지급 조건 동의에 통합
}

/** API 요청 시 JWT 자동 설정 필드 포함 */
export interface PremiumRegisterPayload extends PremiumRegisterFormData {
  creatorId: string;
  channelName: string;
}

// ──────────────────────────────────────────────
// 콘텐츠 업로드 타입
// ──────────────────────────────────────────────

// CHANGED: 콘텐츠 전달 탭 — 협찬 종류 (캠핑 용품 제외)
// CHANGED (2026-12-16): 스테이 협찬 추가 — Airtable 단일 선택 선택지와 글자까지 같아야 한다
export type SponsorshipType = '캠핑장 예약' | '프리미엄 협찬' | '스테이 협찬';

// CHANGED: 콘텐츠 제출 요청 페이로드
export interface ContentSubmitPayload {
    creatorListRecordId: string;          // 크리에이터 명단 linked record (로그인 자동)
    sponsorshipType: SponsorshipType;
    uploadDate: string;
    contentLink: string;
    // CHANGED: 콘텐츠2/3/4 다중 채널 링크 — 인덱스 순서대로 콘텐츠2/3/4에 매핑, 빈 값 제외, 최대 3
    additionalContentLinks?: string[];
    // 숙소 협찬 (캠핑장 예약)
    accommodationRecordId?: string;       // 캠핑장목록 linked record
    camfitLoungeUrl?: string;             // 캠핏 라운지 콘텐츠 업로드 URL
    officialCollabRequest?: boolean;      // 캠핏 오피셜 공동작업 요청
    // 프리미엄 협찬
    premiumCampaignRecordId?: string;     // 캠지기 모집 폼 linked record
    premiumRegistrationRecordId?: string; // 프리미엄 협찬 신청 인플루언서 linked record (premiumId 자동)
    // CHANGED (2026-12-16): 스테이 협찬 — 「스테이 신청」 linked record (본인 소유 확인 후)
    stayApplicationRecordId?: string;
    // CHANGED: 채널명 + 제출 경로 필드 추가
    channelName?: string;                 // 인플루언서 컨텐츠 업로드 프라이머리 필드(채널명) 채우기
    submissionSource?: string;            // 제출 경로 표시 (포털: "크리에이터 포털 통해서 진행")
    // CHANGED: 안심취소 리워드(트랙 A 파일럿) 참여 — 토글 ON일 때만 존재
    safeCancelReward?: SafeCancelRewardSubmission;
}

// CHANGED: 안심취소 리워드 전달 정보 (등급 선택형 — 인사이트 제출 없음)
export interface SafeCancelRewardSubmission {
    checklist: Record<string, boolean>;   // lib/safeCancelReward.ts SAFE_CANCEL_CHECKLIST의 key → 체크 여부
    participationType: string;            // 참여 유형 자기 신고값 (lib/safeCancelReward.ts SAFE_CANCEL_PARTICIPATION_TYPES)
    // CHANGED: 2차 활용 동의 제거 — 크리에이터 가이드(정본)에 없는 항목
}

// CHANGED: 콘텐츠 업로드 조회 도메인 타입
export interface ContentUpload {
    id: string;
    channelName: string;                  // 크리에이터 채널명 (lookup)
    sponsorshipType: string;
    uploadDate: string;
    contentLink: string;
    // CHANGED: 콘텐츠2/3/4 다중 채널 링크 (조회 시 non-empty만)
    additionalContentLinks?: string[];
    accommodationName?: string;
    camfitLoungeUrl?: string;
    officialCollabRequest?: boolean;
    premiumCampaignName?: string;
    createdAt: string;
}

export interface AirtablePartnerCampaignRecord {
  id: string;
  fields: {
    '캠핑장명': string;
    '할인 금액': number;
    '쿠폰 적용 요일': string;
    '숙소 소개': string;
    '모집 상태': string;

    // v3 등급별 6필드 (쿠폰 수량은 어드민 자동 발행 도입으로 삭제됨)
    '⭐️ 모집 희망 인원'?: number;
    '✔️ 모집 희망 인원'?: number;
    '🔥 모집 희망 인원'?: number;
    '⭐️ 신청 가능 인원'?: number;
    '✔️ 신청 가능 인원'?: number;
    '🔥 신청 가능 인원'?: number;

    // v3 쿠폰
    '인당 팔로워 쿠폰'?: number;
    '총 팔로워 쿠폰 수'?: number;

    '크리에이터 쿠폰 코드'?: string;
    // CHANGED: 어드민 자동 발행이 N줄로 채우는 풀. 신청 시 첫 줄을 슬라이싱해 분배.
    '팔로워 쿠폰 코드'?: string;
    // CHANGED: 분배된 코드 이력 누적 (Long text)
    '배포 완료된 쿠폰'?: string;
    '파트너 신청'?: string[];
    '크리에이터 방문 가능 시작일': string;
    '크리에이터 방문 가능 종료일': string;
    '쿠폰 유효 시작일': string;
    '쿠폰 유효 종료일': string;
    '소재 권역'?: string;
    '캠핏링크'?: string;
    '제공 가능한 사이트 종류'?: string[];
    '숙박박수(크리에이터 사이드)'?: number;
  };
}

export interface AirtablePartnerApplicationRecord {
  id: string;
  fields: {
    '크리에이터': string[];
    '캠페인': string[];
    '신청 상태'?: string;
    '입실일'?: string;
    '입실 사이트'?: string;
    '예약 취소/변경'?: string;
    '정책 확인 동의'?: boolean;
    '크리에이터 채널명'?: string[];
    // CHANGED: Lookup 필드 — 파트너 신청 테이블의 실제 필드명
    '크리에이터 채널명 (from 크리에이터)'?: string[];
    '채널 종류'?: string[];
    '등급'?: string[];
    // CHANGED: 신청 시 분배되는 본인 팔로워 쿠폰 코드 (자체 single line text — 캠페인 lookup이 아님)
    '팔로워 쿠폰 코드'?: string;
    // CHANGED: Lookup 필드명을 실제 Airtable 필드명과 일치시킴
    '크리에이터 쿠폰 코드 (from 캠페인)'?: string[];
    '방문 가능 시작일 (from 캠페인)'?: string[];
    '방문 가능 종료일 (from 캠페인)'?: string[];
    '쿠폰 유효 시작일 (from 캠페인)'?: string[];
    '쿠폰 유효 종료일 (from 캠페인)'?: string[];
    // v3: 신규 Lookup 필드
    '할인 금액 (from 캠페인)'?: number[];
    '쿠폰 적용 요일 (from 캠페인)'?: string[];
    '인당 팔로워 쿠폰 (from 캠페인)'?: number[];
    '총 팔로워 쿠폰 수 (from 캠페인)'?: number[];
  };
}

// ──────────────────────────────────────────────
// 지명형 협찬 1a — 크리에이터 포트폴리오 / 수락 조건 / 원정 / 정산 (SDD v4 A′)
// 스펙: specs/2026-07-16-지명형협찬-1a-*.md
// ──────────────────────────────────────────────

/** 정산정보 요약(마스킹 — 유저 테이블 READ only) */
export interface SettlementSummary {
  registered: boolean;      // premiumId 존재 여부
  bank: string;             // 은행 (없으면 '')
  accountLast4: string;     // 계좌번호 뒤 4자리
  accountHolder: string;    // 예금주
  // CHANGED: 2026-08-31 — 프리필이 아니라 **앵커**다. 원정(원거리 추가금) 후보 집합이 이 값으로 결정된다.
  //   크리에이터가 고르는 값이 아니라 정산 주소에서 파싱한 값이라 이름도 바꿨다(baseRegionPrefill → 이것).
  //   못 뽑으면 '' → 원정 자체가 잠긴다(WONJEONG_NO_ANCHOR).
  baseRegionFromAddress: string;
}

/** 운영 채널 키 — lib/constants.ts CHANNEL_TYPES와 대응 */
export type ChannelKey = '유튜브' | '인스타' | '블로그';

/** 프로필 심사 상태. ''는 아직 공개 신청을 안 한 상태 (1a-v2 §4) */
export type ReviewStatus = '' | '심사대기' | '승인' | '반려';

/**
 * 채널 하나의 자기신고 정보.
 * follower/engagement는 0이면 미입력, blogIndex는 ''이면 미입력.
 * blogIndex는 블로그에만, engagement는 유튜브·인스타에만 쓴다(CHANNEL_FIELD_MAP 참조).
 */
export interface ChannelDetail {
  url: string;
  follower: number;
  engagement: number;
  blogIndex: string;
  strength: string;
}

/** 편집 화면이 읽어오는 크리에이터 프로필 전체 상태 (getCreatorProfile 반환) */
export interface CreatorProfile {
  // 포트폴리오
  profileImageUrl: string;   // 첫 첨부의 (만료성) URL. 없으면 ''
  hasProfileImage: boolean;
  representativeLink: string; // 대표 콘텐츠 링크
  // 협찬 수락 조건
  minSponsorAmount: number;   // 협찬 희망 금액 (= 최소 단가/기본가). 미설정 0
  visitRegions: string[];     // 방문 가능 지역 (기본가)
  visitDays: string[];        // 방문 가능 요일
  acceptSiteTypes: string[];  // 수용 사이트 종류
  // 원정 인센티브 (§6.4)
  // CHANGED: 2026-08-31 — 자기신고 아님. 정산 주소에서 파싱한 값을 그대로 싣는다(읽기 전용 표시용).
  //   못 뽑으면 '' → 화면에서 원정 블록 대신 "정산 주소를 등록해주세요" 안내가 뜬다.
  baseRegion: string;         // 기준 지역 (거주) — 정산 주소 파생. 확정 불가 시 ''
  wonjeongRegions: string[];  // 원정 가능 지역 (+원거리 추가금 10만)
  // 공개 (CHANGED: 1a-v2 D1 — autoAcceptActive 제거. 무응답 자동확정이 이미 전원 기본값이라 토글이 불필요)
  isPublic: boolean;          // 프로필 공개 (가시성)
  // CHANGED: 1a-v2 — 채널 포트폴리오
  channelTypes: string[];                   // 운영 채널 (크리에이터 편집 가능으로 승격)
  representativeChannel: string;            // 대표 채널. 미설정 ''
  channels: Record<string, ChannelDetail>;  // 키 = ChannelKey. 3채널 모두 채워서 반환
  representativeLink2: string;
  representativeLink3: string;
  contentFormats: string[];                 // 제작 콘텐츠 형식
  contentStandard: string;                  // 콘텐츠 제작 기준 (자유 서술)
  creatorEmail: string;
  // CHANGED: 2026-08-12 협찬 조건 표준화 — 빈 값 = 표준 적용 중(스펙 E1/E2)
  uploadDeadlineDays: number | null;   // null이면 표준 14일
  companions: number;                  // 동반 인원. 0이면 미입력
  petAllowed: boolean;                 // 반려동물 동반. false가 표준
  droneUsed: boolean;                  // 드론 촬영. false가 표준
  channelConcepts: string[];           // 자기신고. 크리에이터가 고른 것
  channelConceptsFallback: string[];   // 운영자 `채널콘셉트`. 읽기 전용 — 자기신고가 비었을 때만 표시
  // CHANGED: 1a-v2 §4 — 심사 (서버 전용. 크리에이터 payload로 바꿀 수 없다)
  reviewStatus: ReviewStatus;
  reviewRejectReason: string;
  // 표시 전용 (운영자 관리, 편집 불가)
  channelName: string;
  tier: TierLevel;            // 등급화 1~3
  followerRange: string;      // 팔로워 구간
  // 정산 요약 (마스킹)
  settlement: SettlementSummary;
}

/**
 * 저장 페이로드 (편집 가능 필드만 — PATCH body).
 * ⚠️ 심사 필드(reviewStatus·reviewRejectReason)는 의도적으로 없다.
 *    크리에이터가 자기 프로필을 스스로 '승인'으로 바꿀 수 없어야 한다(1a-v2 §6-9).
 */
export interface CreatorProfileUpdate {
  representativeLink: string;
  minSponsorAmount: number;
  visitRegions: string[];
  visitDays: string[];
  acceptSiteTypes: string[];
  // ⚠️ baseRegion은 여기 없다 (2026-08-31 제거). 크리에이터가 정하는 값이 아니라
  //    정산 주소에서 서버가 파생시키는 앵커다. payload에 자리를 두면 조작 경로가 다시 생긴다
  //    — 심사 필드(reviewStatus)를 안 받는 것과 같은 이유다.
  wonjeongRegions: string[];
  isPublic: boolean;
  // CHANGED: 1a-v2 — 채널 포트폴리오·콘텐츠
  channelTypes: string[];
  representativeChannel: string;
  channels: Record<string, ChannelDetail>;
  representativeLink2: string;
  representativeLink3: string;
  contentFormats: string[];
  contentStandard: string;
  creatorEmail: string;
  // CHANGED: 2026-08-12 협찬 조건 표준화
  uploadDeadlineDays: number | null;
  companions: number;
  petAllowed: boolean;
  droneUsed: boolean;
  channelConcepts: string[];           // 자기신고만. 운영자 `채널콘셉트`에는 절대 쓰지 않는다
}

// ─────────────────────────────────────────────────────────────
// 지명 제안 (제안 수신함 1b) — Phase B1, 읽기 전용
// 계약: tools/jimyeong/verify-contract.ts의 OFFER_EXPECTED 11필드와 1:1로 맞춘다.
// ⚠️ `노출 금액(캠핑장)`·`조건 스냅샷`·`버전`·`멱등키`는 **여기 담지 않는다.**
//    도메인 객체에 담는 순간 API 응답으로 새어 나간다(파트너 `followerCouponCode` 사고와 같은 경로).
// ─────────────────────────────────────────────────────────────

export interface AirtableOfferRecord {
    id: string;
    fields: {
        '크리에이터'?: string[];               // Link → 레코드 ID 배열. 소유권 판정의 유일한 근거
        '상태'?: string;
        '제안 금액(크리에이터)'?: number;      // 크리에이터가 받는 금액. 캠핑장 노출 금액이 아니다
        '크리에이터 발송 일시'?: string;       // 확인 창 기산점 — `만료 예정 일시`가 아니다
        '응답 일시'?: string;                  // 중복 응답 가드
        '거절 사유'?: string;
        '거절 상세 사유'?: string;
        '캠핑장 이름'?: string;
        '캠핑장 링크'?: string;
        '캠핑장 지역'?: string;
        '제안서 전문'?: string;
        '메시지'?: string;
        // 협찬 조건 — 제안서 전문과 별개로 구조화돼 있어 화면이 요약 카드로 보여준다
        '협찬 사이트 종류'?: string[];
        '방문 가능 기간(일수)'?: number;
        '크리에이터 방문 가능 시작일'?: string;
        '크리에이터 방문 가능 종료일'?: string;
        // 팔로워 쿠폰 조건
        '할인 금액'?: number;
        '인당 장수'?: number;
        '적용 요일'?: string;
        '사용가능 최소 예약 박수'?: number;
        '사용가능 최대 예약 박수'?: number;
        // ⚠️ 수락 후에만 매핑한다. 확인 창 단계에서 담으면 거절자도 코드를 갖게 된다
        '크리에이터 쿠폰 코드'?: string;
        // ⚠️ `담당자 연락처`·`담당자 이메일`은 **읽지 않는다** — 매칭 확정 전 비공개 원칙
    };
}

export interface Offer {
    id: string;
    status: string;
    amount: number;
    sentAt: string;
    respondedAt: string;
    rejectReason: string;
    rejectDetail: string;
    accommodationName: string;
    accommodationUrl: string;
    region: string;
    proposalText: string;                  // 그대로 보여준다. 다시 쓰지 않는다(계약서 §4.3)
    message: string;
    /** 협찬 조건 — 제안서 전문을 대체하지 않는다. 훑어보기용 요약이다 */
    siteTypes: string[];
    visitDays: number;
    visitStartDate: string;
    visitEndDate: string;
    couponDiscount: number;
    couponPerPerson: number;
    couponApplyDays: string;
    minNights: number;
    maxNights: number;
    /** **`확정` 상태에서만 채워진다.** 확인 창 단계에서는 빈 문자열이다(Q2 — 노출은 수락 후) */
    creatorCouponCode: string;
    /**
     * 확인 창 마감(epoch ms). **마감 없음이면 null** —
     * `Infinity`는 JSON.stringify에서 null이 되므로 애초에 null로 통일한다.
     */
    deadline: number | null;
    /** 서버가 판정한다. 화면이 자기 시계로 다시 계산하면 둘이 어긋난다 */
    canRespond: boolean;
}

// ============ 내부 관리자 어드민 (조회 전용) ============
// SOP-프리미엄협찬-죽은캠페인-소생 / tools/campaign-revival·content-followup 로직의 화면판.
// 쓰기 액션 없음 — 연장·재발급은 SOP 절차(도구/세션)로만 수행한다.

/** 노출 중 + 잔여 있는 캠페인의 기한 건강 상태 */
export interface AdminCampaignHealth {
    id: string;
    name: string;
    deadline: string;             // YYYY-MM-DD (콘텐츠 제작 기한 (날짜))
    daysLeft: number;             // 음수 = 기한 지남
    status: 'dead' | 'dying' | 'healthy';
    totalAvailable: number;       // 3등급 신청 가능 인원 합
    totalRecruit: number;         // 3등급 모집 인원 합
    applications: number;         // 유효 신청 수 (취소 제외, 레코드 ID 조인)
    baseMonths: number;           // 기본 제작 개월수
    extensionMonths: number;      // 추가 기간 연장
    couponEvent: boolean;
    visitEndDate: string;         // 크리에이터 방문 가능 종료일 (없으면 '')
    refundRequested: boolean;     // 환불 요청일/금액 존재
    airtableUrl: string;
    /** 쿠폰이벤트 캠페인만 — 재발급 준비물 생성용 (SOP Step 5 파라미터) */
    couponPrep?: {
        campfitCampId: string;    // 🎟️ 캠핏 캠핑장 ID
        discount: number;         // 할인 금액 (정액)
        couponApplyDays: string;  // 쿠폰 적용 요일
        couponPerCreator: number; // 인당 팔로워 쿠폰
        minNights: number;
        maxNights: number;
        couponStart: string;      // 쿠폰 유효 시작일
        couponEnd: string;        // 쿠폰 유효 종료일
    };
}

/**
 * 환불/리밸런싱 검토 — 미모집 자리가 있는 캠페인의 환불 상한액.
 * SOP-인원리밸런싱-환불 §4: 환불 상한 = 미모집 gross 단가 합 × VAT(프렌들리 1.0 / 그 외 1.1).
 * ⚠️ gross 단가 필드는 수동 입력이라 맹신 금지 — 실행 전 반드시 실입금액 대조(SOP).
 */
export interface AdminRefundReview {
    campaignId: string;
    name: string;
    friendly: boolean;
    unfilled: { icon: number; partner: number; rising: number };  // 등급별 미모집(신청 가능 인원)
    grossSum: number;             // 미모집 gross 단가 합 (VAT 전)
    refundCeiling: number;        // grossSum × VAT배수 — 환불 "상한" (실행 전 대조 필수)
    applications: number;
    extensionMonths: number;
    daysLeft: number;
    candidate: boolean;           // 환불 검토 후보 (연장≥2 or 연장≥1·신청0 or 기한지남·신청0)
    airtableUrl: string;
}

/** 지명형(1b) 제안 현황 */
export interface AdminOfferRow {
    id: string;
    camp: string;
    creatorChannel: string;
    status: string;               // 크리에이터확인중 / 확정 / 거절 / 기타
    sentAt: string;               // 크리에이터 발송 일시 (없으면 '')
    respondedAt: string;
    rejectReason: string;
}

/** 월정산 요약 (SOP-월정산: 전월 Created 저장건 → 익월 10일 지급, 개인×0.967/사업자×1.1) */
export interface AdminSettlementPerson {
    name: string;
    bizType: string;
    feeSum: number;
    paySum: number;
    count: number;
}

export interface AdminSettlement {
    payoutMonth: string;          // 지급 대상 월 (전월, YYYY-MM)
    payday: string;               // 지급일 (이번 달 10일, YYYY-MM-DD)
    paydayDaysLeft: number;       // 지급일까지 D-day (음수 = 지남)
    prevCount: number;            // 전월 저장 건수
    prevFeeSum: number;
    prevPaySum: number;
    currentMonth: string;         // 진행 중인 이번 달 (YYYY-MM)
    currentCount: number;         // 이번 달 저장 건수 (다음 사이클)
    missingFee: number;           // 협찬비 lookup이 비어 지급액 계산 불가 건수 (수동 확인 필요)
    persons: AdminSettlementPerson[];  // 전월 지급 대상자별 합계
}

/** 주간 신청 유입 추이 (최근 8주, 월요일 시작 KST) */
export interface AdminWeeklyInflow {
    weekStart: string;            // YYYY-MM-DD (월요일)
    count: number;
}

/** 퇴실(입실+1박) + 유예일 경과인데 콘텐츠 업로드가 없는 신청 건 */
export interface AdminOverdueUpload {
    channel: string;
    camp: string;
    checkin: string;
    daysOver: number;
    deadline: string;             // 캠페인 제작 기한 (없으면 '')
    deadlinePassed: boolean;
    phone: string;
    noCreatorLink: boolean;       // 크리에이터 명단 링크 없음 → 수동 확인 필요
}

/** 쿠폰이벤트 캠페인의 정합성 문제 */
export interface AdminCouponIssue {
    campaignId: string;
    name: string;
    poolCount: number;            // 미배포 팔로워 쿠폰 코드 줄 수
    totalAvailable: number;
    issue: string;                // 사람이 읽는 문제 설명
    airtableUrl: string;
}

/** 최근 신청 유입 (통합 현황) */
export interface AdminRecentApplication {
    id: string;
    channel: string;
    camp: string;
    appliedAt: string;            // ISO (레코드 생성 시각)
    checkin: string;              // 입실일 (없으면 '')
    status: string;               // 예약 취소/변경 값 (없으면 '')
}

export interface AdminOverview {
    generatedAt: string;          // ISO
    leadDays: number;             // 임박 판정 기준 (크리에이터 일정 선점 가정)
    graceDays: number;            // 퇴실 후 업로드 유예일
    summary: {
        exposed: number;          // 입금확인 = 노출 중
        closed: number;           // 전 등급 마감
        open: number;             // 잔여 있음
        dead: number;
        dying: number;
        healthy: number;
        overdueUploads: number;
        couponIssues: number;
        applicationsLast7Days: number;   // 최근 7일 신청 유입
        applicationsLast30Days: number;  // 최근 30일 신청 유입
    };
    campaigns: AdminCampaignHealth[];   // open만, dead → dying → healthy 순
    overdue: AdminOverdueUpload[];
    couponIssues: AdminCouponIssue[];
    recentApplications: AdminRecentApplication[];  // 최근 30일, 최신순 최대 20건
    weeklyInflow: AdminWeeklyInflow[];             // 최근 8주 신청 추이
    refundReviews: AdminRefundReview[];            // 미모집 자리 있는 캠페인 전체 (후보 우선 정렬)
    offers: {
        counts: { pending: number; accepted: number; rejected: number; other: number };
        rows: AdminOfferRow[];    // 최신 30건
    };
    settlement: AdminSettlement;
}

/**
 * 기한 연장 미리보기/실행 결과 — SOP-죽은캠페인-소생 Step 3~4의 웹 액션판.
 * guards가 하나라도 있으면 적용 불가. 실물 쿠폰 재발급(Step 5)은 웹에서 하지 않는다.
 */
export interface AdminExtendResult {
    campaignId: string;
    name: string;
    targetDate: string;           // 목표 기한 (이 날짜 이상이 되는 최소 개월 적용)
    currentDeadline: string;
    newDeadline: string;
    baseMonths: number;
    currentExtension: number;
    newExtension: number;
    couponEvent: boolean;
    /** 쿠폰이벤트 캠페인이면 함께 갱신되는 날짜 4개 (방문 시작/종료, 쿠폰 유효 시작/종료) */
    couponDates?: {
        visitStart: string;
        visitEnd: string;
        couponStart: string;
        couponEnd: string;
    };
    guards: string[];             // 비어 있으면 적용 가능
    applied: boolean;
    verified: boolean;            // 적용 후 재조회 검증 통과 여부 (applied=true일 때만 의미)
}

// ──────────────────────────────────────────────
// 스테이 협찬 (펜션·글램핑·카라반 — 업체 쿠폰 1장 = 무료 1박)
// 스펙: docs/superpowers/specs/2026-12-16-stay-friendly-portal-design.md §7
// ──────────────────────────────────────────────

// CHANGED: 스테이 신청 상태 — Airtable 「스테이 신청」.상태 단일 선택값과 글자 그대로 일치
export type StayApplicationStatus = '예약 전' | '방문 예정' | '취소' | '노쇼';

// CHANGED: 포털 표시 상태 — 저장값(StayApplicationStatus)에서 입실일·콘텐츠 제출 여부로 파생
export type StayStatusView = '예약 전' | '방문 예정' | '콘텐츠 대기' | '완료' | '노쇼';

// CHANGED: 포털 목록용 업체 — 쿠폰코드는 의도적으로 없음 (신청 전 노출 금지)
export interface StayCampaign {
    id: string;
    name: string;
    region: string;
    stayType: string;          // 숙소 유형 (그로스 입력, 비면 '')
    weekendOpen: boolean;      // 주말 100% 개방 = '열기'
    endDate: string;           // 협찬 종료일 'YYYY-MM-DD'
    remaining: number;         // 남은 자리
    state: '모집중' | '마감';  // 포털 상태 (빈칸 업체는 목록에서 제외)
}

// CHANGED: 내 스테이 신청 (취소 제외)
export interface StayApplication {
    id: string;
    stayCampaignId: string;
    campaignName: string;
    couponCode: string;
    status: StayApplicationStatus;
    checkInDate: string;       // 'YYYY-MM-DD' 또는 ''
    room: string;
    appliedAt: string;         // ISO
    contentCount: number;
}

// CHANGED: Airtable raw — 「스테이 협찬」 (동기화 테이블 + 그로스 칸)
export interface AirtableStayCampaignRecord {
    id: string;
    fields: {
        '업체명'?: string;
        '지역'?: string;
        'MD이름'?: string;
        '숙소 유형'?: string;
        '숙소 유형 (구·수동)'?: string; // CHANGED (2026-12-17): 동기화 전환 중 임시 — 동기화 확인 후 제거
        '주말 100% 개방'?: string;
        '협찬 종료일'?: string;
        '쿠폰코드'?: string;
        '남은 자리'?: number;
        '포털 상태'?: string;
    };
}

// CHANGED: Airtable raw — 「스테이 신청」
export interface AirtableStayApplicationRecord {
    id: string;
    fields: {
        '크리에이터'?: string[];
        '크리에이터 레코드 ID'?: string;
        '스테이 업체'?: string[];
        '업체명'?: string[];
        '쿠폰코드'?: string[];
        '상태'?: StayApplicationStatus;
        '입실일'?: string;
        '객실'?: string;
        '신청 시각'?: string;
        '콘텐츠 제출 수'?: number;
    };
}
