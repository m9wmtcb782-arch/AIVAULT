# AIVAULT 高度擬真人類數字人（方向 C）技術盤點與 Phase 1

日期：2026-12-31  
唯一開發基地：`m9wmtcb782-arch/AIVAULT`  
基準分支：`main`（盤點基準 commit：`136762d4582f0b9f7ccedbf4bd46697401133db9`）  
策略：零成本優先；不使用付費 API；不碰第二基地；不改動既有暗星／曙光身份、角色或語音核心；不部署 Supabase；本階段只建立隔離模組與測試。

## 1. 現況盤點

### 1.1 曙光目前的表現層

- `dawn-light.html` 是語音、路由、Vision/Image/Video/3D 狀態介面；畫面中的太陽光暈有 CSS 呼吸動畫，不是人體。
- `digital-human-real/avatars.json` 中的曙光角色（`dawn-male`、`darkstar-male`）使用 `digital-human-male/video-lite/` 或 `digital-human-male/video/` 的預製 MP4 片段。
- 曙光現有片段可表現 idle、talk、揮手、拿取物件等預錄動作，但影片像素不是可即時重定向的 3D 骨架／面部肌肉控制點。
- 本次遞迴檢查 main 的模型資產路徑，未找到專屬曙光的擬真人 GLB/VRM。此項為倉庫盤點結果，不代表其他未提交素材不存在。

**結論：曙光目前不能直接由即時 AI 指令控制每一個面部形變與全身骨骼關節。若要達成方向 C，需要建立或匯入具有合法使用權、完整面部 Rig 與全身 Skeleton 的曙光模型。**

### 1.2 暗星模型資產

- `assets/dark-star/technical-dark-star-avatar.glb` 存在，Git blob SHA-1：`a73ecfec3d383ec27b9f50642e039bf1427f1c18`。
- `digital-human/native-phoneme/dh57-dark-star-model-manifest.json` 對應一個頭部 Mesh（65 個 morph targets）及牙齒 Mesh（31 個 morph targets）。
- 頭部形變目標包括嘴型／下顎、左右眼開合與瞇眼、眉毛上／下、左右嘴角、微笑、悲傷、厭惡、鼻翼與頸部張力等。
- 這是重要的面部控制資產，但它屬於暗星；不能宣稱曙光已擁有相同模型，也不能未經確認就將暗星模型替換到曙光。

### 1.3 已有但尚未形成生產閉環的程式

- `modules/ai-lawyer/frontend/avatar/digital-human-engine.js`：支援可選 GLB/VRM morph-target renderer；沒有模型時會回退至程序化 WebGL bust 或 Canvas 2D。檔案註記明確指出程序化 bust 非 photoreal，擬真品質取決於尚未取得的授權真實 GLB/VRM。
- `digital-human/native-phoneme/dh56-facial-rig-controls.mjs`：產生 rig-neutral 面部控制時間軸；本身不變形 Mesh、不渲染。
- `digital-human/native-phoneme/dh57-gltf-morph-target-adapter.mjs`：把控制時間軸對應到呼叫端提供的 glTF morph metadata；不解析 GLB、不直接修改 renderer。
- `digital-human/native-phoneme/dh81-glb-animation-playback.html`：本機選取 GLB／音訊的動畫播放驗證工作台，不是曙光生產頁的即時整合。
- `modules/darkstar-motion-memory.js`、`modules/darkstar-silent-motion-director.js`、`modules/darkstar-voice-motion-bridge.js`：目前標示為 isolated/preview only。
- `modules/darkstar-avatar-somatic-adapter.js`：缺少已驗證 rig、感測器與 dynamics solver 時會 fail-closed；不能當成已完成的人體動作引擎。

## 2. 技術缺口

| 層 | 現況 | 方向 C 的必要完成條件 |
|---|---|---|
| 外觀模型 | 曙光主要是預製影片素材 | 有合法授權的擬真人 GLB/VRM |
| 臉部 Rig | 暗星有豐富 morph targets；曙光未確認 | 曙光具備左右獨立面部形變及經驗證映射 |
| 身體骨架 | 有動作原型／關節 atlas | 曙光模型的 Skeleton、關節名稱、限制與 retarget map |
| AI 行為 | 有少量文字規則與預覽導演 | 對話 AI 輸出結構化情緒、注意力、動作意圖 |
| 動作生成 | 有簡單關鍵影格／預覽程式 | 連續動作、慣性、姿態協調、碰撞／平衡約束 |
| 即時渲染 | 有 Three.js renderer 原型 | 對曙光模型實際載入、變形、播放及裝置效能測試 |
| 語音同步 | 已有語音／viseme 相關管線 | 音素、語氣、情緒、面部與肢體共用音訊時鐘 |

