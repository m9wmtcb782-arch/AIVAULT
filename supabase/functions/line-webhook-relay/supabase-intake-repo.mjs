// Supabase PostgREST 儲存庫（電話秘書雲端建檔 + LINE line_inbox）
// 純零依賴 ESM。service role key 只從 env 傳入，絕不記錄或回傳。尚未部署：NOT VERIFIED。

export const PAID_FALLBACK = false;
export const INTAKE_TABLE = "aivault_phone_secretary_intake";
export const LINE_INBOX_TABLE = "line_inbox";
export const LINE_EMAIL_MEMORY_TABLE = "aivault_line_user_email_memory";

function clean(v) {
  return typeof v === "string" ? v.trim().replace(/\/+$/, "") : "";
}

function headers(key, extra = {}) {
  return { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json", ...extra };
}

const SNAKE = {
  sourceCallId: "source_call_id",
  callerName: "caller_name",
  callerPhone: "caller_phone",
  callerEmail: "caller_email",
  message: "message",
  needs: "needs",
  issueToResolve: "issue_to_resolve",
  replyPreference: "reply_preference",
  sourceChannel: "source_channel",
  taipeiTimestamp: "taipei_timestamp",
  category: "category",
  needsImmediateCallback: "needs_immediate_callback",
  isDemo: "is_demo",
  replyMode: "reply_mode",
  emailReplyStatus: "email_reply_status",
  lineUserId: "line_user_id",
};

function toSnake(record) {
  const out = {};
  for (const [k, col] of Object.entries(SNAKE)) if (record && record[k] !== undefined) out[col] = record[k];
  return out;
}

function toCamel(row) {
  if (!row || typeof row !== "object") return row;
  const out = { ...row };
  for (const [k, col] of Object.entries(SNAKE)) if (row[col] !== undefined) out[k] = row[col];
  return out;
}

export function createSupabaseIntakeRepo({ supabaseUrl, serviceRoleKey, ownerUserId, fetchImpl } = {}) {
  const url = clean(supabaseUrl);
  const key = typeof serviceRoleKey === "string" ? serviceRoleKey.trim() : "";
  const owner = typeof ownerUserId === "string" ? ownerUserId.trim() : "";
  const f = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (!url || !key || !owner || typeof f !== "function") return null;
  const table = url + "/rest/v1/" + INTAKE_TABLE;
  const ownerFilter = "owner_user_id=eq." + encodeURIComponent(owner);

  return {
    async createIntake(record) {
      const row = { ...toSnake(record || {}), owner_user_id: owner };
      const res = await f(table + "?on_conflict=owner_user_id,source_call_id", {
        method: "POST",
        headers: headers(key, { Prefer: "resolution=merge-duplicates,return=representation" }),
        body: JSON.stringify(row),
      });
      if (!res || res.status < 200 || res.status >= 300) return { ok: false, code: "STORAGE_WRITE_FAILED" };
      let data = [];
      try {
        data = await res.json();
      } catch {
        data = [];
      }
      const id = Array.isArray(data) && data[0] && data[0].id ? String(data[0].id) : undefined;
      return { ok: true, id };
    },

    async listPendingEmailReplies({ limit } = {}) {
      const n = Number(limit) > 0 ? Math.min(Math.floor(Number(limit)), 100) : 20;
      const q = table + "?select=*&" + ownerFilter + "&email_reply_status=in.(pending_darkstar,draft_ready)&caller_email=neq.&order=created_at.asc&limit=" + n;
      const res = await f(q, { method: "GET", headers: headers(key) });
      if (!res || res.status < 200 || res.status >= 300) throw new Error("STORAGE_READ_FAILED");
      const data = await res.json();
      return Array.isArray(data) ? data.map(toCamel) : [];
    },

    async markReplied(id, update) {
      const u = update && typeof update === "object" ? update : {};
      const patch = {
        email_reply_status: u.status,
        darkstar_reply_subject: u.darkstarReplySubject || "",
        darkstar_reply_body: u.darkstarReplyBody || "",
        escalation_reason: u.escalationReason || "",
      };
      if (u.status === "sent_confirmed") patch.darkstar_replied_at = new Date().toISOString();
      const q = table + "?id=eq." + encodeURIComponent(String(id)) + "&" + ownerFilter;
      const res = await f(q, { method: "PATCH", headers: headers(key, { Prefer: "return=representation" }), body: JSON.stringify(patch) });
      if (!res || res.status < 200 || res.status >= 300) return { ok: false, code: "STORAGE_WRITE_FAILED" };
      let data = [];
      try {
        data = await res.json();
      } catch {
        data = [];
      }
      if (Array.isArray(data) && data.length === 0) return { ok: false, code: "NOT_FOUND" };
      return { ok: true };
    },

    async upsertLineUserEmailMemory(input = {}) {
      const mem = createLineEmailMemoryRepo({ supabaseUrl, serviceRoleKey, ownerUserId, fetchImpl: f });
      return mem ? mem.upsertLineUserEmailMemory(input) : { ok: false, code: "STORAGE_NOT_CONFIGURED" };
    },

    async getLineUserEmailMemory(input = {}) {
      const mem = createLineEmailMemoryRepo({ supabaseUrl, serviceRoleKey, ownerUserId, fetchImpl: f });
      return mem ? mem.getLineUserEmailMemory(input) : null;
    },
  };
}

export function createLineInboxRepo({ supabaseUrl, serviceRoleKey, fetchImpl } = {}) {
  const url = clean(supabaseUrl);
  const key = typeof serviceRoleKey === "string" ? serviceRoleKey.trim() : "";
  const f = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (!url || !key || typeof f !== "function") return null;
  const table = url + "/rest/v1/" + LINE_INBOX_TABLE;

  return {
    async insertInboxEvent(row) {
      const res = await f(table, {
        method: "POST",
        headers: headers(key, { Prefer: "return=representation" }),
        body: JSON.stringify({ signature: row && row.signature ? row.signature : "", raw_body: row && typeof row.raw_body === "string" ? row.raw_body : "" }),
      });
      if (!res || res.status < 200 || res.status >= 300) return { ok: false, code: "STORAGE_WRITE_FAILED" };
      let data = [];
      try {
        data = await res.json();
      } catch {
        data = [];
      }
      return { ok: true, id: Array.isArray(data) && data[0] ? data[0].id : undefined };
    },

    async markConsumed(id) {
      if (id === undefined || id === null) return { ok: false };
      const res = await f(table + "?id=eq." + encodeURIComponent(String(id)), {
        method: "PATCH",
        headers: headers(key),
        body: JSON.stringify({ consumed_at: new Date().toISOString() }),
      });
      return { ok: Boolean(res && res.status >= 200 && res.status < 300) };
    },

    async pullUnconsumed({ limit } = {}) {
      const n = Number(limit) > 0 ? Math.min(Math.floor(Number(limit)), 100) : 20;
      const res = await f(table + "?select=id,signature,raw_body&consumed_at=is.null&order=id&limit=" + n, { method: "GET", headers: headers(key) });
      if (!res || res.status < 200 || res.status >= 300) return { ok: false, code: "STORAGE_READ_FAILED" };
      const data = await res.json();
      const rows = Array.isArray(data) ? data : [];
      if (rows.length) {
        await f(table + "?id=in.(" + rows.map((r) => encodeURIComponent(String(r.id))).join(",") + ")", {
          method: "PATCH",
          headers: headers(key),
          body: JSON.stringify({ consumed_at: new Date().toISOString() }),
        });
      }
      return { ok: true, rows };
    },
  };
}

// LINE 使用者信箱記憶。資料表尚未建立時（SQL 草案未執行）所有操作安全失敗，不影響 webhook。
export function createLineEmailMemoryRepo({ supabaseUrl, serviceRoleKey, ownerUserId, fetchImpl } = {}) {
  const url = clean(supabaseUrl);
  const key = typeof serviceRoleKey === "string" ? serviceRoleKey.trim() : "";
  const owner = typeof ownerUserId === "string" ? ownerUserId.trim() : "";
  const f = typeof fetchImpl === "function" ? fetchImpl : globalThis.fetch;
  if (!url || !key || !owner || typeof f !== "function") return null;
  const table = url + "/rest/v1/" + LINE_EMAIL_MEMORY_TABLE;

  return {
    async upsertLineUserEmailMemory(input = {}) {
      const ownerId = typeof input.ownerUserId === "string" && input.ownerUserId.trim() ? input.ownerUserId.trim() : owner;
      const lineUserId = typeof input.lineUserId === "string" ? input.lineUserId.trim() : "";
      const callerEmail = typeof input.callerEmail === "string" ? input.callerEmail.trim().toLowerCase() : "";
      if (!lineUserId || !callerEmail) return { ok: false, code: "MISSING_LINE_USER_OR_EMAIL" };
      const row = {
        owner_user_id: ownerId,
        line_user_id: lineUserId,
        caller_email: callerEmail,
        updated_at: new Date().toISOString(),
      };
      if (typeof input.callerName === "string" && input.callerName.trim()) row.caller_name = input.callerName.trim().slice(0, 120);
      if (typeof input.callerPhone === "string" && input.callerPhone.trim()) row.caller_phone = input.callerPhone.trim().slice(0, 40);
      try {
        const res = await f(table + "?on_conflict=owner_user_id,line_user_id", {
          method: "POST",
          headers: headers(key, { Prefer: "resolution=merge-duplicates,return=representation" }),
          body: JSON.stringify(row),
        });
        return { ok: Boolean(res && res.status >= 200 && res.status < 300) };
      } catch {
        return { ok: false, code: "STORAGE_WRITE_FAILED" };
      }
    },

    async getLineUserEmailMemory(input = {}) {
      const ownerId = typeof input.ownerUserId === "string" && input.ownerUserId.trim() ? input.ownerUserId.trim() : owner;
      const lineUserId = typeof input.lineUserId === "string" ? input.lineUserId.trim() : "";
      if (!lineUserId) return null;
      try {
        const q =
          table +
          "?select=line_user_id,caller_email,caller_name,caller_phone&owner_user_id=eq." +
          encodeURIComponent(ownerId) +
          "&line_user_id=eq." +
          encodeURIComponent(lineUserId) +
          "&limit=1";
        const res = await f(q, { method: "GET", headers: headers(key) });
        if (!res || res.status < 200 || res.status >= 300) return null;
        const data = await res.json();
        const row = Array.isArray(data) ? data[0] : null;
        if (!row) return null;
        return {
          lineUserId: row.line_user_id || lineUserId,
          callerEmail: row.caller_email || "",
          callerName: row.caller_name || "",
          callerPhone: row.caller_phone || "",
        };
      } catch {
        return null;
      }
    },
  };
}
