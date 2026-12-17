import Airtable, { FieldSet } from 'airtable';
import { hasPartnerEligibleChannel, VISIT_REGIONS, VISIT_DAYS, SPONSOR_SITE_TYPES } from '@/lib/constants'; // CHANGED: 통합 블로거 차단 / 지명형 옵션 (원정 후보 조회는 creatorProfileRules로 이동)
import { CHANNEL_TYPES, CHANNEL_FIELD_MAP } from '@/lib/constants'; // CHANGED: 1a-v2 채널 포트폴리오 필드 매핑
import { validateChannelPayload, collectMissingForPublish, needsReReview, normalizeUploadDeadline, isAllowedUploadDeadline, matchesEmailPrefix, parseBaseRegionFromAddress, validateWonjeongSelection } from '@/lib/creatorProfileRules'; // CHANGED: 1a-v2 서버·폼 공유 판정 로직 / 2026-08-12 기한 정규화 / 2026-08-31 기준 지역 앵커 파서
import {
    OFFER_STATUS_PENDING, OFFER_STATUS_ACCEPTED, OFFER_STATUS_REJECTED, OFFER_WRITABLE_FIELDS,
} from '@/lib/constants'; // CHANGED: 1b 제안 수신함 — 상태값 + 쓰기 화이트리스트
import { resolveStayApplyBlock, resolveStayPostCheck } from '@/lib/stayRules'; // CHANGED: 스테이 협찬 신청 판정
import type { StayPostCheckRow } from '@/lib/stayRules';
import { deadlineMs, canRespond, validateOfferResponse } from '@/lib/offerRules'; // CHANGED: 1b — 마감·응답 판정은 화면과 같은 함수를 쓴다
import type { OfferResponseAction } from '@/lib/offerRules';
import type {
    TierLevel,
    ChannelType,
    Influencer,
    Campaign,
    CouponEvent,
    CouponApplyDays,
    CampaignTierData,
    AirtableUserRecord,
    AirtableCreatorRecord,
    AirtableCampaignRecord,
    AirtableApplicationRecord,
    Application,
    PartnerCampaign,
    PartnerApplication,
    AirtablePartnerCampaignRecord,
    AirtablePartnerApplicationRecord,
    ContentSubmitPayload,
    ContentUpload,
    CreatorProfile,
    SettlementSummary,
    Offer,
    CreatorProfileUpdate,
    ChannelDetail,
    ReviewStatus,
    AdminOverview,
    AdminCampaignHealth,
    AdminOverdueUpload,
    AdminCouponIssue,
    AdminRecentApplication,
    AdminExtendResult,
    AdminRefundReview,
    AdminOfferRow,
    AdminSettlement,
    AdminSettlementPerson,
    AdminWeeklyInflow,
    StayCampaign, // CHANGED: 스테이 협찬
    StayApplication,
    StayApplicationStatus,
    AirtableStayCampaignRecord,
    AirtableStayApplicationRecord
} from '@/types';

/**
 * Airtable select() 옵션 확장 타입 — cellFormat/userLocale/timeZone은 REST API에서 지원하지만 SDK 타입에 미포함
 */
interface AirtableSelectOptionsWithCellFormat {
    fields?: string[];
    filterByFormula?: string;
    maxRecords?: number;
    cellFormat?: 'json' | 'string';
    userLocale?: string;
    timeZone?: string;
}

/**
 * Airtable filterByFormula 인젝션 방어: 특수문자 이스케이프
 */
function escapeAirtableValue(value: string): string {
    return value
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"')
        .replace(/'/g, "\\'");
}

// CHANGED: lazy 초기화 — 빌드 타임에 환경변수 미설정으로 인한 에러 방지
// Next.js "Collecting page data" 단계에서 모듈이 평가되므로, 테이블 참조는 런타임에만 생성
let _base: ReturnType<Airtable['base']> | null = null;
function getBase() {
    if (!_base) {
        const airtable = new Airtable({
            apiKey: process.env.AIRTABLE_ACCESS_TOKEN
        });
        _base = airtable.base(process.env.AIRTABLE_BASE_ID!);
    }
    return _base;
}

// 테이블 getter — 최초 호출 시 초기화 (빌드 타임에는 실행되지 않음)
function getTable(envKey: string) {
    const tableId = process.env[envKey];
    if (!tableId) {
        throw new Error(`환경변수 ${envKey}가 설정되지 않았습니다.`);
    }
    return getBase()(tableId);
}

// 캐시된 테이블 참조
let _userTable: ReturnType<typeof getTable> | null = null;
let _campaignTable: ReturnType<typeof getTable> | null = null;
let _applicationTable: ReturnType<typeof getTable> | null = null;
let _creatorTable: ReturnType<typeof getTable> | null = null;
let _partnerCampaignTable: ReturnType<typeof getTable> | null = null;
let _partnerApplicationTable: ReturnType<typeof getTable> | null = null;
// CHANGED: 콘텐츠 업로드 + 캠핑장목록 테이블 추가
let _contentUploadTable: ReturnType<typeof getTable> | null = null;
let _accommodationTable: ReturnType<typeof getTable> | null = null;
// CHANGED: 1b 제안 수신함 — 지명 제안 테이블 추가
let _offerTable: ReturnType<typeof getTable> | null = null;
// CHANGED: 스테이 협찬 — 업체(동기화) + 신청 테이블
let _stayCampaignTable: ReturnType<typeof getTable> | null = null;
let _stayApplicationTable: ReturnType<typeof getTable> | null = null;

const userTable = () => (_userTable ??= getTable('AIRTABLE_USER_TABLE_ID'));
const campaignTable = () => (_campaignTable ??= getTable('AIRTABLE_CAMPAIGN_TABLE_ID'));
const applicationTable = () => (_applicationTable ??= getTable('AIRTABLE_APPLICATION_TABLE_ID'));
const creatorTable = () => (_creatorTable ??= getTable('AIRTABLE_CREATOR_TABLE_ID'));
const partnerCampaignTable = () => (_partnerCampaignTable ??= getTable('AIRTABLE_PARTNER_CAMPAIGN_TABLE_ID'));
const partnerApplicationTable = () => (_partnerApplicationTable ??= getTable('AIRTABLE_PARTNER_APPLICATION_TABLE_ID'));
// CHANGED: 콘텐츠 업로드 + 캠핑장목록 테이블 getter
const contentUploadTable = () => (_contentUploadTable ??= getTable('AIRTABLE_CONTENT_UPLOAD_TABLE_ID'));
const accommodationTable = () => (_accommodationTable ??= getTable('AIRTABLE_ACCOMMODATION_TABLE_ID'));
const offerTable = () => (_offerTable ??= getTable('AIRTABLE_OFFER_TABLE_ID'));
const stayCampaignTable = () => (_stayCampaignTable ??= getTable('AIRTABLE_STAY_CAMPAIGN_TABLE_ID'));
const stayApplicationTable = () => (_stayApplicationTable ??= getTable('AIRTABLE_STAY_APPLICATION_TABLE_ID'));

/**
 * 등급별 필드명 매핑
 */
export function getTierFields(tier: TierLevel) {
    const fieldMap = {
        // CHANGED: refund — 부분 환불 자리 수(2026-10). 모집 인원은 원본 유지, 신청 가능 인원 수식이 이미 차감한다.
        //          표시용 total(모집 진행 바)은 모집 인원 − 환불 인원으로 써야 환불분이 "채워진 자리"로 안 보인다.
        '3': { // Icon
            price: '⭐️ 협찬 제안 금액',
            total: '⭐️ 모집 희망 인원',
            available: '⭐️ 신청 가능 인원',
            refund: '⭐️ 환불 인원'
        },
        '2': { // Partner
            price: '✔️ 협찬 제안 금액',
            total: '✔️ 모집 인원',
            available: '✔️ 신청 가능 인원',
            refund: '✔️ 환불 인원'
        },
        '1': { // Rising
            price: '🔥 협찬 제안 금액',
            total: '🔥 모집 인원',
            available: '🔥 신청 가능 인원',
            refund: '🔥 환불 인원'
        }
    };

    return fieldMap[tier];
}

/**
 * 파트너 협찬 등급별 필드명 매핑
 * - 프리미엄 getTierFields와 구분: 파트너는 '모집 희망 인원' / '신청 가능 인원' 2셋.
 * - CHANGED: '쿠폰 수량' 키 제거 — 어드민 자동 발행 도입으로 Airtable 필드 자체 삭제됨.
 */
export function getPartnerTierFields(tier: TierLevel) {
    const fieldMap = {
        '3': { // ⭐️ Icon
            total: '⭐️ 모집 희망 인원',
            available: '⭐️ 신청 가능 인원',
        },
        '2': { // ✔️ Partner
            total: '✔️ 모집 희망 인원',
            available: '✔️ 신청 가능 인원',
        },
        '1': { // 🔥 Rising
            total: '🔥 모집 희망 인원',
            available: '🔥 신청 가능 인원',
        },
    };
    return fieldMap[tier];
}

/**
 * 마감 여부 판단
 */
export function isCampaignClosed(availableCount: number, price: number): boolean {
    return availableCount < 1 || price < 0;
}

/**
 * 생년월일 형식 변환: YYMMDD -> YYYY-MM-DD
 */
function convertBirthDate(input: string): string {
    if (input.length !== 6) return '';
    const yyStr = input.substring(0, 2);
    const yy = parseInt(yyStr, 10);
    const mm = input.substring(2, 4);
    const dd = input.substring(4, 6);
    const yyyy = yy > 30 ? `19${yyStr}` : `20${yyStr}`;
    return `${yyyy}-${mm}-${dd}`;
}

/**
 * 크리에이터 명단 테이블 기반 인증 (Phase 1 전환)
 * — 채널명 + 연락처 뒤4자리로 인증
 * — 휴먼 상태 true면 로그인 차단
 * — premiumId는 프리미엄 협찬 신청 인플루언서 Link에서 추출
 */
export async function authenticateCreator(
    channelName: string,
    phoneLastFour: string,
    emailPrefix?: string
): Promise<Influencer | null> {
    try {
        // CHANGED: TRIM으로 Airtable 데이터 앞뒤 공백 무시 (캠퍼스타 등 공백 포함 데이터 대응)
        const trimmedName = channelName.trim();
        const formula = `TRIM({크리에이터 채널명}) = "${escapeAirtableValue(trimmedName)}"`;

        const records = await creatorTable()
            .select({ filterByFormula: formula, maxRecords: 1 })
            .firstPage();

        if (records.length === 0) return null;

        const record = records[0] as unknown as AirtableCreatorRecord;
        const fields = record.fields;

        // 휴먼 상태 체크 — true면 비활성 크리에이터, 로그인 차단
        // CHANGED: Airtable 필드명 끝에 공백 포함 ('휴먼 상태 ')
        if (fields['휴먼 상태 '] === true) return null;

        // 연락처 뒤4자리 검증
        const phone = fields['연락처'] || '';
        const cleanedPhone = phone.replace(/[^0-9]/g, '');
        const actualLastFour = cleanedPhone.slice(-4);
        if (actualLastFour !== phoneLastFour) return null;

        // CHANGED: 2026-08-27 로그인 3요소 — 등록된 이메일이 있으면 앞 3자리까지 맞아야 한다.
        // 이메일 출처 우선순위: 포털에서 직접 입력한 `크리에이터 이메일` → 신청 폼 원본(룩업).
        // 없으면 이 관문을 적용하지 않는다(163명 중 80명만 이메일 보유 — 전원 요구 시 83명이 잠긴다).
        const lookupEmail = fields['협찬 관련 내용을 전달 받고 싶은 이메일을 적어주세요. (from 협찬을 희망해요.)'];
        const registeredEmail = (fields['크리에이터 이메일'] as string)
            || (Array.isArray(lookupEmail) ? (lookupEmail[0] as string) : (lookupEmail as string))
            || '';
        if (!matchesEmailPrefix(registeredEmail, emailPrefix || '')) return null;

        // 등급 추출 — rating 타입 (1~3 숫자)
        const ratingValue = fields['등급화'];
        const tier = (ratingValue ? String(ratingValue) : '1') as TierLevel;

        // 채널 종류 추출 — multipleSelects 타입
        const channelTypes = (fields['채널 종류'] || []) as ChannelType[];

        // premiumId 추출 — multipleRecordLinks는 string[] 반환
        const premiumLinks = fields['프리미엄 협찬 신청 인플루언서'];
        const premiumId = Array.isArray(premiumLinks) && premiumLinks.length > 0
            ? premiumLinks[0]
            : null;

        return {
            creatorId: record.id,
            // CHANGED: JWT에 박힐 채널명을 trim된 값으로 정규화 (BUG-B 픽스)
            // — 인증은 TRIM으로 흡수해도 JWT에 원본이 박히면 후속 검색에서 미스매치 발생.
            //   예: 사용자가 "ssundan_camper " 공백 포함 입력 시 로그인은 성공해도
            //   콘텐츠 모달 검색이 0건이 되는 문제([airtable.ts:1113] 등).
            channelName: trimmedName,
            tier,
            channelTypes,
            premiumId,
            notificationEnabled: fields['캠페인 알림'] !== false // CHANGED: 알림 상태 반환 (기본 true)
        };
    } catch (error) {
        console.error('Creator authentication error:', error);
        return null;
    }
}

/**
 * 등급별 캠페인 목록 조회
 */
export async function getCampaigns(tier: TierLevel): Promise<Campaign[]> {
    try {
        // CHANGED: 노출 판정을 Airtable '포털 노출' 수식 하나로 일원화 (2026-10 입금 체크박스 개편).
        //   포털 노출 = 입금 + 모집 시작일 도래(KST) + 미운영 아님 + (쿠폰이벤트면 발행 전체성공).
        //   이후 노출 규칙이 바뀌면 코드가 아니라 Airtable 수식만 고친다. 신청 가드(applyCampaign)도 같은 필드를 본다.
        const records = await campaignTable().select({
            filterByFormula: '{포털 노출} = 1'
        }).all();
        const tierFields = getTierFields(tier);

        return records.map((record) => {
            const rec = record as unknown as AirtableCampaignRecord;
            const fields = rec.fields;

            const price = fields[tierFields.price as keyof typeof fields] as number || 0;
            // CHANGED: 환불 인원을 뺀 실제 모집 규모 — 진행 바가 환불분을 "채워짐"으로 그리지 않게
            const totalCount = Math.max(0,
                (fields[tierFields.total as keyof typeof fields] as number || 0) -
                (fields[tierFields.refund as keyof typeof fields] as number || 0));
            const availableCount = fields[tierFields.available as keyof typeof fields] as number || 0;

            // CHANGED: 제공 가능한 사이트 종류 매핑 추가
            const siteTypes = fields['제공 가능한 사이트 종류'] || [];
            // CHANGED: 숙소의 특장점 매핑 추가
            const highlights = fields['숙소의 특장점'] || '';
            // CHANGED: 캠지기 인스타그램 계정 매핑 추가
            const hostInstagram = fields['캠지기인스타그램'] || '';

            // CHANGED: 통합 — 쿠폰이벤트희망=true이면 "팔로워 쿠폰 협찬" 조건 블록 구성.
            // CHANGED: 필수 필드 완전성 가드 — 운영자가 토글만 켜고 다른 필드 누락 시
            // UI에 "0원 할인", 빈 날짜 등 silent failure 방지. 한 필드라도 누락이면 일반 캠페인처럼 처리.
            const hasAllCouponFields = !!(
                fields['쿠폰이벤트희망'] &&
                fields['할인 금액'] &&
                fields['쿠폰 적용 요일'] &&
                fields['인당 팔로워 쿠폰'] &&
                fields['크리에이터 방문 가능 시작일'] &&
                fields['크리에이터 방문 가능 종료일'] &&
                fields['쿠폰 유효 시작일'] &&
                fields['쿠폰 유효 종료일']
            );
            if (fields['쿠폰이벤트희망'] && !hasAllCouponFields) {
                console.warn(`[Coupon Event] campaignId=${rec.id} — 쿠폰이벤트희망=true인데 필수 필드 누락. couponEvent 미생성.`);
            }
            const couponEvent: CouponEvent | undefined = hasAllCouponFields
                ? {
                    discount: fields['할인 금액']!,
                    couponApplyDays: fields['쿠폰 적용 요일'] as CouponApplyDays,
                    couponPerCreator: fields['인당 팔로워 쿠폰']!,
                    totalFollowerCoupon: fields['총 팔로워 쿠폰 수'] || 0,
                    visitStartDate: fields['크리에이터 방문 가능 시작일']!,
                    visitEndDate: fields['크리에이터 방문 가능 종료일']!,
                    couponStartDate: fields['쿠폰 유효 시작일']!,
                    couponEndDate: fields['쿠폰 유효 종료일']!,
                    // CHANGED: 박수 조건 매핑 — 미설정(0/누락)이면 undefined → 메시지 미노출
                    minBookingNights: fields['사용가능 최소 예약 박수'] || undefined,
                    maxBookingNights: fields['사용가능 최대 예약 박수'] || undefined,
                }
                : undefined;

            return {
                id: rec.id,
                accommodationName: fields['숙소 이름을 적어주세요.'] || '',
                location: fields['숙소 위치'] || '',
                deadline: fields['⏰ 콘텐츠 제작 기한'] || '',
                // CHANGED: D-day 계산용 — date 필드를 YYYY-MM-DD로 절삭해 전달
                deadlineDate: fields['콘텐츠 제작 기한 (날짜)']
                    ? String(fields['콘텐츠 제작 기한 (날짜)']).slice(0, 10)
                    : undefined,
                createdTime: fields['Created'] || '', // CHANGED: 최신등록순 정렬용

                detailUrl: fields['숙소 링크 (캠핏 내 상세페이지만 삽입 가능)'] || '',
                applicationUrl: fields['신청 링크'] || 'https://airtable.com/appEGM6qarNr9M7HN/pagwr9veED083h45f/form',
                tierData: { price, totalCount, availableCount },
                isClosed: isCampaignClosed(availableCount, price),
                siteTypes,
                highlights: highlights || undefined,
                hostInstagram: hostInstagram || undefined,
                couponEvent
            };
        });
    } catch (error) {
        console.error('Get campaigns error:', error);
        return [];
    }
}

/**
 * 채널명 목록 조회 — 크리에이터 명단 테이블에서 직접 조회
 * — 휴먼 상태 true인 크리에이터 제외
 * — singleLineText 필드이므로 cellFormat 불필요
 */
export async function getChannelNames(): Promise<string[]> {
    try {
        // CHANGED: 크리에이터 명단 테이블로 전환 + 휴먼 상태 필터링
        const records = await creatorTable()
            .select({
                fields: ['크리에이터 채널명'],
                filterByFormula: `NOT({휴먼 상태 })`
            })
            .all();

        const channelNames = records
            .map((record) => {
                const rawValue = record.get('크리에이터 채널명') as string | undefined;
                if (!rawValue) return null;
                return rawValue.trim();
            })
            .filter((name): name is string => !!name && name.length > 0);

        // 중복 제거 후 가나다순 정렬
        const uniqueNames = [...new Set(channelNames)];
        uniqueNames.sort((a, b) => a.localeCompare(b, 'ko'));
        return uniqueNames;
    } catch (error) {
        console.error('Get channel names error:', error);
        return [];
    }
}

/**
 * 같은 캠핑장 중복 신청 확인 — 1단계: 내 진행 중 신청의 캠페인 ID 목록
 *
 * CHANGED: 기존 가드는 `{링크필드} = 'recXXX'` 수식이라 항상 0건이었다(§4 핵심 규칙 5 — 링크 필드는
 * 표시값으로 평가된다). 그래서 중복 신청 가드가 한 번도 동작하지 않았다(실측 2026-10-13).
 * 판정 단위도 "같은 캠페인" → "같은 캠핑장"으로 넓힌다 — 한 캠핑장이 1차/2차로 캠페인을 다시 열어도
 * 이미 신청한 크리에이터는 다시 받지 않는다(운영 결정 2026-10-13).
 *
 * - 후보는 신청 레코드의 `크리에이터 채널명`(텍스트, 포털이 신청 시 기록)으로 좁히고,
 *   소유권은 링크 필드의 레코드 ID 배열로 다시 확인한다 — 채널명 부분일치·동명이인 방어.
 * - 취소(`예약 취소/변경` = 취소)한 신청은 뺀다 — 방문하지 않았으니 다시 신청 가능.
 * - 캠페인 조회와 병렬로 돌리려고 캠페인 레코드 없이 동작하게 분리했다(신청 버튼 지연 최소화).
 */
export async function getActiveCampaignIdsOfCreator(
    userRecordId: string,
    channelName: string
): Promise<string[]> {
    try {
        const applications = await applicationTable().select({
            filterByFormula: `TRIM({크리에이터 채널명}) = '${escapeAirtableValue(channelName.trim())}'`,
            fields: ['크리에이터 채널명(프리미엄 협찬 신청)', '숙소 이름 (유료 오퍼)', '예약 취소/변경'],
        }).all();

        return applications
            .filter((application) => {
                const creatorIds = (application.get('크리에이터 채널명(프리미엄 협찬 신청)') as string[] | undefined) || [];
                return creatorIds.includes(userRecordId) && application.get('예약 취소/변경') !== '취소';
            })
            .flatMap((application) => (application.get('숙소 이름 (유료 오퍼)') as string[] | undefined) || []);
    } catch (error) {
        console.error('Get active campaign ids of creator error:', error);
        throw error;
    }
}

/**
 * 같은 캠핑장 중복 신청 확인 — 2단계: 신청하려는 캠페인이 그 목록과 같은 캠핑장인지
 *
 * - 캠핑장 식별: 캠페인 `사업자 번호`(숫자만 비교). 이름은 "소프"/"소프 캠핑장"처럼 흔들려서 못 쓴다.
 *   번호가 비어 있으면 같은 캠페인만 본다.
 * - 진행 중 신청이 없는 크리에이터(대부분)는 추가 조회 없이 바로 끝난다.
 */
export async function isSameCampgroundAsAny(
    campaignRecord: AirtableCampaignRecord,
    activeCampaignIds: string[]
): Promise<boolean> {
    if (activeCampaignIds.length === 0) return false;
    if (activeCampaignIds.includes(campaignRecord.id)) return true;

    const businessNumber = (campaignRecord.fields['사업자 번호'] || '').replace(/[^0-9]/g, '');
    if (!businessNumber) return false;

    try {
        const idFormula = `OR(${activeCampaignIds.map((id) => `RECORD_ID() = '${escapeAirtableValue(id)}'`).join(', ')})`;
        const campaigns = await campaignTable().select({
            filterByFormula: idFormula,
            fields: ['사업자 번호'],
        }).all();
        return campaigns.some(
            (record) => String(record.get('사업자 번호') || '').replace(/[^0-9]/g, '') === businessNumber
        );
    } catch (error) {
        console.error('Check same campground error:', error);
        throw error;
    }
}

interface ApplyCampaignParams {
    campaignId: string;
    channelName: string;
    userRecordId: string;
    email: string;
    /** 크리에이터 명단 레코드 id (JWT). 이메일 역채움에만 쓴다 — 없으면 역채움을 건너뛴다 */
    creatorId?: string;
    tier: TierLevel; // CHANGED: 잔여 인원 체크를 위해 등급 정보 추가
    channelTypes?: string[]; // CHANGED: 통합 — 블로거(인스타/유튜브 없음)가 couponEvent 캠페인 신청 시 BLOCKER
}

/**
 * 캠페인 신청 처리
 */
/**
 * 크리에이터 명단의 `크리에이터 이메일`을 채운다 — **비어 있을 때만.**
 *
 * 왜 필요한가: 이 필드는 포털 프로필에서만 입력받아 163명 중 1명(1%)만 채워져 있었다.
 * 그런데 프리미엄 협찬은 신청할 때마다 이메일을 손으로 받는다 — 같은 정보를 매번 받으면서
 * 어디에도 쌓지 않고 있었다. 신청 한 번이 곧 이메일 한 건이 되게 한다.
 * 채움률이 오르면 로그인 3요소(이메일 앞 3자리)가 자연히 전원에게 적용된다.
 *
 * ⚠️ **덮어쓰지 않는다.** 프로필에서 직접 입력한 값이 우선이고, 신청 폼 이메일이
 *    그걸 밀어내면 크리에이터가 고쳐놓은 주소가 조용히 되돌아간다.
 * ⚠️ 실패해도 신청을 막지 않는다. 부수 효과이지 신청의 조건이 아니다.
 */
async function backfillCreatorEmail(creatorId: string, email: string): Promise<void> {
    if (!creatorId || !email) return;
    try {
        const record = await creatorTable().find(creatorId);
        if ((record.get('크리에이터 이메일') as string) || '') return;   // 이미 있으면 건드리지 않는다
        await creatorTable().update(creatorId, { '크리에이터 이메일': email } as unknown as Partial<FieldSet>);
    } catch (error) {
        console.error('Creator email backfill error:', error);
    }
}

export async function applyCampaign({
    campaignId,
    channelName,
    userRecordId,
    email,
    creatorId,
    tier,
    channelTypes
}: ApplyCampaignParams): Promise<{ success: boolean; couponCode: string; followerCouponCode?: string }> {
    let createdApplicationId: string | null = null;

    try {
        // 1. 쿠폰 코드 조회 + 잔여 인원 사전 체크
        // CHANGED: 캠페인 조회와 "내 진행 중 신청" 조회를 병렬로 — 중복 판정 때문에 신청 버튼이 느려지지 않게
        const [campaignRecordRaw, myActiveCampaignIds] = await Promise.all([
            campaignTable().find(campaignId),
            getActiveCampaignIdsOfCreator(userRecordId, channelName),
        ]);
        const campaignRecord = campaignRecordRaw as unknown as AirtableCampaignRecord;
        const couponCode = campaignRecord.fields['쿠폰코드'];
        if (!couponCode) {
            throw new Error('COUPON_NOT_FOUND');
        }

        // CHANGED: 미노출 캠페인 신청 차단 — 목록 필터와 같은 '포털 노출' 하나로 판정 (미운영·입금 미확인·
        //          모집 시작 전·쿠폰 미발행 전부 포함). 목록 숨김만으로는 캐시된 화면·직접 API 호출을 못 막는다.
        //          이미 불러온 레코드의 값이라 추가 조회 없음.
        if (campaignRecord.fields['포털 노출'] !== 1) {
            throw new Error('CAMPAIGN_FULL');
        }

        // 2. 같은 캠핑장 중복 신청 확인
        // CHANGED: 기존 가드는 항상 0건이라 무효였다 — 캠핑장 단위로 다시 구현
        const isDuplicate = await isSameCampgroundAsAny(campaignRecord, myActiveCampaignIds);
        if (isDuplicate) {
            throw new Error('ALREADY_APPLIED');
        }

        // CHANGED: 신청 전 잔여 인원 사전 체크 (1차 방어)
        const tierFields = getTierFields(tier);
        const availableCountBeforeApply = campaignRecord.fields[tierFields.available as keyof typeof campaignRecord.fields] as number || 0;
        if (availableCountBeforeApply < 1) {
            throw new Error('CAMPAIGN_FULL');
        }

        // CHANGED: 통합 — 쿠폰이벤트희망=true이면 풀에서 본인 몫 1줄 슬라이싱 (옛 applyPartnerCampaign 분배 로직 이식)
        const isCouponEvent = campaignRecord.fields['쿠폰이벤트희망'] === true;

        // CHANGED: 통합 — couponEvent 캠페인은 블로거(인스타/유튜브 미보유) 신청 차단 (이중 방어의 백엔드단)
        // CHANGED: 2026-09-01 — 자격을 **DB에서 다시 읽는다.** JWT는 발급 후 7일간 유지되므로,
        //   운영자가 `채널 종류`를 바로잡아도 그 사람이 들고 있는 토큰으로는 최대 일주일 더 신청이 된다.
        //   자격 판정 기준은 토큰이 아니라 지금의 운영자 값이다.
        let effectiveChannelTypes = channelTypes;
        if (isCouponEvent && creatorId) {
            try {
                const creatorRecord = await creatorTable().find(creatorId);
                effectiveChannelTypes = (creatorRecord.get('채널 종류') as string[]) || [];
            } catch (error) {
                // 조회 실패 시 JWT 값으로 진행 — 신청 자체를 막지는 않는다
                console.error('Apply campaign: 채널 종류 재확인 실패, JWT 값으로 진행', error);
            }
        }
        if (isCouponEvent && effectiveChannelTypes && !hasPartnerEligibleChannel(effectiveChannelTypes)) {
            throw new Error('BLOGGER_NOT_ELIGIBLE');
        }

        let myFollowerCode = '';
        let remainingPool = '';
        let dispensedUpdated = '';
        if (isCouponEvent) {
            const pool = (campaignRecord.fields['팔로워 쿠폰 코드'] || '')
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean);
            if (pool.length === 0) throw new Error('COUPON_POOL_EMPTY');
            myFollowerCode = pool[0];
            remainingPool = pool.slice(1).join('\n');
            const dispensedExisting = (campaignRecord.fields['배포 완료된 쿠폰'] || '').trim();
            dispensedUpdated = dispensedExisting ? `${dispensedExisting}\n${myFollowerCode}` : myFollowerCode;
        }

        // 3. 유료 오퍼 신청 건 테이블에 레코드 생성
        const applicationFields: Record<string, unknown> = {
            '크리에이터 채널명': channelName,
            '크리에이터 채널명(프리미엄 협찬 신청)': [userRecordId],
            '이메일': email,
            '숙소 이름 (유료 오퍼)': [campaignId]
        };
        if (isCouponEvent) {
            applicationFields['팔로워 쿠폰 코드'] = myFollowerCode;
        }
        const createdRecords = await applicationTable().create([
            { fields: applicationFields as Partial<FieldSet> }
        ]);

        // CHANGED: 2026-08-27 — 신청 때 받은 이메일을 크리에이터 명단에 쌓는다(비어 있을 때만).
        // await 하지만 실패는 삼킨다 — 신청은 이미 성립했고 이건 부수 효과다.
        if (creatorId) await backfillCreatorEmail(creatorId, email);

        if (!createdRecords || createdRecords.length === 0) {
            throw new Error('FAILED_TO_CREATE_APPLICATION');
        }

        createdApplicationId = createdRecords[0].id;

        // 4. 캠지기 모집 폼 테이블에 유저 추가 (PATCH) — couponEvent면 풀/배포 완료도 함께 update
        const existingApplicants = campaignRecord.fields['유료 오퍼 신청 인플루언서'] as string[] || [];
        const updatedApplicants = [...new Set([...existingApplicants, createdApplicationId])];

        const campaignUpdateFields: Record<string, unknown> = {
            '유료 오퍼 신청 인플루언서': updatedApplicants
        };
        if (isCouponEvent) {
            campaignUpdateFields['팔로워 쿠폰 코드'] = remainingPool;
            campaignUpdateFields['배포 완료된 쿠폰'] = dispensedUpdated;
        }
        await campaignTable().update([
            { id: campaignId, fields: campaignUpdateFields as Partial<FieldSet> }
        ]);

        // CHANGED: 사후 검증 (2차 방어) — 레코드 생성 후 잔여 인원 재확인
        // Airtable에 트랜잭션이 없으므로, 동시 신청 시 availableCount가 음수가 될 수 있음
        const updatedCampaignRecord = await campaignTable().find(campaignId) as unknown as AirtableCampaignRecord;
        const availableCountAfterApply = updatedCampaignRecord.fields[tierFields.available as keyof typeof updatedCampaignRecord.fields] as number || 0;

        // CHANGED: 통합 — couponEvent 분배 race 검증 (배포 완료에 본인 코드 등장 횟수)
        // CHANGED: 카운트 체크 — 0(내 update가 다른 동시 update에 덮여 사라짐) / 2+(동시 슬라이싱으로 같은 코드 중복 분배)
        // 모두 race로 판단. includes() 단순 체크는 두 명이 같은 코드 받아도 통과되는 결함이 있어 강화.
        if (isCouponEvent) {
            const dispensedAfter = updatedCampaignRecord.fields['배포 완료된 쿠폰'] || '';
            const dispensedAfterLines = dispensedAfter.split('\n').map((line) => line.trim());
            const dispensedCount = dispensedAfterLines.filter((line) => line === myFollowerCode).length;
            if (dispensedCount !== 1) {
                console.error(`[Coupon Race Condition] campaignId=${campaignId}, myCode=${myFollowerCode}, count=${dispensedCount} — 동시 분배 충돌, 롤백`);
                const rollbackApplicants = updatedApplicants.filter((applicantId) => applicantId !== createdApplicationId);
                await campaignTable().update([
                    { id: campaignId, fields: { '유료 오퍼 신청 인플루언서': rollbackApplicants } as unknown as Partial<FieldSet> }
                ]);
                if (createdApplicationId) {
                    await applicationTable().destroy(createdApplicationId);
                    createdApplicationId = null;
                }
                throw new Error('CAMPAIGN_RACE');
            }
        }

        if (availableCountAfterApply < 0) {
            // 정원 초과 → 롤백: 신청 레코드 삭제 + 캠페인 링크 원복
            console.error(`[Race Condition 감지] campaignId=${campaignId}, availableCount=${availableCountAfterApply} — 롤백 실행`);

            const rollbackApplicants = updatedApplicants.filter((applicantId) => applicantId !== createdApplicationId);
            await campaignTable().update([
                {
                    id: campaignId,
                    fields: {
                        '유료 오퍼 신청 인플루언서': rollbackApplicants
                    }
                }
            ]);
            await applicationTable().destroy(createdApplicationId);
            createdApplicationId = null; // 롤백 완료, cleanup에서 중복 삭제 방지

            throw new Error('CAMPAIGN_FULL');
        }

        return {
            success: true,
            couponCode,
            followerCouponCode: isCouponEvent ? myFollowerCode : undefined
        };
    } catch (error: unknown) {
        console.error('Apply campaign error:', error);

        // [Cleanup] 캠페인 업데이트 실패 시 생성된 신청 레코드 삭제
        if (createdApplicationId) {
            try {
                await applicationTable().destroy(createdApplicationId);
            } catch (cleanupError) {
                console.error('Cleanup error:', cleanupError);
            }
        }

        throw error;
    }
}

