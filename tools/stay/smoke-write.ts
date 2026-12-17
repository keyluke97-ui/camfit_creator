// tools/stay/smoke-write.ts
// 스테이 신청 쓰기 함수 실측 — ⚠️ 「스테이 신청」 테이블에 테스트 신청을 만들고 끝나면 전부 지운다.
// 실행: npx tsx --env-file=.env.local tools/stay/smoke-write.ts  (사용자 승인 후)
// 전제: Task 0 테스트 데이터 — STAY_TEST_CAMPAIGN_ID(계약 2, 포털 상태 모집중) · STAY_TEST_CREATOR_ID(등급 2) · STAY_TEST_CREATOR_ID_2(등급 3)
// 대상은 테스트 업체에 연결된 신청뿐이다. 다른 업체 행은 읽지도 지우지도 않는다.
// ⚠️ (2026-12-17) Task 0 테스트 데이터(테스트 크리에이터 2명·테스트 업체)는 오픈 후 정리돼 없다 — 다시 돌리려면 테스트 데이터부터 새로 만들 것

import Airtable, { FieldSet } from 'airtable';
import {
    applyStay,
    cancelStayApplication,
    getMyStayApplications,
    getStayCampaigns,
    updateStayCheckin,
    verifyStayApplicationOwnership,
} from '../../lib/airtable';

const campaignId = process.env.STAY_TEST_CAMPAIGN_ID!;
const creatorA = process.env.STAY_TEST_CREATOR_ID!;
const creatorB = process.env.STAY_TEST_CREATOR_ID_2!;
const base = new Airtable({ apiKey: process.env.AIRTABLE_ACCESS_TOKEN }).base(process.env.AIRTABLE_BASE_ID!);
const campaignTable = base(process.env.AIRTABLE_STAY_CAMPAIGN_TABLE_ID!);
const applicationTable = base(process.env.AIRTABLE_STAY_APPLICATION_TABLE_ID!);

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

async function errorCodeOf(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
        return 'OK';
    } catch (error) {
        return (error as Error).message;
    }
}

/** 테스트 업체에 연결된 신청 ID 전부 (취소 포함) */
async function testCampaignApplicationIds(): Promise<string[]> {
    const campaign = await campaignTable.find(campaignId);
    return (campaign.get('스테이 신청') as string[] | undefined) ?? [];
}

async function destroyAllTestApplications() {
    const ids = await testCampaignApplicationIds();
    for (let i = 0; i < ids.length; i += 10) await applicationTable.destroy(ids.slice(i, i + 10));
}

async function liveCountOnTestCampaign(): Promise<number> {
    const ids = await testCampaignApplicationIds();
    if (ids.length === 0) return 0;
    const records = await applicationTable
        .select({ filterByFormula: `AND(OR(${ids.map((id) => `RECORD_ID()='${id}'`).join(',')}), {상태} != '취소')` })
        .all();
    return records.length;
}

async function main() {
    if (!campaignId || !creatorA || !creatorB) throw new Error('.env.local STAY_TEST_* 3개 필요');
    await destroyAllTestApplications(); // 이전 실행 잔여물

    // ① 신청 → 쿠폰코드
    const first = await applyStay({ stayCampaignId: campaignId, creatorId: creatorA, channelName: 'STAYTEST_테스트계정A' });
    check('① 신청 쿠폰코드', first.couponCode, 'STAYTEST');
    check('① 본인 소유 확인', await verifyStayApplicationOwnership(first.applicationId, creatorA), true);
    check('① 남의 신청은 소유 아님', await verifyStayApplicationOwnership(first.applicationId, creatorB), false);
    check('① 없는 신청은 소유 아님', await verifyStayApplicationOwnership('recXXXXXXXXXXXXXX', creatorA), false);

    // ② 같은 업체 재신청
    check('② 재신청 차단', await errorCodeOf(applyStay({ stayCampaignId: campaignId, creatorId: creatorA, channelName: 'A' })), 'ALREADY_APPLIED');

    // ③ 입실일 등록 → 방문 예정
    await updateStayCheckin(first.applicationId, '2027-01-20', '별채 101');
    const afterCheckin = (await getMyStayApplications(creatorA)) ?? [];
    check('③ 방문 예정', afterCheckin.map((a) => [a.status, a.checkInDate, a.room]), [['방문 예정', '2027-01-20', '별채 101']]);

    // ④ 취소 → 내 목록에서 빠짐, 입실일은 남김
    await cancelStayApplication(first.applicationId, '스모크 테스트');
    check('④ 목록 제외', ((await getMyStayApplications(creatorA)) ?? []).length, 0);
    const cancelled = await applicationTable.find(first.applicationId);
    check('④ 취소 기록', [cancelled.get('상태'), cancelled.get('취소 주체'), cancelled.get('입실일')], ['취소', '본인', '2027-01-20']);
    check('④ 취소 건 입실일 등록 불가', await errorCodeOf(updateStayCheckin(first.applicationId, '2027-01-21', '')), 'INVALID_STATE');
    check('④ 취소 건 재취소 불가', await errorCodeOf(cancelStayApplication(first.applicationId)), 'INVALID_STATE');

    // ⑤ 같은 사람 동시 2회 → 1건만
    const doubleTap = await Promise.all([
        errorCodeOf(applyStay({ stayCampaignId: campaignId, creatorId: creatorA, channelName: 'A' })),
        errorCodeOf(applyStay({ stayCampaignId: campaignId, creatorId: creatorA, channelName: 'A' })),
    ]);
    check('⑤ 연타 결과', [...doubleTap].sort(), ['ALREADY_APPLIED', 'OK']);
    check('⑤ 비취소 1건', await liveCountOnTestCampaign(), 1);
    await destroyAllTestApplications();

    // ⑥ 마지막 한 자리에 두 사람 동시 → 1건만. 계약 횟수는 동기화 칸이라 못 바꾼다 → 채움용 신청 1건으로 자리를 1개 남긴다
    await applicationTable.create([{ fields: { '스테이 업체': [campaignId], '상태': '방문 예정' } as unknown as Partial<FieldSet> }]);
    const lastSeat = await Promise.all([
        errorCodeOf(applyStay({ stayCampaignId: campaignId, creatorId: creatorA, channelName: 'A' })),
        errorCodeOf(applyStay({ stayCampaignId: campaignId, creatorId: creatorB, channelName: 'B' })),
    ]);
    check('⑥ 마지막 자리 결과', [...lastSeat].sort(), ['CAMPAIGN_FULL', 'OK']);
    const testCampaign = (await getStayCampaigns()).find((c) => c.id === campaignId);
    check('⑥ 남은 자리 0 (음수 아님)', testCampaign?.remaining, 0);
    check('⑥ 포털 상태 마감', testCampaign?.state, '마감');

    await destroyAllTestApplications();
    check('정리 후 테스트 신청 0건', (await testCampaignApplicationIds()).length, 0);

    console.log(`\n${pass} pass, ${fail} fail`);
    if (fail > 0) process.exit(1);
}

main().catch(async (error) => {
    console.error(error);
    try {
        await destroyAllTestApplications();
    } catch (cleanupError) {
        console.error('정리 실패 — 「스테이 신청」에서 테스트 업체 행을 직접 지울 것', cleanupError);
    }
    process.exit(1);
});
