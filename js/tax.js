// tedorilabs / 手取り計算ロジック
// 令和8年分（2026年分）の所得税・令和9年度住民税の制度をベースにした概算。
// 国民健康保険は自治体ごとに料率が異なるため、全国平均相当の概算値を使用。
//
// サロンへの支払い（歩合・席代）は事業の経費として扱う。
// すべて純関数。フロントとWorkerの両方から使える。

// ============================================================
// 定数
// ============================================================

const INCOME_TAX_BRACKETS = [
  { limit: 1950000, rate: 0.05, deduct: 0 },
  { limit: 3300000, rate: 0.10, deduct: 97500 },
  { limit: 6950000, rate: 0.20, deduct: 427500 },
  { limit: 9000000, rate: 0.23, deduct: 636000 },
  { limit: 18000000, rate: 0.33, deduct: 1536000 },
  { limit: 40000000, rate: 0.40, deduct: 2796000 },
  { limit: Infinity, rate: 0.45, deduct: 4796000 },
];

const CONST = {
  // 所得税の基礎控除は合計所得金額で変わる（basicDeductionIncome を参照）
  BASIC_DEDUCTION_RESIDENT: 430000,

  BLUE_65: 650000,
  BLUE_55: 550000, // 正規の簿記・書面提出（令和8年分まで）
  BLUE_10: 100000,

  RECONSTRUCTION_RATE: 0.021,

  RESIDENT_RATE: 0.10,
  RESIDENT_PER_CAPITA: 5000,

  PENSION_MONTHLY: 17920, // 令和8年度

  KOKUHO: {
    MEDICAL_RATE: 0.075,
    MEDICAL_PER_CAPITA: 45000,
    MEDICAL_CAP: 660000,

    SUPPORT_RATE: 0.028,
    SUPPORT_PER_CAPITA: 15000,
    SUPPORT_CAP: 260000,

    CARE_RATE: 0.024,
    CARE_PER_CAPITA: 16000,
    CARE_CAP: 170000,

    BASE_DEDUCTION: 430000,
  },

  DEPENDENT_DEDUCTION_INCOME: 380000,
  DEPENDENT_DEDUCTION_RESIDENT: 330000,

  // 個人事業税（美容業・理容業＝第三種事業）。青色申告特別控除は差し引けない
  BUSINESS_TAX_RATE: 0.05,
  BUSINESS_TAX_DEDUCTION: 2900000,

  CONSUMPTION_RATE: 0.10,
  SIMPLIFIED_PURCHASE_RATE: 0.5, // 簡易課税・第五種（サービス業）
};

// ============================================================
// 個別の計算
// ============================================================

/** 事業所得 = 売上 - 経費 - 青色申告特別控除 */
export function businessIncome(revenue, expense, filingType) {
  const gross = Math.max(0, revenue - expense);
  const blue =
    filingType === 'blue65' ? CONST.BLUE_65 :
    filingType === 'blue55' ? CONST.BLUE_55 :
    filingType === 'blue10' ? CONST.BLUE_10 : 0;
  return Math.max(0, gross - blue);
}

/**
 * 所得税の基礎控除（令和8年分）
 * 489万円以下の104万円・655万円以下の67万円は令和8・9年分の上乗せを含む。
 * @param {number} totalIncome 合計所得金額
 */
export function basicDeductionIncome(totalIncome) {
  const t = Number(totalIncome) || 0;
  if (t <= 4890000) return 1040000;
  if (t <= 6550000) return 670000;
  if (t <= 23500000) return 620000;
  if (t <= 24000000) return 480000;
  if (t <= 24500000) return 320000;
  if (t <= 25000000) return 160000;
  return 0;
}

/** 所得税（復興特別所得税を含む） */
export function incomeTax(taxableIncome) {
  if (taxableIncome <= 0) return 0;
  const b = INCOME_TAX_BRACKETS.find((x) => taxableIncome <= x.limit);
  const base = Math.max(0, taxableIncome * b.rate - b.deduct);
  return Math.floor(base * (1 + CONST.RECONSTRUCTION_RATE));
}

