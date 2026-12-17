import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { applyStay, getCreatorTier } from '@/lib/airtable';
import { isAirtableRecordId, isStayApplyError, isStayEligibleTier, STAY_ERROR_MESSAGES, STAY_ERROR_STATUS } from '@/lib/stayRules';

// CHANGED: 스테이 협찬 신규 라우트 — 미들웨어 밖(/api/**)이라 여기서 JWT를 직접 검증한다
if (!process.env.NEXTAUTH_SECRET) {
    throw new Error('NEXTAUTH_SECRET 환경변수가 설정되지 않았습니다.');
}
const JWT_SECRET = new TextEncoder().encode(process.env.NEXTAUTH_SECRET);

/** 쿠키 JWT의 creatorId·채널명. 없거나 무효면 null (→ 401). 등급(tier)은 일부러 꺼내지 않는다 — 7일 묵을 수 있다. */
async function readSession(request: NextRequest): Promise<{ creatorId: string; channelName: string } | null> {
    const token = request.cookies.get('auth-token')?.value;
    if (!token) return null;
    try {
        const { payload } = await jwtVerify(token, JWT_SECRET);
        if (typeof payload.creatorId !== 'string' || !payload.creatorId) return null;
        return { creatorId: payload.creatorId, channelName: typeof payload.channelName === 'string' ? payload.channelName : '' };
    } catch (error) {
        console.error('[stay] JWT 검증 실패:', (error as Error).message);
        return null;
    }
}

const UNAUTHORIZED = { error: '로그인이 필요해요.' };
const RETRY_SUFFIX = '잠시 후 다시 시도해주세요. 계속되면 카카오톡 채널로 문의해주세요.';

/** POST { stayCampaignId } → { applicationId, couponCode } | { error, code } */
export async function POST(request: NextRequest) {
    try {
        const session = await readSession(request);
        if (!session) return NextResponse.json(UNAUTHORIZED, { status: 401 });
        const { creatorId } = session;

        // 등급 1차 방어 — applyStay 안에서도 다시 본다(사전 판정). JWT tier는 7일 묵을 수 있어 쓰지 않는다.
        const tier = await getCreatorTier(creatorId);
        if (!isStayEligibleTier(tier)) {
            return NextResponse.json({ error: STAY_ERROR_MESSAGES.NOT_ELIGIBLE, code: 'NOT_ELIGIBLE' }, { status: 403 });
        }

        const body = await request.json().catch(() => null);
        const stayCampaignId = body?.stayCampaignId;
        if (!isAirtableRecordId(stayCampaignId)) {
            return NextResponse.json({ error: '신청할 업체를 다시 선택해 주세요.' }, { status: 400 });
        }

        // 채널명은 신청 행의 사람이 읽는 표시값 — 소유권 판정엔 쓰지 않는다
        const result = await applyStay({ stayCampaignId, creatorId, channelName: session.channelName });
        return NextResponse.json(result);
    } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (isStayApplyError(message)) {
            return NextResponse.json({ error: STAY_ERROR_MESSAGES[message], code: message }, { status: STAY_ERROR_STATUS[message] });
        }
        console.error('[POST /api/stay/apply]', error);
        return NextResponse.json({ error: `신청 중 오류가 발생했어요. ${RETRY_SUFFIX}` }, { status: 500 });
    }
}
