// page.tsx - 스테이 협찬 (펜션·글램핑·카라반 업체 쿠폰 = 1박 무료)
// 스펙: docs/superpowers/specs/2026-12-16-stay-friendly-portal-design.md §9
// ⚠️ 크리에이터에게 나가는 문구는 lib/stayRules.ts에 있다. 여기엔 배치와 표현만 둔다.
'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import StayCampaignCard from '@/components/StayCampaignCard';
import StayApplyModal from '@/components/StayApplyModal';
import StayApplicationCard from '@/components/StayApplicationCard';
import { kstYmd, STAY_NOTICE_LINES } from '@/lib/stayRules';
import type { StayApplication, StayCampaign } from '@/types';

export default function StayPage() {
    const router = useRouter();
    const [campaigns, setCampaigns] = useState<StayCampaign[]>([]);
    const [myAppliedCampaignIds, setMyAppliedCampaignIds] = useState<string[]>([]);
    const [applications, setApplications] = useState<StayApplication[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [applyTarget, setApplyTarget] = useState<StayCampaign | null>(null);
    // 자동 취소 D-N·콘텐츠 대기 판정 기준 시각 — 1분마다 다시 그린다(일 단위라 그 이상 촘촘할 이유가 없다)
    const [nowIso, setNowIso] = useState(() => new Date().toISOString());

    useEffect(() => {
        const timer = setInterval(() => setNowIso(new Date().toISOString()), 60_000);
        return () => clearInterval(timer);
    }, []);

    const load = useCallback(async () => {
        try {
            const [campaignResponse, myResponse] = await Promise.all([
                fetch('/api/stay/campaigns'),
                fetch('/api/stay/applications/my'),
            ]);
            if (campaignResponse.status === 401 || myResponse.status === 401) {
                router.push('/login');
                return;
            }
            const myData = await myResponse.json();
            if (!myResponse.ok) {
                setLoadError(myData?.error || '내 스테이 신청을 불러오지 못했어요.');
                return;
            }
            setApplications(myData.applications || []);

            // 강등 등으로 목록 자격이 없으면 목록만 비운다 — 이미 받은 코드·입실일 관리는 계속 돼야 한다(Review Focus 4)
            if (campaignResponse.status === 403) {
                setCampaigns([]);
                setMyAppliedCampaignIds([]);
                if ((myData.applications || []).length === 0) router.push('/dashboard');
                setLoadError('');
                return;
            }
            const campaignData = await campaignResponse.json();
            if (!campaignResponse.ok) {
                setLoadError(campaignData?.error || '스테이 협찬을 불러오지 못했어요.');
                return;
            }
            setCampaigns(campaignData.campaigns || []);
            setMyAppliedCampaignIds(campaignData.myAppliedCampaignIds || []);
            setLoadError('');
        } catch (error) {
            console.error('Failed to load stay page', error);
            setLoadError('스테이 협찬을 불러오지 못했어요. 잠시 후 다시 시도해주세요.');
        } finally {
            setLoading(false);
        }
    }, [router]);

    useEffect(() => { load(); }, [load]);

    const showMyCode = (stayCampaignId: string) => {
        const target = applications.find((application) => application.stayCampaignId === stayCampaignId);
        if (target) document.getElementById(`stay-application-${target.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };

    const todayYmd = kstYmd(nowIso);

    return (
        <div className="min-h-screen bg-page">
            <header className="sticky top-0 z-10 bg-page/95 backdrop-blur border-b border-line">
                <div className="max-w-md mx-auto px-4 h-14 flex items-center gap-2">
                    <button type="button" onClick={() => router.push('/dashboard')} className="text-ink2 text-lg px-1" aria-label="뒤로">‹</button>
                    <h1 className="text-base font-bold text-ink">스테이 협찬</h1>
                </div>
            </header>

            <main className="max-w-md mx-auto px-4 py-5 flex flex-col gap-4">
                <section className="bg-brand-bg border border-brand/30 rounded-xl px-4 py-3" aria-label="스테이 협찬 안내">
                    <p className="text-sm font-bold text-ink mb-1.5">펜션·글램핑 1박 무료 쿠폰</p>
                    <ul className="flex flex-col gap-1">
                        {STAY_NOTICE_LINES.map((line) => (
                            <li key={line} className="text-xs text-ink2 flex gap-1.5">
                                <span aria-hidden="true" className="text-brand-strong">•</span>
                                <span>{line}</span>
                            </li>
                        ))}
                    </ul>
                </section>

                {loading ? (
                    <p className="text-sm text-ink3 text-center py-16">불러오는 중...</p>
                ) : loadError ? (
                    <div className="bg-card border border-line rounded-xl p-6 flex flex-col items-center gap-3">
                        <p className="text-sm text-ink2 text-center">{loadError}</p>
                        <button type="button" onClick={() => { setLoading(true); load(); }} className="bg-subtle text-ink text-sm rounded-lg px-4 py-2">
                            다시 불러오기
                        </button>
                    </div>
                ) : (
                    <>
                        {applications.length > 0 && (
                            <section aria-labelledby="stay-my-title" className="flex flex-col gap-2.5">
                                <h2 id="stay-my-title" className="text-sm font-bold text-ink">내 스테이 신청</h2>
                                {applications.map((application) => (
                                    <StayApplicationCard
                                        key={application.id}
                                        application={application}
                                        todayYmd={todayYmd}
                                        nowIso={nowIso}
                                        onChanged={load}
                                    />
                                ))}
                            </section>
                        )}

                        <section aria-labelledby="stay-list-title" className="flex flex-col gap-2.5">
                            <h2 id="stay-list-title" className="text-sm font-bold text-ink">모집 중인 숙소</h2>
                            {campaigns.length === 0 ? (
                                <p className="bg-card border border-line rounded-xl p-6 text-sm text-ink2 text-center">
                                    지금 모집 중인 숙소가 없어요. 새 숙소가 열리면 대시보드에 표시돼요.
                                </p>
                            ) : (
                                campaigns.map((campaign) => (
                                    <StayCampaignCard
                                        key={campaign.id}
                                        campaign={campaign}
                                        applied={myAppliedCampaignIds.includes(campaign.id)}
                                        onApply={() => setApplyTarget(campaign)}
                                        onShowCode={() => showMyCode(campaign.id)}
                                    />
                                ))
                            )}
                        </section>
                    </>
                )}
            </main>

            {applyTarget && (
                <StayApplyModal
                    campaign={applyTarget}
                    onClose={() => setApplyTarget(null)}
                    onApplied={load}
                />
            )}
        </div>
    );
}
