# 天衡權重（固定／變動／應需求變動）

研究原型，測試模型，**不是完成的模型**。預警是模型推論，不是事實或違法判定。

- `tianheng-weights.v1.json`（約 7 KB）：版本化權重檔，含出處、切分、指標、各段 SHA-256。由 `node tools/build-weights.mjs` 從倉庫內財政部 16910 原始 CSV 重建，SHA-256 每次相同。
- `eval-111-114.json`：`node tools/weights-eval.mjs` 的端到端比較結果。

## 用法
```js
import { reasonTianheng } from '../src/reason.mjs';
import { resolveWeights } from '../src/weights.mjs';
reasonTianheng(sources);                                                          // 預設＝固定，與 main 完全相同
reasonTianheng(sources, { weights: resolveWeights(doc, { mode: 'mutable' }) });   // 變動：加上事前預警
reasonTianheng(sources, { weights: resolveWeights(doc, { mode: 'on_demand', overlay: 'strict10' }) });
reasonTianheng(sources, { weights: resolveWeights(doc, { mode: 'auto', request: { early_warning: true } }) });
```
每次執行的 `run.weights` 都記錄 `mode`、`version_sha256`、`reason`；報告 JSON 與 PDF 第十六章也會寫出來。

## 哪些學、哪些不學
- 門檻（85／70／50／150、15／30／50、20／35）：是「異常」標籤本身的定義，拿同一個標籤去學它是循環論證，所以**不學**，從權重檔讀，各模式數值相同。
- 危險指數係數（0.65／0.35、低1中2高3重大4、/9）：沒有真實標籤，**BLOCKED**，從權重檔讀，各模式數值相同。
- 真正學到的是「事前預警」權重：10 個風險特徵各一個權重＋截距，只用前三年資料與當年預算。
- 84 筆官方審核意見：0 筆比對鍵對得上、沒有負例，**BLOCKED**，沒有拿來當標籤。

## 限制
- 網頁目前沒有改，仍以固定模式執行（版面不動）。網頁每次只匯入單一年度，沒有前幾年資料，所以就算改成變動模式也不會產生預警（不補值，有測試）。
- 回歸快照 `tests/fixtures-regression/fixed-mode.main-afa6467.json` 由 main（afa6467）的引擎產生：40 個真實資料情境。

## 偏離預算 >10 個百分點：能不能做得更好（2026-11-29）
完整數字在 `modules/adaptive-weights/results/strict10-search.json` 與 `results/champion-challenger.json`。
- 依事先固定的協定挑選（門檻只用訓練期內時間序列 CV；依驗證 108–110 正確率挑一個）：選到 `logit_v1_l2=1_balanced`，測試 111–114 正確率 67.96%，**沒有贏過固定規則的 71.84%**（差的 95% 區間 [-13.6, +5.8] 個百分點）。
- 23 特徵模型（多了前兩年、三年平均／波動、趨勢、預算成長、總計偏離、稅目類別）在**排序（AUC）**上測試明顯較好：約 0.79–0.81 對 0.70，差的區間都在 0 以上；但用來二分（正確率）時差異都在雜訊內。
- 原因：驗證只有 78 列（一列＝1.3 個百分點）、測試 103 列（區間約 ±10 個百分點），而且「去年偏離就預測今年也偏離」在這個門檻本身就很強。
- **沒有新增疊加層版本**：冠軍／挑戰者控制器在驗證上沒有讓任何挑戰者通過（見下）。

## 冠軍／挑戰者控制器（`modules/adaptive-weights/src/champion.mjs`）
固定權重／固定規則是冠軍，調整過的權重是挑戰者。只看驗證 108–110：挑戰者必須 (1) 至少好 0.02、(2) Bonferroni 校正後的成對 bootstrap 下界 > 0、(3) 正確率任務另需 McNemar 精確檢定 p < 0.05／挑戰者數。任一項不過就自動退回固定，每次寫理由。決定之後才算測試一次。
- 目前三個任務（規則異常預警、strict10 二分、strict10 排序）**全部退回固定**。
- 注意：未校正的 bootstrap 會讓 strict10 排序採用 MLP（驗證 AUC 0.875 對 0.773，測試 0.813 對 0.703）；校正是在看過該結果後才加的（偏保守的方向），兩者都揭露。
- 引擎的 `chooseWeightMode` 尚未接上這個控制器的決定（固定模式回歸仍是 40/40 與 main 相同）。乾淨的前瞻驗證要等 115 年全年資料公布。
