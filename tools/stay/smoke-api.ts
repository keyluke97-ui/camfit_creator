// tools/stay/smoke-api.ts
// /api/stay 5개 라우트 실측 — 개발 서버(localhost)에 테스트 계정 JWT를 직접 서명해 호출한다.
// 토큰은 이 프로세스 안에서만 쓰고 출력하지 않는다.
// ⚠️ (2026-12-17) Task 0 테스트 데이터(테스트 크리에이터 2명·테스트 업체)는 오픈 후 정리돼 없다 — 다시 돌리려면 테스트 데이터부터 새로 만들 것
// 실행: npx tsx --env-file=.env.local tools/stay/smoke-api.ts [baseUrl]            ← 읽기·거절만 (Airtable 쓰기 없음)
//       npx tsx --env-file=.env.local tools/stay/smoke-api.ts [baseUrl] --write    ← ⚠️ 승인 후: 신청·입실일·취소·강등·콘텐츠 제출 흐름 (끝나면 테스트 신청·업로드 레코드 삭제)

import Airtable from 'airtable';
import { SignJWT } from 'jose';

const args = process.argv.slice(2);
const writeMode = args.includes('--write');
const baseUrl = args.find((arg) => arg.startsWith('http')) ?? 'http://localhost:3000';
const campaignId = process.env.STAY_TEST_CAMPAIGN_ID!;
const creatorA = process.env.STAY_TEST_CREATOR_ID!;
const creatorB = process.env.STAY_TEST_CREATOR_ID_2!;
const secret = new TextEncoder().encode(process.env.NEXTAUTH_SECRET!);

let pass = 0;
let fail = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) pass++;
    else {
        fail++;
        console.log(`FAIL ${name}\n  expected ${JSON.stringify(expected)}\n  actual   ${JSON.stringify(actual)}`);
    }
}

async function tokenFor(creatorId: string, jwtTier: string): Promise<string> {
    return new SignJWT({ creatorId, channelName: 'STAYTEST', tier: jwtTier, channelTypes: ['인스타그램'] })
        .setProtectedHeader({ alg: 'HS256' })
        .setExpirationTime('10m')
        .sign(secret);
}

