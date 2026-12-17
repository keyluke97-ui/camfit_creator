// tools/stay/smoke-read.ts
// 스테이 협찬 조회 함수 실측 (읽기 전용 — Airtable에 쓰지 않는다).
// 실행: npx tsx --env-file=.env.local tools/stay/smoke-read.ts
// 전제: .env.local에 AIRTABLE_STAY_*_TABLE_ID, STAY_TEST_CREATOR_ID, STAY_TEST_CAMPAIGN_ID (Task 0)
// ⚠️ (2026-12-17) Task 0 테스트 데이터(테스트 크리에이터 2명·테스트 업체)는 오픈 후 정리돼 없다 — 다시 돌리려면 테스트 데이터부터 새로 만들 것

import { getStayCampaigns, getMyStayApplications, getCreatorTier } from '../../lib/airtable';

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

async function main() {
    const creatorId = process.env.STAY_TEST_CREATOR_ID!;
    const campaignId = process.env.STAY_TEST_CAMPAIGN_ID!;

    const campaigns = await getStayCampaigns();
    console.log('campaigns', campaigns.map((c) => `${c.name}:${c.state}:${c.remaining}`));
    const test = campaigns.find((c) => c.id === campaignId);
    check('테스트 업체 노출', Boolean(test), true);
    check('테스트 업체 모집중', test?.state, '모집중');
    check('테스트 업체 남은 자리', test?.remaining, 2);
    check('테스트 업체 종료일', test?.endDate, '2027-06-04');
    check('테스트 업체 숙소 유형', test?.stayType, '펜션');
    check('숨김·미완성 업체는 목록에서 빠짐', campaigns.every((c) => c.state === '모집중' || c.state === '마감'), true);
    check('목록 응답에 쿠폰코드 없음', JSON.stringify(campaigns).includes('STAYTEST'), false);

    const mine = await getMyStayApplications(creatorId);
    check('내 신청 조회 성공(null 아님)', mine !== null, true);
    check('테스트 계정 신청 0건', mine?.length, 0);

    check('테스트 계정 등급', await getCreatorTier(creatorId), '2');
    check('없는 크리에이터 등급', await getCreatorTier('recXXXXXXXXXXXXXX'), null);

    console.log(`\n${pass} pass, ${fail} fail`);
    if (fail > 0) process.exit(1);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
