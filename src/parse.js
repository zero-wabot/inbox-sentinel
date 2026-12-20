// Splits a raw email into headers and body, then pulls the fields the engine scores.
export function parseRaw(raw) {
  const text = String(raw || "").replace(/\r\n/g, "\n");
  const split = text.indexOf("\n\n");
  const headerBlock = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? "" : text.slice(split + 2);
  const headers = {};
  for (const line of headerBlock.split("\n")) {
    if (/^[ \t]/.test(line) && Object.keys(headers).length) continue; // folded continuation
    const m = line.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (m) headers[m[1].toLowerCase()] = m[2].trim();
  }
  return {
    from: headers["from"] || "",
    replyTo: headers["reply-to"] || "",
    returnPath: headers["return-path"] || "",
    subject: headers["subject"] || "",
    authenticationResults: headers["authentication-results"] || "",
    body,
    headers
  };
}

export function normalizeInput(input) {
  if (input && typeof input.raw === "string" && input.raw.trim()) {
    return { ...parseRaw(input.raw), raw: input.raw };
  }
  return {
    from: String(input?.from || ""),
    replyTo: String(input?.replyTo || input?.reply_to || ""),
    returnPath: String(input?.returnPath || input?.return_path || ""),
    subject: String(input?.subject || ""),
    authenticationResults: String(input?.authenticationResults || input?.authentication_results || ""),
    body: String(input?.body || "")
  };
}
