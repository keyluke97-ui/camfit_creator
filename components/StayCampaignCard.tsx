// StayCampaignCard.tsx - 스테이 협찬 업체 카드 (목록)
// ⚠️ 쿠폰코드는 이 카드에 오지 않는다 — 목록 응답에서 빠져 있다(신청 성공·내 신청에서만).
'use client';

import { stayDiscountLabel } from '@/lib/stayRules';
import type { StayCampaign } from '@/types';

interface StayCampaignCardProps {
    campaign: StayCampaign;
    /** 이미 신청한 업체 — 쿠폰 받기 대신 내 신청으로 안내 */
    applied: boolean;
    onApply: () => void;
    onShowCode: () => void;
}

/** 'YYYY-MM-DD' → '2027.6.4' (6개월 협찬이라 해를 넘기므로 연도까지 쓴다) */
function formatEndDate(ymd: string): string {
    const [year, month, day] = ymd.split('-').map(Number);
    if (!year || !month || !day) return ymd;
    return `${year}.${month}.${day}`;
}

export default function StayCampaignCard({ campaign, applied, onApply, onShowCode }: StayCampaignCardProps) {
    const isClosed = campaign.state === '마감';
    const meta = [campaign.region, campaign.stayType].filter(Boolean).join(' · ');

    return (
        <article className={`bg-card border border-line rounded-lg p-4 transition-colors ${isClosed ? 'opacity-60' : 'hover:border-brand'}`}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="text-[15px] font-bold text-ink truncate">{campaign.name}</h3>
                    {meta && <p className="text-xs text-ink2 mt-0.5">{meta}</p>}
                </div>
                {isClosed ? (
                    <span className="shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 bg-black/80 text-white">마감</span>
                ) : (
                    <span className="shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 bg-brand-bg text-brand-strong border border-brand/30">
                        남은 자리 {campaign.remaining}
                    </span>
                )}
            </div>

            <p className="text-sm font-bold text-brand-strong mt-2.5">{stayDiscountLabel(campaign.weekendOpen)}</p>
            {campaign.endDate && <p className="text-xs text-ink3 mt-0.5">~{formatEndDate(campaign.endDate)}까지</p>}

            {applied ? (
                <button
                    type="button"
                    onClick={onShowCode}
                    className="w-full mt-3 bg-subtle text-ink text-sm font-bold rounded-lg py-2.5 hover:bg-subtle-hover transition-colors"
                >
                    신청 완료 · 코드 보기
                </button>
            ) : !isClosed && (
                <button
                    type="button"
                    onClick={onApply}
                    className="w-full mt-3 bg-brand text-black text-sm font-bold rounded-lg py-2.5 hover:bg-brand-hover transition-colors"
                >
                    쿠폰 받기
                </button>
            )}
        </article>
    );
}