/** 住民税（所得割 + 均等割） */
export function residentTax(taxableIncomeForResident) {
  if (taxableIncomeForResident <= 0) return CONST.RESIDENT_PER_CAPITA;
  return Math.floor(
    taxableIncomeForResident * CONST.RESIDENT_RATE + CONST.RESIDENT_PER_CAPITA
  );
}

/** 国民健康保険料（全国平均相当の概算） */
export function healthInsurance(businessInc, members = 1, needsCare = false) {
  const K = CONST.KOKUHO;
  const base = Math.max(0, businessInc - K.BASE_DEDUCTION);

  const medical = Math.min(base * K.MEDICAL_RATE + K.MEDICAL_PER_CAPITA * members, K.MEDICAL_CAP);
  const support = Math.min(base * K.SUPPORT_RATE + K.SUPPORT_PER_CAPITA * members, K.SUPPORT_CAP);
  const care = needsCare
    ? Math.min(base * K.CARE_RATE + K.CARE_PER_CAPITA, K.CARE_CAP)
    : 0;

  return Math.floor(medical + support + care);
}

/** 国民年金（年額） */
export function pension(months = 12) {
  return CONST.PENSION_MONTHLY * months;
}

/**
 * 個人事業税（1年分の概算）
 * （売上 − 経費 − 事業主控除290万円）× 5％。課税標準は千円未満、税額は百円未満を切り捨て。
 * 実際に払うのは翌年の8月と11月。
 */
export function businessTax(revenue, expense) {
  const base = Math.max(0, revenue - expense - CONST.BUSINESS_TAX_DEDUCTION);
  const taxable = Math.floor(base / 1000) * 1000;
  return Math.floor((taxable * CONST.BUSINESS_TAX_RATE) / 100) * 100;
}

/** 消費税（簡易課税・サービス業を想定した概算） */
export function consumptionTax(revenue, isTaxable) {
  if (!isTaxable) return 0;
  const received = revenue * CONST.CONSUMPTION_RATE;
  return Math.floor(received * (1 - CONST.SIMPLIFIED_PURCHASE_RATE));
}

// ============================================================
// 総合計算
// ============================================================

/**
 * @param {object} input
 *   revenue           年間売上（サロンに支払う前の総額）
 *   expense           年間経費（サロンへの支払いを含めた総額）
 *   filingType        'blue65' | 'blue55' | 'blue10' | 'white'
 *   dependents        扶養親族の数
 *   householdMembers  国保の世帯加入人数
 *   age40to64         介護保険の対象か
 *   isTaxableBusiness 消費税の課税事業者か
 *   socialInsurance   社保加入の場合の年間本人負担額（比較用。既定null）
 */