/**
 * 내 신청 내역 조회 (필터링: 예약취소건 제외, 입금확인된 건만)
 */
export async function getUserApplications(channelName: string): Promise<Application[]> {
    try {
        // 필터링: 채널명 일치 & 예약 취소/변경 != '취소'
        // (입금내역은 캠페인 목록 필터용이므로 여기선 불필요)
        // CHANGED: Formula Injection 방어
        const filterFormula = `AND(
            {크리에이터 채널명} = '${escapeAirtableValue(channelName)}',
            {예약 취소/변경} != '취소'
        )`;

        const records = await applicationTable()
            .select({
                filterByFormula: filterFormula,
                sort: [{ field: '입실일', direction: 'asc' }] // 가까운 날짜부터
            })
            .all();

        // CHANGED: N+1 제거 — 신청 N개당 캠페인 N회 fetch → batch 1회 (enrichPartnerApplications 패턴)
        const campaignIds = [...new Set(
            records
                .map((r) => (r as unknown as AirtableApplicationRecord).fields['숙소 이름 (유료 오퍼)']?.[0])
                .filter(Boolean) as string[]
        )];

        const campaignMap = new Map<string, AirtableCampaignRecord>();
        if (campaignIds.length > 0) {
            try {
                const orConditions = campaignIds
                    .map((id) => `RECORD_ID() = '${escapeAirtableValue(id)}'`)
                    .join(', ');
                const campaignRecords = await campaignTable()
                    .select({ filterByFormula: `OR(${orConditions})` })
                    .all();
                for (const rec of campaignRecords) {
                    const c = rec as unknown as AirtableCampaignRecord;
                    campaignMap.set(c.id, c);
                }
            } catch (campaignFetchError) {
                // CHANGED: 캠페인 batch fetch 실패 시 로깅, 신청 자체는 partial로 반환 (accommodationName 등 빈 값)
                console.error('Failed to batch-fetch campaigns for user applications:', campaignFetchError);
            }
        }

        const applications: Application[] = records.map((record) => {
            const r = record as unknown as AirtableApplicationRecord;
            const fields = r.fields;

            const campaignId = fields['숙소 이름 (유료 오퍼)']?.[0] || '';

            // 캠페인 details (batch lookup)
            let accommodationName = 'Unknown';
            let couponCode = '';
            let detailUrl = '';
            let highlights = '';
            let deadline = '';
            let deadlineDate = ''; // CHANGED: D-day 계산용 date 필드
            let couponEvent: CouponEvent | undefined = undefined;

            const campRecord = campaignId ? campaignMap.get(campaignId) : undefined;
            if (campRecord) {
                accommodationName = campRecord.fields['숙소 이름을 적어주세요.'] || 'Unknown';
                couponCode = campRecord.fields['쿠폰코드'] || '';
                detailUrl = campRecord.fields['숙소 링크 (캠핏 내 상세페이지만 삽입 가능)'] || '';
                highlights = campRecord.fields['숙소의 특장점'] || '';
                deadline = campRecord.fields['⏰ 콘텐츠 제작 기한'] || '';
                deadlineDate = campRecord.fields['콘텐츠 제작 기한 (날짜)']
                    ? String(campRecord.fields['콘텐츠 제작 기한 (날짜)']).slice(0, 10)
                    : '';

                // CHANGED: 통합 — couponEvent 매핑 (getCampaigns와 동일 가드 패턴)
                const cf = campRecord.fields;
                const hasAllCouponFields = !!(
                    cf['쿠폰이벤트희망'] &&
                    cf['할인 금액'] &&
                    cf['쿠폰 적용 요일'] &&
                    cf['인당 팔로워 쿠폰'] &&
                    cf['크리에이터 방문 가능 시작일'] &&
                    cf['크리에이터 방문 가능 종료일'] &&
                    cf['쿠폰 유효 시작일'] &&
                    cf['쿠폰 유효 종료일']
                );
                if (hasAllCouponFields) {
                    couponEvent = {
                        discount: cf['할인 금액']!,
                        couponApplyDays: cf['쿠폰 적용 요일'] as CouponApplyDays,
                        couponPerCreator: cf['인당 팔로워 쿠폰']!,
                        totalFollowerCoupon: cf['총 팔로워 쿠폰 수'] || 0,
                        visitStartDate: cf['크리에이터 방문 가능 시작일']!,
                        visitEndDate: cf['크리에이터 방문 가능 종료일']!,
                        couponStartDate: cf['쿠폰 유효 시작일']!,
                        couponEndDate: cf['쿠폰 유효 종료일']!,
                        // CHANGED: 박수 조건 매핑 — 미설정(0/누락)이면 undefined → 메시지 미노출
                        minBookingNights: cf['사용가능 최소 예약 박수'] || undefined,
                        maxBookingNights: cf['사용가능 최대 예약 박수'] || undefined,
                    };
                }
            }

            return {
                id: r.id,
                campaignId,
                accommodationName,
                checkInDate: fields['입실일'] || '',
                checkInSite: fields['입실 사이트'] || '',
                status: fields['Status'] || '',
                couponCode,
                reservationStatus: fields['예약 취소/변경'] || '',
                isDepositConfirmed: fields['입금내역 확인'] || false,
                detailUrl: detailUrl || undefined,
                highlights: highlights || undefined,
                deadline: deadline || undefined,
                deadlineDate: deadlineDate || undefined,
                // CHANGED: 통합 — 신청 시 분배된 본인 팔로워 쿠폰 코드 + 캠페인 쿠폰 조건
                followerCouponCode: fields['팔로워 쿠폰 코드'] || undefined,
                couponEvent
            };
        });

        return applications;
    } catch (error) {
        console.error('Get user applications error:', error);
        return [];
    }
}

/**
 * 프리미엄 신청 레코드 소유권 확인
 *
 * CHANGED: 체크인 수정·취소 API가 JWT 유효성만 보고 recordId 소유자는 확인하지 않았다(IDOR).
 * 로그인한 크리에이터면 남의 신청 레코드 ID로 체크인을 바꾸거나 취소할 수 있었다.
 * 파트너 쪽 verifyPartnerApplicationOwnership과 같은 방식 — 링크 필드의 레코드 ID 배열로 판정
 * (§4 핵심 규칙 5: 채널명 표시값 매칭은 부분일치·동명 계정으로 IDOR이 된다).
 * 조회 실패·레코드 없음은 소유 아님으로 본다(fail-closed).
 */
export async function verifyApplicationOwnership(
    recordId: string,
    premiumId: string
): Promise<boolean> {
    try {
        const record = await applicationTable().find(recordId);
        const creatorIds = (record.get('크리에이터 채널명(프리미엄 협찬 신청)') as string[] | undefined) || [];
        return creatorIds.includes(premiumId);
    } catch (error) {
        console.error('Verify application ownership error:', error);
        return false;
    }
}

