// StayApplyModal.tsx - 스테이 쿠폰 받기 (확인 3개 → 신청 → 코드)
// ⚠️ 문구는 lib/stayRules.ts. 실패 문장은 서버가 준 것을 그대로 쓴다(STAY_ERROR_MESSAGES) — 두 곳이 어긋나지 않게.
'use client';

import { useRef, useState } from 'react';
import { buildCouponDeepLink } from '@/lib/constants';
import { STAY_APPLY_CONFIRMS, STAY_CODE_HINT, stayDiscountLabel } from '@/lib/stayRules';
import type { StayCampaign } from '@/types';

interface StayApplyModalProps {
    campaign: StayCampaign;
    onClose: () => void;
    /** 신청 성공 후 목록·내 신청 새로고침 */
    onApplied: () => void;
}

export default function StayApplyModal({ campaign, onClose, onApplied }: StayApplyModalProps) {
    const [checks, setChecks] = useState<boolean[]>(STAY_APPLY_CONFIRMS.map(() => false));
    const [isSubmitting, setIsSubmitting] = useState(false);
    // state는 다음 렌더에야 바뀐다 — 빠른 두 번 탭이 같은 렌더에서 두 번 들어오는 걸 ref로 막는다
    const isSubmittingRef = useRef(false);
    const [error, setError] = useState('');
    const [couponCode, setCouponCode] = useState('');
    const [isCopied, setIsCopied] = useState(false);

    const allChecked = checks.every(Boolean);

    const toggle = (index: number) => {
        setChecks((previous) => previous.map((value, i) => (i === index ? !value : value)));
    };

    const submit = async () => {
        if (!allChecked || isSubmittingRef.current) return;
        isSubmittingRef.current = true;
        setIsSubmitting(true);
        setError('');
        try {
            const response = await fetch('/api/stay/apply', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ stayCampaignId: campaign.id }),
            });
            const data = await response.json();
            if (!response.ok) {
                setError(data?.error || '신청하지 못했어요. 잠시 후 다시 시도해주세요.');
                isSubmittingRef.current = false; // 실패는 재시도 가능
                return;
            }
            setCouponCode(data.couponCode);
            onApplied();
            // 성공 후엔 잠금을 풀지 않는다 — 같은 모달에서 다시 신청할 길이 없어야 한다
        } catch (submitError) {
            console.error('Stay apply failed', submitError);
            setError('신청하지 못했어요. 잠시 후 다시 시도해주세요.');
            isSubmittingRef.current = false;
        } finally {
            setIsSubmitting(false);
        }
    };

    const copyCode = async () => {
        try {
            await navigator.clipboard.writeText(couponCode);
            setIsCopied(true);
            setTimeout(() => setIsCopied(false), 2000);
        } catch (copyError) {
            console.error('Failed to copy', copyError);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-4" role="dialog" aria-modal="true" aria-labelledby="stay-apply-title">
            <div className="bg-card border border-line rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto shadow-2xl">
                <div className="p-5 border-b border-line flex justify-between items-start gap-3">
                    <div className="min-w-0">
                        <h2 id="stay-apply-title" className="text-base font-bold text-ink truncate">{campaign.name}</h2>
                        <p className="text-xs text-brand-strong font-bold mt-0.5">{stayDiscountLabel(campaign.weekendOpen)}</p>
                    </div>
                    <button type="button" onClick={onClose} className="text-ink3 text-xl leading-none px-1" aria-label="닫기">×</button>
                </div>

                {couponCode ? (
                    <div className="p-5 flex flex-col gap-3">
                        <p className="text-sm text-ink2">쿠폰 코드</p>
                        <div className="flex items-center gap-2">
                            <span className="flex-1 bg-subtle rounded-lg px-3 py-2.5 font-mono text-base font-bold text-ink tracking-wide break-all">{couponCode}</span>
                            <button type="button" onClick={copyCode} className="shrink-0 bg-subtle text-ink text-sm font-bold rounded-lg px-3 py-2.5 hover:bg-subtle-hover transition-colors">
                                {isCopied ? '복사됨' : '복사'}
                            </button>
                        </div>
                        <a
                            href={buildCouponDeepLink(couponCode)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block text-center bg-brand text-black text-sm font-bold rounded-lg py-3 hover:bg-brand-hover transition-colors"
                        >
                            캠핏 앱에 쿠폰 등록하기
                        </a>
                        <p className="text-xs text-ink2">{STAY_CODE_HINT}</p>
                        <button type="button" onClick={onClose} className="bg-subtle text-ink text-sm rounded-lg py-2.5 hover:bg-subtle-hover transition-colors">
                            닫기
                        </button>
                    </div>
                ) : (
                    <div className="p-5 flex flex-col gap-3">
                        <p className="text-sm font-bold text-ink">쿠폰을 받기 전에 확인해 주세요</p>
                        <ul className="flex flex-col gap-2">
                            {STAY_APPLY_CONFIRMS.map((line, index) => (
                                <li key={line}>
                                    <label className="flex items-start gap-2.5 bg-subtle rounded-lg px-3 py-2.5 cursor-pointer">
                                        <input
                                            type="checkbox"
                                            checked={checks[index]}
                                            onChange={() => toggle(index)}
                                            className="mt-0.5 h-4 w-4 accent-brand shrink-0"
                                        />
                                        <span className="text-sm text-ink">{line}</span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                        {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
                        <button
                            type="button"
                            onClick={submit}
                            disabled={!allChecked || isSubmitting}
                            className="bg-brand text-black text-sm font-bold rounded-lg py-3 hover:bg-brand-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            {isSubmitting ? '쿠폰 받는 중...' : '쿠폰 받기'}
                        </button>
                        {/* CHANGED (2026-12-16 최종 리뷰 M7): 스펙 §6③ — 7일 규칙은 쿠폰 받기 "아래"에서, 받기 전에 알려준다 */}
                        <p className="text-xs text-ink2 text-center">{STAY_CODE_HINT}</p>
                    </div>
                )}
            </div>
        </div>
    );
}