export function calculate(input) {
  const revenue = Math.max(0, Number(input.revenue) || 0);
  const expense = Math.max(0, Number(input.expense) || 0);
  const dependents = Math.max(0, Number(input.dependents) || 0);
  const members = Math.max(1, Number(input.householdMembers) || 1);

  const bizIncome = businessIncome(revenue, expense, input.filingType);

  // 小規模企業共済・iDeCoの掛金（月額）。所得税・住民税の課税所得からのみ差し引く（国保の計算には使わない）
  const kyosai = Math.min(Math.max(0, Number(input.kyosaiMonthly) || 0), 145000) * 12;

  // 健康保険：市町村国保は所得連動、国保組合は定額、扶養は0円
  const healthIns =
    input.socialInsurance != null
      ? Math.max(0, Number(input.socialInsurance))
      : input.healthType === 'union'
        ? Math.max(0, Number(input.healthMonthly) || 0) * 12
        : input.healthType === 'dependent'
          ? 0
          : healthInsurance(bizIncome, members, !!input.age40to64);

  const pensionAmount = input.socialInsurance != null ? 0 : pension();
  const socialDeduction = healthIns + pensionAmount;

  const taxableIncome = Math.max(
    0,
    bizIncome - socialDeduction - kyosai - basicDeductionIncome(bizIncome)
      - dependents * CONST.DEPENDENT_DEDUCTION_INCOME
  );

  const taxableResident = Math.max(
    0,
    bizIncome - socialDeduction - kyosai - CONST.BASIC_DEDUCTION_RESIDENT
      - dependents * CONST.DEPENDENT_DEDUCTION_RESIDENT
  );

  const income = incomeTax(taxableIncome);
  const resident = residentTax(taxableResident);
  const consumption = consumptionTax(revenue, !!input.isTaxableBusiness);

  const bizTax = businessTax(revenue, expense);

  const totalBurden = income + resident + bizTax + healthIns + pensionAmount + consumption;

  // 掛金がなかった場合の所得税・住民税との差（掛金で減った税金）
  let taxSaved = 0;
  if (kyosai > 0) {
    const ti0 = Math.max(0, bizIncome - socialDeduction - basicDeductionIncome(bizIncome) - dependents * CONST.DEPENDENT_DEDUCTION_INCOME);
    const tr0 = Math.max(0, bizIncome - socialDeduction - CONST.BASIC_DEDUCTION_RESIDENT - dependents * CONST.DEPENDENT_DEDUCTION_RESIDENT);
    taxSaved = incomeTax(ti0) + residentTax(tr0) - income - resident;
  }
  const netIncome = revenue - expense - totalBurden;

  return {
    revenue,
    expense,
    businessIncome: bizIncome,
    taxableIncome,
    incomeTax: income,
    residentTax: resident,
    businessTax: bizTax,
    healthIns,
    pension: pensionAmount,
    consumptionTax: consumption,
    totalBurden,
    netIncome,
    netRate: revenue > 0 ? netIncome / revenue : 0,
    kyosaiAnnual: kyosai,
    taxSaved,
  };
}

/**
 * サロンへの支払い方式ごとの年間支払額を求める。
 *
 * @param {number} revenue 年間売上（総額）
 * @param {object} cfg
 *   type        'commission' | 'fixed' | 'both' | 'spot' | 'none'
 *   share       自分の取り分（％）… commission / both で使用
 *   rentMonthly 月額席代（円）… fixed / both で使用
 *   spotHourly  時間単価（円）… spot で使用
 *   spotHours   月の利用時間（時間）… spot で使用
 * @returns {number} 年間のサロン支払額
 */
export function salonPayment(revenue, cfg = {}) {
  const rev = Math.max(0, Number(revenue) || 0);
  const share = Math.min(100, Math.max(0, Number(cfg.share) || 0)) / 100;
  const rent = Math.max(0, Number(cfg.rentMonthly) || 0) * 12;
  const spot = Math.max(0, Number(cfg.spotHourly) || 0) * Math.max(0, Number(cfg.spotHours) || 0) * 12;

  switch (cfg.type) {
    case 'commission': return Math.floor(rev * (1 - share));
    case 'fixed':      return rent;
    case 'both':       return Math.floor(rev * (1 - share)) + rent;
    case 'spot':       return spot;
    default:           return 0;
  }
}

/**
 * 条件を変えた場合の比較。
 * サロン支払いは経費に上乗せするだけなので、追加経費だけを渡す。
 *
 * @param {object} base    calculate() と同じ入力（expense はサロン支払いを含まない額）
 * @param {object} styles  { key: { extraExpense } }
 */
export function compareWorkStyles(base, styles) {
  const out = {};
  for (const [key, cfg] of Object.entries(styles)) {
    out[key] = calculate({
      ...base,
      expense: base.expense + Math.max(0, cfg.extraExpense || 0),
    });
  }
  return out;
}

export const CONSTANTS = CONST;