## 3. Phase 1 已新增的程式

新增 `modules/ai-autonomous-human-behavior.mjs`：

- 接收 AI 對話層提供的結構化意圖（phase、emotion、attention、gesture、intensity、speechLevel）。
- 產生 30 多個標準化面部控制通道，以及 gaze、head、shoulder、arm、elbow、wrist、torso、breath 等身體控制目標。
- 具備時間平滑、自然眨眼、微眼動、呼吸節奏、手勢時間曲線、意圖逾時回到 idle。
- 嚴格驗證輸入範圍，拒絕未知動作與倒退時鐘。
- Renderer-neutral；輸出明確標記 `rendererBound:false`、`photorealModelVerified:false`、`previewOnly:true`。

此模組是「AI 意圖 → 人體控制參數」的第一個可測試控制核心，不會假裝自己已連上曙光模型，也不會呼叫付費模型或 API。

測試：`node --test modules/ai-autonomous-human-behavior.test.mjs`  
本地執行結果：5 tests passed。

## 4. 下一階段施工順序

1. **曙光模型資產盤點／選型**：確認可用來源與授權；要求完整臉部 morph targets、眼球、牙齒、舌頭、全身 skeleton。不得以暗星模型冒充曙光。
2. **模型驗收器**：讀取 GLB/VRM，輸出 node、mesh、morph target、bone、animation clip 清單與 hash；無法讀取就標示 BLOCKED。
3. **曙光 Rig Map**：建立實際 target/bone 對照表；每個控制通道必須有實際模型證據，禁止猜名稱。
4. **Three.js 即時渲染 adapter**：把本階段控制 frame 寫入已驗證 morphTargetInfluences 與骨骼；提供 renderer capability report。
5. **AI 意圖串接**：讓曙光既有大腦在每輪對話輸出非語言 intent JSON；不得把控制標籤唸出來，不另造第二個 AI 大腦。
6. **全身自然行為**：加入站姿重心、呼吸、手勢、聆聽反應、坐／站／轉身等動作；平衡與碰撞先在虛擬模型驗證。
7. **端到端測試**：瀏覽器實測連續對話、情緒切換、打斷、低效能裝置、長時間運作與手機尺寸。

## 5. 成本、範圍與狀態

- 本 PR 不新增 Supabase schema、Edge Function、secret 或部署。
- 不新增付費 API、訂閱、試用或外部數字人供應商依賴。
- 不更改 `dawn-light.html`、`technical-dark-star.html`、既有角色身分、語音路由或正式首頁。
- 不修改 GitHub Actions workflow。
- 不碰第二基地。
- 不合併 main、不部署 GitHub Pages。

## 6. 狀態標籤

- **CONFIRMED**：第一基地已存在暗星 65+31 morph target manifest、DH-56/57 控制模組、預覽動作模組。
- **CONFIRMED**：曙光角色設定目前使用預製 MP4 動作片段。
- **NOT VERIFIED**：曙光是否有未提交、未列入本倉庫的完整擬真人模型。
- **BLOCKED**：目前無法把新控制核心接到曙光真實模型，因為倉庫內尚未找到曙光專屬且已驗證的 GLB/VRM rig。
- **REQUIRES TEST**：本階段控制核心已通過 5 項 Node 測試；瀏覽器渲染、實際模型與即時 AI 串接尚未測試。
- **NOT DONE**：高度擬真人類數字人尚未完成；本 PR 是可測試控制核心與技術盤點，不是最終數字人交付。


## 7. GLB/VRM Rig Inspector（Phase 1.1）

新增 `modules/digital-human-rig-inspector.mjs`：對已由 glTF Loader 解析的場景盤點 Mesh、Morph Targets、面部通道分類、Bones、Skinned Mesh 與 Animation Clips；不改動模型、不上傳檔案、不推斷畫面是否擬真。若核心面部通道缺失，會明確回報；骨架候選也不代表已通過物理或動作驗收。

測試：`node --test modules/digital-human-rig-inspector.test.mjs`，3 tests passed。與自主行為核心合計 8 tests passed（本地分別執行）。