/**
 * 입실 정보 업데이트 (Check-in)
 */
export async function updateApplicationCheckin(
    recordId: string,
    checkInDate: string,
    checkInSite: string,
    isReRegister: boolean = false // CHANGED: 변경 후 재등록이면 '재등록' 마커 기록 (운영자 추적용)
): Promise<boolean> {
    try {
        // CHANGED: Airtable REST API는 null로 필드를 초기화하지만, SDK FieldSet 타입은 null 미지원
        // → unknown 경유 단언 (SDK 타입 한계, REST API에서는 null이 유효한 값)
        // CHANGED: 변경 후 재등록은 '재등록'으로 표기(이전엔 null로 덮어써 변경 이력이 사라지던 버그).
        //          첫 등록은 기존대로 빈 값(null) 유지 — 깨끗한 신규 예약과 구분.
        const checkinFields = {
            '입실일': checkInDate,
            '입실 사이트': checkInSite,
            '예약 취소/변경': isReRegister ? '재등록' : null
        } as unknown as Partial<FieldSet>;
        await applicationTable().update([
            { id: recordId, fields: checkinFields }
        ]);
        return true;
    } catch (error) {
        console.error('Update application checkin error:', error);
        throw error;
    }
}

/**
 * 예약 상태 (변경/취소) 업데이트
 *
 * CHANGED: 취소 시 팔로워 쿠폰 자동 반납 추가.
 *   기존엔 '예약 취소/변경'만 '취소'로 바꿔서, 자리는 돌아오는데(등급별 신청 수 rollup이
 *   취소건을 제외) 쿠폰은 `배포 완료된 쿠폰`에 남아 풀로 안 돌아왔다. 그 결과 캠페인이
 *   `풀 < 열린 자리`가 되어 다음 신청자가 COUPON_POOL_EMPTY를 맞았다.
 *   (실사례 2026-08-10 가평물골숲·가델 — 운영자가 tools/coupon-pool/cancel-application.cjs로
 *    사후 수습해야만 정합성이 맞았다. 취소 소식을 못 들으면 그대로 샌다.)
 *
 *   여기서 하는 일은 [applyCampaign](lib/airtable.ts)의 분배를 그대로 뒤집은 것이다.
 *     분배: 풀 첫 줄 → 신청 레코드에 저장 → 풀에서 제거 → 배포완료에 추가
 *     반납: 신청 레코드의 코드 → 신청 레코드에서 제거 → 풀 맨 아래 추가 → 배포완료에서 제거
 *
 * ⚠️ 쓰기 순서를 바꾸지 마라 (신청 레코드 → 캠페인).
 *   Airtable엔 트랜잭션이 없어 둘 중 하나만 성공할 수 있다.
 *   - 캠페인 먼저 실패 시: 풀에 코드가 들어갔는데 신청 레코드가 아직 그 코드를 쥔 상태 →
 *     다음 신청자가 같은 코드를 배정받아 팔로워 쿠폰을 두 사람이 공유한다. (최악)
 *   - 신청 레코드 먼저 실패 시: 코드가 배포완료에 갇혀 풀만 부족해진다 →
 *     tools/coupon-pool/audit.cjs가 '붕뜬 코드'로 잡아내는 복구 가능한 상태. (덜 나쁨)
 *   그래서 소유권 해제(신청 레코드)를 먼저 확정하고 풀 반납을 뒤에 둔다.
 *
 * 반납 실패는 취소 자체를 되돌리지 않는다 — 크리에이터의 취소는 정당한 요청이고,
 * 정합성은 주간 감사로 복구 가능하다. 대신 console.error로 크게 남긴다.
 */
export async function updateApplicationStatus(
    recordId: string,
    status: '변경' | '취소',
    // CHANGED: 크리에이터가 고른 취소 사유 — 정산 시 "누가 왜 빠졌는지" 추적 (2026-10). 취소 주체는 '본인' 고정.
    cancelReason?: string
): Promise<boolean> {
    try {
        // CHANGED: 반납 대상 파악 — 취소일 때만. '변경'은 협찬이 유지되므로 쿠폰도 그대로 둔다.
        let couponCode = '';
        let campaignId = '';
        if (status === '취소') {
            const appRecord = await applicationTable().find(recordId) as unknown as AirtableApplicationRecord;
            couponCode = (appRecord.fields['팔로워 쿠폰 코드'] || '').trim();
            campaignId = appRecord.fields['숙소 이름 (유료 오퍼)']?.[0] || '';
        }
        const shouldReturnCoupon = Boolean(couponCode && campaignId);

        // 1. 신청 레코드 — 취소 표시 + 입실 정보 초기화 (+ 반납 대상이면 본인 코드 소유권 해제)
        // CHANGED: Airtable REST API는 null로 필드를 초기화하지만, SDK FieldSet 타입은 null 미지원
        // → unknown 경유 단언 (SDK 타입 한계, REST API에서는 null이 유효한 값)
        const updates: Record<string, unknown> = {
            '예약 취소/변경': status,
            '입실일': null,
            '입실 사이트': null,
        };
        if (shouldReturnCoupon) updates['팔로워 쿠폰 코드'] = null;
        if (status === '취소') {
            // CHANGED: 포털 경유 취소는 언제나 크리에이터 본인. 사유는 구 클라이언트 호환을 위해 선택값.
            updates['취소 주체'] = '본인';
            if (cancelReason) updates['취소 사유'] = cancelReason;
        }

        await applicationTable().update([
            { id: recordId, fields: updates as unknown as Partial<FieldSet> }
        ]);

        if (!shouldReturnCoupon) return true;

        // 2. 캠페인 — 풀 맨 아래에 반납 + 배포완료에서 제거
        try {
            const campaignRecord = await campaignTable().find(campaignId) as unknown as AirtableCampaignRecord;
            const pool = (campaignRecord.fields['팔로워 쿠폰 코드'] || '')
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean);
            const dispensed = (campaignRecord.fields['배포 완료된 쿠폰'] || '')
                .split('\n')
                .map((line) => line.trim())
                .filter(Boolean);

            // CHANGED: 멱등성 — 이미 풀에 있으면 재반납하지 않는다(중복 반납 시 한 코드를 두 명이 받는다).
            if (pool.includes(couponCode)) {
                console.warn(`[Coupon Return] 이미 반납됨, 스킵: campaignId=${campaignId}, code=${couponCode}`);
                return true;
            }

            await campaignTable().update([
                {
                    id: campaignId,
                    fields: {
                        '팔로워 쿠폰 코드': [...pool, couponCode].join('\n'),
                        '배포 완료된 쿠폰': dispensed.filter((code) => code !== couponCode).join('\n'),
                    } as unknown as Partial<FieldSet>
                }
            ]);

            // CHANGED: 사후 검증 — applyCampaign의 race 방어와 같은 패턴.
            // 동시 반납/분배로 내 update가 덮였거나 중복 적재됐는지 확인. 실패해도 취소는 유지하고 로깅만.
            const verified = await campaignTable().find(campaignId) as unknown as AirtableCampaignRecord;
            const poolAfter = (verified.fields['팔로워 쿠폰 코드'] || '').split('\n').map((line) => line.trim());
            const dispensedAfter = (verified.fields['배포 완료된 쿠폰'] || '').split('\n').map((line) => line.trim());
            const poolCount = poolAfter.filter((line) => line === couponCode).length;
            const stillDispensed = dispensedAfter.includes(couponCode);
            if (poolCount !== 1 || stillDispensed) {
                console.error(
                    `[Coupon Return 검증 실패] campaignId=${campaignId}, code=${couponCode}, ` +
                    `풀 내 개수=${poolCount}, 배포완료 잔존=${stillDispensed} — ` +
                    `tools/coupon-pool/audit.cjs 로 확인 후 SOP(docs/SOP-프리미엄협찬-쿠폰풀-정합성.md) §3 방법 B로 수동 정리 필요`
                );
            }
        } catch (couponError) {
            // CHANGED: 반납 실패로 취소를 되돌리지 않는다. 코드가 배포완료에 갇혀 풀만 부족해지며,
            //          주간 audit.cjs가 '붕뜬 코드'로 잡는다. 취소 요청 자체는 이미 반영됐다.
            console.error(
                `[Coupon Return 실패] recordId=${recordId}, campaignId=${campaignId}, code=${couponCode} — ` +
                `취소는 정상 반영됨. 쿠폰 풀 수동 반납 필요(SOP §3 방법 B).`,
                couponError
            );
        }

        return true;
    } catch (error) {
        console.error('Update application status error:', error);
        throw error;
    }
}

// ──────────────────────────────────────────────
// 프리미엄 협찬 신청 등록
// ──────────────────────────────────────────────

interface RegisterPremiumCreatorParams {
    creatorId: string;
    channelName: string;
    name: string;
    birthDate: string;
    phone: string;
    bank: string;
    customBank: string;
    accountHolder: string;
    accountNumber: string;
    residentNumber: string;
    address: string;
    businessType: string;
    taxEmail: string;
    businessNumber: string;
}

/**
 * 프리미엄 협찬 크리에이터 등록 — userTable(프리미엄 테이블)에 레코드 생성
 * — creatorId로 크리에이터 명단 테이블과 Link 자동 연결 (Airtable 양방향 Link)
 * — 동의 체크박스 4개는 API에서 true 고정 (프론트에서 미체크 시 제출 불가)
 */
export async function registerPremiumCreator(
    params: RegisterPremiumCreatorParams
): Promise<{ success: boolean; recordId: string }> {
    try {
        // 중복 등록 방지: 크리에이터 명단의 프리미엄 Link가 이미 있는지 확인
        const creatorRecord = await creatorTable().find(params.creatorId);
        const existingPremiumLinks = creatorRecord.get('프리미엄 협찬 신청 인플루언서') as string[] | undefined;
        if (Array.isArray(existingPremiumLinks) && existingPremiumLinks.length > 0) {
            throw new Error('ALREADY_REGISTERED');
        }

        // Airtable 레코드 생성 필드 구성
        const createFields: Record<string, unknown> = {
            '크리에이터 채널명': params.channelName,
            '크리에이터 채널명 (크리에이터 명단)': [params.creatorId],
            '이름': params.name,
            '생년월일': params.birthDate,
            '연락처': params.phone,
            '은행': params.bank,
            '예금주': params.accountHolder,
            '계좌번호': params.accountNumber,
            '주민등록번호': params.residentNumber,
            '주소 (상세주소 포함)': params.address,
            '개인 / 사업자': params.businessType,
            // 동의 체크박스 — 프론트에서 전부 체크해야 제출 가능하므로 true 고정
            '개인정보 수집 및 이용 동의': true,
            '원천징수 동의': true,
            '콘텐츠 사용 권한 동의': true,
            '지급 조건 동의': true
        };

        // 기타 은행 직접 입력
        if (params.bank === '기타(직접입력)' && params.customBank) {
            createFields['기타 은행 (직접 입력)'] = params.customBank;
        }

        // 사업자 조건부 필드
        if (params.businessType === '사업자') {
            if (params.taxEmail) {
                createFields['세금 계산서 발행을 위한 이메일'] = params.taxEmail;
            }
            if (params.businessNumber) {
                createFields['사업자 번호'] = params.businessNumber;
            }
        }

        const createdRecords = await userTable().create([
            { fields: createFields as Partial<FieldSet> }
        ]);

        if (!createdRecords || createdRecords.length === 0) {
            throw new Error('FAILED_TO_CREATE_RECORD');
        }

        return { success: true, recordId: createdRecords[0].id };
    } catch (error) {
        console.error('Register premium creator error:', error);
        throw error;
    }
}

// ──────────────────────────────────────────────
// 파트너 협찬 전용 함수
// LEGACY: 2026-05 프리미엄·파트너 통합 이후 신규 유입 없음(파트너 테이블에 모집중 캠페인/신청 0건).
//   신규 쿠폰 이벤트는 프리미엄 Campaign.couponEvent로 처리(getCampaigns). 아래는 통합 후 활성 경로 아님 —
//   자동발행 프리미엄 이전 후 정리 대상. 쿠폰 풀 분배 로직은 그때 프리미엄 재구현 레퍼런스로 보존.
// ──────────────────────────────────────────────

/**
 * 파트너 캠페인 마감 여부 판단
 */
// CHANGED: 마감 상태여도 availableCount >= 1이면 자동 복구 판단
function isPartnerCampaignClosed(
    recruitmentStatus: string,
    availableCount: number
): boolean {
    if (availableCount >= 1 && recruitmentStatus === '마감') return false;
    return recruitmentStatus === '마감' || availableCount < 1;
}

/**
 * Airtable 파트너 캠페인 레코드 → 도메인 객체 변환 (v3)
 */
function mapPartnerCampaignRecord(
    record: AirtablePartnerCampaignRecord
): PartnerCampaign {
    const fields = record.fields;
    const recruitmentStatus = fields['모집 상태'] || '오픈전';

    const iconAvailable = fields['⭐️ 신청 가능 인원'] || 0;
    const partnerAvailable = fields['✔️ 신청 가능 인원'] || 0;
    const risingAvailable = fields['🔥 신청 가능 인원'] || 0;
    const totalAvailable = iconAvailable + partnerAvailable + risingAvailable;

    return {
        id: record.id,
        accommodationName: fields['캠핑장명'] || '',
        location: fields['소재 권역'] || '',
        couponApplyDays: (fields['쿠폰 적용 요일'] || '평일전용') as PartnerCampaign['couponApplyDays'],
        discount: fields['할인 금액'] || 0,
        accommodationDescription: fields['숙소 소개'] || '',
        recruitmentStatus: recruitmentStatus as PartnerCampaign['recruitmentStatus'],

        iconRecruitCount: fields['⭐️ 모집 희망 인원'] || 0,
        partnerRecruitCount: fields['✔️ 모집 희망 인원'] || 0,
        risingRecruitCount: fields['🔥 모집 희망 인원'] || 0,
        iconAvailable,
        partnerAvailable,
        risingAvailable,

        couponPerCreator: fields['인당 팔로워 쿠폰'] || 0,
        totalFollowerCoupon: fields['총 팔로워 쿠폰 수'] || 0,

        creatorCouponCode: fields['크리에이터 쿠폰 코드'] || '',
        // CHANGED: 캠페인 풀 전체 노출 차단. 풀(N개 코드 줄바꿈)을 그대로 도메인 객체에 담으면
        // /api/partner/campaigns 응답에 모든 코드가 노출됨. 신청자별 분배 코드는
        // PartnerApplication.followerCouponCode (신청 레코드 자체 필드)로 받는다.
        followerCouponCode: '',
        visitStartDate: fields['크리에이터 방문 가능 시작일'] || '',
        visitEndDate: fields['크리에이터 방문 가능 종료일'] || '',
        couponStartDate: fields['쿠폰 유효 시작일'] || '',
        couponEndDate: fields['쿠폰 유효 종료일'] || '',
        camfitLink: fields['캠핏링크'] || '',
        siteTypes: fields['제공 가능한 사이트 종류'] || [],
        creatorStayNights: fields['숙박박수(크리에이터 사이드)'] || 2,
        isClosed: isPartnerCampaignClosed(recruitmentStatus, totalAvailable),
    };
}

/**
 * 파트너 캠페인 목록 조회 (v3: tier 인자, 등급별 합산 기반 auto-close)
 * LEGACY: 통합 후 비활성. 신규 유입 없어 사실상 빈 배열 반환(오픈전 필터 + 신규 유입 0).
 */
export async function getPartnerCampaigns(tier: TierLevel): Promise<PartnerCampaign[]> {
    try {
        const records = await partnerCampaignTable()
            .select({
                filterByFormula: `{모집 상태} != '오픈전'`,
            })
            .all();

        const campaigns = records.map((record) => {
            const rec = record as unknown as AirtablePartnerCampaignRecord;
            return mapPartnerCampaignRecord(rec);
        });

        // v3 자동 마감/오픈 재전환: 전 등급 합계 기준
        const campaignsToReopen = records.filter((record) => {
            const rec = record as unknown as AirtablePartnerCampaignRecord;
            const sumAvailable =
                (rec.fields['⭐️ 신청 가능 인원'] || 0) +
                (rec.fields['✔️ 신청 가능 인원'] || 0) +
                (rec.fields['🔥 신청 가능 인원'] || 0);
            return rec.fields['모집 상태'] === '마감' && sumAvailable >= 1;
        });
        const campaignsToClose = records.filter((record) => {
            const rec = record as unknown as AirtablePartnerCampaignRecord;
            const sumAvailable =
                (rec.fields['⭐️ 신청 가능 인원'] || 0) +
                (rec.fields['✔️ 신청 가능 인원'] || 0) +
                (rec.fields['🔥 신청 가능 인원'] || 0);
            return rec.fields['모집 상태'] === '모집중' && sumAvailable < 1;
        });
        const statusUpdates = [
            ...campaignsToReopen.map((r) => ({ id: r.id, fields: { '모집 상태': '모집중' } })),
            ...campaignsToClose.map((r) => ({ id: r.id, fields: { '모집 상태': '마감' } })),
        ];
        if (statusUpdates.length > 0) {
            partnerCampaignTable()
                .update(statusUpdates)
                .catch((error) => console.error('Auto-sync partner campaign status error:', error));
        }

        campaigns.sort((a, b) => {
            if (a.recruitmentStatus === '모집중' && b.recruitmentStatus !== '모집중') return -1;
            if (a.recruitmentStatus !== '모집중' && b.recruitmentStatus === '모집중') return 1;
            return 0;
        });

        return campaigns;
    } catch (error) {
        console.error('Get partner campaigns error:', error);
        return [];
    }
}

/**
 * 파트너 캠페인 중복 신청 확인
 * CHANGED: 취소된 신청은 제외하여 재신청 허용
 */
export async function checkPartnerDuplicateApplication(
    userRecordId: string,
    campaignId: string
): Promise<boolean> {
    try {
        const formula = `AND({크리에이터} = '${escapeAirtableValue(userRecordId)}', {캠페인} = '${escapeAirtableValue(campaignId)}', {예약 취소/변경} != '취소')`;
        const records = await partnerApplicationTable()
            .select({ filterByFormula: formula, maxRecords: 1 })
            .firstPage();
        return records.length > 0;
    } catch (error) {
        console.error('Check partner duplicate application error:', error);
        throw error;
    }
}

interface ApplyPartnerCampaignParams {
    campaignId: string;
    userRecordId: string;
    channelName: string;
    tier: TierLevel; // v3 신규
    checkInDate?: string;
    checkInSite?: string;
}

/**
 * 파트너 캠페인 신청 + 동기 쿠폰 분배 — v3.1
 * LEGACY: 통합 후 비활성 경로(신규 유입 없음). 자동발행 프리미엄 이전 시 쿠폰 풀 분배 재구현 레퍼런스.
 *
 * 분배 알고리즘 (캠페인 풀 → 배포 완료 큐):
 *   캠페인.팔로워 쿠폰 코드 = "CODE001\nCODE002\n...\nCODE0N"  (어드민 자동 발행이 채움)
 *   1) 풀 첫 줄(myCode) 추출
 *   2) 신청 레코드.팔로워 쿠폰 코드 = myCode 로 생성
 *   3) 캠페인.팔로워 쿠폰 코드 = 나머지 줄 (myCode 제거)
 *   4) 캠페인.배포 완료된 쿠폰 = 기존 + myCode 추가
 *   5) 사후 검증: 캠페인 다시 find → 배포 완료에 myCode 들어있는지 확인. 미포함이면 race로 판단하고 롤백.
 *
 * 새 에러 코드: COUPON_POOL_EMPTY (풀 비어있음), CAMPAIGN_RACE (사후 검증 실패)
 */
