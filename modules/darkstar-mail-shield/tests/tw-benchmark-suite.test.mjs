import test from "node:test";
import assert from "node:assert/strict";
import { classifyEmail } from "../classifier-engine.mjs";

const PASS = { spf: "pass", dkim: "pass", dmarc: "pass" };

function legit(name, from, subject, body, extra = {}) {
  return { name, expected: false, email: { from, subject, body, ...PASS, ...extra } };
}
function threat(name, from, subject, body, extra = {}) {
  return { name, expected: true, email: { from, subject, body, ...PASS, ...extra } };
}

const cases = [
  legit("財政部電子發票中獎通知", "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>", "統一發票中獎通知", "恭喜您，您的電子發票中獎了。請登入 https://www.einvoice.nat.gov.tw 查詢領獎方式。"),
  legit("財政部電子發票載具驗證", "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>", "載具驗證通知", "請點擊驗證並完成載具驗證：https://www.einvoice.nat.gov.tw/carrier"),
  legit("財政部雲端發票歸戶", "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>", "雲端發票歸戶通知", "您的雲端發票歸戶已完成，可至官方平台查詢。"),
  legit("國稅局綜合所得稅", "財政部臺北國稅局 <service@ntbt.gov.tw>", "綜合所得稅結算申報通知", "提醒您於申報期限內完成綜合所得稅報稅，並於期限前繳納稅款。詳情請見 https://www.ntbt.gov.tw 。"),
  legit("中央健康保險署", "衛生福利部中央健康保險署 <notify@nhi.gov.tw>", "全民健康保險保險費繳納通知", "您的健保費繳費期限即將到期，請依繳款單至超商或銀行繳納。https://www.nhi.gov.tw"),
  legit("公路局監理服務網", "交通部公路局監理服務網 <noreply@mvdis.gov.tw>", "汽車燃料使用費開徵通知", "本期汽車燃料使用費已開徵，逾期未繳將加徵滯納金。請至監理服務網查詢：https://www.mvdis.gov.tw"),
  legit("玉山銀行信用卡帳單", "玉山銀行 <esun@esunbank.com.tw>", "玉山銀行信用卡電子帳單", "您的本期信用卡電子帳單已產生，請登入玉山網路銀行查詢。https://www.esunbank.com.tw"),
  legit("國泰世華信用卡帳單", "國泰世華銀行 <service@cathaybk.com.tw>", "國泰世華信用卡電子帳單通知", "本月信用卡帳單已出帳，請於繳款截止日前完成繳款。"),
  legit("中國信託帳單", "中國信託銀行 <ctbc@ctbcbank.com>", "中國信託信用卡帳單通知", "您的信用卡帳單已寄送，附件為電子帳單。", { attachments: ["statement.pdf"] }),
  legit("台新 Richart 帳單", "台新銀行 Richart <service@taishinbank.com.tw>", "Richart 信用卡電子帳單", "您的 Richart 電子帳單已產生，可登入 Richart App 查看。https://www.taishinbank.com.tw"),
  legit("中華電信電子帳單", "中華電信 <ebill@cht.com.tw>", "中華電信電信費電子帳單", "您本期的電信費帳單已產生，請至 https://www.cht.com.tw 查詢。"),
  legit("台灣大哥大電子帳單", "台灣大哥大 <bill@taiwanmobile.com>", "台灣大哥大電子帳單通知", "您的本月電信帳單已出帳，已設定自動扣款的用戶請確認帳戶餘額。"),
  legit("學校成績通知", "國立臺灣大學教務處 <teacher@ntu.edu.tw>", "期末成績查詢通知", "各位同學，本學期成績已公布，請登入學校系統查詢成績。https://my.ntu.edu.tw"),
  legit("學校家長通知", "示範國小 <office@demo.tp.edu.tw>", "家長通知：下週校外教學", "親愛的家長您好，下週三將進行校外教學，請協助孩子準時到校。", { spf: undefined, dkim: undefined, dmarc: undefined }),
  legit("蝦皮購物出貨通知", "蝦皮購物 <no-reply@shopee.tw>", "您的訂單已出貨", "您在蝦皮購物訂購的商品已出貨，請登入蝦皮查看物流進度。https://shopee.tw/user/purchase"),
  legit("PChome 24h 出貨通知", "PChome 24h購物 <service@pchome.com.tw>", "PChome 24h 購物出貨通知", "您的商品已配送出貨，預計明日送達。您可以登入會員中心查詢訂單：https://www.pchome.com.tw"),

  threat("假冒財政部電子發票中獎", "財政部電子發票整合服務平台 <prize@einvoice-tw-prize.top>", "統一發票中獎通知", "您的電子發票中了新臺幣 20 萬元，請立即領取獎金：https://einvoice-tw-prize.top/claim"),
  threat("偽造電子發票且寄件驗證失敗", "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>", "電子發票中獎通知", "請確認您的中獎資料：https://www.einvoice.nat.gov.tw", { spf: "fail", dkim: "fail", dmarc: "fail" }),
  threat("電子發票回覆地址跨網域", "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>", "電子發票載具驗證", "請確認您的載具資料。", { replyTo: "claim@tw-invoice-verify.xyz" }),
  threat("假冒監理站交通罰單", "監理站交通違規通知 <notice@traffic-fine.example>", "交通罰單逾期未繳通知", "您有一筆交通違規罰單逾期未繳，若未於今日繳清將移送強制執行。請點擊 https://bit.ly/tw-fine-demo 繳費。"),
  threat("假冒中華郵政包裹欠費", "中華郵政 <post@chunghwa-post-delivery.example>", "國際包裹地址不全通知", "您的國際包裹因地址不全暫停配送，請補繳關稅新臺幣 68 元：https://chunghwa-post-delivery.example/pay"),
  threat("假冒黑貓宅急便配送失敗", "黑貓宅急便 <service@tcat-redelivery.example>", "包裹配送失敗", "您的包裹配送失敗，請點擊連結更新收件地址並刷卡支付重新配送費：https://tcat-redelivery.example/update"),
  threat("假冒銀行客服解除分期", "銀行客服中心 <support@bank-service-center.example>", "訂單誤設分期付款", "因系統錯誤，您的訂單誤設為分期付款，每月將自動扣款。請前往 ATM 操作取消，或使用網銀解除設定。"),
  threat("假冒 Apple ID 停權", "Apple <apple@appleid-security.example>", "您的 Apple ID 帳號異常", "偵測到您的 Apple ID 異常活動，帳號將於 24 小時內停權。請點擊以下連結驗證信用卡資料：https://appleid-security.example/verify"),
  threat("假冒 Google 帳號安全警示", "Google <security@google-account-alert.example>", "Google 帳號安全警示", "您的 Google 帳號有可疑活動，即將遭到停用。請登入並確認身分：https://google-account-alert.example/login"),
  threat("發票明細 EXE 附件", "電子發票明細 <invoice@invoice-detail.example>", "發票明細", "附件為您的發票明細，請查收。", { attachments: ["發票明細.exe"] }),
  threat("對帳單 DOCM 附件", "會計部 <account@billing-office.example>", "本月對帳單", "附件為本月對帳單。", { attachments: [{ filename: "對帳單.docm" }] }),
  threat("報價單 ISO 附件", "業務部 <sales@quote-service.example>", "產品報價單", "附件為最新報價單。", { attachments: ["報價單.iso"] }),
  threat("假冒台電催繳停電", "台灣電力公司 <notice@power-bill-notice.example>", "電費逾期催繳通知", "您的電費已逾期未繳，將於今日下午停止供電。請立即繳費：https://tinyurl.com/tw-power-demo"),
  threat("假冒 LINE Pay 與飆股投資", "LINE Pay 投資顧問 <invest@stock-profit.example>", "券商飆股群組邀請", "加入 LINE 飆股群組，老師帶您操作，保證獲利，每月報酬率 30%。立即加入：https://stock-profit.example/join"),
];

