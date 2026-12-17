import { NextRequest, NextResponse } from 'next/server';
import { jwtVerify } from 'jose';
import { getMyStayApplications } from '@/lib/airtable';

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

/** GET — 내 스테이 신청(취소 제외). 등급을 보지 않는다: 강등돼도 이미 받은 코드·입실일은 계속 봐야 한다. */
export async function GET(request: NextRequest) {
    try {
        const session = await readSession(request);
        if (!session) return NextResponse.json(UNAUTHORIZED, { status: 401 });
        const { creatorId } = session;

        const applications = await getMyStayApplications(creatorId);
        if (applications === null) throw new Error('내 스테이 신청 조회 실패');
        return NextResponse.json({ applications });
    } catch (error) {
        console.error('[GET /api/stay/applications/my]', error);
        return NextResponse.json({ error: `내 스테이 신청을 불러오지 못했어요. ${RETRY_SUFFIX}` }, { status: 500 });
    }
}
