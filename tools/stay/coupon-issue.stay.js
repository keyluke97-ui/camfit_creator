// Airtable Automation: 스테이 협찬 → 캠핏 어드민 쿠폰 자동 발급 (스테이 1박 100%)
// =========================================================
// ⚠️ 이 파일은 포털 베이스 자동화 「스테이 협찬 — 쿠폰 자동 발급」의 'Run a script'에 붙는
//    라이브 스크립트의 버전 추적용 사본이다. 수정 시 이 파일과 Airtable 자동화를 함께 갱신하고
//    `npx tsx tools/stay/verify-coupon-issue.ts`로 검증할 것.
//    원형: camfit/sponsorship-coupon-webhook/airtable-automation/coupon-issue.premium.js (프협 팔로워 쿠폰)
//
// 트리거 (자동화 쪽 조건): 「스테이 협찬」 행이 아래를 모두 만족하게 되는 순간
//   구두 안내 완료일 · 캠핏 캠핑장 ID · 협찬 종료일 있음, 계약 횟수 > 0,
//   쿠폰코드 · 🎟️ 쿠폰 ID · 🎟️ 발급 상태 비어 있음, 포털 숨김 아님
//   → MD가 유선 안내 폼을 「안내 완료」로 내면 동기화로 구두 안내 완료일이 들어오면서 발급된다.
//
// 동작:
//   1) 행을 다시 읽어 조건을 한 번 더 확인 (코드·쿠폰 ID가 이미 있으면 아무것도 안 함 = 중복 발급 방지)
//   2) POST https://api.camfit.co.kr/coupons 1번 — 1박 100% · 캠핑장 100% 부담 · 사용 횟수 = 계약 횟수
//   3) GET /coupons/{id}로 코드(issueCode) 회수 → 쿠폰코드에 기록 → 포털 상태 수식이 자동 노출
//
// Input variables:
//   - recordId → 트리거 행 ID (동적값)
//   - jwt      → 운영 어드민 JWT (정적 텍스트, 3일 수명 — 프협 자동화와 같은 값을 붙여넣고 같이 교체)
// JWT는 어떤 칸·로그에도 적지 않는다.

const { recordId, jwt } = input.config();

const TABLE = "스테이 협찬";
const API_URL = "https://api.camfit.co.kr/coupons";
const DAY_MS = 24 * 60 * 60 * 1000;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 주말 100% 개방 = 열기 → 전 요일 + 공휴일 당일·전날 / 그 외(안 열기·빈칸) → 평일 밤(일~목)만
const DAYS_ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "beforeHoliday", "onHoliday"];
const DAYS_WEEKDAY = ["mon", "tue", "wed", "thu", "sun"];

// 쿠폰명: 어드민 검증 18자 제한 → "인플 숙박권 (" 8자 + 업체명 9자 + ")" 1자
const NAME_PREFIX = "인플 숙박권 (";
const NAME_SUFFIX = ")";

await main();