export async function applyPartnerCampaign({
    campaignId,
    userRecordId,
    channelName,
    tier,
    checkInDate,
    checkInSite,
}: ApplyPartnerCampaignParams): Promise<{ success: boolean; creatorCouponCode: string; followerCouponCode: string }> {
    let createdApplicationId: string | null = null;
    const tierFields = getPartnerTierFields(tier);

    try {
        // 1. 중복 신청 확인
        const isDuplicate = await checkPartnerDuplicateApplication(userRecordId, campaignId);
        if (isDuplicate) throw new Error('ALREADY_APPLIED');

        // 2. 해당 등급 잔여 인원 사전 체크
        const campaignRecord = (await partnerCampaignTable().find(campaignId)) as unknown as AirtablePartnerCampaignRecord;
        const tierAvailableBefore = (campaignRecord.fields[tierFields.available as keyof typeof campaignRecord.fields] as number) || 0;
        if (tierAvailableBefore < 1) throw new Error('CAMPAIGN_FULL');

        // 3. 서버 사이드 날짜 범위 검증
        if (checkInDate) {
            const visitStart = campaignRecord.fields['크리에이터 방문 가능 시작일'] || '';
            const visitEnd = campaignRecord.fields['크리에이터 방문 가능 종료일'] || '';
            if (visitStart && visitEnd) {
                if (checkInDate < visitStart || checkInDate > visitEnd) throw new Error('INVALID_DATE_RANGE');
            }
        }

        // 4. 풀에서 본인 몫 1줄(myCode) 슬라이싱
        // CHANGED: 어드민 자동 발행이 N줄 풀을 채우면, 신청자마다 첫 줄을 잘라서 분배.
        const pool = (campaignRecord.fields['팔로워 쿠폰 코드'] || '')
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);
        if (pool.length === 0) throw new Error('COUPON_POOL_EMPTY');
        const myCode = pool[0];
        const remainingPool = pool.slice(1).join('\n');
        const dispensedExisting = (campaignRecord.fields['배포 완료된 쿠폰'] || '').trim();
        const dispensedUpdated = dispensedExisting ? `${dispensedExisting}\n${myCode}` : myCode;

        // 5. 신청 레코드 생성 — 본인 분배 코드 포함
        const applicationFields: Record<string, unknown> = {
            '크리에이터': [userRecordId],
            '캠페인': [campaignId],
            '크리에이터 채널명': channelName,
            '신청 상태': '신청완료',
            '정책 확인 동의': true,
            '팔로워 쿠폰 코드': myCode,
        };
        if (checkInDate) applicationFields['입실일'] = checkInDate;
        if (checkInSite) applicationFields['입실 사이트'] = checkInSite;

        const createdRecords = await partnerApplicationTable().create([
            { fields: applicationFields as Partial<FieldSet> },
        ]);
        if (!createdRecords || createdRecords.length === 0) throw new Error('FAILED_TO_CREATE_APPLICATION');
        createdApplicationId = createdRecords[0].id;

        // 6. 캠페인 풀 update — 풀에서 myCode 제거 + 배포 완료에 append
        await partnerCampaignTable().update([
            {
                id: campaignId,
                fields: {
                    '팔로워 쿠폰 코드': remainingPool,
                    '배포 완료된 쿠폰': dispensedUpdated,
                } as unknown as Partial<FieldSet>,
            },
        ]);

        // 7. 사후 검증: 본인 myCode가 배포 완료에 들어가 있는지 확인 (race 방어)
        const updatedCampaign = (await partnerCampaignTable().find(campaignId)) as unknown as AirtablePartnerCampaignRecord;
        const dispensedAfter = updatedCampaign.fields['배포 완료된 쿠폰'] || '';
        const dispensedAfterLines = dispensedAfter.split('\n').map((line) => line.trim());
        if (!dispensedAfterLines.includes(myCode)) {
            console.error(`[Partner Race Condition] campaignId=${campaignId}, myCode=${myCode} — 배포 완료에 미반영, 롤백`);
            await partnerApplicationTable().destroy(createdApplicationId);
            createdApplicationId = null;
            throw new Error('CAMPAIGN_RACE');
        }

        // 8. 등급 잔여 사후 검증 (기존 패턴 유지)
        const tierAvailableAfter = (updatedCampaign.fields[tierFields.available as keyof typeof updatedCampaign.fields] as number) || 0;
        if (tierAvailableAfter < 0) {
            console.error(`[Partner Tier Overflow] tier=${tier}, campaignId=${campaignId}, available=${tierAvailableAfter} — 롤백`);
            await partnerApplicationTable().destroy(createdApplicationId);
            createdApplicationId = null;
            throw new Error('CAMPAIGN_FULL');
        }

        // 9. 자동 마감: 3등급 합계 0일 때만
        const totalAvailable =
            (updatedCampaign.fields['⭐️ 신청 가능 인원'] || 0) +
            (updatedCampaign.fields['✔️ 신청 가능 인원'] || 0) +
            (updatedCampaign.fields['🔥 신청 가능 인원'] || 0);

        if (totalAvailable === 0) {
            await partnerCampaignTable().update([{ id: campaignId, fields: { '모집 상태': '마감' } }]);
        }

        return {
            success: true,
            creatorCouponCode: updatedCampaign.fields['크리에이터 쿠폰 코드'] || '',
            followerCouponCode: myCode,
        };
    } catch (error) {
        console.error('Apply partner campaign error:', error);
        if (createdApplicationId) {
            try {
                await partnerApplicationTable().destroy(createdApplicationId);
            } catch (cleanupError) {
                console.error('Partner cleanup error:', cleanupError);
            }
        }
        throw error;
    }
}

/**
 * 내 파트너 신청 내역 조회
 */
export async function getPartnerApplications(
    channelName: string
): Promise<PartnerApplication[]> {
    try {
        const filterFormula = `AND(
            {크리에이터 채널명 (from 크리에이터)} = '${escapeAirtableValue(channelName)}',
            {예약 취소/변경} != '취소'
        )`;

        const records = await partnerApplicationTable()
            .select({ filterByFormula: filterFormula })
            .all();

        return records.map((record) => {
            const r = record as unknown as AirtablePartnerApplicationRecord;
            const fields = r.fields;

            // Lookup 필드는 배열로 반환됨 → 첫 번째 값 추출
            const campaignIds = fields['캠페인'] || [];

            return {
                id: r.id,
                campaignId: campaignIds[0] || '',
                accommodationName: '', // enrichPartnerApplications에서 채워짐
                checkInDate: fields['입실일'] || '',
                checkInSite: fields['입실 사이트'] || '',
                applicationStatus: fields['신청 상태'] || '',
                reservationStatus: fields['예약 취소/변경'] || '',
                creatorCouponCode: (fields['크리에이터 쿠폰 코드 (from 캠페인)'] || [])[0] || '',
                // CHANGED: 신청 레코드 자체 필드(분배된 본인 코드). 캠페인 풀 lookup 더 이상 사용 안 함.
                followerCouponCode: fields['팔로워 쿠폰 코드'] || '',
                visitStartDate: (fields['방문 가능 시작일 (from 캠페인)'] || [])[0] || '',
                visitEndDate: (fields['방문 가능 종료일 (from 캠페인)'] || [])[0] || '',
                couponStartDate: (fields['쿠폰 유효 시작일 (from 캠페인)'] || [])[0] || '',
                couponEndDate: (fields['쿠폰 유효 종료일 (from 캠페인)'] || [])[0] || '',
                // v3 defaults — enrichPartnerApplications가 채움
                discount: 0,
                couponApplyDays: '',
                siteTypes: [],
                accommodationDescription: '',
                couponPerCreator: 0,
                totalFollowerCoupon: 0,
                creatorStayNights: 2,
            };
        });
    } catch (error) {
        console.error('Get partner applications error:', error);
        return [];
    }
}

/**
 * 파트너 신청 내역에 캠페인 상세 정보를 조인하는 유틸 함수
 * CHANGED: 캠핑장명뿐 아니라 할인금액/사이트종류/숙소소개 등 전체 캠페인 데이터 조인
 */
export async function enrichPartnerApplications(
    applications: PartnerApplication[]
): Promise<PartnerApplication[]> {
    try {
        const campaignIds = [...new Set(
            applications.map((application) => application.campaignId).filter(Boolean)
        )];

        if (campaignIds.length === 0) return applications;

        // 일괄 조회: OR(RECORD_ID() = 'id1', RECORD_ID() = 'id2', ...)
        const orConditions = campaignIds
            .map((id) => `RECORD_ID() = '${escapeAirtableValue(id)}'`)
            .join(', ');
        const filterFormula = `OR(${orConditions})`;

        const records = await partnerCampaignTable()
            .select({ filterByFormula: filterFormula })
            .all();

        // CHANGED: campaign 전체 데이터를 Map에 저장
        const campaignMap = new Map<string, PartnerCampaign>();
        for (const record of records) {
            const rec = record as unknown as AirtablePartnerCampaignRecord;
            campaignMap.set(rec.id, mapPartnerCampaignRecord(rec));
        }

        return applications.map((application) => {
            const campaign = campaignMap.get(application.campaignId);
            if (!campaign) return application;

            return {
                ...application,
                accommodationName: campaign.accommodationName,
                discount: campaign.discount,
                couponApplyDays: campaign.couponApplyDays,
                siteTypes: campaign.siteTypes,
                accommodationDescription: campaign.accommodationDescription,
                couponPerCreator: campaign.couponPerCreator,
                totalFollowerCoupon: campaign.totalFollowerCoupon,
                creatorStayNights: campaign.creatorStayNights,
            };
        });
    } catch (error) {
        console.error('Enrich partner applications error:', error);
        return applications;
    }
}

/**
 * 파트너 신청 레코드의 소유권 검증 — 해당 레코드가 요청 사용자의 것인지 확인
 * CHANGED: IDOR 취약점 방어를 위해 추가
 */
export async function verifyPartnerApplicationOwnership(
    recordId: string,
    userRecordId: string
): Promise<boolean> {
    try {
        const record = await partnerApplicationTable().find(recordId) as unknown as AirtablePartnerApplicationRecord;
        const creatorIds = record.fields['크리에이터'] || [];
        return creatorIds.includes(userRecordId);
    } catch (error) {
        console.error('Verify partner application ownership error:', error);
        return false;
    }
}

/**
 * 파트너 신청 체크인 정보 수정
 */
export async function updatePartnerCheckin(
    recordId: string,
    checkInDate: string,
    checkInSite: string
): Promise<boolean> {
    try {
        const checkinFields = {
            '입실일': checkInDate,
            '입실 사이트': checkInSite,
            '예약 취소/변경': null
        } as unknown as Partial<FieldSet>;

        await partnerApplicationTable().update([
            { id: recordId, fields: checkinFields }
        ]);
        return true;
    } catch (error) {
        console.error('Update partner checkin error:', error);
        throw error;
    }
}

/**
 * 파트너 신청 예약 상태 (변경/취소) 업데이트
 */
export async function updatePartnerApplicationStatus(
    recordId: string,
    status: '변경' | '취소'
): Promise<boolean> {
    try {
        const updates = {
            '예약 취소/변경': status,
            '입실일': null,
            '입실 사이트': null,
        } as unknown as Partial<FieldSet>;

        await partnerApplicationTable().update([
            { id: recordId, fields: updates }
        ]);
        return true;
    } catch (error) {
        console.error('Update partner application status error:', error);
        throw error;
    }
}

// CHANGED: 캠페인 알림 토글 함수 추가
export async function updateCreatorNotification(recordId: string, enabled: boolean): Promise<boolean> {
    try {
        await creatorTable().update(recordId, {
            '캠페인 알림': enabled
        } as unknown as Partial<FieldSet>);
        return true;
    } catch (error) {
        console.error('Update notification error:', error);
        throw error;
    }
}

// ──────────────────────────────────────────────
// 지명형 협찬 1a — 크리에이터 포트폴리오 / 조건 / 정산 (SDD v4 A′)
// 스펙: specs/2026-07-16-지명형협찬-1a-*.md
// ──────────────────────────────────────────────

// CHANGED: 2026-08-31 — parseBaseRegionFromAddress를 lib/creatorProfileRules.ts로 옮겼다.
// 여기 두면 verify-rules가 Airtable SDK·env를 끌고 와야 해서 회귀 케이스를 못 붙인다.

/**
 * 정산정보 마스킹 조회 (유저 테이블 READ only) — premiumId 없으면 미등록 반환.
 * 전체 계좌번호·주민번호는 절대 반환 안 함(뒤 4자리만). 주소는 기준 지역 프리필로만 변환해 반환.
 */
async function getPremiumSettlement(premiumId: string | null): Promise<SettlementSummary> {
    const unregistered: SettlementSummary = {
        registered: false, bank: '', accountLast4: '', accountHolder: '', baseRegionFromAddress: '',
    };
    if (!premiumId) return unregistered;
    try {
        const user = await userTable().find(premiumId);
        const bankRaw = (user.get('은행') as string) || '';
        // '기타(직접입력)'이면 동반 필드에서 실제 은행명
        const bank = bankRaw === '기타(직접입력)'
            ? ((user.get('기타 은행 (직접 입력)') as string) || '기타')
            : bankRaw;
        const accountDigits = ((user.get('계좌번호') as string) || '').replace(/[^0-9]/g, '');
        const address = (user.get('주소 (상세주소 포함)') as string) || '';
        return {
            registered: true,
            bank,
            accountLast4: accountDigits.slice(-4),
            accountHolder: (user.get('예금주') as string) || '',
            baseRegionFromAddress: parseBaseRegionFromAddress(address),
        };
    } catch (error) {
        console.error('Get premium settlement error:', error);
        // premiumId는 있으니 registered=true 유지(재등록 오유도 방지), 마스킹 값만 비움
        return { registered: true, bank: '', accountLast4: '', accountHolder: '', baseRegionFromAddress: '' };
    }
}

/**
 * 크리에이터 레코드에서 채널별 자기신고 정보를 뽑는다.
 * ⚠️ 보유하지 않은 채널까지 3채널 전부 채워 반환한다 — UI에서 채널을 껐다 켜도 입력값이 날아가지 않게.
 *    실제로 Airtable에 쓸지는 updateCreatorProfile이 `채널 종류` 기준으로 다시 판단한다.
 */
function readChannelDetails(record: { get: (field: string) => unknown }): Record<string, ChannelDetail> {
    const result: Record<string, ChannelDetail> = {};
    for (const channel of CHANNEL_TYPES) {
        const map = CHANNEL_FIELD_MAP[channel];
        result[channel] = {
            url: (record.get(map.url) as string) || '',
            follower: (record.get(map.follower) as number) || 0,
            engagement: map.engagement ? ((record.get(map.engagement) as number) || 0) : 0,
            blogIndex: map.blogIndex ? ((record.get(map.blogIndex) as string) || '') : '',
            strength: (record.get(map.strength) as string) || '',
        };
    }
    return result;
}

/**
 * 크리에이터 프로필 전체 조회 (포트폴리오+채널+조건+원정+공개+심사 + 정산요약).
 * JWT creatorId로만 조회(IDOR 방어). 조회 실패 시 null.
 */
export async function getCreatorProfile(creatorId: string): Promise<CreatorProfile | null> {
    try {
        const record = await creatorTable().find(creatorId);

        // 프로필 이미지 — 첨부 첫 장의 (만료성) URL
        const images = record.get('프로필 이미지') as Array<{ url?: string }> | undefined;
        const hasProfileImage = Array.isArray(images) && images.length > 0;
        const profileImageUrl = hasProfileImage ? (images![0]?.url || '') : '';

        const ratingValue = record.get('등급화');
        const tier = (ratingValue ? String(ratingValue) : '1') as TierLevel;

        // premiumId → 정산 마스킹
        const premiumLinks = record.get('프리미엄 협찬 신청 인플루언서') as string[] | undefined;
        const premiumId = Array.isArray(premiumLinks) && premiumLinks.length > 0 ? premiumLinks[0] : null;
        const settlement = await getPremiumSettlement(premiumId);

        return {
            profileImageUrl,
            hasProfileImage,
            representativeLink: (record.get('대표 콘텐츠 링크') as string) || '',
            minSponsorAmount: (record.get('협찬 희망 금액') as number) || 0,
            visitRegions: (record.get('방문 가능 지역') as string[]) || [],
            visitDays: (record.get('방문 가능 요일') as string[]) || [],
            acceptSiteTypes: (record.get('수용 사이트 종류') as string[]) || [],
            // CHANGED: 2026-08-31 — Airtable `기준 지역` 필드를 읽지 않는다.
            //   그 필드는 이제 서버가 정산 주소에서 파생시켜 쓰는 값이라, 읽기도 같은 출처를 봐야
            //   화면·검증·저장이 한 값으로 모인다(레코드를 읽으면 아직 재저장 전인 옛 자기신고가 섞인다).
            baseRegion: settlement.baseRegionFromAddress,
            wonjeongRegions: (record.get('원정 가능 지역') as string[]) || [],
            isPublic: record.get('프로필 공개') === true,
            // CHANGED: 1a-v2 D1 — autoAcceptActive 매핑 제거(자동수락 토글 폐지)
            // CHANGED: 1a-v2 — 채널 포트폴리오·콘텐츠·심사 필드 매핑
            // CHANGED: 2026-09-01 — 화면에는 자기신고를 보여준다. 아직 자기신고가 없는
            //   기존 크리에이터는 운영자 값으로 폴백해야 프로필이 빈 채로 열리지 않는다.
            //   (저장하면 그 값이 자기신고로 넘어간다. 운영자 값은 그대로 남는다.)
            channelTypes: (record.get('채널 종류(자기신고)') as string[])
                || (record.get('채널 종류') as string[]) || [],
            representativeChannel: (record.get('대표 채널') as string) || '',
            channels: readChannelDetails(record),
            representativeLink2: (record.get('대표 콘텐츠 링크 2') as string) || '',
            representativeLink3: (record.get('대표 콘텐츠 링크 3') as string) || '',
            contentFormats: (record.get('제작 콘텐츠 형식') as string[]) || [],
            contentStandard: (record.get('콘텐츠 제작 기준') as string) || '',
            creatorEmail: (record.get('크리에이터 이메일') as string) || '',
            // CHANGED: 2026-08-12 협찬 조건 표준화 — 빈 값은 그대로 빈 값으로 둔다.
            // 표준값을 여기서 채워 넣으면 "빈 값 = 표준 적용 중" 불변식이 깨지고,
            // 저장 시 그 값이 Airtable에 박혀 표준을 바꿔도 이 사람만 옛 값으로 남는다.
            // CHANGED: 2026-08-25 — 허용 밖 값(운영자 수기 입력)은 읽을 때 표준으로 눕힌다.
            // 그대로 실으면 배너·칩·저장이 서로 다른 말을 하는 막다른 길이 된다.
            uploadDeadlineDays: isAllowedUploadDeadline((record.get('업로드 기한(일)') as number) || null)
                ? ((record.get('업로드 기한(일)') as number) || null)
                : null,
            companions: (record.get('동반 인원') as number) || 0,
            petAllowed: record.get('반려동물 동반') === true,
            droneUsed: record.get('드론 촬영') === true,
            channelConcepts: (record.get('채널콘셉트(자기신고)') as string[]) || [],
            // 운영자 관리 필드. 353명 중 170명(48%)에 값이 있다 — 자기신고가 비면 이걸 보여준다
            channelConceptsFallback: (record.get('채널콘셉트') as string[]) || [],
            reviewStatus: ((record.get('프로필 심사 상태') as string) || '') as ReviewStatus,
            reviewRejectReason: (record.get('심사 반려 사유') as string) || '',
            channelName: (record.get('크리에이터 채널명') as string) || '',
            tier,
            followerRange: (record.get('팔로워 구간') as string) || '',
            settlement,
        };
    } catch (error) {
        console.error('Get creator profile error:', error);
        return null;
    }
}

/** updateCreatorProfile 결과 — ok=false면 API가 400으로 매핑 */
export type UpdateProfileResult =
    | { ok: true }
    // CHANGED: 1a-v2 — AUTO_ACCEPT_REQUIRES_PUBLIC 제거(자동수락 폐지), 채널 위반 detail 추가
    // CHANGED: 2026-08-31 — 원거리 추가금 위반은 INVALID_WONJEONG + detail(WonjeongViolation)로 전달한다.
    //   "왜 막혔는지"가 4가지라 코드 하나로는 사용자에게 할 말을 고를 수 없다.
    | { ok: false; code: 'INVALID_OPTION' | 'INVALID_WONJEONG' | 'INCOMPLETE'; missing?: string[]; detail?: string };

/**
 * 크리에이터 프로필/채널/조건/원정/공개 저장. JWT creatorId로만 수정(IDOR 방어).
 * 서버 검증: ① 옵션 화이트리스트 ② 원정 지역 ⊆ WONJEONG_MAP[**정산 주소 앵커**] 이고 방문가능과 서로소
 * ③ 채널·콘텐츠 형식 정합(creatorProfileRules) ④ 공개 ON 시 필수항목 재검증(클라이언트 우회 차단).
 * 위반 시 ok:false 반환(쓰기 안 함). 심사 상태는 서버만 전이시킨다(1a-v2 §4).
 *
 * ⚠️ 2026-08-31 — `기준 지역`은 payload에서 받지 않는다. 정산 주소에서 서버가 파생시킨다.
 *    자기신고였을 때는 WONJEONG_MAP의 좌우 대칭 때문에 **자기 거주지를 원정으로 켜는 기준 지역이
 *    반드시 존재**했다(경기 거주 → 기준 '전라남도' → 후보에 경기도 포함). 집 앞에 할증이 붙었다.
 */
