// StayApplicationCard.tsx - 내 스테이 신청 1건 (코드 · 입실일 · 취소 · 콘텐츠 전달)
// ⚠️ 표시 상태·D-N·문구는 lib/stayRules.ts가 정한다. 여기엔 표현과 입력만 둔다.
'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { buildCouponDeepLink } from '@/lib/constants';
import {
    autoCancelDaysLeft,
    resolveStayStatusView,
    STAY_CANCEL_REASONS,
    STAY_CODE_HINT,
    stayAutoCancelWarning,
} from '@/lib/stayRules';
import type { StayApplication, StayStatusView } from '@/types';

interface StayApplicationCardProps {
    application: StayApplication;
    /** KST 오늘 'YYYY-MM-DD' — 콘텐츠 대기 판정 */
    todayYmd: string;
    /** 현재 시각 ISO — 자동 취소 D-N 계산 */
    nowIso: string;
    /** 입실일 등록·취소 후 새로고침 */
    onChanged: () => void;
}

const STATUS_BADGE_CLASS: Record<StayStatusView, string> = {
    '예약 전': 'bg-amber-50 text-amber-700',
    '방문 예정': 'bg-brand-bg text-brand-strong',
    '콘텐츠 대기': 'bg-blue-50 text-blue-700',
    '완료': 'bg-subtle text-ink2',
    '노쇼': 'bg-red-50 text-red-700',
};

