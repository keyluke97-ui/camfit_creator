// OfferTrackClosedNotice.tsx - 제안받기를 내려둔 동안 프로필 · 받은 제안 화면에 대신 보이는 안내
// 진입 카드는 숨겨지지만, 즐겨찾기나 옛 링크로 직접 들어오는 사람이 있어 빈 화면 대신 이유를 알려준다.
import { KAKAO_CHANNEL_URL } from '@/lib/constants';
import { OFFER_TRACK_CLOSED_NOTICE } from '@/lib/sponsorshipTrackRules';

interface OfferTrackClosedNoticeProps {
    onBack: () => void;
}

export default function OfferTrackClosedNotice({ onBack }: OfferTrackClosedNoticeProps) {
    return (
        <div className="bg-card border border-line rounded-xl p-8 flex flex-col items-center gap-2">
            <p className="text-sm font-bold text-ink">{OFFER_TRACK_CLOSED_NOTICE.title}</p>
            <p className="text-xs text-ink2 text-center leading-relaxed">
                {OFFER_TRACK_CLOSED_NOTICE.kept}
                <br />
                {OFFER_TRACK_CLOSED_NOTICE.contact}
            </p>
            <button
                type="button"
                onClick={onBack}
                className="mt-2 h-11 px-4 bg-brand text-black font-bold rounded-lg hover:bg-brand-hover transition-colors text-sm"
            >
                협찬 신청하러 가기
            </button>
            <a
                href={KAKAO_CHANNEL_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-medium text-ink2 underline px-2 py-2"
            >
                카카오톡 채널로 문의하기
            </a>
        </div>
    );
}
