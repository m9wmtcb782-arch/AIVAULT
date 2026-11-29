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