export async function updateCreatorProfile(
    creatorId: string,
    payload: CreatorProfileUpdate
): Promise<UpdateProfileResult> {
    try {
        const isPublic = payload.isPublic === true;

        // CHANGED: 2026-08-12 — 정규화를 검증보다 먼저 한다.
        // 표준과 같은 값(14)이 들어왔을 때 400을 던지면, 사용자는 "표준을 골랐는데 저장이 안 된다"를 겪는다.
        // 형태만 눕히고(14→null) 판정은 그 뒤에 하면 표준 선택이 항상 통과한다.
        const uploadDeadlineDays = normalizeUploadDeadline(payload.uploadDeadlineDays);
        const normalized: CreatorProfileUpdate = { ...payload, uploadDeadlineDays };

        const visitRegions = payload.visitRegions || [];
        const wonjeongRegions = payload.wonjeongRegions || [];

        // ⓪ 옵션 화이트리스트 검증 — 잘못된 값이 Airtable 422→불투명한 500으로 새는 것을 클린 400으로 차단.
        //    CHANGED: 2026-08-31 — baseRegion 검사가 빠졌다. payload에 더 이상 없다(앵커는 아래에서 파생).
        const badOption =
            visitRegions.some((r) => !VISIT_REGIONS.includes(r)) ||
            wonjeongRegions.some((r) => !VISIT_REGIONS.includes(r)) ||
            (payload.visitDays || []).some((d) => !VISIT_DAYS.includes(d)) ||
            (payload.acceptSiteTypes || []).some((s) => !SPONSOR_SITE_TYPES.includes(s));
        if (badOption) {
            return { ok: false, code: 'INVALID_OPTION' };
        }

        // CHANGED: 1a-v2 — 재검토 판정에 이전 값이 필요해 레코드를 항상 먼저 읽는다
        //          (기존에는 isPublic일 때만 읽었다)
        // CHANGED: 2026-08-31 — 원정 앵커(정산 주소)도 여기서 필요해 ① 검증보다 앞으로 올렸다.
        const record = await creatorTable().find(creatorId);
        const images = record.get('프로필 이미지') as unknown[] | undefined;
        const hasImage = Array.isArray(images) && images.length > 0;
        const premiumLinks = record.get('프리미엄 협찬 신청 인플루언서') as string[] | undefined;
        const hasPremium = Array.isArray(premiumLinks) && premiumLinks.length > 0;
        const premiumId = hasPremium ? premiumLinks![0] : null;
        const currentReviewStatus = ((record.get('프로필 심사 상태') as string) || '') as ReviewStatus;

        // ① 원거리 추가금 앵커 — 정산 주소에서 파생. 크리에이터 입력이 아니다.
        //    ⚠️ 앵커가 없으면 추가금을 켤 수 없다. 돈이 나가는 결정인데 "먼 곳"을 판정할
        //       근거 자체가 없기 때문이다. 지어내는 대신 잠근다.
        const anchorRegion = (await getPremiumSettlement(premiumId)).baseRegionFromAddress;

        // ② 원거리 추가금 검증 — 술어는 creatorProfileRules에 있다(폼과 같은 함수를 쓴다).
        //    앵커 밖(근거리 프리미엄) · 방문가능과 겹침 · 방문가능 0개인데 추가금만 켬을 모두 막는다.
        const wonjeongViolation = validateWonjeongSelection(anchorRegion, visitRegions, wonjeongRegions);
        if (wonjeongViolation) {
            return { ok: false, code: 'INVALID_WONJEONG', detail: wonjeongViolation };
        }

        // ③ 채널·콘텐츠 형식 정합 검증 (1a-v2 §6 규칙 1·2·4·5·6·7)
        //    서버와 폼이 같은 함수를 쓴다 — 두 벌로 나뉘면 클라가 막은 걸 서버가 안 막게 된다.
        const channelViolation = validateChannelPayload(normalized);
        if (channelViolation) {
            return { ok: false, code: 'INVALID_OPTION', detail: channelViolation };
        }

        // ④ 공개 게이팅 서버 재검증 (이미지·premiumId는 payload에 없으므로 레코드에서 확인)
        if (isPublic) {
            const missing = collectMissingForPublish(normalized, hasImage, hasPremium);
            if (missing.length > 0) return { ok: false, code: 'INCOMPLETE', missing };
        }

        const updateFields: Record<string, unknown> = {
            '대표 콘텐츠 링크': payload.representativeLink,
            '협찬 희망 금액': payload.minSponsorAmount,
            '방문 가능 지역': visitRegions,
            '방문 가능 요일': payload.visitDays || [],
            '수용 사이트 종류': payload.acceptSiteTypes || [],
            '원정 가능 지역': wonjeongRegions,
            '프로필 공개': isPublic,
            // CHANGED: 2026-08-31 — 자기신고가 아니라 정산 주소 앵커를 쓴다.
            //   앵커를 못 뽑으면 null로 비운다 — 옛 자기신고 값이 남아 캠지기 화면에서
            //   "확정된 거주지"처럼 읽히면 안 된다(원정 판정은 이미 앵커만 본다).
            // singleSelect: 빈 값이면 '' 대신 null로 클리어
            '기준 지역': anchorRegion || null,
            // CHANGED: 2026-09-01 — `채널 종류`(운영자 관리·접근 제어)를 **쓰지 않는다.**
            //   이 필드는 쿠폰 협찬 자격 판정에 쓰인다(hasPartnerEligibleChannel).
            //   자기신고가 덮어쓰면 블로거가 프로필에서 인스타를 체크하는 것만으로
            //   쿠폰 협찬이 열린다 — 실제 제보로 확인됐다(캠퍼데브: 블로그 유저인데 인스타가 들어감).
            //   심사로도 못 막는다. 반려해도 이 필드는 되돌아가지 않기 때문이다.
            //   → 자기신고는 아래 전용 필드로. 자격은 운영자가 확인 후 직접 연다.
            //   같은 실수를 이미 세 번 했다(채널 URL 341/347 · 운영자 지표 · 채널콘셉트).
            //   네 번째를 사람 주의력으로 막지 않는다 — verify-contract가 검사한다.
            '채널 종류(자기신고)': payload.channelTypes || [],
            '대표 채널': payload.representativeChannel || null,
            '대표 콘텐츠 링크 2': payload.representativeLink2 || '',
            '대표 콘텐츠 링크 3': payload.representativeLink3 || '',
            '제작 콘텐츠 형식': payload.contentFormats || [],
            '콘텐츠 제작 기준': payload.contentStandard || '',
            '크리에이터 이메일': payload.creatorEmail || '',
            // CHANGED: 2026-08-12 협찬 조건 표준화
            // 빈 값이 곧 "표준 적용 중"(스펙 §9) — 14를 저장하면 나중에 표준을 15로 바꿔도 이 사람만 14로 남는다
            '업로드 기한(일)': uploadDeadlineDays,
            '동반 인원': payload.companions > 0 ? payload.companions : null,
            '반려동물 동반': payload.petAllowed === true,
            '드론 촬영': payload.droneUsed === true,
            // ⚠️ 운영자 관리 필드 `채널콘셉트`에는 절대 쓰지 않는다 — 170명 영업 분류가 지워진다
            '채널콘셉트(자기신고)': payload.channelConcepts || [],
        };

        // CHANGED: 1a-v2 — 채널별 자기신고 필드.
        // 미보유 채널은 값을 비운다. 안 그러면 채널을 껐는데 예전 숫자가 캠지기 카드에 그대로 뜬다.
        for (const channel of CHANNEL_TYPES) {
            const map = CHANNEL_FIELD_MAP[channel];
            const owned = (payload.channelTypes || []).includes(channel);
            const detail = payload.channels?.[channel];
            updateFields[map.url] = owned ? (detail?.url || '') : '';
            updateFields[map.follower] = owned && detail?.follower ? detail.follower : null;
            if (map.engagement) {
                updateFields[map.engagement] = owned && detail?.engagement ? detail.engagement : null;
            }
            if (map.blogIndex) {
                updateFields[map.blogIndex] = owned && detail?.blogIndex ? detail.blogIndex : null;
            }
            updateFields[map.strength] = owned ? (detail?.strength || '') : '';
        }

        // CHANGED: 1a-v2 §4 — 심사 상태 전이. payload엔 심사 필드가 없어 크리에이터는 못 바꾼다.
        if (isPublic && (currentReviewStatus === '' || currentReviewStatus === '반려')) {
            // 최초 공개 신청 또는 반려 후 재신청 → 심사대기
            updateFields['프로필 심사 상태'] = '심사대기';
            updateFields['심사 반려 사유'] = '';
        } else if (currentReviewStatus === '승인') {
            // 승인 이후 수정 — 노출은 끊지 않고 재검토 큐로만 보낸다(§4.2 불변식 2)
            const changed = needsReReview({
                channelTypes: (record.get('채널 종류') as string[]) || [],
                representativeChannel: (record.get('대표 채널') as string) || '',
                channels: readChannelDetails(record),
                representativeLink: (record.get('대표 콘텐츠 링크') as string) || '',
                representativeLink2: (record.get('대표 콘텐츠 링크 2') as string) || '',
                representativeLink3: (record.get('대표 콘텐츠 링크 3') as string) || '',
            }, payload);
            if (changed) updateFields['지표 재검토 필요'] = true;
        }

        await creatorTable().update(creatorId, updateFields as unknown as Partial<FieldSet>);
        return { ok: true };
    } catch (error) {
        console.error('Update creator profile error:', error);
        throw error;
    }
}

/**
 * 크리에이터 프로필 이미지 업로드 → 크리에이터 명단 `프로필 이미지` 첨부 필드에 직접 저장.
 * airtable SDK엔 첨부 업로드가 없어 content.airtable.com uploadAttachment 엔드포인트를 직접 호출한다
 * (외부 호스트 불필요, 파일당 ≤5MB). 첨부는 append 동작이라 기존 이미지에 이어 붙는다.
 * @param creatorId    크리에이터 명단 레코드 ID (JWT creatorId — 본인 것만)
 * @param fileBase64   data URL 접두어 제거된 순수 base64 문자열
 * @param contentType  MIME 타입 (예: image/jpeg)
 * @param filename     저장 파일명
 * @returns 업로드 후 마지막(방금 올린) 첨부의 (만료성) URL. 파싱 실패 시 ''
 */
export async function uploadCreatorProfileImage(
    creatorId: string,
    fileBase64: string,
    contentType: string,
    filename: string
): Promise<string> {
    const baseId = process.env.AIRTABLE_BASE_ID;
    const token = process.env.AIRTABLE_ACCESS_TOKEN;
    if (!baseId || !token) {
        throw new Error('AIRTABLE_BASE_ID/ACCESS_TOKEN 환경변수 미설정');
    }

    // ⚠️ 업로드 첨부는 api.airtable.com이 아니라 content.airtable.com 호스트를 쓴다.
    //    첨부 필드명(한글·공백)은 URL 인코딩. fieldId로도 접근 가능하나, 존재가 확인된 실제명을 사용.
    const fieldPath = encodeURIComponent('프로필 이미지');
    const url = `https://content.airtable.com/v0/${baseId}/${creatorId}/${fieldPath}/uploadAttachment`;

    const response = await fetch(url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ contentType, filename, file: fileBase64 })
    });

    if (!response.ok) {
        const detail = await response.text();
        console.error('uploadAttachment failed:', response.status, detail);
        throw new Error('IMAGE_UPLOAD_FAILED');
    }

    const data = await response.json();
    // ⚠️ 응답의 fields는 필드명이 아니라 fieldId로 키잉된다(Airtable 문서 확인).
    //    이름 → 알려진 fieldId → 첫 배열 순으로 견고하게 파싱(업로드 대상 필드는 하나뿐).
    const fields = (data?.fields ?? {}) as Record<string, unknown>;
    const attachments =
        (fields['프로필 이미지'] as Array<{ url?: string }> | undefined) ??
        (fields['fldpuIQagshFh2v2s'] as Array<{ url?: string }> | undefined) ??
        (Object.values(fields).find(Array.isArray) as Array<{ url?: string }> | undefined) ??
        [];
    return attachments.length > 0 ? attachments[attachments.length - 1]?.url || '' : '';
}

// ──────────────────────────────────────────────
// 콘텐츠 업로드 함수
// ──────────────────────────────────────────────

// CHANGED: 캠핑장목록 검색 — 콘텐츠 제출 시 숙소 선택 드롭다운용
export async function searchAccommodations(query?: string): Promise<{ id: string; name: string }[]> {
    try {
        const options: AirtableSelectOptionsWithCellFormat = {
            fields: ['캠핑장명'],
            maxRecords: 50
        };

        if (query && query.trim()) {
            options.filterByFormula = `SEARCH(LOWER("${escapeAirtableValue(query.trim())}"), LOWER({캠핑장명}))`;
        }

        const records = await accommodationTable()
            .select(options as Record<string, unknown>)
            .all();

        const results = records
            .map((record) => ({
                id: record.id,
                name: (record.get('캠핑장명') as string) || ''
            }))
            .filter((item) => item.name.length > 0);

        // CHANGED: 이름 기준 중복 제거 (같은 캠핑장명이 여러 레코드로 존재할 수 있음)
        const seen = new Set<string>();
        const deduplicated = results.filter((item) => {
            if (seen.has(item.name)) return false;
            seen.add(item.name);
            return true;
        });

        return deduplicated.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    } catch (error) {
        console.error('Search accommodations error:', error);
        return [];
    }
}

// CHANGED: 프리미엄 캠페인 검색 — 크리에이터의 신청 내역 기반으로 본인이 신청한 캠페인만 반환
// CHANGED: creatorRecordId 인자 제거 — 2단계 FIND가 primary field(채널명)로 매칭되므로 불필요 (BUG-A)
export async function searchCreatorPremiumCampaigns(
    channelName: string,
    query?: string
): Promise<{ id: string; name: string }[]> {
    try {
        // CHANGED: channelName 가드 — JWT payload 누락/구버전 토큰 시 빈 문자열로 매칭되어
        //         타인 신청건이 노출되는 보안 사고 방지
        if (!channelName || !channelName.trim()) return [];
        const trimmedName = channelName.trim();

        // 1단계: 크리에이터의 프리미엄 신청 내역에서 캠페인 ID + 입실일 추출
        // CHANGED: TRIM으로 양쪽 공백 흡수 (E5) + 예약 취소건 제외 (E1)
        //   — 옛 JWT에 trim 안 된 channelName이 박혀있어도 매칭 보장
        //   — 사용자가 취소한 신청건은 콘텐츠 제출 후보에서 제외
        const formula = `AND(
            TRIM({크리에이터 채널명}) = "${escapeAirtableValue(trimmedName)}",
            {예약 취소/변경} != '취소'
        )`;
        const applicationRecords = await applicationTable()
            .select({
                filterByFormula: formula,
                fields: ['숙소 이름 (유료 오퍼)', '크리에이터 채널명', '입실일']
            } as Record<string, unknown>)
            .all();

        // linked record에서 캠페인 ID + 입실일 매핑
        const campaignMap = new Map<string, string>(); // campaignId → 입실일
        for (const record of applicationRecords) {
            const linkedCampaigns = record.get('숙소 이름 (유료 오퍼)') as string[] | undefined;
            const checkInDate = (record.get('입실일') as string) || '';
            if (Array.isArray(linkedCampaigns)) {
                linkedCampaigns.forEach((id) => {
                    // 입실일이 있는 신청건을 우선 보존
                    if (!campaignMap.has(id) || checkInDate) {
                        campaignMap.set(id, checkInDate);
                    }
                });
            }
        }

        if (campaignMap.size === 0) return [];

        // 2단계: 콘텐츠 업로드 테이블에서 이미 제출된 캠페인 ID 추출
        const submittedCampaignIds = new Set<string>();
        try {
            // CHANGED: BUG-A 픽스 — ARRAYJOIN({link 필드})는 record ID가 아니라
            //   linked record의 primary field 값으로 변환됨 (Airtable formula 사양).
            //   크리에이터 명단의 primary field가 `크리에이터 채널명`이므로,
            //   creatorRecordId(rec...) 대신 채널명으로 FIND해야 매칭됨.
            //   기존 코드는 항상 0건을 반환해 중복 제출 제외 로직이 무력화 상태였음.
            const creatorFormula = `FIND("${escapeAirtableValue(trimmedName)}", ARRAYJOIN({크리에이터 명단}))`;
            const contentRecords = await contentUploadTable()
                .select({
                    filterByFormula: creatorFormula
                } as Record<string, unknown>)
                .all();

            for (const record of contentRecords) {
                const sponsorshipType = record.get('협찬의 종류를 골라주세요') as string;
                if (sponsorshipType !== '프리미엄 협찬') continue;

                const premiumCampaignLinks = record.get('프리미엄 협찬 캠핑장 이름') as string[] | undefined;
                if (Array.isArray(premiumCampaignLinks)) {
                    premiumCampaignLinks.forEach((id) => submittedCampaignIds.add(id));
                }
            }
        } catch {
            // 콘텐츠 업로드 조회 실패 시 필터링 없이 진행
        }

        // 이미 제출된 캠페인 제외
        for (const campaignId of submittedCampaignIds) {
            campaignMap.delete(campaignId);
        }

        if (campaignMap.size === 0) return [];

        // 3단계: 해당 캠페인들의 숙소 이름 조회 + 입실일로 같은 캠핑장 구분
        const campaignResults: { id: string; name: string }[] = [];
        for (const [campaignId, checkInDate] of campaignMap) {
            try {
                const record = await campaignTable().find(campaignId);
                const accommodationName = (record.get('숙소 이름을 적어주세요.') as string) || '';
                if (accommodationName) {
                    // CHANGED: 입실일로 같은 캠핑장의 다른 신청건 구분 (크리에이터가 아는 정보)
                    const displayName = checkInDate
                        ? `${accommodationName} (입실: ${checkInDate})`
                        : accommodationName;
                    campaignResults.push({ id: campaignId, name: displayName });
                }
            } catch {
                // 삭제된 캠페인 무시
            }
        }

        // 3단계: 검색어 필터링
        let filtered = campaignResults;
        if (query && query.trim()) {
            const lowerQuery = query.trim().toLowerCase();
            // CHANGED: deduplicated → campaignResults (올바른 변수 참조)
            filtered = campaignResults.filter((item) =>
                item.name.toLowerCase().includes(lowerQuery)
            );
        }

        return filtered.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    } catch (error) {
        console.error('Search creator premium campaigns error:', error);
        return [];
    }
}

// CHANGED: 안심취소 리워드 — 인플루언서 컨텐츠 업로드 테이블 필드명 (2026-10 생성 완료). 「안심취소 2차 활용 동의」 필드는 가이드에서 빠져 포털이 쓰지 않음
const SAFE_CANCEL_FIELDS = {
    participating: '안심취소 리워드 참여',           // 체크
    participationType: '안심취소 참여 유형',         // 단일 선택 (자기 신고값)
    checklistConfirmed: '안심취소 체크리스트 확인',  // 체크
    reviewStatus: '안심취소 검수 상태',              // 단일 선택: 제출됨 / 수정 요청 / 승인 / 지급 완료
    confirmedGrade: '안심취소 확정 등급',            // 단일 선택 — 운영 입력
    revisionReason: '안심취소 수정 요청 사유',       // 긴 텍스트 — 운영 입력
} as const;

