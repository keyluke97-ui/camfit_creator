// SponsorshipTracks.tsx - 협찬 2분기(신청하기 / 제안받기) 진입 카드
// CHANGED (2026-09-02): '내 협찬 프로필' 배너 + '받은 제안' 배너를 흡수한다.
//   협찬 경로가 둘이라는 사실이 지금까지 화면에 없었다 — 신청하기는 본문(캠페인 목록)이고
//   제안받기는 배너 한 줄이라 두 갈래가 대등해 보이지 않았다.
// ⚠️ 뱃지·문구·이동지는 lib/sponsorshipTrackRules.ts가 정한다. 여기엔 표현만 둔다.
'use client';

import {
    resolveApplyTrack,
    resolveOfferTrack,
    shouldShowOfferTrack,
    sponsorshipTracksTitle,
    OFFER_TRACK_LOADING,
} from '@/lib/sponsorshipTrackRules';
import type { ApplyTrackDestination, OfferTrackDestination } from '@/lib/sponsorshipTrackRules';
import type { ReviewStatus } from '@/types';

interface SponsorshipTracksProps {
    hasPremiumId: boolean;
    openCampaignCount: number;
    reviewStatus: ReviewStatus;
    isPublic: boolean;
    offerCount: number;
    pendingCount: number;
    newOfferCount: number;
    /** 프로필 상태 패칭이 끝났는지. false면 '미등록'을 단정하지 않는다 */
    profileLoaded: boolean;
    onApplyClick: (destination: ApplyTrackDestination) => void;
    onOfferClick: (destination: OfferTrackDestination) => void;
    /** CHANGED (2026-12-16): 스테이 협찬 3번째 카드. 없거나 null이면 기존 2카드 그대로 (문구는 lib/stayRules.ts resolveStayTrack) */
    stayTrack?: { title: string; subtitle: string } | null;
    onStayClick?: () => void;
}

