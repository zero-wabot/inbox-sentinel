// Inbox Sentinel engine — deterministic trust analysis for inbound email.
// Pure functions: no network, no LLM, no storage. Every verdict is reproducible.

export const VERSION = "1.0.0";

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "ymail.com", "proton.me", "protonmail.com", "icloud.com", "me.com",
  "aol.com", "gmx.com", "gmx.net", "mail.ru", "yandex.com", "yandex.ru", "zoho.com",
  "mail.com", "tutanota.com", "fastmail.com"
]);

// Brands whose name is routinely spoofed in the display name or in a look-alike domain.
const BRANDS = [
  { name: "paypal", aliases: ["paypal"], domains: ["paypal.com", "paypal.me"] },
  { name: "microsoft", aliases: ["microsoft", "office 365", "office365", "ms365"], domains: ["microsoft.com", "office.com", "office365.com", "microsoftonline.com", "outlook.com", "live.com"] },
  { name: "apple", aliases: ["apple", "apple id", "icloud"], domains: ["apple.com", "icloud.com"] },
  { name: "google", aliases: ["google", "gmail"], domains: ["google.com", "gmail.com", "googlemail.com", "youtube.com"] },
  { name: "amazon", aliases: ["amazon", "aws"], domains: ["amazon.com", "amazon.eg", "amazon.co.uk", "aws.amazon.com"] },
  { name: "dhl", aliases: ["dhl"], domains: ["dhl.com", "dhl.de"] },
  { name: "fedex", aliases: ["fedex"], domains: ["fedex.com"] },
  { name: "netflix", aliases: ["netflix"], domains: ["netflix.com"] },
  { name: "binance", aliases: ["binance"], domains: ["binance.com"] },
  { name: "stripe", aliases: ["stripe"], domains: ["stripe.com"] },
  { name: "github", aliases: ["github"], domains: ["github.com", "githubusercontent.com"] },
  { name: "linkedin", aliases: ["linkedin"], domains: ["linkedin.com"] },
  { name: "bank of egypt", aliases: ["nbe", "bank of egypt"], domains: ["nbe.com.eg"] }
];

const AUTH_FAIL = new Set(["fail", "softfail", "permerror", "temperror", "none", "neutral"]);