async function main() {
  const table = base.getTable(TABLE);
  const record = await table.selectRecordAsync(recordId);
  if (!record) {
    throw new Error(`행을 찾지 못했어요: ${recordId}`);
  }

  // ---------- 1. 이미 처리된 행이면 아무것도 안 함 ----------
  const existingCode = String(record.getCellValueAsString("쿠폰코드") || "").trim();
  const existingCouponId = String(record.getCellValueAsString("🎟️ 쿠폰 ID") || "").trim();
  const hidden = record.getCellValue("포털 숨김") === true;
  if (existingCode || existingCouponId || hidden) {
    output.set("status", "skipped");
    return;
  }

  // ---------- 2. 필드 읽기 · 검증 ----------
  const campId = String(record.getCellValueAsString("캠핏 캠핑장 ID") || "").trim();
  const campName = String(record.getCellValueAsString("업체명") || "").trim() || "스테이";
  const contractCount = Number(record.getCellValue("계약 횟수") || 0);
  const endDate = String(record.getCellValueAsString("협찬 종료일") || "").trim(); // "YYYY-MM-DD"
  const weekendOpen = record.getCellValueAsString("주말 100% 개방") === "열기";

  const fail = async (message) => {
    await table.updateRecordAsync(recordId, {
      "🎟️ 발급 상태": { name: "실패" },
      "🎟️ 발급 로그": message,
      "🎟️ 발급 일시": new Date().toISOString(),
    });
    output.set("status", "failed");
  };

  const missing = [];
  if (!campId) missing.push("캠핏 캠핑장 ID");
  if (!(contractCount > 0)) missing.push("계약 횟수");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) missing.push("협찬 종료일");
  if (missing.length > 0) {
    await fail(`필수 칸이 비었거나 잘못됐어요: ${missing.join(", ")}`);
    return;
  }

  if (!jwt || String(jwt).includes("붙여넣기") || String(jwt).split(".").length !== 3) {
    await fail("JWT가 입력되지 않았어요. 자동화의 jwt 입력값에 운영 어드민 JWT를 붙여넣은 뒤 「🎟️ 발급 상태」를 비우면 다시 발급돼요.");
    return;
  }

  // 오늘(KST) 00:00 ~ 협찬 종료일(KST) 23:59:59
  const nowMs = Date.now();
  const todayKst = new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
  const activeTimestamp = new Date(`${todayKst}T00:00:00+09:00`).getTime();
  const expireTimestamp = new Date(`${endDate}T23:59:59+09:00`).getTime();
  if (!(expireTimestamp > nowMs)) {
    await fail(`협찬 종료일(${endDate})이 이미 지났어요.`);
    return;
  }

  const couponName = `${NAME_PREFIX}${campName.slice(0, 18 - NAME_PREFIX.length - NAME_SUFFIX.length)}${NAME_SUFFIX}`;

  // ---------- 3. body (프협 coupon-issue.premium.js를 베이스로, 정률 100%·1박 전용으로 바꿈) ----------
  const body = {
    campId,
    name: couponName,
    masterCode: null,
    issueCode: null, // 백엔드가 생성 → detail GET으로 회수

    isRegisteredByManager: false,

    target: "camp",
    targetCodes: campId,
    issueType: "code",
    reservationType: "regular",
    reservationTypes: ["regular"],
    zoneIds: [],
    zoneNames: [],
    availableZoneTypes: [],

    // 할인 — 정률 100% (1박 무료)
    isDiscountPrice: false,
    discountPrice: 0,
    discountPercent: 100,
    // 정산 — 캠핑장(업체) 100% 부담 (2026-12-17 사용자 결정)
    isSettlementPrice: false,
    settlementPrice: 0,
    settlementPercent: 100,

    // 한도 — 코드 등록은 넉넉히, 실제 사용은 계약 횟수까지 (프협과 같은 구조)
    maxNumToIssueByUser: 1,
    maxNumToDailyIssue: 999,
    maxNumToIssue: 999,
    maxNumToUsed: contractCount,

    // 결제
    minApplyPrice: 3000,
    maxApplyPrice: null,
    maxDiscountAmount: 1000000, // 정률 100%의 상한 — 1박 요금보다 충분히 크게

    // 사용 / 다운 기간
    activeMinAfterIssue: 30 * 24 * 60, // 등록 후 30일 (분) — 종료일이 먼저 오면 종료일까지
    activeTimestamp,
    expireTimestamp,
    activeDays: weekendOpen ? DAYS_ALL : DAYS_WEEKDAY,
    downloadActiveTimestamp: activeTimestamp,
    downloadExpireTimestamp: expireTimestamp,
    downloadTimeByDays: [],

    numOfVisit: 0,
    minBookingDays: 1, // 1박 전용
    maxBookingDays: 1,
    sendMessage: false,
    message: null,
    users: "",
    phones: [],
    unknownPhones: "",
    type: "",
    isOnlyOnline: false,
    isRequiredCi: false,
    hasTerms: false,
    terms: [],
    isUnAvailableProd: false,
    groups: null,
    options: null,
    isAutoWithdraw: false,
    autoWithdrawDay: null,
    autoWithdrawHour: 0,
    targetLink: null,
    isDisplayList: true, // 프협 팔로워 쿠폰과 같은 값 (검증된 설정 유지)
    isOptionSettlementAvailable: false,
    optionSettlementPrice: 0,
    optionSettlementPercent: 0,
    externalCoupon: null,
    isDownloadInactiveTime: false,
    downloadInactiveStartTime: "00:00",
    downloadInactiveEndTime: "23:59",
    isRequiredLocation: false,
    refundPolicyType: "DEDUCT_BY_RATIO",
    exclusionGroups: [],
  };

  const log = {
    request: {
      campId,
      name: couponName,
      discountPercent: 100,
      settlementPercent: 100,
      maxNumToUsed: contractCount,
      bookingDays: "1박",
      activeDays: body.activeDays,
      validFrom: todayKst,
      validTo: endDate,
    },
  };

  // ---------- 4. 발급 ----------
  let couponId = "";
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body),
    });
    let json = {};
    try { json = await res.json(); } catch (_e) { /* 응답 본문 없음 */ }
    log.createStatus = res.status;
    log.createResponse = json;
    if (!(res.ok && json.status === "success")) {
      await fail(`쿠폰 발급 실패 (HTTP ${res.status}): ${json.message || "응답 메시지 없음"}\n\n${JSON.stringify(log, null, 2)}`);
      return;
    }
    couponId = json.couponId || (json.data && json.data.couponId) || (json.coupon && json.coupon._id) || "";
  } catch (e) {
    log.createError = String(e);
    await fail(`쿠폰 발급 요청 오류: ${String(e)}\n\n${JSON.stringify(log, null, 2)}`);
    return;
  }

  if (!couponId) {
    await fail(`쿠폰은 만들어졌을 수 있지만 응답에 쿠폰 ID가 없어요. 어드민에서 「${couponName}」을 찾아 코드를 직접 넣어 주세요. 재시도하면 중복 발급될 수 있어요.\n\n${JSON.stringify(log, null, 2)}`);
    return;
  }

  // ---------- 5. 코드 회수 ----------
  let code = "";
  try {
    const detailRes = await fetch(`${API_URL}/${couponId}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${jwt}` },
    });
    let detailJson = {};
    try { detailJson = await detailRes.json(); } catch (_e) { /* 응답 본문 없음 */ }
    const detail = detailJson.data || detailJson || {};
    // 크리에이터가 앱에 넣는 코드 = issueCode, masterCode는 폴백 (프협 스크립트와 동일)
    code = String(detail.issueCode || detail.masterCode || "").trim();
    log.detailStatus = detailRes.status;
  } catch (e) {
    log.detailError = String(e);
  }

  if (!code) {
    // 쿠폰 ID는 남겨서 트리거가 다시 돌지 않게 한다 (중복 발급 방지)
    await table.updateRecordAsync(recordId, {
      "🎟️ 쿠폰 ID": couponId,
      "🎟️ 발급 상태": { name: "실패" },
      "🎟️ 발급 로그": `쿠폰은 만들어졌는데(ID ${couponId}) 코드를 못 가져왔어요. 어드민에서 이 ID의 코드를 확인해 「쿠폰코드」에 직접 넣어 주세요. 「🎟️ 발급 상태」를 비워도 쿠폰 ID가 있어서 다시 발급되지 않아요.\n\n${JSON.stringify(log, null, 2)}`,
      "🎟️ 발급 일시": new Date().toISOString(),
    });
    output.set("status", "failed");
    return;
  }

  // ---------- 6. 기록 → 포털 상태 수식이 자동 노출 ----------
  await table.updateRecordAsync(recordId, {
    "쿠폰코드": code,
    "🎟️ 쿠폰 ID": couponId,
    "🎟️ 발급 상태": { name: "발급 완료" },
    "🎟️ 발급 로그": JSON.stringify(log, null, 2).slice(0, 90000),
    "🎟️ 발급 일시": new Date().toISOString(),
  });
  output.set("status", "issued");
}