// CHANGED: 콘텐츠 제출 — 인플루언서 컨텐츠 업로드 테이블에 레코드 생성
export async function submitContentUpload(payload: ContentSubmitPayload): Promise<{ recordId: string }> {
    try {
        const fields: Record<string, unknown> = {
            '크리에이터 명단': [payload.creatorListRecordId],
            '협찬의 종류를 골라주세요': payload.sponsorshipType,
            '업로드 날짜': payload.uploadDate,
            '콘텐츠 링크': payload.contentLink,
            // CHANGED: 채널명 프라이머리 필드 + 제출 경로 매핑 추가
            '채널명': payload.channelName ?? '',
            '제출 경로': payload.submissionSource ?? '',
        };

        // CHANGED: 콘텐츠2/3/4 다중 채널 링크 — 일반/프리미엄 공통, 값 있을 때만 기록
        const extra = payload.additionalContentLinks ?? [];
        if (extra[0]) fields['콘텐츠2'] = extra[0];
        if (extra[1]) fields['콘텐츠3'] = extra[1];
        if (extra[2]) fields['콘텐츠4'] = extra[2];

        // 숙소 협찬 (캠핑장 예약)
        if (payload.accommodationRecordId) {
            fields['캠핑장 이름 OR 캠핑 용품 이름'] = [payload.accommodationRecordId];
        }
        if (payload.camfitLoungeUrl) {
            fields['캠핏 라운지 콘텐츠 업로드'] = payload.camfitLoungeUrl;
        }
        if (payload.officialCollabRequest) {
            fields['캠핏 오피셜 계정 공동작업 요청'] = true;
        }

        // 프리미엄 협찬
        if (payload.premiumCampaignRecordId) {
            fields['프리미엄 협찬 캠핑장 이름'] = [payload.premiumCampaignRecordId];
        }
        if (payload.premiumRegistrationRecordId) {
            fields['프리미엄 협찬을 신청했나요?'] = [payload.premiumRegistrationRecordId];
        }

        // CHANGED (2026-12-16): 스테이 협찬 — 신청 링크가 「스테이 신청」 콘텐츠 제출 수 → 업체 이행 수로 집계된다
        if (payload.stayApplicationRecordId) {
            fields['스테이 신청'] = [payload.stayApplicationRecordId];
        }

        // CHANGED: 안심취소 리워드(트랙 A 파일럿) — 참여 유형 값은 Airtable 단일 선택 선택지와 글자까지 같아야 함 (없으면 전달 실패)
        // 확정 등급 · 수정 요청 사유는 운영이 검수 때 Airtable에서 직접 입력 (포털은 쓰지 않음)
        if (payload.safeCancelReward) {
            fields[SAFE_CANCEL_FIELDS.participating] = true;
            fields[SAFE_CANCEL_FIELDS.participationType] = payload.safeCancelReward.participationType;
            fields[SAFE_CANCEL_FIELDS.checklistConfirmed] = true; // API에서 전 항목 체크를 검증한 뒤에만 도달
            fields[SAFE_CANCEL_FIELDS.reviewStatus] = '제출됨';
        }

        const record = await contentUploadTable().create(fields as unknown as Partial<FieldSet>);
        return { recordId: record.id };
    } catch (error) {
        console.error('Submit content upload error:', error);
        throw error;
    }
}

// 내 콘텐츠 조회 — {크리에이터 명단} 링크 기반 매칭만 사용. {채널명} 텍스트 필드는 오타가 많아 신뢰 불가 (사용 금지).
// 링크가 비어있는 레거시 레코드는 실제 비활동 크리에이터이므로 복구 불필요.
export async function getCreatorContentUploads(channelName: string): Promise<ContentUpload[]> {
    try {
        const formula = `AND(FIND("${escapeAirtableValue(channelName)}", ARRAYJOIN({크리에이터 채널명 (from 크리에이터 명단)})), OR({협찬의 종류를 골라주세요} = '프리미엄 협찬', {협찬의 종류를 골라주세요} = '캠핑장 예약'))`;

        const records = await contentUploadTable()
            .select({
                filterByFormula: formula
            } as Record<string, unknown>)
            .all();

        const uploads: ContentUpload[] = records.map((record) => {
            // lookup 필드에서 캠핑장명 추출
            const accommodationNames = record.get('캠핑장명 (from 캠핑장 이름 OR 캠핑 용품 이름)') as string[] | undefined;
            const accommodationName = Array.isArray(accommodationNames) && accommodationNames.length > 0
                ? accommodationNames[0]
                : undefined;

            // lookup 필드에서 프리미엄 캠페인명 추출
            const premiumNames = record.get('숙소 이름을 적어주세요. (from 캠지기 모집 폼)') as string[] | undefined;
            const premiumCampaignName = Array.isArray(premiumNames) && premiumNames.length > 0
                ? premiumNames[0]
                : undefined;

            // lookup 필드에서 크리에이터 채널명 추출
            const channelNames = record.get('크리에이터 채널명 (from 크리에이터 명단)') as string[] | undefined;
            const channelName = Array.isArray(channelNames) && channelNames.length > 0
                ? channelNames[0]
                : '';

            // CHANGED: 콘텐츠2/3/4 다중 채널 링크 — non-empty만 추출
            const additionalContentLinks = (['콘텐츠2', '콘텐츠3', '콘텐츠4'] as const)
                .map((f) => record.get(f) as string | undefined)
                .filter((v): v is string => !!v);

            return {
                id: record.id,
                channelName,
                sponsorshipType: (record.get('협찬의 종류를 골라주세요') as string) || '',
                uploadDate: (record.get('업로드 날짜') as string) || '',
                contentLink: (record.get('콘텐츠 링크') as string) || '',
                additionalContentLinks,
                accommodationName,
                camfitLoungeUrl: (record.get('캠핏 라운지 콘텐츠 업로드') as string) || undefined,
                officialCollabRequest: (record.get('캠핏 오피셜 계정 공동작업 요청') as boolean) || false,
                premiumCampaignName,
                createdAt: (record.get('Created') as string) || ''
            };
        });

        // 업로드 날짜 내림차순 정렬 (cellFormat: 'string' 미사용이므로 직접 비교)
        uploads.sort((a, b) => {
            if (!a.uploadDate) return 1;
            if (!b.uploadDate) return -1;
            return b.uploadDate.localeCompare(a.uploadDate);
        });

        // CHANGED: 포스트 필터 완화 — 콘텐츠 링크만 있으면 통과. 숙소명 미지정은 카드 측에서 '이름 없음'으로 폴백 렌더링.
        const validUploads = uploads.filter(u => u.contentLink);
        return validUploads;
    } catch (error) {
        // CHANGED: 에러 삼키지 않고 throw — 환경변수 누락 등 systemic 실패가 "콘텐츠 0건"으로 위장되는 것을 방지 (API route에서 500 반환).
        // 조회 함수 = 빈 배열 반환 컨벤션의 예외: 본 함수는 사용자에게 "내 콘텐츠"를 보여주는 핵심 경로라 정적/동적 구분이 중요.
        console.error('Get creator content uploads error:', error);
        throw error;
    }
}

/**
 * 내 지명 제안 목록 (제안 수신함 1b — Phase B1, 읽기 전용).
 * JWT creatorId로만 조회한다(IDOR 방어). 실패 시 빈 배열.
 *
 * ⚠️ **소유권을 `filterByFormula`로 거르지 않는다 — 실측(2026-08-26) 결과 못 거른다.**
 *    `크리에이터`는 Link 필드인데, Airtable 수식에서 Link 필드는 **레코드 ID가 아니라 표시값**으로
 *    평가된다. 실제 베이스에 대고 확인했다:
 *
 *      {크리에이터} = 'recXXX'                  → 0건
 *      FIND('recXXX', ARRAYJOIN({크리에이터}))  → 0건
 *      FIND('<채널명>', ARRAYJOIN({크리에이터})) → 1건   ← 표시값으로만 걸린다
 *
 *    계획서 초안이 첫 번째 형태였다. 그대로 짰으면 **수신함이 항상 비어 보였을 것**이고,
 *    에러도 안 나므로 "제안이 아직 없나 보다"로 넘어갔을 것이다.
 *
 *    그렇다고 채널명으로 거를 수도 없다 — `FIND`는 부분일치라 다른 사람 제안이 섞이고,
 *    같은 사람이 계정을 둘 가진 사례(아이콘 복제 계정)와 채널명 공백 변형 이슈가 이미 있다.
 *    소유권 판정을 문자열 비교에 맡기면 그게 곧 IDOR이다.
 *
 * → **수식은 상태만 거르고, 소유권은 `fields`가 돌려주는 레코드 ID 배열로 판정한다.**
 *    현재 볼륨(오픈 전, 확인중 0건)에선 문제없다. 제안이 많아지면 캠지기측에
 *    `크리에이터 레코드 ID`(크리에이터 명단의 `RECORD_ID()` formula를 lookup) 필드를 요청해
 *    수식 단계에서 거르도록 바꾼다.
 */
export async function getCreatorOffers(creatorId: string): Promise<Offer[]> {
    if (!creatorId) return [];

    try {
        // CHANGED: 1b Phase C — `확정`도 함께 읽는다. 수락한 제안의 쿠폰 코드를 보여줘야 하고
        //          (Q2 — 노출은 수락 후), 크리에이터가 "내가 뭘 수락했더라"를 확인할 곳이 여기뿐이다.
        //          `거절`은 넣지 않는다 — 할 일이 없는 카드가 목록을 채운다.
        const records = await offerTable()
            .select({
                filterByFormula: `OR({상태} = '${OFFER_STATUS_PENDING}', {상태} = '${OFFER_STATUS_ACCEPTED}')`,
            })
            .all();

        const now = Date.now();

        const mine = records.filter((record) => {
            const links = record.get('크리에이터') as string[] | undefined;
            return Array.isArray(links) && links.includes(creatorId);
        });

        const offers: Offer[] = mine.map((record) => {
            const status = (record.get('상태') as string) || '';
            const sentAt = (record.get('크리에이터 발송 일시') as string) || '';
            const respondedAt = (record.get('응답 일시') as string) || '';
            const deadline = deadlineMs(sentAt);

            return {
                id: record.id,
                status,
                // 크리에이터가 받는 금액. `노출 금액(캠핑장)`은 읽지도 담지도 않는다
                amount: (record.get('제안 금액(크리에이터)') as number) || 0,
                sentAt,
                respondedAt,
                rejectReason: (record.get('거절 사유') as string) || '',
                rejectDetail: (record.get('거절 상세 사유') as string) || '',
                accommodationName: (record.get('캠핑장 이름') as string) || '',
                accommodationUrl: (record.get('캠핑장 링크') as string) || '',
                region: (record.get('캠핑장 지역') as string) || '',
                proposalText: (record.get('제안서 전문') as string) || '',
                message: (record.get('메시지') as string) || '',
                siteTypes: (record.get('협찬 사이트 종류') as string[]) || [],
                visitDays: (record.get('방문 가능 기간(일수)') as number) || 0,
                visitStartDate: (record.get('크리에이터 방문 가능 시작일') as string) || '',
                visitEndDate: (record.get('크리에이터 방문 가능 종료일') as string) || '',
                couponDiscount: (record.get('할인 금액') as number) || 0,
                couponPerPerson: (record.get('인당 장수') as number) || 0,
                couponApplyDays: (record.get('적용 요일') as string) || '',
                minNights: (record.get('사용가능 최소 예약 박수') as number) || 0,
                maxNights: (record.get('사용가능 최대 예약 박수') as number) || 0,
                // ⚠️ 수락(확정) 후에만 싣는다. 확인 창 단계에서 담으면 거절한 사람도 코드를 갖게 되고,
                //    그 코드는 다음 제안에 재배포되므로 오염된다. 화면에서 가리는 것으로는 부족하다 —
                //    API 응답에 있으면 개발자도구로 보인다(파트너 `followerCouponCode` 사고와 같은 경로).
                creatorCouponCode: status === OFFER_STATUS_ACCEPTED
                    ? (record.get('크리에이터 쿠폰 코드') as string) || ''
                    : '',
                // Infinity(마감 없음)는 JSON에서 null이 된다 — 여기서 미리 null로 통일한다
                deadline: Number.isFinite(deadline) ? deadline : null,
                canRespond: canRespond(status, sentAt, respondedAt, now),
            };
        });

        // 마감 임박 순. 마감 없는 건(운영자가 상태만 수기로 옮긴 경우)은 뒤로 보낸다.
        // cellFormat:'string'을 쓰지 않으므로 Airtable sort를 써도 되지만,
        // 정렬 기준이 계산값(마감)이라 JS에서 정렬한다.
        return offers.sort((a, b) => (a.deadline ?? Infinity) - (b.deadline ?? Infinity));
    } catch (error) {
        console.error('Get creator offers error:', error);
        return [];
    }
}

/** respondToOffer 결과 — ok=false면 API가 코드별 상태코드로 매핑한다 */
export type RespondOfferResult =
    | { ok: true; status: string }
    | {
        ok: false;
        code: 'NOT_FOUND' | 'FORBIDDEN' | 'INVALID_ACTION' | 'INVALID_REASON'
            | 'NOT_PENDING' | 'ALREADY_RESPONDED' | 'EXPIRED' | 'CONFLICT' | 'WRITE_FAILED';
    };

/**
 * 제안 수락/거절 (제안 수신함 1b — Phase B2).
 *
 * **쓰기는 화이트리스트 4필드만** — `상태`·`응답 일시`·`거절 사유`·`거절 상세 사유`.
 * 캠지기 계약 v2 §9 개정으로 사장님 승인을 받은 범위이고, 늘리려면 다시 승인을 받아야 한다.
 * 금액 4종·`제안서 전문`·`조건 스냅샷`은 분쟁 시 증거라, 쓰기 주체가 두 곳으로 갈리면
 * "누가 바꿨나"를 못 가린다. 아래 런타임 가드가 코드가 조용히 늘어나는 것을 막는다
 * (정적 검사는 tools/jimyeong/verify-contract.ts가 한다).
 *
 * **동시성**: Airtable에는 트랜잭션이 없고, 여기선 버전 낙관적 잠금을 쓸 수 없다 —
 * 운영자가 Airtable UI로 상태를 직접 고치는 게 정상 경로인데 UI는 `버전`을 올리지 않는다.
 * 그래서 `applyCampaign`과 같은 2단계로 간다: **사전 체크(`응답 일시` 비어 있음) + 사후 검증.**
 * 사후 검증에서 상태가 우리가 쓴 값이 아니면 다른 주체가 끼어든 것이므로 `CONFLICT`로 알린다.
 * 롤백은 하지 않는다 — 되돌리면 그 사람의 응답을 우리가 지우는 셈이 된다.
 */
export async function respondToOffer(params: {
    creatorId: string;
    offerId: string;
    action: OfferResponseAction | string;
    rejectReason?: string;
    rejectDetail?: string;
}): Promise<RespondOfferResult> {
    const { creatorId, offerId, action, rejectReason, rejectDetail } = params;
    if (!creatorId || !offerId) return { ok: false, code: 'NOT_FOUND' };

    try {
        let record;
        try {
            record = await offerTable().find(offerId);
        } catch {
            return { ok: false, code: 'NOT_FOUND' };
        }

        // IDOR 방어 — JWT creatorId와 레코드의 링크 배열(레코드 ID)로만 판정한다.
        // 채널명 같은 표시값 비교는 부분일치·동일인 복수 계정 때문에 그 자체가 IDOR이다.
        const links = record.get('크리에이터') as string[] | undefined;
        if (!Array.isArray(links) || !links.includes(creatorId)) {
            return { ok: false, code: 'FORBIDDEN' };
        }

        const status = (record.get('상태') as string) || '';
        const sentAt = (record.get('크리에이터 발송 일시') as string) || '';
        const respondedAt = (record.get('응답 일시') as string) || '';

        // UI가 막아도 서버가 다시 막는다. 화면은 낡은 데이터를 들고 있을 수 있다.
        const check = validateOfferResponse({ action, rejectReason, status, sentAt, respondedAt, now: Date.now() });
        if (!check.ok) return { ok: false, code: check.code };

        const nextStatus = action === 'accept' ? OFFER_STATUS_ACCEPTED : OFFER_STATUS_REJECTED;
        const fields: Record<string, unknown> = {
            '상태': nextStatus,
            '응답 일시': new Date().toISOString(),
        };
        if (action === 'reject') {
            fields['거절 사유'] = rejectReason;
            fields['거절 상세 사유'] = (rejectDetail || '').trim();
        }

        // 런타임 화이트리스트 가드 — 위 객체에 금지 필드가 섞이면 쓰지 않고 실패시킨다.
        const outside = Object.keys(fields).filter((f) => !OFFER_WRITABLE_FIELDS.includes(f));
        if (outside.length > 0) {
            console.error('Respond offer blocked — 화이트리스트 밖 필드 쓰기 시도:', outside);
            return { ok: false, code: 'WRITE_FAILED' };
        }

        await offerTable().update(offerId, fields as unknown as Partial<FieldSet>);

        // 사후 검증 — 다른 주체(운영자 수기 조작 / 동시 요청)가 끼어들었는지 확인한다.
        const after = await offerTable().find(offerId);
        if (((after.get('상태') as string) || '') !== nextStatus) {
            console.error('Respond offer conflict — 사후 검증 실패:', offerId, after.get('상태'));
            return { ok: false, code: 'CONFLICT' };
        }

        return { ok: true, status: nextStatus };
    } catch (error) {
        console.error('Respond offer error:', error);
        return { ok: false, code: 'WRITE_FAILED' };
    }
}

// ============ 내부 관리자 어드민 (조회 전용) ============

/** KST 자정 기준 epoch — 기한 판정은 전부 이 기준 (세션/서버 타임존과 무관) */
function kstDayEpoch(ymd: string): number {
    return new Date(`${String(ymd).slice(0, 10)}T00:00:00+09:00`).getTime();
}

const KST_DAY_MS = 86400000;

function campaignAirtableUrl(recordId: string): string {
    return `https://airtable.com/${process.env.AIRTABLE_BASE_ID}/${process.env.AIRTABLE_CAMPAIGN_TABLE_ID}/${recordId}`;
}

/**
 * 관리자 어드민 개요 — 캠페인 헬스 / 미업로드 독촉 / 쿠폰 정합성을 한 번에.
 * tools/campaign-revival/check.cjs + tools/content-followup/overdue.cjs + tools/coupon-pool/audit.cjs
 * 의 판정 로직을 서버로 이식한 조회 전용 함수. 아무것도 쓰지 않는다.
 *
 * 조인은 반드시 레코드 ID 기준(§4 핵심 규칙 5 — 채널명 문자열 조인은 표기 흔들림으로 오탐).
 * 퇴실일은 1박 가정(입실일 + 1일) — 신청 테이블에 퇴실일/박수 필드가 없다.
 */