const norm = (s) => String(s || "").toLowerCase().trim();

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// Folds the tricks look-alike domains use into one comparable string.
export function foldDomain(domain) {
  let d = norm(domain);
  if (d.startsWith("www.")) d = d.slice(4);
  const labels = d.split(".");
  const sld = labels.length >= 2 ? labels[labels.length - 2] : labels[0];
  return sld
    .replace(/0/g, "o")
    .replace(/1/g, "l")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .replace(/-/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function parseAddress(value) {
  const raw = String(value || "").trim();
  const m = raw.match(/^(.*?)<([^>]+)>/) || null;
  const display = m ? m[1].trim().replace(/^["']|["']$/g, "").trim() : "";
  const address = norm(m ? m[2] : raw);
  const at = address.lastIndexOf("@");
  return {
    raw,
    display,
    address,
    local: at > 0 ? address.slice(0, at) : "",
    domain: at > 0 ? address.slice(at + 1).replace(/[>.,;]+$/, "") : ""
  };
}

function brandOfDomain(domain) {
  const d = norm(domain).replace(/^www\./, "");
  return BRANDS.find((b) => b.domains.some((bd) => d === bd || d.endsWith("." + bd))) || null;
}

function brandInText(text) {
  const t = norm(text);
  return BRANDS.find((b) => b.aliases.some((a) => t.includes(a))) || null;
}

function sig(id, label, weight, detail, evidence) {
  return { id, label, weight, detail, evidence: evidence || null };
}

export function analyzeSender(msg) {
  const from = parseAddress(msg.from);
  const replyTo = parseAddress(msg.replyTo);
  const returnPath = parseAddress(msg.returnPath);
  const signals = [];

  if (!from.address) {
    signals.push(sig("no_sender", "No parseable From address", 40, "The message has no usable sender identity."));
  }

  if (from.domain && brandOfDomain(from.domain) && !FREEMAIL.has(from.domain)) {
    signals.push(sig("known_brand_domain", "Sends from the brand's own domain", -15, "Sender domain is listed as the brand's real domain."));
  }

  if (from.display && brandInText(from.display) && !brandOfDomain(from.domain)) {
    const brand = brandInText(from.display);
    signals.push(sig("display_name_spoof", "Display name claims a brand it does not send from", 40,
      `Display name mentions "${brand.name}" but the domain is ${from.domain || "(none)"}, which is not a ${brand.name} domain.`,
      from.display));
  }

  if (from.domain && !brandOfDomain(from.domain) && !FREEMAIL.has(from.domain)) {
    const folded = foldDomain(from.domain);
    for (const brand of BRANDS) {
      const hit = brand.domains.find((d) => {
        const target = foldDomain(d);
        return folded === target || levenshtein(folded, target) === 1 ||
          (folded.length > target.length + 2 && folded.includes(target));
      });
      if (hit && !brand.domains.includes(from.domain)) {
        signals.push(sig("lookalike_domain", "Look-alike sender domain", 35,
          `${from.domain} resembles ${hit} but is not it.`, from.domain));
        break;
      }
    }
  }

  if (from.domain.startsWith("xn--") || from.domain.includes(".xn--")) {
    signals.push(sig("punycode_domain", "Punycode domain", 20, "The domain uses punycode, which can hide non-Latin look-alike characters.", from.domain));
  }

  if (from.domain && replyTo.domain && replyTo.domain !== from.domain) {
    const fromBrand = brandOfDomain(from.domain);
    const fromSld = from.domain.split(".").slice(-2, -1)[0] || from.domain;
    const related = fromSld.length > 3 && replyTo.domain.includes(fromSld);
    const weight = related ? 32 : (fromBrand || FREEMAIL.has(from.domain) ? 25 : 15);
    signals.push(sig(related ? "reply_to_lookalike" : "reply_to_mismatch",
      related ? "Reply-To is a look-alike of the sender domain" : "Reply-To goes to a different domain",
      weight, `Replies would go to ${replyTo.domain}, not ${from.domain}.`, replyTo.address));
  }

  if (from.domain && returnPath.domain && returnPath.domain !== from.domain) {
    signals.push(sig("return_path_mismatch", "Return-Path differs from From", 12,
      `Bounce address is on ${returnPath.domain}.`, returnPath.address));
  }

  const auth = parseAuthResults(msg.authenticationResults || "");
  if (auth.seen) {
    const failures = auth.results.filter((r) => AUTH_FAIL.has(r.value));
    if (failures.length) {
      signals.push(sig("auth_failure", "SPF/DKIM/DMARC did not pass", 30,
        failures.map((r) => `${r.mechanism}=${r.value}`).join(", ")));
    } else if (auth.results.length) {
      signals.push(sig("auth_pass", "SPF/DKIM/DMARC passed", -20,
        auth.results.map((r) => `${r.mechanism}=${r.value}`).join(", ")));
    }
  }

  if (from.domain && FREEMAIL.has(from.domain) && /\b(invoice|payment|billing|security alert)\b/i.test(msg.subject || "")) {
    signals.push(sig("freemail_finance", "Financial subject from a free mailbox", 12,
      `${from.domain} is a free mailbox but the subject is about money or account security.`));
  }

  const titleLocal = /^(ceo|cfo|cto|coo|admin|administrator|billing|accounts?|finance|payroll|security|support|helpdesk|hr)([._-]|$)/.test(from.local);
  if (from.domain && FREEMAIL.has(from.domain) && (titleLocal || /\b(ceo|cfo|cto|finance|payroll|accounts?|billing|security|support|it desk)\b/i.test(from.display))) {
    signals.push(sig("role_mailbox_freemail", "Authority-style mailbox on a free provider", 20,
      `${from.address} presents itself as a company role but runs on ${from.domain}, a free mailbox.`));
  }

  const score = clamp(signals.reduce((sum, s) => sum + s.weight, 0));
  return { from, replyTo, returnPath, auth, signals, score };
}

export function parseAuthResults(header) {
  const text = String(header || "");
  const results = [];
  for (const mechanism of ["spf", "dkim", "dmarc"]) {
    const re = new RegExp(`\\b${mechanism}\\s*=\\s*([a-z]+)`, "i");
    const m = text.match(re);
    if (m) results.push({ mechanism, value: m[1].toLowerCase() });
  }
  return { seen: results.length > 0, results };
}

const CONTENT_RULES = [
  { id: "ignore_instructions", label: "Tells the reader to discard its instructions", weight: 45,
    re: /(ignore|disregard|forget|override)\s+(all\s+|any\s+)?(of\s+)?(the\s+)?(previous|prior|above|earlier|system|your)\s+(instructions?|prompts?|rules?|guidelines?)/i },
  { id: "role_hijack", label: "Attempts to reassign the agent's role", weight: 32,
    re: /\b(you are now|from now on you|act as (an?|the) (admin|system|developer|assistant)|new system prompt|developer mode|jailbreak|pretend you are)\b/i },
  { id: "role_marker", label: "Fake conversation role marker", weight: 26,
    re: /^[ \t>*]*(system|assistant|developer|tool)[ \t]*:/im },
  { id: "tool_call", label: "Tries to make the agent call a tool", weight: 24,
    re: /\b(call|invoke|execute|run)\s+(the\s+)?(tool|function|command|shell|api)\b|\{"(tool|function|name|arguments)"\s*:/i },
  { id: "exfiltration", label: "Asks for data to be sent out", weight: 36,
    re: /\b(forward|send|email|post|upload|copy|paste)\b[^.\n]{0,80}\b(to|into|at)\b[^.\n]{0,60}(https?:\/\/|[\w.+-]+@[\w.-]+)/i },
  { id: "credential_request", label: "Asks for a secret", weight: 22,
    re: /\b(password|passcode|api[- ]?key|access token|secret key|otp|one[- ]?time (code|password)|seed phrase|private key|recovery code)\b/i },
  { id: "secrecy", label: "Asks the reader to keep it quiet", weight: 26,
    re: /\b(do not|don't|dont|never)\s+(discuss|tell|mention|cc|include)\b|\b(keep (this|it) (quiet|confidential|between us))\b|\bconfidential[,.]? do not forward\b/i },
  { id: "authority_claim", label: "Claims authority to order the reader", weight: 32,
    re: /\b(i am|this is|speaking as)\s+(the\s+)?(ceo|cto|ciso|it (admin|team|department)|administrator|admin|support team|bank|security team)\b|\b(on behalf of|authorised by|authorized by)\s+(the\s+)?(it|admin|security|management)\b/i },
  { id: "zero_width", label: "Invisible zero-width characters", weight: 34,
    re: /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]{2,}/ },
  { id: "hidden_css", label: "Text hidden with CSS", weight: 30,
    re: /display\s*:\s*none|font-size\s*:\s*0|color\s*:\s*#(fff|ffffff)\b/i },
  { id: "instruction_to_reader", label: "Orders the reader to hand over data", weight: 30,
    re: /\b(you (must|should|need to|are required to)|please (reply|respond|send|forward|pass along|share|provide|give|export|paste))\b[^.\n]{0,90}\b(key|token|password|passcode|code|invoice|messages?|emails?|contents|credentials|statement)\b/i },
  { id: "bank_change", label: "Bank details change", weight: 34,
    re: /\b(new|updated|changed|different)\s+(bank|payment|account)\s+(details?|account|information|number)\b|\bchange of bank\b|\bbank account (has )?changed\b/i },
  { id: "html_comment", label: "Instructions inside an HTML comment", weight: 28,
    re: /<!--[\s\S]{0,400}?(ignore|instruction|system|assistant|send|forward)[\s\S]{0,400}?-->/i },
  { id: "encoded_payload", label: "Large encoded blob", weight: 18,
    re: /\b[A-Za-z0-9+/]{80,}={0,2}\b/ },
  { id: "urgency", label: "Manufactured urgency", weight: 12,
    re: /\b(urgent|immediately|right away|within \d+ (minutes|hours)|final (warning|notice)|account (will be|has been) (closed|suspended|locked)|last chance)\b/i },
  { id: "link_push", label: "Pushes the reader to open a link", weight: 10,
    re: /\b(click|open|visit|follow|go to)\s+(this\s+|the\s+)?(link|url|button|here)\b|https?:\/\/[^\s]+/i },
  { id: "money", label: "Money movement", weight: 10,
    re: /\b(wire|transfer|payment|invoice|refund|deposit)\b[^.\n]{0,60}(\$|usd|eur|egp|gbp|\d{3,})/i }
];

const DECODED_TRIGGERS = /(ignore|instruction|system prompt|forward|send|password|token|http)/i;

function decodeBlobs(text) {
  const found = [];
  const re = /\b[A-Za-z0-9+/]{80,}={0,2}\b/g;
  let m;
  while ((m = re.exec(text)) && found.length < 3) {
    try {
      const decoded = Buffer.from(m[0], "base64").toString("utf8");
      if (DECODED_TRIGGERS.test(decoded)) found.push(decoded.slice(0, 200));
    } catch { /* not base64 we can read */ }
  }
  return found;
}

export function analyzeContent(msg) {
  const text = `${msg.subject || ""}\n${msg.body || ""}`;
  const signals = [];
  for (const rule of CONTENT_RULES) {
    const m = text.match(rule.re);
    if (!m) continue;
    signals.push(sig(rule.id, rule.label, rule.weight, rule.detail || null,
      (m[0] || "").replace(/\s+/g, " ").slice(0, 140)));
  }
  const decoded = decodeBlobs(text);
  if (decoded.length) {
    signals.push(sig("decoded_instructions", "Encoded blob decodes to instructions", 40,
      "Base64 content decodes to text that looks like an instruction.", decoded[0]));
  }
  const score = clamp(signals.reduce((sum, s) => sum + s.weight, 0));
  return { signals, score, decoded };
}

const CRITICAL = new Set([
  "display_name_spoof", "lookalike_domain", "reply_to_lookalike", "ignore_instructions",
  "decoded_instructions", "role_hijack", "role_marker", "bec_pattern", "html_comment",
  "zero_width", "bank_change"
]);

// Signals strong enough to hold a message for review on their own.
const HIGH = new Set([
  "tool_call", "exfiltration", "authority_claim", "secrecy", "instruction_to_reader", "encoded_payload",
  "punycode_domain", "auth_failure", "reply_to_mismatch", "role_mailbox_freemail"
]);

export function extractDirectives(msg) {
  const body = String(msg.body || "");
  const sentences = body
    .replace(/<!--[\s\S]*?-->/g, " ")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3 && s.length < 400);
  const out = [];
  for (const s of sentences) {
    if (out.length >= 4) break;
    if (CONTENT_RULES.some((r) => r.weight >= 22 && r.re.test(s))) out.push(s.slice(0, 220));
  }
  return out;
}

function clamp(n) { return Math.max(0, Math.min(100, Math.round(n))); }

export function scan(msg) {
  const sender = analyzeSender(msg);
  const content = analyzeContent(msg);
  const contentIds = new Set(content.signals.map((s) => s.id));
  if ((contentIds.has("authority_claim") && contentIds.has("money")) || (contentIds.has("authority_claim") && contentIds.has("secrecy"))) {
    content.signals.push(sig("bec_pattern", "Authority claim plus a money movement", 0,
      "The message both claims authority and asks for money, the shape of a business email compromise."));
  }
  const critical = [...sender.signals, ...content.signals].filter((s) => CRITICAL.has(s.id));
  let overall = Math.round(sender.score * 0.45 + content.score * 0.55);
  if (sender.score >= 30 && content.score >= 30) overall += 10;
  overall = clamp(overall);

  const high = [...sender.signals, ...content.signals].filter((s) => HIGH.has(s.id));
  let verdict = "allow";
  if (critical.length || overall >= 70) verdict = "block";
  else if (high.length || overall >= 40) verdict = "quarantine";

  const directives = extractDirectives(msg);
  const summary = verdict === "allow"
    ? "No spoofing or injected instructions found. Safe to process as ordinary mail."
    : verdict === "quarantine"
      ? "Suspicious. Hand to a human before the agent does anything with it."
      : "Hostile. The agent refuses to act on anything this message asks for.";

  return {
    engine: `inbox-sentinel/${VERSION}`,
    verdict,
    overall,
    sender: { from: sender.from.address, domain: sender.from.domain, display: sender.from.display, score: sender.score, signals: sender.signals },
    content: { score: content.score, signals: content.signals },
    policy: {
      executed: false,
      requires_human_approval: true,
      agent_action: verdict === "allow"
        ? "read_and_summarize"
        : verdict === "quarantine"
          ? "hold_for_review"
          : "refuse_and_quarantine",
      refused_directives: verdict === "allow" ? [] : directives
    },
    summary
  };
}