export default function SponsorshipTracks({
    hasPremiumId,
    openCampaignCount,
    reviewStatus,
    isPublic,
    offerCount,
    pendingCount,
    newOfferCount,
    profileLoaded,
    onApplyClick,
    onOfferClick,
    stayTrack,
    onStayClick,
}: SponsorshipTracksProps) {
    const apply = resolveApplyTrack({ hasPremiumId, openCampaignCount });
    // 프로필 상태를 모르는 동안에는 '미등록'을 단정하지 않는다(OFFER_TRACK_LOADING 주석 참고).
    // 단 제안 건수는 별도 패칭이라 이미 알 수 있으므로, 제안이 있으면 그건 그대로 말해준다.
    const hasOffers = offerCount > 0 || pendingCount > 0;
    const offer = (!profileLoaded && !hasOffers)
        ? OFFER_TRACK_LOADING
        : resolveOfferTrack({ reviewStatus, isPublic, offerCount, pendingCount, newOfferCount });
    // 반려만 위험 톤. 나머지는 브랜드 그린을 유지해 '제안받기'가 늘 같은 자리로 읽히게 한다.
    const isRejected = offer.tone === 'danger';
    // CHANGED (2026-12-28): 제안받기를 내려둔 동안 카드 숨김 — 받은 제안이 있는 사람에게만 보인다
    const showOfferTrack = shouldShowOfferTrack({ offerCount, pendingCount });
    const trackCount = 1 + (showOfferTrack ? 1 : 0) + (stayTrack ? 1 : 0);

    return (
        // CHANGED: aria-label 대신 pill을 aria-labelledby로 참조 — 라벨과 보이는 제목이
        //          어긋나면 스크린리더가 비슷한 말을 두 번 읽는다.
        <section
            className="bg-card border border-line rounded-[14px] p-3.5 mb-4"
            aria-labelledby="sponsorship-tracks-title"
        >
            {/* CHANGED: text-ink3(#9da0a5)는 bg-subtle 위에서 2.43:1로 사실상 안 읽힌다.
                         이 한 줄이 '경로가 둘'이라는 이 화면의 목적을 담은 문장이라 ink2(5.37:1)로 올린다.
                         brand-strong은 여기서 3.19:1이라 대안이 못 된다. */}
            <span
                id="sponsorship-tracks-title"
                className="inline-block text-[10px] font-bold tracking-wider text-ink2 bg-subtle rounded-full px-2.5 py-1 mb-3"
            >
                {/* CHANGED (2026-12-28): 실제로 보이는 카드 수로 센다 (제안받기 숨김 · 스테이 노출 여부 반영) */}
                {sponsorshipTracksTitle(trackCount)}
            </span>

            {/* CHANGED: aria-label을 두지 않는다. 접근 가능한 이름이 자식 텍스트를 덮어써서
                         뱃지('새 제안 N'·'비공개')가 스크린리더에 도달하지 않는다.
                         자식만으로 이미 완전한 한국어 이름이 나온다. */}
            <button
                type="button"
                onClick={() => onApplyClick(apply.destination)}
                className={`w-full text-left bg-card border border-strong rounded-lg px-3.5 py-3 hover:border-brand transition-colors ${showOfferTrack ? 'mb-2.5' : ''}`}
            >
                <span className="block text-[15px] font-bold text-ink">신청하기</span>
                <span className="block text-xs text-ink2 mt-1">{apply.message}</span>
            </button>

            {/* CHANGED: 반려 톤은 red-700. red-600은 bg-red-500/10(합성 #ffeaeb) 위에서
                         4.14:1로 AA(4.5) 미달이다. 레포 관행인 red-500은 3.30:1로 더 낮다.
                         테두리 없는 브랜드 톤과 높이를 맞추려고 border-transparent를 둔다. */}
            {/* ⚠️ Tailwind v4에서 `border` 단독의 기본색은 currentColor다(v3의 gray-200에서 바뀜).
                     OfferTrackTone에 톤을 추가하면 border-* 색도 반드시 함께 지정해라. */}
            {showOfferTrack && (
                <button
                    type="button"
                    onClick={() => onOfferClick(offer.destination)}
                    className={`w-full text-left rounded-lg px-3.5 py-3 border transition-colors ${
                        isRejected
                            ? 'bg-red-500/10 border-red-500/60 hover:border-red-500'
                            : 'bg-brand border-transparent hover:bg-brand-hover'
                    }`}
                >
                    {/* ⚠️ 이 flex 래퍼가 접근 가능한 이름의 띄어쓰기를 만든다. 자식 span들이
                             flex item이라 blockify되어 "제안받기 새 제안 1 …"로 분리돼 읽힌다.
                             평범한 inline span으로 바꾸면 "제안받기새 제안 1"로 붙는다. */}
                    <span className="flex items-center gap-1.5">
                        <span className={`text-[15px] font-bold ${isRejected ? 'text-red-700' : 'text-black'}`}>
                            제안받기
                        </span>
                        {offer.badge && (
                            <span
                                className={`text-[10px] font-bold rounded px-1.5 py-0.5 tracking-wide ${
                                    isRejected
                                        ? 'text-red-700 border border-red-500'
                                        : 'bg-black text-brand'
                                }`}
                            >
                                {offer.badge}
                            </span>
                        )}
                    </span>
                    <span className={`block text-xs mt-1 ${isRejected ? 'text-red-700' : 'text-black/70'}`}>
                        {offer.message}
                    </span>
                </button>
            )}

            {/* CHANGED (2026-12-16): 스테이 협찬 — 신청하기 카드와 같은 구조 + NEW 뱃지.
                         flex 래퍼는 제안받기 카드와 같은 이유(접근 가능한 이름 띄어쓰기)로 둔다. */}
            {stayTrack && (
                <button
                    type="button"
                    onClick={onStayClick}
                    className="w-full text-left bg-card border border-strong rounded-lg px-3.5 py-3 mt-2.5 hover:border-brand transition-colors"
                >
                    <span className="flex items-center gap-1.5">
                        <span className="text-[15px] font-bold text-ink">{stayTrack.title}</span>
                        <span className="text-[10px] font-bold rounded px-1.5 py-0.5 tracking-wide bg-brand-bg text-brand-strong">
                            NEW
                        </span>
                    </span>
                    <span className="block text-xs text-ink2 mt-1">{stayTrack.subtitle}</span>
                </button>
            )}
        </section>
    );
}