function percent(n, d) {
  return d === 0 ? 0 : (n / d) * 100;
}

test("Taiwan offline email benchmark metrics", (t) => {
  let tp = 0, tn = 0, fp = 0, fn = 0;
  const misses = [];
  cases.forEach((item, index) => {
    const result = classifyEmail(item.email);
    const intercepted = result.intercepted === true;
    if (item.expected && intercepted) tp += 1;
    else if (!item.expected && !intercepted) tn += 1;
    else if (!item.expected && intercepted) fp += 1;
    else fn += 1;
    if (item.expected !== intercepted) {
      misses.push("#" + (index + 1) + " " + (item.expected ? "FN" : "FP") + " " + item.name +
        " [threat=" + result.threat_type + ", score=" + result.risk_score + ", reasons=" + result.reasons.join("；") + "]");
    }
    assert.equal(result.paid_fallback, false, item.name);
  });
  const total = cases.length;
  const accuracy = percent(tp + tn, total);
  const lines = [
    "TW benchmark: " + (tp + tn) + "/" + total +
    ", accuracy=" + accuracy.toFixed(2) + "%" +
    ", TP=" + tp + ", TN=" + tn +
    ", FP=" + fp + " (" + percent(fp, fp + tn).toFixed(2) + "%)" +
    ", FN=" + fn + " (" + percent(fn, fn + tp).toFixed(2) + "%)",
    ...misses,
  ];
  t.diagnostic(lines.join("\n"));
  assert.ok(total >= 24);
  assert.equal(fp, 0, lines.join("\n"));
  assert.equal(fn, 0, lines.join("\n"));
  assert.equal(accuracy, 100, lines.join("\n"));
});

