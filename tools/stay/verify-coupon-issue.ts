/**
 * 스테이 쿠폰 자동 발급 스크립트(tools/stay/coupon-issue.stay.js) 검증 하네스.
 *
 * Airtable 자동화 안에서 도는 스크립트를 node:vm에 올리고 base/input/output/fetch를 흉내 내서 돌린다.
 * 실제 어드민 API는 부르지 않는다 (fetch는 가짜, 요청만 기록).
 *
 * 실행: npx tsx tools/stay/verify-coupon-issue.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SCRIPT_PATH = path.join(__dirname, 'coupon-issue.stay.js');
const FAKE_JWT = 'FAKE.JWT.TOKEN-for-test-only';
const RECORD_ID = 'recTEST0000000001';
// 2026-12-17 10:00 KST
const FIXED_NOW = Date.parse('2026-12-17T01:00:00Z');

type Fields = Record<string, unknown>;
interface FetchCall { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null }
interface RunResult { writes: Fields[]; fetchCalls: FetchCall[]; error: unknown }

const BASE_FIELDS: Fields = {
    '업체명': '테스트펜션 가나다라마바사',
    '캠핏 캠핑장 ID': 'camp_abc123',
    '계약 횟수': 2,
    '협찬 종료일': '2027-06-30',
    '주말 100% 개방': { name: '열기' },
    '구두 안내 완료일': '2026-12-16',
    '쿠폰코드': null,
    '포털 숨김': false,
    '🎟️ 발급 상태': null,
    '🎟️ 쿠폰 ID': null,
};

interface FetchPlan { postStatus?: number; postJson?: unknown; detailJson?: unknown }

async function run(overrides: Fields = {}, jwt = FAKE_JWT, plan: FetchPlan = {}): Promise<RunResult> {
    const fields: Fields = { ...BASE_FIELDS, ...overrides };
    const writes: Fields[] = [];
    const fetchCalls: FetchCall[] = [];

    const record = {
        id: RECORD_ID,
        getCellValue: (name: string) => (name in fields ? fields[name] : null),
        getCellValueAsString: (name: string) => {
            const value = fields[name];
            if (value == null) return '';
            if (typeof value === 'object' && value !== null && 'name' in value) return String((value as { name: string }).name);
            return String(value);
        },
    };
    const table = {
        selectRecordAsync: async (id: string) => (id === RECORD_ID ? record : null),
        updateRecordAsync: async (_id: string, patch: Fields) => { writes.push(patch); },
    };

    const fakeFetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
        const method = init.method ?? 'GET';
        fetchCalls.push({ url, method, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : null });
        if (method === 'POST') {
            const status = plan.postStatus ?? 200;
            const json = plan.postJson ?? { status: 'success', couponId: 'cid_001' };
            return { ok: status < 400, status, json: async () => json };
        }
        const json = plan.detailJson ?? { data: { issueCode: 'STAY-CODE-1', masterCode: 'MASTER-1' } };
        return { ok: true, status: 200, json: async () => json };
    };

    class FixedDate extends Date {
        constructor(...args: unknown[]) {
            if (args.length === 0) super(FIXED_NOW);
            else super(...(args as [string]));
        }
        static now() { return FIXED_NOW; }
    }

    const context = vm.createContext({
        base: { getTable: () => table },
        input: { config: () => ({ recordId: RECORD_ID, jwt }) },
        output: { set: () => undefined },
        fetch: fakeFetch,
        console,
        Date: FixedDate,
        JSON,
    });
    const source = readFileSync(SCRIPT_PATH, 'utf8');
    let error: unknown = null;
    try {
        await vm.runInContext(`(async () => {\n${source}\n})()`, context);
    } catch (e) {
        error = e;
    }
    return { writes, fetchCalls, error };
}

let passed = 0;
let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (ok) passed++;
    else failed++;
    console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : `\n   expected ${JSON.stringify(expected)}\n   actual   ${JSON.stringify(actual)}`}`);
}
const merged = (writes: Fields[]) => Object.assign({}, ...writes) as Fields;
const statusOf = (writes: Fields[]) => (merged(writes)['🎟️ 발급 상태'] as { name?: string } | undefined)?.name ?? null;
const logOf = (writes: Fields[]) => String(merged(writes)['🎟️ 발급 로그'] ?? '');
const posts = (calls: FetchCall[]) => calls.filter((c) => c.method === 'POST');

async function main() {
    // 1. 정상 발급 — 주말 열기
    {
        const { writes, fetchCalls, error } = await run();
        const post = posts(fetchCalls)[0];
        const body = post?.body ?? {};
        check('정상: 에러 없음', error, null);
        check('정상: POST 1번', posts(fetchCalls).length, 1);
        check('정상: 엔드포인트', post?.url, 'https://api.camfit.co.kr/coupons');
        check('정상: Bearer JWT 헤더', post?.headers.Authorization, `Bearer ${FAKE_JWT}`);
        check('정상: 캠핑장 ID', [body.campId, body.targetCodes], ['camp_abc123', 'camp_abc123']);
        check('정상: 100% 정률', [body.isDiscountPrice, body.discountPercent], [false, 100]);
        check('정상: 캠핑장 100% 부담', [body.isSettlementPrice, body.settlementPercent], [false, 100]);
        check('정상: 사용 횟수 = 계약 횟수', body.maxNumToUsed, 2);
        check('정상: 인당 1장', body.maxNumToIssueByUser, 1);
        check('정상: 1박 전용', [body.minBookingDays, body.maxBookingDays], [1, 1]);
        check('정상: 코드 발급형', body.issueType, 'code');
        check('정상: 주말 열기 = 전 요일 + 공휴일',
            body.activeDays, ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'beforeHoliday', 'onHoliday']);
        check('정상: 만료 = 협찬 종료일 23:59:59 KST', body.expireTimestamp, Date.parse('2027-06-30T23:59:59+09:00'));
        check('정상: 시작 = 오늘 00:00 KST', body.activeTimestamp, Date.parse('2026-12-17T00:00:00+09:00'));
        check('정상: 쿠폰명 18자 이하', String(body.name ?? '').length <= 18, true);
        check('정상: detail GET으로 코드 회수', fetchCalls.some((c) => c.method === 'GET' && c.url.endsWith('/cid_001')), true);
        check('정상: 쿠폰코드 기록', merged(writes)['쿠폰코드'], 'STAY-CODE-1');
        check('정상: 쿠폰 ID 기록', merged(writes)['🎟️ 쿠폰 ID'], 'cid_001');
        check('정상: 발급 완료', statusOf(writes), '발급 완료');
        check('정상: 로그에 JWT 없음', JSON.stringify(writes).includes(FAKE_JWT), false);
    }
    // 2. 주말 안 열기 → 평일 밤(일~목)만
    {
        const { fetchCalls } = await run({ '주말 100% 개방': { name: '안 열기' } });
        check('평일만: 일~목', posts(fetchCalls)[0]?.body?.activeDays, ['mon', 'tue', 'wed', 'thu', 'sun']);
    }
    // 3. 주말 칸 비어 있음 → 보수적으로 평일만
    {
        const { fetchCalls } = await run({ '주말 100% 개방': null });
        check('주말 미기재: 평일만', posts(fetchCalls)[0]?.body?.activeDays, ['mon', 'tue', 'wed', 'thu', 'sun']);
    }
    // 4. 이미 코드 있음 → API 안 부름
    {
        const { fetchCalls, writes } = await run({ '쿠폰코드': 'ALREADY' });
        check('코드 있음: API 안 부름', fetchCalls.length, 0);
        check('코드 있음: 쿠폰코드 안 건드림', '쿠폰코드' in merged(writes), false);
    }
    // 5. 쿠폰 ID 있음 → API 안 부름 (중복 발급 방지)
    {
        const { fetchCalls } = await run({ '🎟️ 쿠폰 ID': 'cid_old' });
        check('쿠폰 ID 있음: API 안 부름', fetchCalls.length, 0);
    }
    // 6. 숨김 체크 → API 안 부름
    {
        const { fetchCalls } = await run({ '포털 숨김': true });
        check('숨김: API 안 부름', fetchCalls.length, 0);
    }
    // 7. 캠핑장 ID 없음 → 실패 기록, API 안 부름
    {
        const { fetchCalls, writes } = await run({ '캠핏 캠핑장 ID': null });
        check('캠핑장 ID 없음: API 안 부름', fetchCalls.length, 0);
        check('캠핑장 ID 없음: 실패', statusOf(writes), '실패');
        check('캠핑장 ID 없음: 로그에 칸 이름', logOf(writes).includes('캠핏 캠핑장 ID'), true);
    }
    // 8. 계약 횟수 0 → 실패
    {
        const { fetchCalls, writes } = await run({ '계약 횟수': 0 });
        check('계약 횟수 0: API 안 부름', fetchCalls.length, 0);
        check('계약 횟수 0: 실패', statusOf(writes), '실패');
    }
    // 9. 종료일 지남 → 실패
    {
        const { fetchCalls, writes } = await run({ '협찬 종료일': '2026-12-16' });
        check('종료일 지남: API 안 부름', fetchCalls.length, 0);
        check('종료일 지남: 실패', statusOf(writes), '실패');
    }
    // 10. JWT 미입력(자리표시자) → 실패, API 안 부름
    {
        const { fetchCalls, writes } = await run({}, '여기에_JWT_붙여넣기');
        check('JWT 미입력: API 안 부름', fetchCalls.length, 0);
        check('JWT 미입력: 실패', statusOf(writes), '실패');
        check('JWT 미입력: 로그에 JWT 안내', logOf(writes).includes('JWT'), true);
    }
    // 11. POST 실패 → 실패, 쿠폰 ID 없음, 응답 메시지 기록
    {
        const { writes } = await run({}, FAKE_JWT, { postStatus: 401, postJson: { status: 'fail', message: 'jwt expired' } });
        check('POST 실패: 실패', statusOf(writes), '실패');
        check('POST 실패: 쿠폰 ID 없음', merged(writes)['🎟️ 쿠폰 ID'] ?? null, null);
        check('POST 실패: 응답 메시지 기록', logOf(writes).includes('jwt expired'), true);
        check('POST 실패: 로그에 JWT 없음', JSON.stringify(writes).includes(FAKE_JWT), false);
    }
    // 12. 쿠폰은 생겼는데 코드 회수 실패 → 실패 + 쿠폰 ID는 남김(재시도로 중복 발급 방지)
    {
        const { writes } = await run({}, FAKE_JWT, { detailJson: { data: {} } });
        check('코드 회수 실패: 실패', statusOf(writes), '실패');
        check('코드 회수 실패: 쿠폰 ID 남김', merged(writes)['🎟️ 쿠폰 ID'], 'cid_001');
        check('코드 회수 실패: 쿠폰코드 비움', merged(writes)['쿠폰코드'] ?? null, null);
    }
    // 13. issueCode 없고 masterCode만 → masterCode 사용 (프리미엄 스크립트와 같은 폴백)
    {
        const { writes } = await run({}, FAKE_JWT, { detailJson: { data: { masterCode: 'ONLY-MASTER' } } });
        check('masterCode 폴백', merged(writes)['쿠폰코드'], 'ONLY-MASTER');
    }

    console.log(`\n${passed}/${passed + failed} passed`);
    if (failed > 0) process.exit(1);
}

main();