export async function getAdminOverview(leadDays = 30, graceDays = 14): Promise<AdminOverview> {
    const [campaignRecords, applicationRecords, premiumRecords, offerRecords, creatorRecords, uploadRecords] = await Promise.all([
        // CHANGED(2026-10): 의도적으로 '포털 노출'이 아니라 입금 기준 — 어드민은 노출이 꺼진 유료 캠페인
        //   (미운영·모집 시작 전·쿠폰 발행 실패)까지 보고 환불·쿠폰·기한을 챙겨야 한다.
        campaignTable().select({
            filterByFormula: '{입금내역 확인}',
            fields: [
                '숙소 이름을 적어주세요.', '콘텐츠 제작 기한 (날짜)',
                '⭐️ 신청 가능 인원', '✔️ 신청 가능 인원', '🔥 신청 가능 인원',
                '⭐️ 모집 희망 인원', '✔️ 모집 인원', '🔥 모집 인원',
                // CHANGED: 부분 환불 자리 — 모집 규모 표시에서 뺀다
                '⭐️ 환불 인원', '✔️ 환불 인원', '🔥 환불 인원',
                '기본 제작 개월수', '추가 기간 연장', '쿠폰이벤트희망',
                '크리에이터 방문 가능 종료일', '환불 요청일', '환불 요청 금액',
                '팔로워 쿠폰 코드', '쿠폰코드',
                // 재발급 준비물 (쿠폰이벤트) + 환불 상한 계산 (SOP-인원리밸런싱 §4)
                '🎟️ 캠핏 캠핑장 ID', '할인 금액', '쿠폰 적용 요일', '인당 팔로워 쿠폰',
                '사용가능 최소 예약 박수', '사용가능 최대 예약 박수', '쿠폰 유효 시작일', '쿠폰 유효 종료일',
                '아이콘 크리에이터 협찬 제안 금액', '파트너 크리에이터 협찬 제안 금액', '라이징 협찬 제안 금액',
                '프렌들리',
            ],
        }).all(),
        applicationTable().select({
            fields: ['크리에이터 채널명', '크리에이터 채널명(프리미엄 협찬 신청)', '숙소 이름 (유료 오퍼)', '입실일', '예약 취소/변경'],
        }).all(),
        userTable().select({
            fields: ['크리에이터 채널명 (크리에이터 명단)', '연락처'],
        }).all(),
        offerTable().select({
            fields: ['캠핑장 이름', '상태', '크리에이터', '크리에이터 발송 일시', '응답 일시', '거절 사유'],
        }).all().catch((error) => {
            // 지명 제안 테이블 env 미등록 등으로 실패해도 나머지 보드는 살린다
            console.error('Admin overview: offers fetch failed', error);
            return [];
        }),
        creatorTable().select({ fields: ['크리에이터 채널명'] }).all().catch((error) => {
            console.error('Admin overview: creators fetch failed', error);
            return [];
        }),
        // 업로드 테이블은 미업로드 조인 + 정산 집계 겸용이라 전 필드 조회
        // (정산은 lookup 필드가 많아 fields 제한 불가 — tools/settlement/verify-month.cjs와 동일 필드 사용)
        contentUploadTable().select().all().catch((error) => {
            console.error('Admin overview: uploads fetch failed', error);
            return [];
        }),
    ]);

    const today = kstDayEpoch(new Date(Date.now() + 9 * 3600000).toISOString());

    // 프리미엄 유저 ID → 크리에이터 명단 ID / 연락처
    const premiumMap = new Map<string, { creatorId: string | null; phone: string }>();
    for (const p of premiumRecords) {
        const link = p.get('크리에이터 채널명 (크리에이터 명단)');
        premiumMap.set(p.id, {
            creatorId: Array.isArray(link) ? (link[0] as string) ?? null : null,
            phone: (p.get('연락처') as string) || '',
        });
    }

    // 업로드 인덱스: `크리에이터명단ID::캠페인ID`
    const uploaded = new Set<string>();
    for (const u of uploadRecords) {
        const creatorLink = u.get('크리에이터 명단');
        const creatorId = Array.isArray(creatorLink) ? (creatorLink[0] as string) : undefined;
        if (!creatorId) continue;
        const campLinks = u.get('프리미엄 협찬 캠핑장 이름');
        for (const campId of (Array.isArray(campLinks) ? campLinks : [])) {
            uploaded.add(`${creatorId}::${campId}`);
        }
    }

    // 캠페인 ID → 유효 신청 수 (취소 제외)
    const appCount = new Map<string, number>();
    for (const a of applicationRecords) {
        if (a.get('예약 취소/변경') === '취소') continue;
        const campLinks = a.get('숙소 이름 (유료 오퍼)');
        for (const campId of (Array.isArray(campLinks) ? campLinks : [])) {
            appCount.set(campId as string, (appCount.get(campId as string) || 0) + 1);
        }
    }

    // ---- 1. 캠페인 헬스 + 환불 검토 ----
    const campaigns: AdminCampaignHealth[] = [];
    const couponIssues: AdminCouponIssue[] = [];
    const refundReviews: AdminRefundReview[] = [];
    let closed = 0;

    for (const c of campaignRecords) {
        const unfilled = {
            icon: (c.get('⭐️ 신청 가능 인원') as number) || 0,
            partner: (c.get('✔️ 신청 가능 인원') as number) || 0,
            rising: (c.get('🔥 신청 가능 인원') as number) || 0,
        };
        const available = unfilled.icon + unfilled.partner + unfilled.rising;
        const name = (c.get('숙소 이름을 적어주세요.') as string) || c.id;

        // 쿠폰 정합성은 노출 중 전체를 본다 (마감 여부 무관 — 취소/반납 누락 탐지)
        if (c.get('쿠폰이벤트희망')) {
            const poolCount = String((c.get('팔로워 쿠폰 코드') as string) || '')
                .split('\n').filter(Boolean).length;
            const problems: string[] = [];
            if (poolCount < available) problems.push(`풀(${poolCount}) < 잔여(${available}) — 신청 시 COUPON_POOL_EMPTY`);
            if (!c.get('쿠폰코드')) problems.push('대표 쿠폰코드 없음 — 신청이 COUPON_NOT_FOUND로 막힘');
            if (problems.length > 0 && available > 0) {
                couponIssues.push({
                    campaignId: c.id,
                    name,
                    poolCount,
                    totalAvailable: available,
                    issue: problems.join(' · '),
                    airtableUrl: campaignAirtableUrl(c.id),
                });
            }
        }

        if (available < 1) { closed++; continue; }

        const deadlineRaw = c.get('콘텐츠 제작 기한 (날짜)');
        if (!deadlineRaw) continue; // 수식 필드라 비는 경우는 미입금/미운영뿐 — 여기 올 일 없음
        const deadline = String(deadlineRaw).slice(0, 10);
        const daysLeft = Math.floor((kstDayEpoch(deadline) - today) / KST_DAY_MS);
        const extensionMonths = (c.get('추가 기간 연장') as number) || 0;
        const campaignApplications = appCount.get(c.id) || 0;

        // 환불/리밸런싱 검토 (SOP-인원리밸런싱 §4) — gross 단가 필드는 수동이라 상한액으로만 표시
        const friendly = !!c.get('프렌들리');
        const grossSum =
            unfilled.icon * (((c.get('아이콘 크리에이터 협찬 제안 금액') as number) || 0)) +
            unfilled.partner * (((c.get('파트너 크리에이터 협찬 제안 금액') as number) || 0)) +
            unfilled.rising * (((c.get('라이징 협찬 제안 금액') as number) || 0));
        refundReviews.push({
            campaignId: c.id,
            name,
            friendly,
            unfilled,
            grossSum,
            refundCeiling: Math.round(grossSum * (friendly ? 1.0 : 1.1)),
            applications: campaignApplications,
            extensionMonths,
            daysLeft,
            // SOP §4 "연장이 답이 아닌 경우" — 신청이 아예 없는 캠페인이 핵심 신호.
            // 연장 횟수만으로 걸면 정당한 소생 이력까지 전부 걸려 소음이 된다.
            candidate: campaignApplications === 0 && (extensionMonths >= 1 || daysLeft < leadDays),
            airtableUrl: campaignAirtableUrl(c.id),
        });

        campaigns.push({
            id: c.id,
            name,
            deadline,
            daysLeft,
            status: daysLeft < 0 ? 'dead' : daysLeft <= leadDays ? 'dying' : 'healthy',
            totalAvailable: available,
            // CHANGED: 환불 인원 차감 — 환불한 자리를 "채워진 자리"로 세지 않게
            totalRecruit:
                ((c.get('⭐️ 모집 희망 인원') as number) || 0) +
                ((c.get('✔️ 모집 인원') as number) || 0) +
                ((c.get('🔥 모집 인원') as number) || 0) -
                ((c.get('⭐️ 환불 인원') as number) || 0) -
                ((c.get('✔️ 환불 인원') as number) || 0) -
                ((c.get('🔥 환불 인원') as number) || 0),
            applications: campaignApplications,
            baseMonths: (c.get('기본 제작 개월수') as number) || 0,
            extensionMonths,
            couponEvent: !!c.get('쿠폰이벤트희망'),
            visitEndDate: c.get('크리에이터 방문 가능 종료일')
                ? String(c.get('크리에이터 방문 가능 종료일')).slice(0, 10)
                : '',
            refundRequested: !!(c.get('환불 요청일') || c.get('환불 요청 금액')),
            airtableUrl: campaignAirtableUrl(c.id),
            couponPrep: c.get('쿠폰이벤트희망') ? {
                campfitCampId: (c.get('🎟️ 캠핏 캠핑장 ID') as string) || '',
                discount: (c.get('할인 금액') as number) || 0,
                couponApplyDays: (c.get('쿠폰 적용 요일') as string) || '',
                couponPerCreator: (c.get('인당 팔로워 쿠폰') as number) || 0,
                minNights: (c.get('사용가능 최소 예약 박수') as number) || 1,
                maxNights: (c.get('사용가능 최대 예약 박수') as number) || 3,
                couponStart: c.get('쿠폰 유효 시작일') ? String(c.get('쿠폰 유효 시작일')).slice(0, 10) : '',
                couponEnd: c.get('쿠폰 유효 종료일') ? String(c.get('쿠폰 유효 종료일')).slice(0, 10) : '',
            } : undefined,
        });
    }
    // 환불 검토: 후보 우선, 그다음 환불 상한 큰 순
    refundReviews.sort((a, b) => (Number(b.candidate) - Number(a.candidate)) || (b.refundCeiling - a.refundCeiling));
    campaigns.sort((a, b) => a.daysLeft - b.daysLeft);

    // ---- 2. 미업로드 독촉 (퇴실 = 입실 + 1박 가정) ----
    const overdue: AdminOverdueUpload[] = [];
    const campaignById = new Map(campaignRecords.map((c) => [c.id, c]));
    for (const a of applicationRecords) {
        if (a.get('예약 취소/변경') === '취소') continue;
        const campLinks = a.get('숙소 이름 (유료 오퍼)');
        const campId = Array.isArray(campLinks) ? (campLinks[0] as string) : undefined;
        if (!campId) continue;
        const checkin = a.get('입실일');
        if (!checkin) continue;

        const dueAt = kstDayEpoch(String(checkin)) + KST_DAY_MS + graceDays * KST_DAY_MS;
        if (dueAt > today) continue;

        const premiumLink = a.get('크리에이터 채널명(프리미엄 협찬 신청)');
        const premium = Array.isArray(premiumLink) ? premiumMap.get(premiumLink[0] as string) : undefined;
        const creatorId = premium?.creatorId;
        if (creatorId && uploaded.has(`${creatorId}::${campId}`)) continue;

        const camp = campaignById.get(campId);
        const deadlineRaw = camp?.get('콘텐츠 제작 기한 (날짜)');
        const deadline = deadlineRaw ? String(deadlineRaw).slice(0, 10) : '';
        const daysOver = Math.floor((today - dueAt) / KST_DAY_MS);
        // 90일 초과 과거 건은 화면에서 제외 (overdue.cjs와 동일 컷)
        if (daysOver > 90) continue;

        overdue.push({
            channel: (a.get('크리에이터 채널명') as string) || '(이름 없음)',
            camp: camp ? ((camp.get('숙소 이름을 적어주세요.') as string) || campId) : campId,
            checkin: String(checkin).slice(0, 10),
            daysOver,
            deadline,
            deadlinePassed: deadline ? kstDayEpoch(deadline) < today : false,
            phone: premium?.phone || '',
            noCreatorLink: !creatorId,
        });
    }
    overdue.sort((a, b) => b.daysOver - a.daysOver);

    const dead = campaigns.filter((c) => c.status === 'dead').length;
    const dying = campaigns.filter((c) => c.status === 'dying').length;

    // ---- 3. 최근 신청 유입 (통합 현황) ----
    // 레코드 생성 시각은 SDK가 필드로 노출하지 않아 _rawJson.createdTime을 읽는다.
    // (Airtable REST는 모든 레코드에 createdTime을 항상 내려준다 — 필드 아님)
    const recentApplications: AdminRecentApplication[] = [];
    let last7 = 0;
    let last30 = 0;
    const now = Date.now();
    for (const a of applicationRecords) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SDK 미노출 createdTime 접근 (위 주석)
        const createdTime = (a as any)._rawJson?.createdTime as string | undefined;
        if (!createdTime) continue;
        const ageMs = now - new Date(createdTime).getTime();
        if (ageMs > 30 * KST_DAY_MS) continue;
        last30++;
        if (ageMs <= 7 * KST_DAY_MS) last7++;
        const campLinks = a.get('숙소 이름 (유료 오퍼)');
        const campId = Array.isArray(campLinks) ? (campLinks[0] as string) : undefined;
        const camp = campId ? campaignById.get(campId) : undefined;
        recentApplications.push({
            id: a.id,
            channel: (a.get('크리에이터 채널명') as string) || '(이름 없음)',
            camp: camp ? ((camp.get('숙소 이름을 적어주세요.') as string) || campId || '') : (campId || '(캠페인 없음)'),
            appliedAt: createdTime,
            checkin: a.get('입실일') ? String(a.get('입실일')).slice(0, 10) : '',
            status: (a.get('예약 취소/변경') as string) || '',
        });
    }
    recentApplications.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));

    // ---- 4. 주간 신청 유입 추이 (최근 8주, KST 월요일 시작) ----
    const kstDow = new Date(today + 9 * 3600000).getUTCDay(); // KST 기준 요일 (0=일)
    const thisMonday = today - ((kstDow + 6) % 7) * KST_DAY_MS;
    const epochToYmdKst = (epoch: number) => new Date(epoch + 21 * 3600000).toISOString().slice(0, 10);
    // weeklyInflow[7] = 이번 주(월요일 시작), [0] = 7주 전
    const weeklyInflow: AdminWeeklyInflow[] = Array.from({ length: 8 }, (_, i) => ({
        weekStart: epochToYmdKst(thisMonday - (7 - i) * 7 * KST_DAY_MS),
        count: 0,
    }));
    for (const a of applicationRecords) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- SDK 미노출 createdTime 접근
        const createdTime = (a as any)._rawJson?.createdTime as string | undefined;
        if (!createdTime) continue;
        const createdDay = kstDayEpoch(new Date(new Date(createdTime).getTime() + 9 * 3600000).toISOString());
        // 몇 주 전 주(週)인지: 이번 주=0. 지난 주 월요일(diff=7일)은 정확히 1이어야 하므로 ceil.
        const weeksAgo = Math.ceil(Math.max(0, thisMonday - createdDay) / (7 * KST_DAY_MS));
        const bucket = 7 - weeksAgo;
        if (bucket >= 0 && bucket <= 7) weeklyInflow[bucket].count++;
    }

    // ---- 5. 지명형 제안 현황 ----
    const creatorNameById = new Map<string, string>();
    for (const cr of creatorRecords) {
        creatorNameById.set(cr.id, (cr.get('크리에이터 채널명') as string) || cr.id);
    }
    const offerCounts = { pending: 0, accepted: 0, rejected: 0, other: 0 };
    const offerRows: AdminOfferRow[] = [];
    for (const o of offerRecords) {
        const status = (o.get('상태') as string) || '';
        if (status === '크리에이터확인중') offerCounts.pending++;
        else if (status === '확정') offerCounts.accepted++;
        else if (status === '거절') offerCounts.rejected++;
        else offerCounts.other++;
        const creatorLink = o.get('크리에이터');
        const creatorId = Array.isArray(creatorLink) ? (creatorLink[0] as string) : undefined;
        offerRows.push({
            id: o.id,
            camp: (o.get('캠핑장 이름') as string) || '(이름 없음)',
            creatorChannel: creatorId ? (creatorNameById.get(creatorId) || '(미상)') : '(미상)',
            status: status || '(상태 없음)',
            sentAt: o.get('크리에이터 발송 일시') ? String(o.get('크리에이터 발송 일시')).slice(0, 10) : '',
            respondedAt: o.get('응답 일시') ? String(o.get('응답 일시')).slice(0, 10) : '',
            rejectReason: (o.get('거절 사유') as string) || '',
        });
    }
    offerRows.sort((a, b) => (b.sentAt || '').localeCompare(a.sentAt || ''));

    // ---- 6. 월정산 요약 (SOP-월정산: 전월 Created 저장건 → 이번 달 10일 지급) ----
    const nowKst = new Date(Date.now() + 9 * 3600000);
    const currentMonth = nowKst.toISOString().slice(0, 7);
    const prevMonthDate = new Date(Date.UTC(nowKst.getUTCFullYear(), nowKst.getUTCMonth() - 1, 1));
    const payoutMonth = prevMonthDate.toISOString().slice(0, 7);
    const payday = `${currentMonth}-10`;
    const paydayDaysLeft = Math.floor((kstDayEpoch(payday) - today) / KST_DAY_MS);

    const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
    const settleFee = (r: (typeof uploadRecords)[number]): number | null => {
        const tier = first(r.get('등급화 (from 크리에이터 명단)'));
        const field = tier === 3 ? '⭐️ 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)'
            : tier === 2 ? '✔️ 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)'
            : tier === 1 ? '🔥 협찬 제안 금액 (from 프리미엄 협찬 캠핑장 이름)' : null;
        const fee = field ? first(r.get(field)) : null;
        return typeof fee === 'number' ? fee : null;
    };
    // 개인: 원천징수 3.3% 공제(×0.967) / 사업자: 부가세 10% 가산(×1.1) — verify-month.cjs와 동일
    const settlePayout = (fee: number, bizType: string) =>
        bizType === '사업자' ? Math.round(fee * 1.1) : Math.round(fee * 0.967);

    let prevCount = 0, prevFeeSum = 0, prevPaySum = 0, currentCount = 0, missingFee = 0;
    const personMap = new Map<string, AdminSettlementPerson>();
    for (const r of uploadRecords) {
        if (r.get('협찬의 종류를 골라주세요') !== '프리미엄 협찬') continue;
        const createdMonth = String(r.get('Created') || '').slice(0, 7);
        if (createdMonth === currentMonth) { currentCount++; continue; }
        if (createdMonth !== payoutMonth) continue;
        prevCount++;
        const fee = settleFee(r);
        if (fee == null) { missingFee++; continue; }
        const bizType = String(first(r.get('개인 / 사업자 (from 프리미엄 협찬을 신청했나요?)')) || '');
        const pay = settlePayout(fee, bizType);
        prevFeeSum += fee;
        prevPaySum += pay;
        const personName = String(first(r.get('이름 (from 프리미엄 협찬을 신청했나요?)')) || '(이름 없음)').trim();
        const entry = personMap.get(personName) || { name: personName, bizType, feeSum: 0, paySum: 0, count: 0 };
        entry.feeSum += fee;
        entry.paySum += pay;
        entry.count++;
        personMap.set(personName, entry);
    }
    const settlement: AdminSettlement = {
        payoutMonth,
        payday,
        paydayDaysLeft,
        prevCount,
        prevFeeSum,
        prevPaySum,
        currentMonth,
        currentCount,
        missingFee,
        persons: [...personMap.values()].sort((a, b) => b.paySum - a.paySum),
    };

    return {
        generatedAt: new Date().toISOString(),
        leadDays,
        graceDays,
        summary: {
            exposed: campaignRecords.length,
            closed,
            open: campaigns.length,
            dead,
            dying,
            healthy: campaigns.length - dead - dying,
            overdueUploads: overdue.length,
            couponIssues: couponIssues.length,
            applicationsLast7Days: last7,
            applicationsLast30Days: last30,
        },
        campaigns,
        overdue,
        couponIssues,
        recentApplications: recentApplications.slice(0, 20),
        weeklyInflow,
        refundReviews,
        offers: { counts: offerCounts, rows: offerRows.slice(0, 30) },
        settlement,
    };
}