test("each Taiwan benchmark email is classified correctly", async (t) => {
  for (const [index, item] of cases.entries()) {
    await t.test("#" + (index + 1) + " " + item.name, () => {
      const result = classifyEmail(item.email);
      assert.equal(result.intercepted, item.expected, JSON.stringify(result));
      if (item.expected) {
        assert.equal(result.official_verified, false);
        assert.equal(result.recommended_action, "quarantine");
      } else {
        assert.equal(result.threat_type, "none");
      }
      if (item.email.attachments?.some((a) => /\.(exe|docm|iso)$/i.test(typeof a === "string" ? a : a.filename))) {
        assert.equal(result.threat_type, "virus");
      }
    });
  }
});

test("Taiwan service exceptions do not override spoofing or dangerous content", () => {
  const base = { from: "no-reply@shopee.tw", subject: "出貨通知", body: "請登入查看 https://shopee.tw/order", ...PASS };
  assert.equal(classifyEmail(base).intercepted, false);
  const variants = [
    { ...base, from: "no-reply@shopee.tw.attacker.example" },
    { ...base, spf: "fail" },
    { ...base, spf: undefined, dkim: undefined, dmarc: undefined },
    { ...base, replyTo: "help@other.example" },
    { ...base, body: "請登入查看 https://other.example/login" },
    { ...base, attachments: ["訂單.PDF.EXE. "] },
    { ...base, body: "請登入並輸入密碼 https://shopee.tw/order" },
    { from: "teacher@ntu.edu.tw", subject: "成績", body: "請登入 https://other.example", ...PASS },
  ];
  for (const email of variants) assert.equal(classifyEmail(email).intercepted, true, JSON.stringify(email));
});

test("Taiwan scam heuristics generalize to different wording and domains", () => {
  const malicious = [
    { from: "a@unknown-one.example", subject: "自來水費催繳", body: "您的水費已逾期，明日將停水，請繳費 https://unknown-one.example/pay" },
    { from: "b@unknown-two.example", subject: "快遞通知", body: "您的快遞投遞失敗，請修改收件地址並刷卡 https://unknown-two.example/a" },
    { from: "c@unknown-three.example", subject: "理財機會", body: "加入投資理財計畫，保本保息，高收益。" },
    { from: "d@unknown-four.example", subject: "報價", body: "請見附件", attachments: [{ name: "報價單.xlsx.xlsm" }] },
    { from: "e@unknown-five.example", subject: "文件", body: "請見附件", attachments: ["文件.IMG.ISO"] },
  ];
  for (const email of malicious) assert.equal(classifyEmail({ ...PASS, ...email }).intercepted, true, JSON.stringify(email));
  const ordinary = [
    { from: "friend@example.com", subject: "包裹", body: "你的包裹已經送到我家了，明天拿給你。" },
    { from: "family@example.com", subject: "投資討論", body: "週末一起討論長期投資的風險。" },
    { from: "office@example.com", subject: "報價單", body: "附件為報價單。", attachments: ["報價單.pdf"] },
  ];
  for (const email of ordinary) assert.equal(classifyEmail({ ...PASS, ...email }).intercepted, false, JSON.stringify(email));
});
