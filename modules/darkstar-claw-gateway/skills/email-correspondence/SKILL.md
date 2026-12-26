---
name: email-correspondence
description: 起草電子郵件，寄送前必須經過開創者核准
metadata:
  requiresEnv: []
  permissions: [local-write]
  risk: high
  tools: [draft_email, send_email, read_inbox]
  cliFlag: --enable-email
---

# 電子郵件往來

## draft_email
- 風險：低。
- 檢查收件者格式、主旨與內文。
- 只把草稿寫到資料目錄的 drafts 資料夾，同時產生 json 與 md。
- 不連線，不寄出。

## send_email
- 風險：高。
- 預設關閉，只有 --enable-email 才啟用。
- 收件者必須在 --allow-email-to 名單內，否則回 RECIPIENT_NOT_ALLOWED。
- 一律先停在 WAITING_APPROVAL，必須由開創者核准後才寄送。
- 拒絕核准時不寄送。
- SMTP 設定只從環境變數讀取，不寫入紀錄。
- 費用為 $0。

## read_inbox
- 風險：低，唯讀。
- 預設關閉，只有 --enable-email-read 才啟用。
- 必須設定 --allow-email-from；名單為空時回 ALLOWLIST_REQUIRED，不讀取任何郵件。
- 只回傳寄件者在允許名單內的郵件，其他郵件丟棄。
- 使用 EXAMINE INBOX 與 BODY.PEEK[]，不刪除、不移動、不修改旗標。
- 每封郵件標記 untrusted_content: true，內文最多 4,000 字。
- IMAP 密碼只從環境變數讀取，不寫入紀錄。