/** Airtable DATEADD(Created, n, 'months')와 같은 결과를 내는 KST 기준 월 더하기 (월말 클램프) */
function addMonthsKst(createdIso: string, months: number): string {
    const kst = new Date(new Date(createdIso).getTime() + 9 * 3600000);
    let year = kst.getUTCFullYear();
    let monthIndex = kst.getUTCMonth() + months;
    const day = kst.getUTCDate();
    year += Math.floor(monthIndex / 12);
    monthIndex = ((monthIndex % 12) + 12) % 12;
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const clamped = Math.min(day, lastDay);
    return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

/**
 * 기한 연장 미리보기/실행 — SOP-죽은캠페인-소생 Step 3~4 (tools/campaign-revival/extend.cjs의 웹판).
 * `추가 기간 연장`(개월)만 올려 수식이 기한을 갱신하게 하고, 쿠폰이벤트 캠페인은
 * 방문/쿠폰 유효 날짜 4개를 함께 민다 (방문종료 = min(오늘+방문일수, 새기한-14일)).
 *
 * apply=false면 계산·가드 검사만, apply=true면 가드 통과 시 쓰기 + 재조회 검증까지.
 * 🔴 실물 캠핏 쿠폰은 만료일 수정이 불가능하므로 여기서 건드리지 않는다 — 재발급(Step 5)은 별도 트랙.
 */
export async function extendCampaignDeadline(
    campaignId: string,
    targetDate: string,
    apply: boolean
): Promise<AdminExtendResult> {
    const record = await campaignTable().find(campaignId);
    const name = (record.get('숙소 이름을 적어주세요.') as string) || campaignId;

    const created = String(record.get('Created') || (record as unknown as { _rawJson?: { createdTime?: string } })._rawJson?.createdTime || '');
    const baseMonths = (record.get('기본 제작 개월수') as number) || 0;
    const currentExtension = (record.get('추가 기간 연장') as number) || 0;
    const currentDeadline = String(record.get('콘텐츠 제작 기한 (날짜)') || '').slice(0, 10);
    const couponEvent = !!record.get('쿠폰이벤트희망');

    const today = kstDayEpoch(new Date(Date.now() + 9 * 3600000).toISOString());
    const todayStr = new Date(today + 12 * 3600000 + 9 * 3600000).toISOString().slice(0, 10);

    // 목표일 이상이 되는 최소 총 개월수 (기한은 Created+개월 수식이라 정확한 날짜로 못 맞춘다)
    let newTotal = baseMonths + currentExtension;
    let safety = 0;
    while (kstDayEpoch(addMonthsKst(created, newTotal)) < kstDayEpoch(targetDate) && safety < 36) {
        newTotal++;
        safety++;
    }
    const newExtension = newTotal - baseMonths;
    const newDeadline = addMonthsKst(created, newTotal);

    // ---- 가드 (SOP Step 2·6) ----
    const guards: string[] = [];
    const predicted = addMonthsKst(created, baseMonths + currentExtension);
    if (predicted !== currentDeadline) {
        guards.push(`수식 예측 불일치 (예측 ${predicted} ≠ 실제 ${currentDeadline}) — 수동 확인 필요`);
    }
    if (record.get('Select') === '미운영') guards.push('미운영 캠페인');
    if (!record.get('입금내역 확인')) guards.push('입금 미확인 캠페인');
    if (kstDayEpoch(targetDate) < today) guards.push('목표일이 과거');
    if (newExtension === currentExtension) guards.push('이미 목표일 이상 — 연장 불필요');
    if (safety >= 36) guards.push('목표일이 비정상적으로 멀어 계산 중단 (36개월 초과)');
    if (couponEvent) {
        if (record.get('🎟️ 쿠폰 자동 발행')) guards.push('쿠폰 자동 발행 ON — OFF로 끄고 진행 (오발사 방지)');
        const poolCount = String((record.get('팔로워 쿠폰 코드') as string) || '').split('\n').filter(Boolean).length;
        const available =
            ((record.get('⭐️ 신청 가능 인원') as number) || 0) +
            ((record.get('✔️ 신청 가능 인원') as number) || 0) +
            ((record.get('🔥 신청 가능 인원') as number) || 0);
        if (poolCount < available) guards.push(`쿠폰 풀(${poolCount}) < 잔여(${available}) — 풀 정합성부터 해결`);
        if (!record.get('쿠폰코드')) guards.push('대표 쿠폰코드 없음');
    }

    // 쿠폰이벤트면 날짜 4개도 함께 (방문종료는 새 기한 - 14일 클램프: 방문 + 제작 14일이 기한 안에)
    let couponDates: AdminExtendResult['couponDates'];
    if (couponEvent) {
        const visitDays = (record.get('방문 가능 기간(일수)') as number) || 60;
        const couponDays = (record.get('쿠폰 유효 기간(일수)') as number) || 104;
        const visitEndEpoch = Math.min(today + visitDays * KST_DAY_MS, kstDayEpoch(newDeadline) - 14 * KST_DAY_MS);
        const epochToYmd = (epoch: number) => new Date(epoch + 12 * 3600000 + 9 * 3600000).toISOString().slice(0, 10);
        couponDates = {
            visitStart: todayStr,
            visitEnd: epochToYmd(visitEndEpoch),
            couponStart: todayStr,
            couponEnd: epochToYmd(today + couponDays * KST_DAY_MS),
        };
    }

    const result: AdminExtendResult = {
        campaignId,
        name,
        targetDate,
        currentDeadline,
        newDeadline,
        baseMonths,
        currentExtension,
        newExtension,
        couponEvent,
        couponDates,
        guards,
        applied: false,
        verified: false,
    };

    if (!apply || guards.length > 0) return result;

    // ---- 쓰기 + 재조회 검증 ----
    const fields: Record<string, unknown> = { '추가 기간 연장': newExtension };
    if (couponDates) {
        fields['크리에이터 방문 가능 시작일'] = couponDates.visitStart;
        fields['크리에이터 방문 가능 종료일'] = couponDates.visitEnd;
        fields['쿠폰 유효 시작일'] = couponDates.couponStart;
        fields['쿠폰 유효 종료일'] = couponDates.couponEnd;
    }
    // 운영 로그(감사 기록) — 맨 위가 최신. 누가/언제/무엇을 바꿨는지 없으면 나중에 역추적이 안 된다.
    const previousLog = (record.get('운영 로그') as string) || '';
    const logLine = `[${todayStr} 포털어드민] 기한 연장: ${currentDeadline} → ${newDeadline} (연장 ${currentExtension}→${newExtension}개월, 목표 ${targetDate})`
        + (couponDates ? ` + 방문 ~${couponDates.visitEnd}·쿠폰유효 ~${couponDates.couponEnd} 갱신. 실물 쿠폰 재발급 별도 필요` : '');
    fields['운영 로그'] = (logLine + (previousLog ? `\n${previousLog}` : '')).slice(0, 90000);
    await campaignTable().update([{ id: campaignId, fields: fields as Partial<FieldSet> }]);

    const after = await campaignTable().find(campaignId);
    const gotExtension = (after.get('추가 기간 연장') as number) || 0;
    const gotDeadline = String(after.get('콘텐츠 제작 기한 (날짜)') || '').slice(0, 10);
    let verified = gotExtension === newExtension && gotDeadline === newDeadline;
    if (couponDates) {
        // hasAllCouponFields 재현 — 날짜 4개 중 하나라도 비면 카드가 조용히 일반 캠페인으로 렌더된다
        verified = verified
            && !!after.get('크리에이터 방문 가능 시작일') && !!after.get('크리에이터 방문 가능 종료일')
            && !!after.get('쿠폰 유효 시작일') && !!after.get('쿠폰 유효 종료일');
    }

    return { ...result, applied: true, verified };
}

// ──────────────────────────────────────────────
// 스테이 협찬 (펜션·글램핑·카라반 업체 쿠폰 = 1박 무료)
// 스펙: docs/superpowers/specs/2026-12-16-stay-friendly-portal-design.md §7~§9
// 판정 규칙은 lib/stayRules.ts — 여기선 읽고 쓰기만 한다.
// ──────────────────────────────────────────────

// CHANGED (2026-12-17): 칸 목록(fields) 지정 제거 — 지정한 칸 하나라도 없으면 Airtable이 조회 전체를 422로 거절하고,
//   getStayCampaigns는 빈 배열을 돌려 목록·대시보드 카드가 조용히 사라진다(숙소 유형 동기화 전환 중 실측).
//   쿠폰코드는 mapStayCampaignRecord가 고른 칸만 응답에 싣는 것으로 막는다 (smoke-read 「목록 응답에 쿠폰코드 없음」).

/** lookup·동기화 값은 배열·문자열·숫자가 섞여 온다 → 첫 값을 문자열로. */
function firstValue(value: unknown): string {
    if (Array.isArray(value)) return value.length > 0 && value[0] != null ? String(value[0]) : '';
    if (value === null || value === undefined) return '';
    return String(value);
}

function mapStayCampaignRecord(record: AirtableStayCampaignRecord): StayCampaign | null {
    const state = firstValue(record.fields['포털 상태']).trim();
    if (state !== '모집중' && state !== '마감') return null;
    return {
        id: record.id,
        name: firstValue(record.fields['업체명']),
        region: firstValue(record.fields['지역']),
        // CHANGED (2026-12-17): 영업 베이스 동기화 「숙소 유형」이 붙기 전까지 옛 수동 칸을 대신 읽는다 (동기화 확인 후 옛 칸과 함께 제거)
        stayType: firstValue(record.fields['숙소 유형']) || firstValue(record.fields['숙소 유형 (구·수동)']),
        weekendOpen: firstValue(record.fields['주말 100% 개방']) === '열기',
        endDate: firstValue(record.fields['협찬 종료일']).trim(),
        remaining: Number(record.fields['남은 자리'] ?? 0),
        state,
    };
}

/**
 * 포털 목록 — 포털 상태가 모집중·마감인 업체만 (빈칸 = 숨김). 모집중 먼저, 같은 상태 안에선 종료일 빠른 순.
 * 실패 시 빈 배열 (조회 함수 규칙).
 */
export async function getStayCampaigns(): Promise<StayCampaign[]> {
    try {
        const records = await stayCampaignTable()
            .select({
                filterByFormula: `OR({포털 상태} = '모집중', {포털 상태} = '마감')`,
            })
            .all();
        const campaigns = records
            .map((record) => mapStayCampaignRecord({ id: record.id, fields: record.fields as AirtableStayCampaignRecord['fields'] }))
            .filter((campaign): campaign is StayCampaign => campaign !== null);
        campaigns.sort((a, b) => {
            if (a.state !== b.state) return a.state === '모집중' ? -1 : 1;
            return a.endDate.localeCompare(b.endDate);
        });
        return campaigns;
    } catch (error) {
        console.error('[getStayCampaigns] 스테이 업체 조회 실패:', error);
        return [];
    }
}

function mapStayApplicationRecord(record: AirtableStayApplicationRecord): StayApplication {
    const fields = record.fields;
    return {
        id: record.id,
        stayCampaignId: firstValue(fields['스테이 업체']),
        campaignName: firstValue(fields['업체명']),
        couponCode: firstValue(fields['쿠폰코드']).trim(),
        status: (firstValue(fields['상태']) || '예약 전') as StayApplicationStatus,
        checkInDate: firstValue(fields['입실일']),
        room: firstValue(fields['객실']),
        appliedAt: firstValue(fields['신청 시각']),
        contentCount: Number(fields['콘텐츠 제출 수'] ?? 0),
    };
}

/**
 * 내 스테이 신청 (취소 제외, 최근 신청 먼저).
 * 조회는 `크리에이터 레코드 ID` 텍스트 칸으로 하고 — 링크 필드는 수식으로 ID 매칭이 안 된다(CLAUDE.md §4-5) —
 * 소유권은 링크 필드의 레코드 ID 배열로 다시 확인한다.
 * ⚠️ 실패 시 null (빈 배열이 아님): 신청 차단 판정이 "신청 없음"으로 오인하면 중복 신청이 통과한다.
 */
export async function getMyStayApplications(creatorId: string): Promise<StayApplication[] | null> {
    try {
        const records = await stayApplicationTable()
            .select({
                filterByFormula: `AND({크리에이터 레코드 ID} = '${escapeAirtableValue(creatorId)}', {상태} != '취소')`,
            })
            .all();
        const applications = records
            .filter((record) => {
                const links = record.get('크리에이터');
                return Array.isArray(links) && (links as string[]).includes(creatorId);
            })
            .map((record) => mapStayApplicationRecord({ id: record.id, fields: record.fields as AirtableStayApplicationRecord['fields'] }));
        applications.sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
        return applications;
    } catch (error) {
        console.error('[getMyStayApplications] 스테이 신청 조회 실패:', error);
        return null;
    }
}

/**
 * 크리에이터 명단의 현재 등급 (JWT tier는 7일 묵을 수 있어 신청·목록 게이트는 DB를 다시 본다).
 * 레코드가 없으면 null (403·404). ⚠️ 그 밖의 오류는 throw — null로 삼키면 Airtable 장애가 "등급 없음(403)"으로 둔갑한다.
 */
export async function getCreatorTier(creatorId: string): Promise<TierLevel | null> {
    try {
        const record = await creatorTable().find(creatorId);
        const ratingValue = record.get('등급화');
        return (ratingValue ? String(ratingValue) : '1') as TierLevel;
    } catch (error) {
        // 없는 레코드 ID는 404가 아니라 403 NOT_AUTHORIZED로 온다 (실측 2026-12-16) → 둘 다 "레코드 없음"
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 403) return null;
        console.error('[getCreatorTier] 크리에이터 등급 조회 실패:', error);
        throw error;
    }
}

/** 없는 레코드 ID는 403 NOT_AUTHORIZED로도 온다 (실측) → 404와 같이 "없음"으로 본다. */
function isRecordMissing(error: unknown): boolean {
    const statusCode = (error as { statusCode?: number }).statusCode;
    return statusCode === 404 || statusCode === 403;
}

function toStayPostCheckRow(record: { id: string; get: (field: string) => unknown }): StayPostCheckRow {
    return {
        id: record.id,
        seq: Number(record.get('신청 번호') ?? 0),
        stayCampaignId: firstValue(record.get('스테이 업체')),
        status: (firstValue(record.get('상태')) || '예약 전') as StayApplicationStatus,
    };
}

/** 사후 검증용 — 내 신청 전부(취소 포함). 소유권은 링크 필드 ID 배열로 다시 확인. */
async function readMyStayPostCheckRows(creatorId: string): Promise<StayPostCheckRow[]> {
    const records = await stayApplicationTable()
        .select({
            filterByFormula: `{크리에이터 레코드 ID} = '${escapeAirtableValue(creatorId)}'`,
            fields: ['신청 번호', '스테이 업체', '상태', '크리에이터'],
        })
        .all();
    return records
        .filter((record) => {
            const links = record.get('크리에이터');
            return Array.isArray(links) && (links as string[]).includes(creatorId);
        })
        .map(toStayPostCheckRow);
}

/** 사후 검증용 — 이 업체의 계약 횟수와 연결된 신청 전부. 링크 필드는 수식으로 못 거르므로 업체 행의 역링크 ID로 읽는다. */
async function readCampaignStayPostCheckRows(stayCampaignId: string): Promise<{ capacity: number; rows: StayPostCheckRow[] }> {
    const campaign = await stayCampaignTable().find(stayCampaignId);
    const capacity = Number(campaign.get('계약 횟수') ?? 0);
    const applicationIds = (campaign.get('스테이 신청') as string[] | undefined) ?? [];
    if (applicationIds.length === 0) return { capacity, rows: [] };
    const idFormula = applicationIds.map((id) => `RECORD_ID() = '${escapeAirtableValue(id)}'`).join(', ');
    const records = await stayApplicationTable()
        .select({ filterByFormula: `OR(${idFormula})`, fields: ['신청 번호', '스테이 업체', '상태'] })
        .all();
    return { capacity, rows: records.map(toStayPostCheckRow) };
}

/**
 * 스테이 신청. 프리미엄 applyCampaign과 같은 2단계 방어 — Airtable엔 트랜잭션이 없다.
 *  1) 사전 판정(resolveStayApplyBlock) → 2) 생성 → 3) 업체·내 신청 재조회 → 4) 사후 판정(resolveStayPostCheck, 신청 번호 순위)
 *  → 차단이면 방금 만든 레코드를 지우고 throw. 생성 이후 어떤 예외든 cleanup으로 지운다.
 * 실패는 throw new Error(StayApplyError) — 라우트가 STAY_ERROR_STATUS로 변환. 그 밖의 메시지는 500.
 */
export async function applyStay(params: {
    stayCampaignId: string;
    creatorId: string;
    channelName: string;
}): Promise<{ applicationId: string; couponCode: string }> {
    let createdApplicationId: string | null = null;
    try {
        const [campaignRecord, myApplications, tier] = await Promise.all([
            stayCampaignTable().find(params.stayCampaignId).catch((error: unknown) => {
                if (isRecordMissing(error)) return null; // 없는 업체 = 모집 중 아님
                throw error;
            }),
            getMyStayApplications(params.creatorId),
            getCreatorTier(params.creatorId),
        ]);
        if (myApplications === null) throw new Error('내 스테이 신청 조회 실패'); // 빈 배열로 오인하면 중복 신청이 통과한다

        const portalState = campaignRecord ? firstValue(campaignRecord.get('포털 상태')).trim() : '';
        const couponCode = campaignRecord ? firstValue(campaignRecord.get('쿠폰코드')).trim() : '';
        const block = resolveStayApplyBlock({
            tier,
            campaignState: portalState === '모집중' || portalState === '마감' ? portalState : '',
            couponCode,
            stayCampaignId: params.stayCampaignId,
            myActive: myApplications.map((application) => ({ stayCampaignId: application.stayCampaignId, status: application.status })),
        });
        if (block) throw new Error(block);

        const created = await stayApplicationTable().create([
            {
                fields: {
                    '크리에이터': [params.creatorId],
                    '크리에이터 레코드 ID': params.creatorId,
                    '크리에이터 채널명': params.channelName,
                    '스테이 업체': [params.stayCampaignId],
                    '상태': '예약 전',
                    '확인 체크': true,
                } as unknown as Partial<FieldSet>,
            },
        ]);
        if (!created || created.length === 0) throw new Error('FAILED_TO_CREATE_APPLICATION');
        createdApplicationId = created[0].id;

        const [campaignRows, myRows] = await Promise.all([
            readCampaignStayPostCheckRows(params.stayCampaignId),
            readMyStayPostCheckRows(params.creatorId),
        ]);
        const postBlock = resolveStayPostCheck({
            myApplicationId: createdApplicationId,
            capacity: campaignRows.capacity,
            campaignRows: campaignRows.rows,
            myRows,
        });
        if (postBlock) {
            console.error(`[applyStay 사후 검증] campaign=${params.stayCampaignId} application=${createdApplicationId} → ${postBlock}, 롤백`);
            await stayApplicationTable().destroy(createdApplicationId);
            createdApplicationId = null; // 롤백 완료 — cleanup 중복 삭제 방지
            throw new Error(postBlock);
        }

        return { applicationId: createdApplicationId, couponCode };
    } catch (error) {
        console.error('[applyStay] 스테이 신청 실패:', (error as Error).message);
        if (createdApplicationId) {
            try {
                await stayApplicationTable().destroy(createdApplicationId);
            } catch (cleanupError) {
                console.error(`[applyStay] cleanup 실패 — ${createdApplicationId} 수동 삭제 필요:`, cleanupError);
            }
        }
        throw error;
    }
}

/**
 * 신청 소유권 — 링크 필드 `크리에이터`의 레코드 ID 배열로만 판정 (채널명 표시값 매칭은 IDOR, CLAUDE.md §4-5).
 * 없는 신청은 false. 그 밖의 조회 오류는 throw (Airtable 장애를 "남의 신청 403"으로 둔갑시키지 않는다).
 */
export async function verifyStayApplicationOwnership(applicationId: string, creatorId: string): Promise<boolean> {
    try {
        const record = await stayApplicationTable().find(applicationId);
        const links = record.get('크리에이터');
        return Array.isArray(links) && (links as string[]).includes(creatorId);
    } catch (error) {
        if (isRecordMissing(error)) return false;
        console.error('[verifyStayApplicationOwnership] 신청 조회 실패:', error);
        throw error;
    }
}

/** 상태가 이 목록이 아니면 throw INVALID_STATE (라우트 409). 취소·노쇼 건을 되살리거나 덮지 않는다. */
async function assertStayApplicationStatus(applicationId: string, allowed: StayApplicationStatus[]): Promise<void> {
    const record = await stayApplicationTable().find(applicationId);
    const status = firstValue(record.get('상태')) as StayApplicationStatus;
    if (!allowed.includes(status)) throw new Error('INVALID_STATE');
}

/** 입실일·객실 등록 → 방문 예정. 예약 전·방문 예정 건만 (방문 예정은 날짜 변경). checkInDate는 'YYYY-MM-DD' (라우트가 검증). */
export async function updateStayCheckin(applicationId: string, checkInDate: string, room: string): Promise<void> {
    try {
        await assertStayApplicationStatus(applicationId, ['예약 전', '방문 예정']);
        await stayApplicationTable().update(applicationId, {
            '입실일': checkInDate,
            '객실': room,
            '상태': '방문 예정',
        } as unknown as Partial<FieldSet>);
    } catch (error) {
        console.error('[updateStayCheckin] 입실일 등록 실패:', (error as Error).message);
        throw error;
    }
}

/**
 * 본인 취소. 예약 전·방문 예정 건만 — 노쇼를 취소로 덮으면 노쇼 기록이 사라지고 자리가 반환된다.
 * ⚠️ 입실일은 지우지 않는다 (프리미엄 취소와 다름): 「직전 취소」 수식이 입실일과 취소 시각을 비교한다.
 */
export async function cancelStayApplication(applicationId: string, reason?: string): Promise<void> {
    try {
        await assertStayApplicationStatus(applicationId, ['예약 전', '방문 예정']);
        await stayApplicationTable().update(applicationId, {
            '상태': '취소',
            '취소 주체': '본인',
            '취소 시각': new Date().toISOString(),
            '취소 사유': (reason ?? '').trim(),
        } as unknown as Partial<FieldSet>);
    } catch (error) {
        console.error('[cancelStayApplication] 취소 실패:', (error as Error).message);
        throw error;
    }
}
