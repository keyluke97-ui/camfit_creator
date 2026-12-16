// page.tsx - 대시보드 메인 페이지 (프리미엄 캠페인 + 콘텐츠 뷰)
'use client';

import { useState, useEffect, useMemo, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import CampaignCard from '@/components/CampaignCard';
import CheckinModal from '@/components/CheckinModal';
// CHANGED: 인라인 LocationFilter → 정렬·필터 통합 바텀시트로 교체
import FilterSortSheet from '@/components/FilterSortSheet';
import NotificationToggle from '@/components/NotificationToggle';
// CHANGED: 콘텐츠 탭 컴포넌트 import
import ContentCard from '@/components/ContentCard';
import ContentCardCompact from '@/components/ContentCardCompact';
import ContentSubmitModal from '@/components/ContentSubmitModal';
// CHANGED (IA v3): 콘텐츠 진입 배너 — 헤더 아이콘 대신 메인 영역 배너로 승격
import ContentEntryBanner from '@/components/ContentEntryBanner';
// CHANGED: 안심취소 리워드(트랙 A 파일럿) 대시보드 상단 배너
import SafeCancelDashboardBanner from '@/components/SafeCancelDashboardBanner';
import { SAFE_CANCEL_BANNER_ENABLED } from '@/lib/safeCancelReward';
// CHANGED: 캠냥이 마스코트 (빈 상태) + 오브젝트 아이콘
import Mascot from '@/components/Mascot';
import BrandIcon from '@/components/BrandIcon';
import { readSeen, unseenIds } from '@/lib/offerSeen';
// CHANGED (2026-09-02): 협찬 2분기 진입 카드 — 프로필·제안 배너를 대체한다
import SponsorshipTracks from '@/components/SponsorshipTracks';
import type { ApplyTrackDestination, OfferTrackDestination } from '@/lib/sponsorshipTrackRules';
import { countStayActive, isStayEligibleTier, resolveStayTrack } from '@/lib/stayRules'; // CHANGED: 스테이 협찬 진입 카드 (+ 강등 시 내 신청 카드)
import type { Application, Campaign, ContentUpload, TierLevel, ChannelType, CampaignSortKey, ReviewStatus, StayApplication, StayCampaign } from '@/types';
// CHANGED: 공통 상수를 constants.ts에서 import
// CHANGED (2026-09-02): 회신 촉구는 '크리에이터확인중'인 건수에만 건다
import { KAKAO_CHANNEL_URL, OFFER_STATUS_PENDING } from '@/lib/constants';
// CHANGED: 캠페인 정렬 로직
import { sortCampaigns, sortLabel, DEFAULT_SORT_KEY } from '@/lib/campaignSort';

// CHANGED: premiumId 추가 — 프리미엄 등록 여부 분기용
// CHANGED: notificationEnabled 추가 — 알림 토글 상태
interface UserInfo {
    creatorId: string;
    channelName: string;
    tier: TierLevel;
    channelTypes: ChannelType[];
    premiumId: string | null;
    notificationEnabled: boolean;
}

// CHANGED: Suspense boundary 필수 — useSearchParams() 사용 시 Next.js 16 요구사항
export default function DashboardPage() {
    return (
        <Suspense fallback={
            <div className="min-h-screen bg-page flex items-center justify-center">
                <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin"></div>
            </div>
        }>
            <DashboardContent />
        </Suspense>
    );
}

function DashboardContent() {
    const router = useRouter();
    const searchParams = useSearchParams();

    // CHANGED: 통합 후 파트너 탭 제거 — 콘텐츠 뷰만 별도 화면으로 진입
    const tabFromUrl = searchParams.get('tab');
    const [showContentView, setShowContentView] = useState(tabFromUrl === 'content');

    const [campaigns, setCampaigns] = useState<Campaign[]>([]);
    const [loading, setLoading] = useState(true);
    const [userInfo, setUserInfo] = useState<UserInfo | null>(null);
    // CHANGED (2026-09-02): 받은 제안 수. 진입 배너가 없어졌으므로 노출 판단이 아니라
    // 제안받기 카드(SponsorshipTracks)의 상태 소스다 — 0건이어도 카드는 늘 보인다.
    const [offerCount, setOfferCount] = useState(0);
    const [newOfferCount, setNewOfferCount] = useState(0);
    // CHANGED (2026-09-02): 제안받기 카드의 상태 소스. 조회 실패 시 기본값('' + false)이
    //   '미등록'으로 읽혀 등록 유도가 한 번 더 보일 뿐, 화면이 깨지거나 제안이 숨겨지지 않는다.
    const [reviewStatus, setReviewStatus] = useState<ReviewStatus>('');
    const [profileIsPublic, setProfileIsPublic] = useState(false);
    // CHANGED (2026-09-02): 패칭이 끝났는지. 기본값이 하필 '미등록'과 같아서, 이게 없으면
    //   매 진입마다 이미 승인·공개된 사람에게도 NEW 뱃지가 깜빡인다.
    const [profileLoaded, setProfileLoaded] = useState(false);
    // CHANGED (2026-09-02): offerCount에는 이미 수락한 `확정`도 섞여 있다. 회신 촉구는 이 값에만 건다.
    const [pendingOfferCount, setPendingOfferCount] = useState(0);
    // CHANGED (2026-12-16): 스테이 협찬 진입 카드 — 아이콘·파트너만, 모집중 업체나 진행 중 신청이 있을 때만 보인다
    const [stayTrack, setStayTrack] = useState<{ title: string; subtitle: string } | null>(null);
    // CHANGED: userRecordId 상태 제거 — API에서 JWT로 사용자 식별
    const [isCheckinModalOpen, setIsCheckinModalOpen] = useState(false);
    // CHANGED: 입실일 미등록 건수 — CTA 뱃지용. 모달을 열어야만 알 수 있던 '남은 할 일'을
    //          대시보드에서 바로 보이게 한다. 모달은 자체 패칭을 유지하고(변경/취소 후 갱신 필요),
    //          여기서는 카운트만 별도로 읽는다.
    const [pendingCheckinCount, setPendingCheckinCount] = useState(0);
    // CHANGED: 콘텐츠 탭 state 추가
    const [contentUploads, setContentUploads] = useState<ContentUpload[]>([]);
    // CHANGED: 콘텐츠 로드 실패를 빈 상태와 구분 — 무음 처리되던 결함 수정
    const [contentError, setContentError] = useState(false);
    const [isContentSubmitModalOpen, setIsContentSubmitModalOpen] = useState(false);
    const [errorMessage, setErrorMessage] = useState('');
    const [showClosedCampaigns, setShowClosedCampaigns] = useState(false);
    // CHANGED: 위치 필터 state 추가
    const [selectedLocation, setSelectedLocation] = useState<string>('전체');
    // CHANGED: 정렬 state + 정렬·필터 시트 열림 state
    const [sortKey, setSortKey] = useState<CampaignSortKey>(DEFAULT_SORT_KEY);
    const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
    // CHANGED: 알림 토글 state 추가
    const [notificationEnabled, setNotificationEnabled] = useState(true);

    // CHANGED: 콘텐츠 뷰 전환 핸들러
    const handleOpenContentView = () => {
        setShowContentView(true);
        window.history.replaceState(null, '', '/dashboard?tab=content');
        fetchContentUploads();
    };

    const handleCloseContentView = () => {
        setShowContentView(false);
        window.history.replaceState(null, '', '/dashboard');
    };

    // CHANGED (2026-09-02): 신청하기 카드 — 정산 정보가 없으면 목록 자체가 없으므로 등록 폼으로 보낸다.
    const handleApplyTrackClick = (destination: ApplyTrackDestination) => {
        if (destination === 'settlement') {
            router.push('/premium-register');
            return;
        }
        document.getElementById('campaign-list')?.scrollIntoView({ behavior: 'smooth' });
    };

    // CHANGED (2026-09-02): 제안받기 카드 — 이동지는 상태 판정(sponsorshipTrackRules)이 정한다.
    const handleOfferTrackClick = (destination: OfferTrackDestination) => {
        router.push(destination === 'offers' ? '/dashboard/offers' : '/dashboard/portfolio');
    };

    // CHANGED: 입실일 미등록 건수 조회 — 모달과 같은 엔드포인트를 읽되 카운트만 쓴다.
    //          실패해도 뱃지만 안 보일 뿐 대시보드는 정상 동작해야 하므로 조용히 0 유지.
    const fetchPendingCheckinCount = async () => {
        try {
            const res = await fetch('/api/applications/my');
            const data = await res.json();
            if (!res.ok) {
                console.error(data.error);
                return;
            }
            const apps: Application[] = data.applications || [];
            setPendingCheckinCount(apps.filter(app => !app.checkInDate || !app.checkInSite).length);
        } catch (error) {
            console.error('Failed to fetch pending checkin count', error);
        }
    };

    const fetchCampaigns = async () => {
        try {
            const response = await fetch('/api/campaigns');
            const data = await response.json();
            if (response.ok) {
                setCampaigns(data.campaigns);
                setErrorMessage('');
            } else {
                setErrorMessage('캠페인 목록을 불러오는 데 실패했습니다.');
            }
        } catch (error) {
            console.error(error);
            setErrorMessage('네트워크 오류가 발생했습니다. 페이지를 새로고침해주세요.');
        }
    };

    // CHANGED: 콘텐츠 내역 조회 함수
    const fetchContentUploads = async () => {
        try {
            const response = await fetch('/api/content/my');
            const data = await response.json();
            if (response.ok) {
                setContentUploads(data.uploads || []);
                setContentError(false);
            } else {
                // CHANGED: 실패를 빈 상태로 위장하지 않고 에러 상태로 노출
                setContentError(true);
            }
        } catch (error) {
            console.error(error);
            setContentError(true);
        }
    };

    const fetchUserInfo = async () => {
        try {
            const response = await fetch('/api/auth/me');
            const data = await response.json();
            if (response.ok) {
                setUserInfo(data.user);
                // CHANGED: 알림 토글 초기값 설정
                setNotificationEnabled(data.user.notificationEnabled !== false);
            }
        } catch (error) {
            console.error(error);
        } finally {
            // CHANGED: 로딩 완료를 fetchUserInfo 내부에서 처리 (set-state-in-effect 방지)
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchUserInfo();
    }, []);

    // CHANGED (2026-09-02): 신청하기 카드와 Stats Bar가 같은 숫자를 말해야 한다는 게
    // 스펙 §3.2의 전제다. 표현이 갈라져 있으면 나중에 한쪽만 바뀐다.
    const openCampaignCount = useMemo(
        () => campaigns.filter(c => !c.isClosed).length,
        [campaigns],
    );

    // CHANGED: 지역별 캠페인 수 집계 (필터 시트의 개수 표시용 — Baymard 권장)
    const locationCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const campaign of campaigns) {
            if (!campaign.location) continue;
            counts.set(campaign.location, (counts.get(campaign.location) ?? 0) + 1);
        }
        return [...counts.entries()]
            .map(([location, count]) => ({ location, count }))
            .sort((a, b) => a.location.localeCompare(b.location, 'ko'));
    }, [campaigns]);

    // CHANGED: 지역 필터 → 정렬 적용 (정렬은 active/closed 분리 전에 전체 배열에 적용)
    const filteredCampaigns = useMemo(() => {
        const filtered = selectedLocation === '전체'
            ? campaigns
            : campaigns.filter(c => c.location === selectedLocation);
        return sortCampaigns(filtered, sortKey);
    }, [campaigns, selectedLocation, sortKey]);

    // CHANGED: 알림 토글 핸들러
    const handleNotificationToggle = async (enabled: boolean) => {
        setNotificationEnabled(enabled);
        try {
            const response = await fetch('/api/notifications/toggle', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled })
            });
            if (!response.ok) setNotificationEnabled(!enabled);
        } catch {
            setNotificationEnabled(!enabled);
        }
    };

    // CHANGED: 프리미엄 캠페인 패칭 — premiumId 없으면 스킵
    useEffect(() => {
        if (!userInfo) return;
        if (userInfo.premiumId) {
            fetchCampaigns();
            fetchPendingCheckinCount();
        }
    }, [userInfo]);

    // CHANGED (2026-12-16): 스테이 협찬 진입 카드 상태.
    //   실패하면 카드만 숨기고 로깅 — 프리미엄 협찬을 쓰러 온 사람에게 에러 배너를 띄우지 않는다 (offers 패칭과 같은 판단).
    //   여기서 보는 tier는 JWT 값이라 7일 묵을 수 있다. 실제 자격은 /api/stay가 명단에서 다시 확인한다.
    // CHANGED (2026-12-16 최종 리뷰 I1): 자격 등급이 아니거나(JWT) 목록이 403(명단상 강등)이면 내 신청만 본다 —
    //   진행 중 신청이 있으면 "내 스테이 신청 N건" 카드를 남겨 코드 확인·입실일·취소로 들어갈 길을 지킨다.
    useEffect(() => {
        if (!userInfo) {
            setStayTrack(null);
            return;
        }
        let alive = true;
        (async () => {
            try {
                if (isStayEligibleTier(userInfo.tier)) {
                    const response = await fetch('/api/stay/campaigns');
                    if (response.ok) {
                        const data: { campaigns?: StayCampaign[]; myActiveCount?: number } = await response.json();
                        if (!alive) return;
                        const openCount = (data.campaigns ?? []).filter((campaign) => campaign.state === '모집중').length;
                        setStayTrack(resolveStayTrack({ tier: userInfo.tier, openCount, myActiveCount: data.myActiveCount ?? 0 }));
                        return;
                    }
                    if (response.status !== 403) {
                        console.error('Failed to fetch stay campaigns:', response.status);
                        if (alive) setStayTrack(null);
                        return;
                    }
                }
                const myResponse = await fetch('/api/stay/applications/my');
                if (!myResponse.ok) {
                    console.error('Failed to fetch my stay applications:', myResponse.status);
                    if (alive) setStayTrack(null);
                    return;
                }
                const myData: { applications?: StayApplication[] } = await myResponse.json();
                if (!alive) return;
                setStayTrack(resolveStayTrack({ tier: null, openCount: 0, myActiveCount: countStayActive(myData.applications ?? []) }));
            } catch (error) {
                console.error('Failed to fetch stay campaigns', error);
                if (alive) setStayTrack(null);
            }
        })();
        return () => { alive = false; };
    }, [userInfo]);

    // CHANGED (지명형 1b): 받은 제안 수 — 제안받기 카드의 상태 소스.
    // 실패해도 조용히 0으로 둔다. 수신함은 부가 기능이라, 여기서 에러를 띄우면
    // 프리미엄 협찬을 쓰러 온 사람에게 상관없는 경고가 뜬다.
    useEffect(() => {
        if (!userInfo) return;
        let alive = true;
        (async () => {
            try {
                const response = await fetch('/api/offers');
                if (!response.ok) {
                    // CHANGED (2026-09-02): 무음으로 삼키지 않는다. 여기서 조용히 빠지면
                    // 대기 제안이 있어도 카드가 '제안을 기다리는 중'이라 말하게 된다.
                    console.error('Failed to fetch offers:', response.status);
                    return;
                }
                const data = await response.json();
                if (!alive) return;
                // CHANGED (2026-09-02): status를 함께 읽어 회신 대기 건수를 따로 센다
                const list: { id: string; status: string }[] = data.offers || [];
                const pending = list.filter((offer) => offer.status === OFFER_STATUS_PENDING);
                setOfferCount(list.length);
                setPendingOfferCount(pending.length);
                // CHANGED (2026-09-02): '새 제안'은 회신 대기 중인 것만 센다. 전체 목록으로 세면
                // 본인이 수락한 `확정` 건이 '새 제안'으로 잡혀, 뱃지('새 제안 3')와
                // 문구('확정된 제안 3건 확인하기')가 서로 모순된다. 읽음 기록은 기기 로컬이라
                // 다른 기기에서 열면 수락한 건도 전부 미열람으로 보인다.
                setNewOfferCount(unseenIds(pending.map((o) => o.id), readSeen()).length);
            } catch (error) {
                // CHANGED (2026-09-02): 삼키지 않고 로깅한다(CLAUDE.md §3.4).
                // 화면은 카드가 '제안 없음' 상태로 남을 뿐이라 사용자에겐 조용하다.
                console.error('Failed to fetch offers', error);
            }
        })();
        return () => { alive = false; };
    }, [userInfo]);

    // CHANGED (2026-09-02): 제안받기 카드 상태 — 심사상태·공개여부.
    // 캠페인·제안 패칭과 병렬로 돈다. 실패해도 조용히 기본값을 유지한다 —
    // 제안받기는 부가 경로라, 여기서 에러를 띄우면 프리미엄 협찬을 쓰러 온 사람에게
    // 상관없는 경고가 뜬다 (offers 패칭과 같은 판단).
    useEffect(() => {
        if (!userInfo) return;
        let alive = true;
        (async () => {
            try {
                const response = await fetch('/api/creator/profile');
                if (!response.ok) {
                    // CHANGED (2026-09-02): 가장 현실적인 실패는 throw가 아니라 500 응답이라
                    // catch에 안 걸린다. 폴백은 정상 동작하지만(미등록 표시) 아무도 모르게
                    // 전원에게 NEW 뱃지가 뜨므로 로그는 남긴다(스펙 §4).
                    console.error('Failed to fetch creator profile state:', response.status);
                    return;
                }
                const data = await response.json();
                if (!alive) return;
                setReviewStatus((data.profile?.reviewStatus || '') as ReviewStatus);
                setProfileIsPublic(Boolean(data.profile?.isPublic));
            } catch (error) {
                console.error('Failed to fetch creator profile state', error);
            } finally {
                // 실패해도 loaded로 둔다 — 스펙 §4의 폴백(미등록 표시)이 그 자체로 결론이다.
                // 여기서 계속 '불러오는 중'에 머물면 화면이 영영 안 끝난 것처럼 보인다.
                if (alive) setProfileLoaded(true);
            }
        })();
        return () => { alive = false; };
    }, [userInfo]);

    // CHANGED: 콘텐츠 뷰 진입 시 데이터 패칭
    useEffect(() => {
        if (showContentView && userInfo) {
            fetchContentUploads();
        }
    }, [showContentView, userInfo]);

    // 탭 복귀 시 자동 갱신
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                if (showContentView) {
                    fetchContentUploads();
                } else if (userInfo?.premiumId) {
                    // CHANGED: premiumId 없으면 프리미엄 캠페인 재패칭 스킵
                    fetchCampaigns();
                }
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [showContentView, userInfo?.premiumId]);

    const handleLogout = async () => {
        await fetch('/api/auth/logout');
        router.push('/login');
    };

    return (
        <div className="min-h-screen bg-page pb-20">
            {/* Header */}
            <header className="sticky top-0 z-10 bg-page/95 backdrop-blur-sm border-b border-line">
                <div className="max-w-7xl mx-auto px-5 py-4">
                    {/* CHANGED: 콘텐츠 뷰일 때 별도 헤더 */}
                    {showContentView ? (
                        <div className="flex items-center gap-3">
                            <button
                                onClick={handleCloseContentView}
                                className="p-2 -ml-2 text-ink3 hover:text-ink transition-colors"
                                aria-label="캠페인 보기로 돌아가기"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                </svg>
                            </button>
                            <h1 className="text-lg font-bold text-ink">내 콘텐츠</h1>
                        </div>
                    ) : (
                        <>
                            {/* Top Row */}
                            <div className="flex items-center justify-between mb-4">
                                <div className="flex flex-col gap-1">
                                    {/* CHANGED: 크리에이터 등급 뱃지 일시 삭제 */}
                                    <h1 className="text-xl font-bold text-ink truncate max-w-[200px]">
                                        {userInfo?.channelName || '로딩 중...'}
                                    </h1>
                                    <p className="text-xs text-ink3 flex items-center gap-1">오늘도 즐거운 캠핑 되세요!<BrandIcon name="tent" size={14} /></p>
                                </div>

                                {/* CHANGED (IA v3): 콘텐츠 아이콘 제거 — 메인 영역 ContentEntryBanner로 승격. 알림/로그아웃만 유지 */}
                                <div className="flex items-center gap-1">
                                    <NotificationToggle
                                        enabled={notificationEnabled}
                                        onToggle={handleNotificationToggle}
                                    />
                                    <button
                                        onClick={handleLogout}
                                        className="flex flex-col items-center gap-0.5 px-2 py-1 text-ink3 hover:text-ink transition-colors"
                                        aria-label="로그아웃"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                                        </svg>
                                        <span className="text-[10px]">로그아웃</span>
                                    </button>
                                </div>
                            </div>

                            {/* CHANGED: 협찬 관리 버튼 — 프리미엄(정산정보) 등록 시에만 노출 */}
                            {userInfo?.premiumId && (
                                <button
                                    onClick={() => setIsCheckinModalOpen(true)}
                                    className="w-full h-12 bg-brand text-black font-bold text-base rounded-xl hover:bg-brand-hover transition-colors shadow-lg shadow-brand/20 flex items-center justify-center gap-2"
                                    aria-label="내 협찬 관리 — 입실일 등록, 팔로워 쿠폰, 협찬 조건"
                                >
                                    {/* CHANGED: '입실 일정 등록하기' → '내 협찬 관리'. 입실일 등록은 1회성인데,
                                                 이 버튼 뒤에는 팔로워 쿠폰·협찬 조건·캠지기 특장점이 함께 있어
                                                 크리에이터가 캠핑장 현장·영상 편집 시점에 반복해 여는 화면이다.
                                                 등록 유도는 모달 내 '입실일 등록 필요' 뱃지가 대신한다. */}
                                    <span>내 협찬 관리</span>
                                    {/* CHANGED: 미등록 건수 뱃지 — 모달을 열어야만 보이던 '남은 할 일'을 밖으로 꺼낸다. */}
                                    {pendingCheckinCount > 0 && (
                                        <span className="inline-flex items-center justify-center min-w-[22px] h-[22px] px-1.5 bg-black text-white text-xs font-bold rounded-full">
                                            {pendingCheckinCount}
                                        </span>
                                    )}
                                </button>
                            )}
                        </>
                    )}
                </div>
            </header>

            {/* Main Content */}
            <main className="max-w-7xl mx-auto px-5 py-6">
                {/* CHANGED: 안심취소 리워드 배너 — 채널 무관(인스타 · 블로그 · 유튜브) 전원, 파일럿 기간에만 */}
                {!showContentView && SAFE_CANCEL_BANNER_ENABLED && userInfo && (
                    <div className="mb-4">
                        <SafeCancelDashboardBanner />
                    </div>
                )}

                {/* CHANGED (2026-09-02): 협찬 2분기 진입 — 받은 제안 배너 + 내 협찬 프로필 배너를 흡수했다 */}
                {!showContentView && userInfo && (
                    <SponsorshipTracks
                        hasPremiumId={Boolean(userInfo.premiumId)}
                        openCampaignCount={openCampaignCount}
                        reviewStatus={reviewStatus}
                        isPublic={profileIsPublic}
                        offerCount={offerCount}
                        pendingCount={pendingOfferCount}
                        newOfferCount={newOfferCount}
                        profileLoaded={profileLoaded}
                        onApplyClick={handleApplyTrackClick}
                        onOfferClick={handleOfferTrackClick}
                        stayTrack={stayTrack}
                        onStayClick={() => router.push('/dashboard/stay')}
                    />
                )}

                {/* CHANGED (IA v3): 콘텐츠 진입 배너 — 헤더 아이콘 대신 메인 영역 상단 노출 */}
                {!showContentView && userInfo && (
                    <div className="mb-4">
                        <ContentEntryBanner onClick={handleOpenContentView} />
                    </div>
                )}

                {/* 에러 메시지 */}
                {errorMessage && (
                    <div className="mb-6 bg-red-500/10 border border-red-500/30 rounded-xl p-4">
                        <p className="text-red-500 text-sm text-center font-medium">{errorMessage}</p>
                    </div>
                )}

                {loading && (
                    <div className="flex flex-col items-center justify-center py-20 gap-4">
                        <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin"></div>
                        <p className="text-sm text-ink3">데이터를 불러오고 있습니다...</p>
                    </div>
                )}

                {/* ──── 프리미엄 캠페인 ──── */}
                {/* CHANGED: 정산정보 미등록 CTA — /premium-register 등록 폼 링크 */}
                {!loading && !showContentView && !userInfo?.premiumId && (
                    <div className="flex flex-col items-center justify-center py-16 gap-6">
                        {/* CHANGED: 🌟 이모지 → 메모하는 캠냥이 마스코트 */}
                        <Mascot expression="inspect-memo" size={96} />
                        <div className="text-center">
                            {/* CHANGED: 프리미엄 등록 = 원고료 지급을 위한 정산 정보 등록임을 명확화 */}
                            <h3 className="text-lg font-bold text-ink mb-2">정산 정보 등록 필요</h3>
                            <p className="text-sm text-ink3 leading-relaxed">
                                원고료 지급을 위해<br />
                                정산 정보를 먼저 등록해주세요.
                            </p>
                        </div>
                        <button
                            onClick={() => router.push('/premium-register')}
                            className="px-6 py-3 bg-brand text-black font-bold text-sm rounded-xl hover:bg-brand-hover transition-colors flex items-center gap-2"
                        >
                            {/* CHANGED: 이모지 제거 + 정산 정보 등록 의미 명확화 */}
                            <span>정산 정보 등록하고 프리미엄 시작하기</span>
                        </button>
                        <a
                            href={KAKAO_CHANNEL_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs text-ink3 hover:text-ink3 transition-colors underline"
                        >
                            문의사항은 카카오톡 채널로
                        </a>
                    </div>
                )}

                {/* CHANGED (2026-09-02): 신청하기 카드의 스크롤 목적지.
                    ⚠️ `loading` 밖에 둔다 — 앵커 존재가 패칭 상태에 매달리면, 카드는 보이는데
                       스크롤 목적지가 없는 구간이 생겨 탭이 조용히 no-op이 된다.
                    ⚠️ scroll-mt는 sticky 헤더(상단행 + 협찬관리 버튼 ≈ 145px) 높이만큼 필요하다.
                       부족하면 목적지가 헤더 뒤에 깔려 Stats Bar가 안 보인다. */}
                {!showContentView && userInfo?.premiumId && (
                    <div id="campaign-list" className="scroll-mt-40" />
                )}

                {!loading && !showContentView && userInfo?.premiumId && (
                    <>
                        {/* Stats Bar */}
                        {campaigns.length > 0 && (
                            <div className="flex gap-3 mb-4 overflow-x-auto pb-1 scrollbar-hide">
                                <div className="flex-1 min-w-[140px] bg-card border border-line rounded-xl p-4 flex flex-col justify-center">
                                    <span className="text-xs text-ink3 mb-1">전체 캠페인</span>
                                    <span className="text-xl font-bold text-ink">{campaigns.length}개</span>
                                </div>
                                <div className="flex-1 min-w-[140px] bg-card border border-line rounded-xl p-4 flex flex-col justify-center">
                                    <span className="text-xs text-ink3 mb-1">신청 가능</span>
                                    <span className="text-xl font-bold text-brand-strong">
                                        {openCampaignCount}개
                                    </span>
                                </div>
                            </div>
                        )}

                        {/* CHANGED: 적용된 정렬·필터 요약 바 — 항상 보이게(Baymard) + 탭하면 시트 열림 */}
                        {campaigns.length > 0 && (
                            <div className="flex items-center gap-2 mb-6 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none' }}>
                                <button
                                    onClick={() => setIsFilterSheetOpen(true)}
                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-full whitespace-nowrap bg-brand-bg text-brand-strong border border-brand/30 cursor-pointer hover:bg-brand-bg transition-colors"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h18M7 12h10M11 20h2" />
                                    </svg>
                                    {sortLabel(sortKey)}
                                </button>
                                {selectedLocation !== '전체' && (
                                    <button
                                        onClick={() => setSelectedLocation('전체')}
                                        className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-full whitespace-nowrap bg-subtle text-ink border border-line cursor-pointer hover:border-strong transition-colors"
                                    >
                                        {selectedLocation}
                                        <svg className="w-3 h-3 text-ink3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                        </svg>
                                    </button>
                                )}
                            </div>
                        )}

                        {filteredCampaigns.length > 0 && (() => {
                            const activeCampaigns = filteredCampaigns.filter(c => !c.isClosed);
                            const closedCampaigns = filteredCampaigns.filter(c => c.isClosed);

                            return (
                                <>
                                    {activeCampaigns.length > 0 && (
                                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                            {activeCampaigns.map((campaign) => (
                                                <CampaignCard key={campaign.id} campaign={campaign} channelTypes={userInfo?.channelTypes} />
                                            ))}
                                        </div>
                                    )}

                                    {closedCampaigns.length > 0 && (
                                        <div className={activeCampaigns.length > 0 ? 'mt-8' : ''}>
                                            <button
                                                onClick={() => setShowClosedCampaigns(previous => !previous)}
                                                className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-card border border-line rounded-xl text-ink3 hover:text-ink hover:border-strong transition-colors"
                                            >
                                                <span className="text-sm font-medium">
                                                    마감 캠페인 {closedCampaigns.length}개 {showClosedCampaigns ? '접기' : '보기'}
                                                </span>
                                                <svg
                                                    className={`w-4 h-4 transition-transform duration-200 ${showClosedCampaigns ? 'rotate-180' : ''}`}
                                                    fill="none"
                                                    stroke="currentColor"
                                                    viewBox="0 0 24 24"
                                                >
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                </svg>
                                            </button>

                                            {showClosedCampaigns && (
                                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-4">
                                                    {closedCampaigns.map((campaign) => (
                                                        <CampaignCard key={campaign.id} campaign={campaign} channelTypes={userInfo?.channelTypes} />
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            );
                        })()}

                        {/* CHANGED: 빈 상태 추가 — 캠페인 0개 또는 필터 결과 0이던 백지 화면 갭 메움 */}
                        {filteredCampaigns.length === 0 && (
                            <div className="flex flex-col items-center justify-center py-20 gap-5">
                                <Mascot expression="thinking" size={104} />
                                <div className="text-center">
                                    <h3 className="text-base font-bold text-ink mb-1.5">
                                        {selectedLocation !== '전체'
                                            ? `${selectedLocation} 캠페인이 없어요`
                                            : '진행 중인 캠페인이 없어요'}
                                    </h3>
                                    <p className="text-sm text-ink3 leading-relaxed">
                                        {selectedLocation !== '전체'
                                            ? '다른 지역을 둘러보거나 필터를 초기화해보세요'
                                            : '새 캠페인이 열리면 여기에 표시돼요'}
                                    </p>
                                </div>
                                {selectedLocation !== '전체' && (
                                    <button
                                        onClick={() => setSelectedLocation('전체')}
                                        className="px-5 py-2.5 bg-brand text-black font-bold text-sm rounded-full hover:bg-brand-hover transition-colors"
                                    >
                                        필터 초기화
                                    </button>
                                )}
                            </div>
                        )}

                        {/* CHANGED: 하단 스페이서 — 고정 정렬·필터 버튼이 마지막 카드 내용을 가리던 문제 해소 */}
                        <div className="h-24" aria-hidden />
                    </>
                )}

                {/* ──── 콘텐츠 뷰 (별도 화면) ──── */}
                {/* CHANGED: 탭이 아닌 헤더에서 진입하는 별도 뷰 */}
                {!loading && showContentView && (
                    <>
                        {/* 요약 + 제출 CTA */}
                        <div className="flex items-center justify-between mb-6">
                            <p className="text-sm text-ink3">
                                총 <span className="text-ink font-semibold">{contentUploads.length}건</span>의 콘텐츠
                            </p>
                            <button
                                onClick={() => setIsContentSubmitModalOpen(true)}
                                className="px-4 py-2 bg-brand text-black font-bold text-sm rounded-lg hover:bg-brand-hover transition-colors flex items-center gap-1.5"
                            >
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                {/* CHANGED: 용어 통일 '제출' → '전달' */}
                                콘텐츠 전달
                            </button>
                        </div>

                        {/* CHANGED: 연도별 그룹핑 — 올해 풀카드, 이전 연도 콤팩트 */}
                        {/* CHANGED: 로드 실패 시 빈 상태 대신 에러 + 재시도 (무음 처리 결함 수정) */}
                        {contentError && contentUploads.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-20 gap-5">
                                <Mascot expression="sorry" size={104} />
                                <div className="text-center">
                                    <h3 className="text-base font-bold text-ink mb-1.5">콘텐츠를 불러오지 못했어요</h3>
                                    <p className="text-sm text-ink3 leading-relaxed">
                                        잠시 후 다시 시도해주세요.<br />계속되면 카카오톡 채널로 문의해주세요.
                                    </p>
                                </div>
                                <button
                                    onClick={() => fetchContentUploads()}
                                    className="px-5 py-2.5 bg-brand text-black font-bold text-sm rounded-full hover:bg-brand-hover transition-colors"
                                >
                                    다시 시도
                                </button>
                            </div>
                        ) : contentUploads.length > 0 ? (
                            (() => {
                                const currentYear = new Date().getFullYear().toString();
                                const thisYearUploads = contentUploads.filter(u => u.uploadDate?.startsWith(currentYear));
                                const pastUploads = contentUploads.filter(u => !u.uploadDate?.startsWith(currentYear));

                                // 이전 연도를 연도별로 그룹핑
                                const pastByYear: Record<string, typeof pastUploads> = {};
                                pastUploads.forEach(u => {
                                    const year = u.uploadDate?.slice(0, 4) || '기타';
                                    if (!pastByYear[year]) pastByYear[year] = [];
                                    pastByYear[year].push(u);
                                });
                                const pastYears = Object.keys(pastByYear).sort((a, b) => b.localeCompare(a));

                                return (
                                    <div className="space-y-6">
                                        {/* 올해 콘텐츠 — 풀 카드 */}
                                        {thisYearUploads.length > 0 && (
                                            <div className="space-y-3">
                                                <p className="text-xs text-ink3 font-medium">{currentYear}년</p>
                                                <div className="space-y-4">
                                                    {thisYearUploads.map((upload) => (
                                                        <ContentCard key={upload.id} content={upload} />
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* 이전 연도 — 콤팩트 row */}
                                        {pastYears.map(year => (
                                            <div key={year} className="space-y-2">
                                                <p className="text-xs text-ink3 font-medium">{year}년</p>
                                                <div className="space-y-1.5">
                                                    {pastByYear[year].map((upload) => (
                                                        <ContentCardCompact key={upload.id} content={upload} />
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                );
                            })()
                        ) : (
                            // CHANGED: 빈 상태에 CTA 버튼 추가 + 용어 통일 '제출' → '전달'
                            <div className="flex flex-col items-center justify-center py-20 gap-5">
                                {/* CHANGED: 폴더 SVG → 두리번거리는 캠냥이 마스코트 */}
                                <Mascot expression="curious" size={104} />
                                <div className="text-center">
                                    <h3 className="text-base font-bold text-ink mb-1.5">아직 전달한 콘텐츠가 없어요</h3>
                                    <p className="text-sm text-ink3 leading-relaxed">
                                        협찬 후 업로드한 콘텐츠를<br />여기서 관리할 수 있어요
                                    </p>
                                </div>
                                <button
                                    onClick={() => setIsContentSubmitModalOpen(true)}
                                    className="mt-2 px-5 py-2.5 bg-brand text-black font-bold text-sm rounded-lg hover:bg-brand-hover transition-colors flex items-center gap-1.5"
                                >
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                    </svg>
                                    콘텐츠 전달하기
                                </button>
                            </div>
                        )}
                    </>
                )}
            </main>

            <CheckinModal
                isOpen={isCheckinModalOpen}
                onClose={() => {
                    setIsCheckinModalOpen(false);
                    // CHANGED: 모달 안에서 입실일을 등록/취소했을 수 있으므로 닫을 때 뱃지 카운트 재계산
                    fetchPendingCheckinCount();
                }}
            />
            {/* CHANGED: 콘텐츠 제출 모달 */}
            {userInfo && (
                <ContentSubmitModal
                    isOpen={isContentSubmitModalOpen}
                    onClose={() => setIsContentSubmitModalOpen(false)}
                    onSubmitSuccess={fetchContentUploads}
                    userInfo={{
                        creatorId: userInfo.creatorId,
                        channelName: userInfo.channelName,
                        premiumId: userInfo.premiumId,
                        channelTypes: userInfo.channelTypes // CHANGED: 공동작업 인스타 채널 판단용
                    }}
                />
            )}

            {/* CHANGED: 캠페인 뷰 전용 — sticky 정렬·필터 버튼 + 바텀시트 */}
            {!loading && !showContentView && userInfo?.premiumId && campaigns.length > 0 && (
                <>
                    <button
                        onClick={() => setIsFilterSheetOpen(true)}
                        className="fixed left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-5 py-3 bg-brand text-black font-bold text-sm rounded-full shadow-lg shadow-black/10 hover:bg-brand-hover transition-colors cursor-pointer"
                        style={{ bottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h18M7 12h10M11 20h2" />
                        </svg>
                        정렬·필터
                        {selectedLocation !== '전체' && <span className="w-1.5 h-1.5 rounded-full bg-black" />}
                    </button>

                    <FilterSortSheet
                        isOpen={isFilterSheetOpen}
                        onClose={() => setIsFilterSheetOpen(false)}
                        sortKey={sortKey}
                        selectedLocation={selectedLocation}
                        locationCounts={locationCounts}
                        totalCount={campaigns.length}
                        onApply={(nextSort, nextLocation) => {
                            setSortKey(nextSort);
                            setSelectedLocation(nextLocation);
                        }}
                    />
                </>
            )}
        </div>
    );
}
