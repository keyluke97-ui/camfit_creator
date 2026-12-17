import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { updateStayCheckin, verifyStayApplicationOwnership } from '@/lib/airtable';
import { isAirtableRecordId, isValidYmd, isStayCheckInDateAllowed, kstYmd, STAY_INVALID_STATE_MESSAGE, STAY_PAST_CHECKIN_MESSAGE } from '@/lib/stayRules';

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

const ROOM_MAX_LENGTH = 50;

/** PATCH { applicationId, checkInDate, room } — 입실일·객실 등록(→ 방문 예정). 본인 신청만. */
export async function PATCH(request: NextRequest) {
    try {
        const session = await readSession(request);
        if (!session) return NextResponse.json(UNAUTHORIZED, { status: 401 });
        const { creatorId } = session;

        const body = await request.json().catch(() => null);
        const applicationId = body?.applicationId;
        const checkInDate = body?.checkInDate;
        const room = typeof body?.room === 'string' ? body.room.trim() : '';
        if (!isAirtableRecordId(applicationId) || !isValidYmd(checkInDate) || !room || room.length > ROOM_MAX_LENGTH) {
            return NextResponse.json({ error: '입실일과 객실을 확인해 주세요.' }, { status: 400 });
        }
        // CHANGED (2026-12-16 최종 리뷰 M4): 지난 날짜 입실일 거부 — 받으면 카드가 곧바로 '콘텐츠 대기'가 돼 변경·취소가 막힌다
        if (!isStayCheckInDateAllowed(checkInDate, kstYmd(new Date().toISOString()))) {
            return NextResponse.json({ error: STAY_PAST_CHECKIN_MESSAGE }, { status: 400 });
        }

        if (!(await verifyStayApplicationOwnership(applicationId, creatorId))) {
            return NextResponse.json({ error: '본인 신청만 수정할 수 있어요.' }, { status: 403 });
        }

        await updateStayCheckin(applicationId, checkInDate, room);
        return NextResponse.json({ success: true });
    } catch (error) {
        if (error instanceof Error && error.message === 'INVALID_STATE') {
            return NextResponse.json({ error: STAY_INVALID_STATE_MESSAGE, code: 'INVALID_STATE' }, { status: 409 });
        }
        console.error('[PATCH /api/stay/applications/checkin]', error);
        return NextResponse.json({ error: `입실일 등록 중 오류가 발생했어요. ${RETRY_SUFFIX}` }, { status: 500 });
    }
}
