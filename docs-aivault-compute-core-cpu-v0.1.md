# AIVAULT 自主運算核心 — CPU Runtime v0.1

## 狀態

- 實作：CPU-first FP32 張量 Runtime 原型。
- 後端：純 JavaScript CPU；無 CUDA、WebGPU 或其他 GPU 依賴。
- 外部網路／API：無。
- 外部模型／權重：無。
- 模型載入與神經網路推論：`NOT_IMPLEMENTED`。
- 生產用途：`NOT_READY`；目前是可測試的運算核心基礎，不是完整 AI 模型 Runtime。

## 已實作能力

- 有界 FP32 Tensor，shape、元素數、有限數值與記憶體配置上限檢查。
- 32×32 分塊 CPU 矩陣乘法（GEMM）。
- 同 shape 張量加法（不做隱式 broadcasting）。
- ReLU、最後一維穩定 Softmax、總和歸約。
- 靜態計算圖：只接受內建算子白名單；節點必須按拓撲順序引用既有輸入；不使用 eval 或任意程式碼。
- 每次算子執行回報 CPU backend、FP32、shape 與牆鐘時間。

## API 例子

```js
import { createCpuRuntime } from './compute-core/cpu-runtime.mjs';

const cpu = createCpuRuntime();
const a = cpu.tensor([1, 2, 3, 4], [2, 2]);
const b = cpu.tensor([5, 6, 7, 8], [2, 2]);
const result = cpu.execute('matmul', [a, b]);
console.log(result.backend, Array.from(result.output.data));
```

## 驗證

```bash
node --test tests/compute-core-cpu-runtime.test.mjs
```

測試涵蓋張量輸入驗證、FP32 GEMM 數值、加法、ReLU、穩定 Softmax、sum、靜態圖依賴、未知算子拒絕、shape／記憶體上限及錯誤輸入。

## 明確限制

1. 目前沒有自有模型格式、Tokenizer、Attention、Transformer、Diffusion、語音／影像模型載入器。
2. JavaScript Float32Array 是本版本的 FP32 儲存格式；不宣稱具備 BLAS 等級效能或硬體加速。
3. `allocation_bytes_total` 是累積配置量，不是即時堆積記憶體用量。
4. `elapsed_ms` 是 CPU 牆鐘時間，不是純硬體週期量測。
5. 尚未實作工作佇列、多執行緒、Worker 分片、模型權重管理、序列化格式、GPU 後端或跨裝置通訊。

## 下一階段

1. 加入獨立數值 oracle、隨機化邊界測試及效能基準。
2. 加入 CPU 任務佇列、取消、超時與資源配額。
3. 加入 Worker Threads 分塊執行與確定性合併。
4. 定義硬體抽象介面，將 WebGPU／CUDA／Metal／ROCm 後端作為可插拔實作。
5. 研究自主算子編譯、模型格式與權重載入；每項能力以實測驗收，不提前宣稱完成。

## 回退

本次新增檔案為：
- `compute-core/cpu-runtime.mjs`
- `tests/compute-core-cpu-runtime.test.mjs`
- `docs-aivault-compute-core-cpu-v0.1.md`

回退方式：`git revert <本功能 commit>`，或只刪除上述三個新增檔案。本次不修改既有運算核心、Supabase、前台、角色、工作流程或部署設定。


## v0.2 — CPU 任務排程器

新增 `compute-core/task-scheduler.mjs`，提供獨立於數值 Runtime 的有界任務排程：
- 有限併發數與待處理佇列上限。
- 數值優先級排序；同優先級維持 FIFO。
- 任務取消、外部 AbortSignal、執行逾時。
- 任務狀態查詢：queued / RUNNING / COMPLETED / FAILED / CANCELLED / TIMED_OUT。
- 不執行動態程式碼、不連線外部服務、不建立額外費用。

**重要限制：** 此排程器管理同一 JavaScript 執行環境內的非同步任務，不等於多核心平行運算，也尚未實作 Worker Threads。取消訊號只有在 executor 尊重 AbortSignal 時才能中止底層工作；逾時後排程器會回報逾時，但不會強制終止不合作的同步程式碼。

測試檔：`tests/compute-core-task-scheduler.test.mjs`。目前 GitHub 檔案已提交並可讀回；自動化測試尚未取得執行結果，狀態為 `REQUIRES TEST`。


## v0.3 — Worker Threads 多核心矩陣運算

新增：
- `compute-core/cpu-matmul-worker.mjs`：獨立 Worker，負責指定列區間的 FP32 矩陣乘法。
- `compute-core/parallel-cpu-runtime.mjs`：建立受限數量的 Worker、切分列區間、檢查回傳區塊並依列位置合併結果。
- `tests/compute-core-parallel-cpu-runtime.test.mjs`：涵蓋與單執行緒結果比對、不平均切分、單列矩陣、輸入限制及預先取消。

使用方式：

```js
import { createCpuRuntime } from './compute-core/cpu-runtime.mjs';
import { parallelMatmul } from './compute-core/parallel-cpu-runtime.mjs';

const cpu = createCpuRuntime();
const a = cpu.tensor([1, 2, 3, 4], [2, 2]);
const b = cpu.tensor([5, 6, 7, 8], [2, 2]);
const result = await parallelMatmul(a, b, { workerCount: 2 });
console.log(result.backend, Array.from(result.output.data));
```

限制與注意：
1. 此後端依賴 Node.js `node:worker_threads`，不是瀏覽器 Runtime，也不會自動在 Supabase Edge Function 執行。
2. Worker 數量受矩陣列數及 `maxWorkers` 限制；預設上限 32。大量複製輸入矩陣會增加記憶體與通訊成本。
3. 小矩陣可能因 Worker 啟動和資料複製而比單執行緒慢；尚未實測效能，不宣稱一定加速。
4. 目前只有矩陣乘法採用 Worker Threads；其他算子仍使用單執行緒 Runtime。
5. 尚未建立跨任務共享 Worker Pool、背壓整合、CPU affinity、NUMA 管理或動態最佳 Worker 數。
6. 取消會終止本次建立的 Worker；這不是可中斷任意同步程式碼的通用取消機制。

測試狀態：測試程式已提交，尚未取得本次執行結果，標記 `REQUIRES TEST`。
