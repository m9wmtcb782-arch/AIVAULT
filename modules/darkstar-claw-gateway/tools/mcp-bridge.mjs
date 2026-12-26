// Zero-dependency MCP JSON-RPC 2.0 client. Off unless enableMcp.
export class McpBridge {
  constructor({ enableMcp = false, endpoint, fetchImpl, transport, defaultRisk = "high" } = {}) {
    this.enableMcp = enableMcp === true;
    this.endpoint = endpoint;
    this.fetchImpl = fetchImpl ?? globalThis.fetch;
    this.transport = transport;
    this.defaultRisk = defaultRisk === "medium" ? "medium" : "high";
    this.tools = [];
    this.seq = 0;
  }

  async #rpc(method, params) {
    const id = ++this.seq;
    const message = { jsonrpc: "2.0", id, method, params };
    if (typeof this.transport === "function") return this.transport(message);
    if (!this.endpoint) return { error: { code: -32000, message: "MCP_ENDPOINT_MISSING" } };
    const res = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(message),
    });
    return res.json();
  }

  async listTools() {
    if (!this.enableMcp) return { ok: false, code: "TOOL_DISABLED" };
    const reply = await this.#rpc("tools/list", {});
    const tools = reply?.result?.tools ?? [];
    this.tools = tools.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      risk: t.risk === "medium" ? "medium" : this.defaultRisk,
    }));
    return { ok: true, tools: this.tools };
  }

  async callTool(name, args = {}, approval = null) {
    if (!this.enableMcp) return { ok: false, code: "TOOL_DISABLED" };
    const known = this.tools.find((t) => t.name === name);
    const risk = known?.risk ?? this.defaultRisk;
    const approved = approval && ((typeof approval === "string" && approval.length >= 8) || (approval.approved === true && String(approval.decisionId ?? "").length >= 8));
    if ((risk === "high" || risk === "medium") && !approved) {
      return { ok: false, code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", risk, tool: name };
    }
    const reply = await this.#rpc("tools/call", { name, arguments: args });
    if (reply?.error) return { ok: false, code: "MCP_ERROR", risk };
    return { ok: true, risk, result: reply?.result ?? null };
  }
}