async function call(method: string, path: string, token: string | null, body?: unknown): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `auth-token=${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text); } catch { /* 본문이 JSON이 아니면 빈 객체 */ }
    return { status: response.status, json, text };
}

const FAKE_ID = 'recXXXXXXXXXXXXXX';

async function readOnlyChecks() {
    // 인증 없음 → 401
    for (const [method, path] of [['GET', '/api/stay/campaigns'], ['POST', '/api/stay/apply'], ['GET', '/api/stay/applications/my'], ['PATCH', '/api/stay/applications/checkin'], ['PATCH', '/api/stay/applications/status']]) {
        check(`401 ${method} ${path}`, (await call(method, path, null, method === 'GET' ? undefined : {})).status, 401);
    }

    // JWT tier는 '1'이어도 명단 등급(2)으로 통과 → JWT tier를 쓰지 않는다는 증거
    const tokenA = await tokenFor(creatorA, '1');
    const list = await call('GET', '/api/stay/campaigns', tokenA);
    check('목록 200', list.status, 200);
    check('목록에 테스트 업체', (list.json.campaigns as { id: string }[] | undefined)?.some((c) => c.id === campaignId), true);
    check('목록 응답에 쿠폰코드 없음', list.text.includes('STAYTEST'), false);
    check('목록 응답 키', Object.keys(list.json).sort(), ['campaigns', 'myActiveCount', 'myAppliedCampaignIds']);

    // 명단에 없는 크리에이터는 JWT tier가 '3'이어도 403
    const ghost = await tokenFor(FAKE_ID, '3');
    check('없는 크리에이터 목록 403', (await call('GET', '/api/stay/campaigns', ghost)).status, 403);
    check('없는 크리에이터 신청 403', (await call('POST', '/api/stay/apply', ghost, { stayCampaignId: campaignId })).status, 403);

    const mine = await call('GET', '/api/stay/applications/my', tokenA);
    check('내 신청 200', mine.status, 200);

    // 입력 검증 → 400 (lib 호출 전이라 쓰기 없음)
    check('신청 ID 형식 400', (await call('POST', '/api/stay/apply', tokenA, { stayCampaignId: "x' OR 1" })).status, 400);
    check('입실일 없는 날 400', (await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId: FAKE_ID, checkInDate: '2027-02-29', room: '101' })).status, 400);
    check('지난 날짜 입실일 400', (await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId: FAKE_ID, checkInDate: '2026-01-01', room: '101' })).status, 400); // 최종 리뷰 M4
    check('객실 빈 값 400', (await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId: FAKE_ID, checkInDate: '2027-02-01', room: '  ' })).status, 400);
    check('취소 ID 형식 400', (await call('PATCH', '/api/stay/applications/status', tokenA, { applicationId: 'abc' })).status, 400);

    // 없는 신청 → 소유 아님 403 (쓰기 없음)
    check('없는 신청 입실일 403', (await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId: FAKE_ID, checkInDate: '2027-02-01', room: '101' })).status, 403);
    check('없는 신청 취소 403', (await call('PATCH', '/api/stay/applications/status', tokenA, { applicationId: FAKE_ID })).status, 403);

    // 콘텐츠 제출 — 스테이 협찬은 신청 ID 필수 + 본인 소유 (둘 다 쓰기 전에 거절)
    const content = { sponsorshipType: '스테이 협찬', uploadDate: '2027-01-25', contentLink: 'https://www.instagram.com/p/staytest/' };
    check('콘텐츠 스테이 신청 없음 400', (await call('POST', '/api/content/submit', tokenA, content)).status, 400);
    check('콘텐츠 남의/없는 신청 403', (await call('POST', '/api/content/submit', tokenA, { ...content, stayApplicationRecordId: FAKE_ID })).status, 403);
}

async function writeChecks() {
    const base = new Airtable({ apiKey: process.env.AIRTABLE_ACCESS_TOKEN }).base(process.env.AIRTABLE_BASE_ID!);
    const creatorTable = base(process.env.AIRTABLE_CREATOR_TABLE_ID!);
    const campaignTable = base(process.env.AIRTABLE_STAY_CAMPAIGN_TABLE_ID!);
    const applicationTable = base(process.env.AIRTABLE_STAY_APPLICATION_TABLE_ID!);
    const destroyTestApplications = async () => {
        const ids = ((await campaignTable.find(campaignId)).get('스테이 신청') as string[] | undefined) ?? [];
        for (let i = 0; i < ids.length; i += 10) await applicationTable.destroy(ids.slice(i, i + 10));
    };
    const contentTable = base(process.env.AIRTABLE_CONTENT_UPLOAD_TABLE_ID!);
    let uploadRecordId = '';
    const tokenA = await tokenFor(creatorA, '2');
    const tokenB = await tokenFor(creatorB, '3');

    await destroyTestApplications();
    try {
        // 정상 흐름
        const applied = await call('POST', '/api/stay/apply', tokenA, { stayCampaignId: campaignId });
        check('신청 200', applied.status, 200);
        check('신청 코드', applied.json.couponCode, 'STAYTEST');
        const applicationId = applied.json.applicationId as string;
        check('재신청 409 ALREADY_APPLIED', [(await call('POST', '/api/stay/apply', tokenA, { stayCampaignId: campaignId })).json.code], ['ALREADY_APPLIED']);
        check('내 신청 1건', ((await call('GET', '/api/stay/applications/my', tokenA)).json.applications as unknown[]).length, 1);
        check('목록에 신청 완료 표시', (await call('GET', '/api/stay/campaigns', tokenA)).json.myAppliedCampaignIds, [campaignId]);

        // 남의 신청 수정 차단
        check('남의 신청 입실일 403', (await call('PATCH', '/api/stay/applications/checkin', tokenB, { applicationId, checkInDate: '2027-01-20', room: '101' })).status, 403);
        check('남의 신청 취소 403', (await call('PATCH', '/api/stay/applications/status', tokenB, { applicationId })).status, 403);

        // 강등 — 명단 등급 1로 내렸다가 복구
        await creatorTable.update(creatorA, { '등급화': 1 });
        try {
            check('강등 후 목록 403', (await call('GET', '/api/stay/campaigns', tokenA)).status, 403);
            check('강등 후 신청 403', (await call('POST', '/api/stay/apply', tokenA, { stayCampaignId: campaignId })).status, 403);
            check('강등 후 내 신청 200', (await call('GET', '/api/stay/applications/my', tokenA)).status, 200);
            check('강등 후 입실일 200', (await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId, checkInDate: '2027-01-20', room: '별채 101' })).status, 200);
        } finally {
            await creatorTable.update(creatorA, { '등급화': 2 });
        }
        const afterCheckin = (await call('GET', '/api/stay/applications/my', tokenA)).json.applications as { status: string }[];
        check('입실일 후 방문 예정', afterCheckin.map((a) => a.status), ['방문 예정']);

        check('취소 200', (await call('PATCH', '/api/stay/applications/status', tokenA, { applicationId, reason: '스모크' })).status, 200);
        check('취소 후 내 신청 0건', ((await call('GET', '/api/stay/applications/my', tokenA)).json.applications as unknown[]).length, 0);
        check('취소 건 재취소 409', (await call('PATCH', '/api/stay/applications/status', tokenA, { applicationId })).status, 409);

        // 콘텐츠 제출 → 「스테이 신청」 콘텐츠 제출 수 1 → 표시 완료 근거. 업로드 레코드는 끝에서 지운다
        const second = await call('POST', '/api/stay/apply', tokenA, { stayCampaignId: campaignId });
        const secondId = second.json.applicationId as string;
        await call('PATCH', '/api/stay/applications/checkin', tokenA, { applicationId: secondId, checkInDate: '2027-01-20', room: '별채 101' });
        check('남의 신청으로 콘텐츠 403', (await call('POST', '/api/content/submit', tokenB, { sponsorshipType: '스테이 협찬', uploadDate: '2027-01-25', contentLink: 'https://www.instagram.com/p/staytest/', stayApplicationRecordId: secondId })).status, 403);
        const submitted = await call('POST', '/api/content/submit', tokenA, { sponsorshipType: '스테이 협찬', uploadDate: '2027-01-25', contentLink: 'https://www.instagram.com/p/staytest/', stayApplicationRecordId: secondId });
        check('콘텐츠 제출 200', submitted.status, 200);
        uploadRecordId = (submitted.json.recordId as string) || '';
        const withContent = (await call('GET', '/api/stay/applications/my', tokenA)).json.applications as { id: string; contentCount: number }[];
        check('콘텐츠 제출 수 1', withContent.find((a) => a.id === secondId)?.contentCount, 1);
    } finally {
        if (uploadRecordId) await contentTable.destroy(uploadRecordId);
        await destroyTestApplications();
    }
}

async function main() {
    if (!campaignId || !creatorA || !creatorB || !process.env.NEXTAUTH_SECRET) throw new Error('.env.local 값 부족');
    await readOnlyChecks();
    if (writeMode) await writeChecks();
    console.log(`\n${pass} pass, ${fail} fail${writeMode ? '' : ' (읽기 전용 — --write 미실행)'}`);
    if (fail > 0) process.exit(1);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