export default function StayApplicationCard({ application, todayYmd, nowIso, onChanged }: StayApplicationCardProps) {
    const router = useRouter();
    const view = resolveStayStatusView({
        status: application.status,
        checkInDate: application.checkInDate,
        contentCount: application.contentCount,
        todayYmd,
    });
    const [isCopied, setIsCopied] = useState(false);
    const [mode, setMode] = useState<'idle' | 'checkin' | 'cancel'>('idle');
    const [checkInDate, setCheckInDate] = useState(application.checkInDate);
    const [room, setRoom] = useState(application.room);
    const [cancelReason, setCancelReason] = useState<string>('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const warning = view === '예약 전' ? stayAutoCancelWarning(autoCancelDaysLeft(application.appliedAt, nowIso)) : null;
    const canEditCheckin = view === '예약 전' || view === '방문 예정';
    const canCancel = view === '예약 전' || view === '방문 예정';

    const copyCode = async () => {
        try {
            await navigator.clipboard.writeText(application.couponCode);
            setIsCopied(true);
            setTimeout(() => setIsCopied(false), 2000);
        } catch (copyError) {
            console.error('Failed to copy', copyError);
        }
    };

    const send = async (path: string, body: Record<string, string>) => {
        if (saving) return;
        setSaving(true);
        setError('');
        try {
            const response = await fetch(path, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ applicationId: application.id, ...body }),
            });
            const data = await response.json();
            if (!response.ok) {
                setError(data?.error || '처리하지 못했어요. 잠시 후 다시 시도해주세요.');
                return;
            }
            setMode('idle');
            onChanged();
        } catch (sendError) {
            console.error('Stay application update failed', sendError);
            setError('처리하지 못했어요. 잠시 후 다시 시도해주세요.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <article id={`stay-application-${application.id}`} className="bg-card border border-line rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3">
                <h3 className="text-[15px] font-bold text-ink min-w-0 truncate">{application.campaignName}</h3>
                <span className={`shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 ${STATUS_BADGE_CLASS[view]}`}>{view}</span>
            </div>

            {warning && <p className="text-xs font-bold text-amber-700" role="status">{warning}</p>}

            {application.checkInDate && (
                <p className="text-xs text-ink2">
                    입실 {application.checkInDate}{application.room ? ` · ${application.room}` : ''}
                </p>
            )}

            {application.couponCode && view !== '완료' && view !== '노쇼' && (
                <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                        <span className="flex-1 bg-subtle rounded-lg px-3 py-2 font-mono text-sm font-bold text-ink tracking-wide break-all">{application.couponCode}</span>
                        <button type="button" onClick={copyCode} className="shrink-0 bg-subtle text-ink text-xs font-bold rounded-lg px-3 py-2 hover:bg-subtle-hover transition-colors">
                            {isCopied ? '복사됨' : '복사'}
                        </button>
                    </div>
                    <a
                        href={buildCouponDeepLink(application.couponCode)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-bold text-brand-strong underline underline-offset-2"
                    >
                        캠핏 앱에 쿠폰 등록하기
                    </a>
                    {view === '예약 전' && <p className="text-xs text-ink3">{STAY_CODE_HINT}</p>}
                </div>
            )}

            {mode === 'checkin' && (
                <div className="flex flex-col gap-2 bg-subtle rounded-lg p-3">
                    <div className="flex gap-2">
                        <label className="flex-1 flex flex-col gap-1 text-xs text-ink2">
                            입실일
                            <input
                                type="date"
                                min={todayYmd} // CHANGED (2026-12-16 최종 리뷰 M4): 지난 날짜는 고를 수 없게 (서버도 400)
                                value={checkInDate}
                                onChange={(event) => setCheckInDate(event.target.value)}
                                className="w-full h-10 bg-card border border-line rounded-lg px-3 text-ink text-sm focus:border-brand outline-none"
                            />
                        </label>
                        <label className="flex-1 flex flex-col gap-1 text-xs text-ink2">
                            객실
                            <input
                                type="text"
                                value={room}
                                maxLength={50}
                                placeholder="예: 별채 101호"
                                onChange={(event) => setRoom(event.target.value)}
                                className="w-full h-10 bg-card border border-line rounded-lg px-3 text-ink text-sm focus:border-brand outline-none"
                            />
                        </label>
                    </div>
                    <div className="flex gap-2">
                        <button type="button" onClick={() => setMode('idle')} className="flex-1 bg-card border border-line text-ink text-sm rounded-lg py-2">닫기</button>
                        <button
                            type="button"
                            disabled={!checkInDate || !room.trim() || saving}
                            onClick={() => send('/api/stay/applications/checkin', { checkInDate, room: room.trim() })}
                            className="flex-1 bg-brand text-black text-sm font-bold rounded-lg py-2 hover:bg-brand-hover transition-colors disabled:opacity-40"
                        >
                            {saving ? '저장 중...' : '저장'}
                        </button>
                    </div>
                </div>
            )}

            {mode === 'cancel' && (
                <div className="flex flex-col gap-2 bg-subtle rounded-lg p-3">
                    <p className="text-xs font-bold text-ink">취소 사유를 골라 주세요</p>
                    <div className="flex flex-wrap gap-1.5">
                        {STAY_CANCEL_REASONS.map((reason) => (
                            <button
                                key={reason}
                                type="button"
                                onClick={() => setCancelReason(reason)}
                                aria-pressed={cancelReason === reason}
                                className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${
                                    cancelReason === reason ? 'bg-ink text-white border-ink' : 'bg-card text-ink2 border-line'
                                }`}
                            >
                                {reason}
                            </button>
                        ))}
                    </div>
                    <div className="flex gap-2">
                        <button type="button" onClick={() => setMode('idle')} className="flex-1 bg-card border border-line text-ink text-sm rounded-lg py-2">닫기</button>
                        <button
                            type="button"
                            disabled={!cancelReason || saving}
                            onClick={() => send('/api/stay/applications/status', { reason: cancelReason })}
                            className="flex-1 bg-red-500 text-white text-sm font-bold rounded-lg py-2 disabled:opacity-40"
                        >
                            {saving ? '취소 중...' : '신청 취소'}
                        </button>
                    </div>
                </div>
            )}

            {error && <p className="text-xs text-red-700" role="alert">{error}</p>}

            {mode === 'idle' && (
                <div className="flex gap-2">
                    {view === '콘텐츠 대기' && (
                        <button
                            type="button"
                            onClick={() => router.push('/dashboard?tab=content')}
                            className="flex-1 bg-brand text-black text-sm font-bold rounded-lg py-2.5 hover:bg-brand-hover transition-colors"
                        >
                            콘텐츠 전달하기
                        </button>
                    )}
                    {canEditCheckin && (
                        <button
                            type="button"
                            onClick={() => setMode('checkin')}
                            className={`flex-1 text-sm font-bold rounded-lg py-2.5 transition-colors ${
                                view === '예약 전' ? 'bg-brand text-black hover:bg-brand-hover' : 'bg-subtle text-ink hover:bg-subtle-hover'
                            }`}
                        >
                            {view === '예약 전' ? '입실일 등록' : '입실일 변경'}
                        </button>
                    )}
                    {canCancel && (
                        <button
                            type="button"
                            onClick={() => setMode('cancel')}
                            className="shrink-0 bg-card border border-line text-ink2 text-sm rounded-lg px-3 py-2.5"
                        >
                            취소
                        </button>
                    )}
                </div>
            )}
        </article>
    );
}
