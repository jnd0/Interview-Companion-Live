import { GoogleGenAI, Modality } from "@google/genai";

const PORT = parseInt(process.env.PORT || "3000");
const GOOGLE_CLOUD_PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const GOOGLE_CLOUD_LOCATION = process.env.GOOGLE_CLOUD_LOCATION || "us-central1";
const REQUESTED_GOOGLE_GENAI_API_VERSION = process.env.GOOGLE_GENAI_API_VERSION || "v1";
const GOOGLE_GENAI_API_VERSION = "v1";
const ENABLE_DEBUG_ROUTES = process.env.ENABLE_DEBUG_ROUTES === "true";
const TRUST_PROXY_HEADERS = process.env.TRUST_PROXY_HEADERS === "true";
const ABANDONED_SESSION_TTL_MS = parseDurationMs(process.env.ABANDONED_SESSION_TTL_MS, 10 * 60 * 1000);
const MAX_SESSION_AGE_MS = parseDurationMs(process.env.MAX_SESSION_AGE_MS, 60 * 60 * 1000);
const SESSION_TOKEN_TTL_MS = parseDurationMs(process.env.SESSION_TOKEN_TTL_MS, 60 * 1000);
const MAX_JOB_DESCRIPTION_CHARS = parseDurationMs(process.env.MAX_JOB_DESCRIPTION_CHARS, 15000);
const MAX_RESUME_CHARS = parseDurationMs(process.env.MAX_RESUME_CHARS, 10000);
const MAX_START_SESSION_BODY_BYTES = parseDurationMs(process.env.MAX_START_SESSION_BODY_BYTES, 1_000_000);
const REPORT_MODEL = process.env.REPORT_MODEL || "gemini-3.1-flash-lite-preview";
const REPORT_FALLBACK_MODELS = ["gemini-2.5-flash"];
const REPORT_PROMPT_MAX_CHARS = parseDurationMs(process.env.REPORT_PROMPT_MAX_CHARS, 16000);
const LIVE_CONNECT_TIMEOUT_MS = parseDurationMs(process.env.LIVE_CONNECT_TIMEOUT_MS, 20000);
const VALID_DIFFICULTIES = new Set(["warmup", "standard", "grilling"]);
const VALID_FOCUS_AREAS = new Set([
  "technical deep-dive",
  "behavioral",
  "system design",
  "culture fit",
  "salary negotiation",
  "intro pitch",
]);
const VALID_LANGUAGES = new Set(["en", "es", "fr", "de", "pt", "ja", "zh", "hi", "ar", "ko", "it"]);
const VALID_PERSONAS = new Set(["professional", "supportive-coach", "no-nonsense", "friendly-peer"]);
const VALID_PRACTICE_STYLES = new Set(["guided", "challenge"]);

type FocusArea =
  | "technical deep-dive"
  | "behavioral"
  | "system design"
  | "culture fit"
  | "salary negotiation"
  | "intro pitch";

type InterviewLanguage = "en" | "es" | "fr" | "de" | "pt" | "ja" | "zh" | "hi" | "ar" | "ko" | "it";
type InterviewPersona = "professional" | "supportive-coach" | "no-nonsense" | "friendly-peer";
type PracticeStyle = "guided" | "challenge";

interface ClientMetrics {
  responseLatencyMsAvg?: number;
  responseLatencyMsPerQuestion?: number[];
  talkRatioUserPct?: number;
  talkRatioAiPct?: number;
  speakingPaceWpm?: number;
  fillerCount?: number;
  hedgingCount?: number;
  longPauseCount?: number;
  starCoveragePct?: number;
  topicCoveragePct?: number;
  topicCoverageText?: string;
  topicKeywords?: string[];
  mentionedKeywords?: string[];
  audioConfidenceAvg?: number;
  perQuestion?: Array<{
    questionSummary: string;
    responseLatencyMs?: number;
    answerWords?: number;
    star?: { s: boolean; t: boolean; a: boolean; r: boolean };
    scoreHint?: number;
  }>;
  previousSessionComparison?: {
    hadPrevious: boolean;
    scoreDelta?: number;
    answerLengthDelta?: number;
    fillerDelta?: number;
    starDelta?: number;
    previousSummary?: string;
  };
}

if (!GOOGLE_CLOUD_PROJECT) {
  console.error("Error: GOOGLE_CLOUD_PROJECT environment variable is required");
  process.exit(1);
}

if (REQUESTED_GOOGLE_GENAI_API_VERSION !== "v1") {
  console.warn(
    `Warning: GOOGLE_GENAI_API_VERSION=${REQUESTED_GOOGLE_GENAI_API_VERSION} requested, ` +
    "but forcing v1 for Vertex Live API compatibility."
  );
}

const ai = new GoogleGenAI({
  vertexai: true,
  project: GOOGLE_CLOUD_PROJECT,
  location: GOOGLE_CLOUD_LOCATION,
  apiVersion: GOOGLE_GENAI_API_VERSION,
});

function parseDurationMs(value: string | undefined, fallback: number): number {
  if (!value) return fallback;

  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function debugLog(...args: unknown[]): void {
  if (ENABLE_DEBUG_ROUTES) {
    console.log(...args);
  }
}

function errorResponse(status: number, error: string, message: string, details?: string): Response {
  const payload: Record<string, string> = { error, message };
  if (details) {
    payload.details = details;
  }
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function formatLiveConnectError(error: unknown): string {
  const message = extractErrorMessage(error);

  if (message.includes("Expected 101 status code") || message.includes("WebSocket")) {
    return `Failed to establish Vertex Live API WebSocket. Check that Vertex AI API is enabled for project ${GOOGLE_CLOUD_PROJECT} and that your ADC credentials are valid.`;
  }

  if (message.includes("SERVICE_DISABLED") || message.includes("aiplatform.googleapis.com")) {
    return `Vertex AI API is disabled for project ${GOOGLE_CLOUD_PROJECT}. Enable aiplatform.googleapis.com and retry.`;
  }

  if (message.includes("PERMISSION_DENIED") || message.includes("403")) {
    return `Permission denied connecting to Vertex AI. Re-run 'gcloud auth application-default login' and ensure access to project ${GOOGLE_CLOUD_PROJECT}.`;
  }

  return message;
}

async function connectLiveWithTimeout(params: Parameters<typeof ai.live.connect>[0], timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`Timed out after ${timeoutMs}ms while connecting to Vertex Live API.`));
      }, timeoutMs);
    });

    return await Promise.race([ai.live.connect(params), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

// ============================================
// CLEAN CODE: Rate Limiter Module
// ============================================

interface RateLimitConfig {
  windowMs: number;        // Time window in milliseconds
  maxRequests: number;     // Max requests per window
  blockDurationMs: number; // How long to block after exceeding limit
}

interface RateLimitEntry {
  count: number;
  windowStart: number;
  blockedUntil: number | null;
}

class RateLimiter {
  private limits: Map<string, RateLimitEntry> = new Map();
  private config: RateLimitConfig;

  constructor(config: RateLimitConfig) {
    this.config = config;
    // Clean up old entries every minute
    setInterval(() => this.cleanup(), 60000);
  }

  /**
   * Check if a request from the given identifier should be allowed
   * Returns true if allowed, false if rate limited
   */
  allowRequest(identifier: string): boolean {
    const now = Date.now();
    const entry = this.limits.get(identifier);

    // Check if currently blocked
    if (entry?.blockedUntil && now < entry.blockedUntil) {
      return false;
    }

    // Check if we need to reset the window
    if (!entry || now - entry.windowStart > this.config.windowMs) {
      this.limits.set(identifier, {
        count: 1,
        windowStart: now,
        blockedUntil: null
      });
      return true;
    }

    // Check if within limit
    if (entry.count < this.config.maxRequests) {
      entry.count++;
      return true;
    }

    // Exceeded limit - block the client
    entry.blockedUntil = now + this.config.blockDurationMs;
    console.log(`[RateLimiter] Client ${identifier} blocked for ${this.config.blockDurationMs}ms`);
    return false;
  }

  /**
   * Get rate limit status for a client
   */
  getStatus(identifier: string): { allowed: boolean; remaining: number; resetIn: number } {
    const now = Date.now();
    const entry = this.limits.get(identifier);

    if (!entry) {
      return { allowed: true, remaining: this.config.maxRequests, resetIn: 0 };
    }

    if (entry.blockedUntil && now < entry.blockedUntil) {
      return { allowed: false, remaining: 0, resetIn: entry.blockedUntil - now };
    }

    const resetIn = Math.max(0, this.config.windowMs - (now - entry.windowStart));
    const remaining = Math.max(0, this.config.maxRequests - entry.count);

    return { allowed: remaining > 0, remaining, resetIn };
  }

  /**
   * Clean up old entries to prevent memory leaks
   */
  private cleanup(): void {
    const now = Date.now();
    for (const [identifier, entry] of this.limits.entries()) {
      // Remove entries whose window has passed and they're not blocked
      if (!entry.blockedUntil && now - entry.windowStart > this.config.windowMs) {
        this.limits.delete(identifier);
      }
    }
  }
}

// Initialize rate limiters with different configs for different endpoints
const apiRateLimiter = new RateLimiter({
  windowMs: 60000,      // 1 minute
  maxRequests: 10,      // 10 requests per minute
  blockDurationMs: 60000 // Block for 1 minute if exceeded
});

const reportRateLimiter = new RateLimiter({
  windowMs: 300000,     // 5 minutes
  maxRequests: 5,       // 5 reports per 5 minutes
  blockDurationMs: 300000 // Block for 5 minutes if exceeded
});

const practiceRateLimiter = new RateLimiter({
  windowMs: 60000,      // 1 minute
  maxRequests: 20,      // 20 practice-related requests per minute
  blockDurationMs: 60000 // Block for 1 minute if exceeded
});

function getTrustedForwardedIp(req: Request): string | null {
  if (!TRUST_PROXY_HEADERS) {
    return null;
  }

  const forwarded = req.headers.get("x-forwarded-for");
  if (!forwarded) {
    return null;
  }

  const firstIp = forwarded
    .split(",")
    .map((part) => part.trim())
    .find(Boolean);

  return firstIp || null;
}

/**
 * Get client identifier from request (prefer server-derived IPs)
 */
function getClientIdentifier(req: Request, server?: Bun.Server<any>): string {
  const directIp = server?.requestIP(req)?.address;
  if (directIp) {
    return directIp;
  }

  const forwardedIp = getTrustedForwardedIp(req);
  if (forwardedIp) {
    return forwardedIp;
  }

  const userAgent = req.headers.get("user-agent") || "unknown-agent";
  return `anonymous:${userAgent.slice(0, 120)}`;
}

function createSessionToken(): string {
  return crypto.randomUUID();
}

function isSafePublicPath(pathname: string): boolean {
  if (!pathname.startsWith("/")) {
    return false;
  }

  try {
    const decoded = decodeURIComponent(pathname);
    if (decoded.includes("..") || decoded.includes("\\") || decoded.includes("\0")) {
      return false;
    }
  } catch {
    return false;
  }

  return true;
}

function normalizeDifficulty(value: unknown): "warmup" | "standard" | "grilling" {
  if (typeof value !== "string") {
    return "standard";
  }

  const normalized = value.trim().toLowerCase();
  if (VALID_DIFFICULTIES.has(normalized)) {
    return normalized as "warmup" | "standard" | "grilling";
  }

  return "standard";
}

function normalizeLanguage(value: unknown): InterviewLanguage {
  if (typeof value !== "string") {
    return "en";
  }

  const normalized = value.trim().toLowerCase();
  if (VALID_LANGUAGES.has(normalized)) {
    return normalized as InterviewLanguage;
  }

  return "en";
}

function normalizePersona(value: unknown): InterviewPersona {
  if (typeof value !== "string") {
    return "professional";
  }

  const normalized = value.trim().toLowerCase();
  if (VALID_PERSONAS.has(normalized)) {
    return normalized as InterviewPersona;
  }

  return "professional";
}

function normalizePracticeStyle(value: unknown): PracticeStyle {
  if (typeof value !== "string") {
    return "guided";
  }

  const normalized = value.trim().toLowerCase();
  if (VALID_PRACTICE_STYLES.has(normalized)) {
    return normalized as PracticeStyle;
  }

  return "guided";
}

function difficultyPromptBlock(difficulty: "warmup" | "standard" | "grilling"): string {
  if (difficulty === "warmup") {
    return `DIFFICULTY MODE: WARM-UP
- Keep tone encouraging and calm.
- Start with straightforward behavioral and resume-based questions.
- Use gentle follow-ups and avoid adversarial phrasing.`;
  }

  if (difficulty === "grilling") {
    return `DIFFICULTY MODE: GRILLING
- Push for precision and challenge vague statements.
- Ask direct, targeted follow-up questions when claims are unclear.
- Keep interview professional but intentionally high-pressure.
- In the final evaluation, account for heightened difficulty and score fairly.`;
  }

  return `DIFFICULTY MODE: STANDARD
- Balanced technical and behavioral questioning.
- Probe weak answers with clear follow-ups.
- Maintain a professional, fair pace.`;
}

function languagePromptBlock(language: InterviewLanguage): string {
  if (language === "es") {
    return `LANGUAGE MODE: SPANISH
- Conduct the interview in Spanish.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "fr") {
    return `LANGUAGE MODE: FRENCH
- Conduct the interview in French.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "de") {
    return `LANGUAGE MODE: GERMAN
- Conduct the interview in German.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "pt") {
    return `LANGUAGE MODE: PORTUGUESE
- Conduct the interview in Portuguese.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "ja") {
    return `LANGUAGE MODE: JAPANESE
- Conduct the interview in Japanese.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "zh") {
    return `LANGUAGE MODE: MANDARIN CHINESE
- Conduct the interview in Mandarin Chinese.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "hi") {
    return `LANGUAGE MODE: HINDI
- Conduct the interview in Hindi.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "ar") {
    return `LANGUAGE MODE: ARABIC
- Conduct the interview in Arabic.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "ko") {
    return `LANGUAGE MODE: KOREAN
- Conduct the interview in Korean.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  if (language === "it") {
    return `LANGUAGE MODE: ITALIAN
- Conduct the interview in Italian.
- Keep wording natural for spoken conversation.
- Keep technical terms in English only when that is more natural.`;
  }

  return `LANGUAGE MODE: ENGLISH
- Conduct the interview in English.`;
}

function personaPromptBlock(persona: InterviewPersona): string {
  if (persona === "supportive-coach") {
    return `INTERVIEWER PERSONA: SUPPORTIVE COACH
- Encouraging and calm tone.
- Helps candidate recover when answers are weak.
- Still evaluates honestly with practical coaching nudges.`;
  }

  if (persona === "no-nonsense") {
    return `INTERVIEWER PERSONA: NO-NONSENSE EVALUATOR
- Direct, concise, and rigorous.
- Pushes for specifics and measurable outcomes.
- Avoids fluff and keeps a high bar.`;
  }

  if (persona === "friendly-peer") {
    return `INTERVIEWER PERSONA: FRIENDLY PEER
- Warm and collaborative tone.
- Uses conversational framing while still probing deeply.
- Makes the candidate comfortable enough to show thinking clearly.`;
  }

  return `INTERVIEWER PERSONA: PROFESSIONAL INTERVIEWER
- Neutral, professional, and fair.
- Balanced warmth and rigor.`;
}

function practiceModePromptBlock(practiceMode: boolean, practiceStyle: PracticeStyle): string {
  if (!practiceMode) {
    return `PRACTICE MODE: OFF
- Run as a normal mock interview.`;
  }

  if (practiceStyle === "challenge") {
    return `PRACTICE MODE: LIVE CHALLENGE
- Ask one focused interview question at a time.
- After each candidate answer, give concise spoken feedback and one tighter model answer sentence.
- Keep pressure realistic but professional.
- Progress from medium to harder questions.`;
  }

  return `PRACTICE MODE: LIVE GUIDED
- Ask one focused interview question at a time.
- After each candidate answer, provide brief spoken coaching and one stronger answer pattern.
- Keep tone encouraging and instructional.
- Help candidate improve in real time while maintaining interview realism.`;
}

function parseFocusAreas(value: unknown): { focusAreas: FocusArea[]; invalid: string[] } {
  if (value === undefined || value === null) {
    return { focusAreas: [], invalid: [] };
  }

  if (!Array.isArray(value)) {
    return { focusAreas: [], invalid: ["focusAreas must be an array of strings"] };
  }

  const focusAreas: FocusArea[] = [];
  const invalid: string[] = [];

  for (const item of value) {
    if (typeof item !== "string") {
      invalid.push(String(item));
      continue;
    }

    const normalized = item.trim().toLowerCase();
    if (!VALID_FOCUS_AREAS.has(normalized)) {
      invalid.push(item);
      continue;
    }

    if (!focusAreas.includes(normalized as FocusArea)) {
      focusAreas.push(normalized as FocusArea);
    }
  }

  return { focusAreas, invalid };
}

function focusAreaPromptBlock(focusAreas: FocusArea[]): string {
  if (focusAreas.length === 0) {
    return `FOCUS AREAS: BALANCED
- Use a balanced mix of technical, behavioral, and communication questions.`;
  }

  const instructions: string[] = [];
  if (focusAreas.includes("technical deep-dive")) {
    instructions.push("Prioritize implementation details, tradeoffs, debugging, and technical depth.");
  }
  if (focusAreas.includes("behavioral")) {
    instructions.push("Include behavioral questions and probe for ownership, teamwork, and conflict resolution.");
  }
  if (focusAreas.includes("system design")) {
    instructions.push("Add architecture and system design scenarios with scaling and reliability follow-ups.");
  }
  if (focusAreas.includes("culture fit")) {
    instructions.push("Probe values alignment, collaboration style, and working preferences.");
  }
  if (focusAreas.includes("salary negotiation")) {
    instructions.push("Include one compensation/expectation discussion prompt and evaluate negotiation clarity professionally.");
  }
  if (focusAreas.includes("intro pitch")) {
    instructions.push("Evaluate the candidate's 'tell me about yourself' narrative and ask for a tighter second version.");
  }

  return `FOCUS AREAS: ${focusAreas.join(", ")}
${instructions.map((instruction) => `- ${instruction}`).join("\n")}`;
}

function normalizeKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .replace(/[^a-z0-9\s\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractJobRequirements(jobDescription: string, maxItems: number = 14): string[] {
  const lines = jobDescription
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const bulletCandidates = lines
    .filter((line) => /^(\-|\*|•|\d+\.|requirements?:|must\s+have|nice\s+to\s+have)/i.test(line))
    .map((line) => line.replace(/^(\-|\*|•|\d+\.|requirements?:|must\s+have:?|nice\s+to\s+have:?)/i, "").trim())
    .filter((line) => line.length > 2 && line.length < 140);

  const fallbackWords = jobDescription
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3)
    .filter((word) => !new Set([
      "with", "your", "from", "that", "this", "will", "have", "about", "role", "team", "work", "experience", "years", "using", "ability", "strong", "skills", "looking", "developer"
    ]).has(word));

  const freq = new Map<string, number>();
  for (const word of fallbackWords) {
    freq.set(word, (freq.get(word) || 0) + 1);
  }

  const fallbackCandidates = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxItems)
    .map(([word]) => word);

  const combined = [...bulletCandidates, ...fallbackCandidates]
    .map((item) => normalizeKeyword(item))
    .filter((item) => item.length > 1);

  const deduped: string[] = [];
  for (const item of combined) {
    if (!deduped.includes(item)) {
      deduped.push(item);
    }
    if (deduped.length >= maxItems) {
      break;
    }
  }

  return deduped;
}

function computeRequirementCoverage(requirements: string[], transcript: TranscriptEntry[]): Array<{ requirement: string; status: "strong" | "brief" | "missed"; evidence: string }> {
  const candidateText = transcript
    .filter((entry) => entry.role === "user")
    .map((entry) => entry.text)
    .join(" ")
    .toLowerCase();

  return requirements.map((requirement) => {
    const tokens = requirement.split(/\s+/).filter((token) => token.length > 2);
    const hits = tokens.filter((token) => candidateText.includes(token));
    const coverageRatio = tokens.length > 0 ? hits.length / tokens.length : 0;

    if (coverageRatio >= 0.7 || hits.length >= 2) {
      return { requirement, status: "strong", evidence: "Candidate addressed this with multiple relevant points." };
    }

    if (coverageRatio >= 0.3 || hits.length === 1) {
      return { requirement, status: "brief", evidence: "Candidate mentioned this briefly but without enough depth." };
    }

    return { requirement, status: "missed", evidence: "No clear evidence from the transcript." };
  });
}

function parseClientMetrics(value: unknown): ClientMetrics | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const raw = value as Record<string, unknown>;

  const asNumber = (key: string): number | undefined => {
    const v = raw[key];
    return typeof v === "number" && Number.isFinite(v) ? v : undefined;
  };

  const asNumberArray = (key: string): number[] | undefined => {
    const v = raw[key];
    if (!Array.isArray(v)) return undefined;
    const parsed = v.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
    return parsed.length > 0 ? parsed : undefined;
  };

  const asStringArray = (key: string): string[] | undefined => {
    const v = raw[key];
    if (!Array.isArray(v)) return undefined;
    const parsed = v
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .slice(0, 40);
    return parsed.length > 0 ? parsed : undefined;
  };

  const metrics: ClientMetrics = {
    responseLatencyMsAvg: asNumber("responseLatencyMsAvg"),
    responseLatencyMsPerQuestion: asNumberArray("responseLatencyMsPerQuestion"),
    talkRatioUserPct: asNumber("talkRatioUserPct"),
    talkRatioAiPct: asNumber("talkRatioAiPct"),
    speakingPaceWpm: asNumber("speakingPaceWpm"),
    fillerCount: asNumber("fillerCount"),
    hedgingCount: asNumber("hedgingCount"),
    longPauseCount: asNumber("longPauseCount"),
    starCoveragePct: asNumber("starCoveragePct"),
    topicCoveragePct: asNumber("topicCoveragePct"),
    audioConfidenceAvg: asNumber("audioConfidenceAvg"),
    topicCoverageText: typeof raw.topicCoverageText === "string" ? raw.topicCoverageText.slice(0, 300) : undefined,
    topicKeywords: asStringArray("topicKeywords"),
    mentionedKeywords: asStringArray("mentionedKeywords"),
  };

  if (raw.previousSessionComparison && typeof raw.previousSessionComparison === "object") {
    const prev = raw.previousSessionComparison as Record<string, unknown>;
    metrics.previousSessionComparison = {
      hadPrevious: Boolean(prev.hadPrevious),
      scoreDelta: typeof prev.scoreDelta === "number" && Number.isFinite(prev.scoreDelta) ? prev.scoreDelta : undefined,
      answerLengthDelta: typeof prev.answerLengthDelta === "number" && Number.isFinite(prev.answerLengthDelta) ? prev.answerLengthDelta : undefined,
      fillerDelta: typeof prev.fillerDelta === "number" && Number.isFinite(prev.fillerDelta) ? prev.fillerDelta : undefined,
      starDelta: typeof prev.starDelta === "number" && Number.isFinite(prev.starDelta) ? prev.starDelta : undefined,
      previousSummary: typeof prev.previousSummary === "string" ? prev.previousSummary.slice(0, 280) : undefined,
    };
  }

  if (Array.isArray(raw.perQuestion)) {
    metrics.perQuestion = raw.perQuestion
      .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
      .slice(0, 14)
      .map((entry) => ({
        questionSummary: typeof entry.questionSummary === "string" ? entry.questionSummary.slice(0, 220) : "Unknown question",
        responseLatencyMs: typeof entry.responseLatencyMs === "number" && Number.isFinite(entry.responseLatencyMs) ? entry.responseLatencyMs : undefined,
        answerWords: typeof entry.answerWords === "number" && Number.isFinite(entry.answerWords) ? entry.answerWords : undefined,
        scoreHint: typeof entry.scoreHint === "number" && Number.isFinite(entry.scoreHint) ? entry.scoreHint : undefined,
        star: entry.star && typeof entry.star === "object"
          ? {
              s: Boolean((entry.star as Record<string, unknown>).s),
              t: Boolean((entry.star as Record<string, unknown>).t),
              a: Boolean((entry.star as Record<string, unknown>).a),
              r: Boolean((entry.star as Record<string, unknown>).r),
            }
          : undefined,
      }));
  }

  return metrics;
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // continue
  }

  const fencedMatch = trimmed.match(/```json\s*([\s\S]*?)```/i) || trimmed.match(/```\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    try {
      return JSON.parse(fencedMatch[1].trim());
    } catch {
      // continue
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    return JSON.parse(candidate);
  }

  throw new Error("Could not parse JSON object from model output");
}

function extractReadableTextFromHtml(html: string): string {
  const withoutScript = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");

  const withLineBreaks = withoutScript
    .replace(/<(h1|h2|h3|h4|h5|h6|li|p|br|div|section|article|tr|td|th)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  return withLineBreaks
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function generateTextWithFallback(prompt: string): Promise<string> {
  const candidateModels = [REPORT_MODEL, ...REPORT_FALLBACK_MODELS.filter((model) => model !== REPORT_MODEL)];
  let lastError: unknown = null;

  for (const model of candidateModels) {
    try {
      const result = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
      });

      if (result.text) {
        return result.text;
      }
      lastError = new Error(`Model ${model} returned empty content`);
    } catch (error) {
      lastError = error;
      if (isModelAccessError(error)) {
        continue;
      }
      throw error;
    }
  }

  throw (lastError instanceof Error ? lastError : new Error(String(lastError || 'Generation failed')));
}

/**
 * Create rate limit response
 */
function createRateLimitResponse(status: { allowed: boolean; remaining: number; resetIn: number }): Response {
  return new Response(
    JSON.stringify({
      error: 'Rate limit exceeded',
      message: `Too many requests. Please try again in ${Math.ceil(status.resetIn / 1000)} seconds.`,
      retryAfter: Math.ceil(status.resetIn / 1000)
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'X-RateLimit-Remaining': String(status.remaining),
        'X-RateLimit-Reset': String(Math.ceil(status.resetIn / 1000)),
        'Retry-After': String(Math.ceil(status.resetIn / 1000))
      }
    }
  );
}

interface TranscriptEntry {
  role: string;
  text: string;
  timestamp: number;
}

interface SessionData {
  geminiSession: any;
  transcript: TranscriptEntry[];
  mediaSocket: any;
  jobDescription: string;
  resumeText?: string;
  difficulty: "warmup" | "standard" | "grilling";
  focusAreas: FocusArea[];
  language: InterviewLanguage;
  persona: InterviewPersona;
  practiceMode: boolean;
  practiceStyle: PracticeStyle;
  clientMetrics?: ClientMetrics;
  jdRequirements: string[];
  requirementCoverage: Array<{ requirement: string; status: "strong" | "brief" | "missed"; evidence: string }>;
  audioChunkCount: number;
  ownerId: string;
  sessionToken: string;
  createdAt: number;
  lastActivityAt: number;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
  ended: boolean;
  inboundMessageCount: number;
  audioOutSeq: number;
  tokenIssuedAt: number;
  wsTicketConsumed: boolean;
  wsEstablished: boolean;
}

// Store active sessions
const sessions = new Map<string, SessionData>();

type WebSocketData = {
  sessionId: string;
  sessionToken: string;
  clientId: string;
  type: 'media';
};

function touchSession(session: SessionData): void {
  session.lastActivityAt = Date.now();
}

function cancelSessionCleanup(session: SessionData): void {
  if (session.cleanupTimer) {
    clearTimeout(session.cleanupTimer);
    session.cleanupTimer = null;
  }
}

function isAuthorizedSession(session: SessionData, sessionToken: string | null, clientId: string): boolean {
  return session.sessionToken === sessionToken && session.ownerId === clientId;
}

function authorizeWebSocketSession(session: SessionData, sessionToken: string | null, clientId: string): { ok: boolean; reason?: string } {
  if (!isAuthorizedSession(session, sessionToken, clientId)) {
    return { ok: false, reason: "Unauthorized session access" };
  }

  if (!session.wsEstablished) {
    if (session.wsTicketConsumed) {
      return { ok: false, reason: "Session WebSocket ticket already consumed" };
    }

    if (Date.now() - session.tokenIssuedAt > SESSION_TOKEN_TTL_MS) {
      return { ok: false, reason: "Session WebSocket ticket expired" };
    }

    session.wsTicketConsumed = true;
    session.wsEstablished = true;
  }

  return { ok: true };
}

async function destroySession(
  sessionId: string,
  options: {
    reason: string;
    notifyClient?: boolean;
    closeMediaSocket?: boolean;
  }
): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session || session.ended) {
    return;
  }

  session.ended = true;
  cancelSessionCleanup(session);

  if (options.notifyClient && session.mediaSocket?.readyState === WebSocket.OPEN) {
    try {
      session.mediaSocket.send(JSON.stringify({
        type: "status",
        status: "disconnected",
        reason: options.reason,
      }));
    } catch (error) {
      console.error("Error notifying client during cleanup:", error);
    }
  }

  if (options.closeMediaSocket && session.mediaSocket?.readyState === WebSocket.OPEN) {
    try {
      session.mediaSocket.close(1000, options.reason);
    } catch (error) {
      console.error("Error closing media socket:", error);
    }
  }

  try {
    session.geminiSession.close();
  } catch (error) {
    console.error("Error closing Gemini session:", error);
  }

  sessions.delete(sessionId);
}

function scheduleSessionCleanup(sessionId: string, reason: string, delayMs: number = ABANDONED_SESSION_TTL_MS): void {
  const session = sessions.get(sessionId);
  if (!session || session.ended || session.cleanupTimer) {
    return;
  }

  session.cleanupTimer = setTimeout(() => {
    void destroySession(sessionId, {
      reason,
      closeMediaSocket: true,
    });
  }, delayMs);
}

setInterval(() => {
  const now = Date.now();

  for (const [sessionId, session] of sessions.entries()) {
    if (session.ended) {
      sessions.delete(sessionId);
      continue;
    }

    if (now - session.lastActivityAt > MAX_SESSION_AGE_MS) {
      void destroySession(sessionId, {
        reason: "Session expired due to inactivity.",
        notifyClient: true,
        closeMediaSocket: true,
      });
    }
  }
}, 60000);

const server = Bun.serve({
  port: PORT,
  
  async fetch(req, server) {
    const url = new URL(req.url);
    const clientId = getClientIdentifier(req, server);
    
    // WebSocket upgrade endpoints
    if (url.pathname === '/ws/media') {
      const sessionId = url.searchParams.get('sessionId');
      const sessionToken = url.searchParams.get('sessionToken');

      if (!sessionId || !sessionToken) {
        return errorResponse(400, 'missing_session_credentials', 'Session ID and token are required');
      }

      const session = sessions.get(sessionId);
      if (!session) {
        return errorResponse(404, 'session_not_found', 'Session not found or already ended');
      }

      const wsAuth = authorizeWebSocketSession(session, sessionToken, clientId);
      if (!wsAuth.ok) {
        return errorResponse(403, 'unauthorized_session_access', wsAuth.reason || 'Unauthorized session access');
      }

      cancelSessionCleanup(session);
      touchSession(session);

      const success = server.upgrade(req, { 
        data: { sessionId, sessionToken, clientId, type: 'media' } as WebSocketData 
      });
      return success ? undefined : new Response('WebSocket upgrade failed', { status: 500 });
    }
    
    // API endpoints
    if (url.pathname === '/api/start-session' && req.method === 'POST') {
      // Check rate limit
      if (!apiRateLimiter.allowRequest(clientId)) {
        const status = apiRateLimiter.getStatus(clientId);
        return createRateLimitResponse(status);
      }
      try {
        const contentLength = Number(req.headers.get("content-length") || "0");
        if (Number.isFinite(contentLength) && contentLength > MAX_START_SESSION_BODY_BYTES) {
          return errorResponse(
            413,
            'payload_too_large',
            `Request body too large. Limit is ${MAX_START_SESSION_BODY_BYTES} bytes.`
          );
        }

        const body = await req.json() as { 
          jobDescription: string; 
          resumeText?: string;
          difficulty?: string;
          focusAreas?: string[];
          language?: string;
          persona?: string;
          practiceMode?: boolean;
          practiceStyle?: string;
        };
        
        const rawJobDescription = typeof body.jobDescription === 'string' ? body.jobDescription : '';
        const rawResumeText = typeof body.resumeText === 'string' ? body.resumeText : '';
        const difficulty = normalizeDifficulty(body.difficulty);
        const { focusAreas, invalid: invalidFocusAreas } = parseFocusAreas(body.focusAreas);
        const language = normalizeLanguage(body.language);
        const persona = normalizePersona(body.persona);
        const practiceMode = Boolean(body.practiceMode);
        const practiceStyle = normalizePracticeStyle(body.practiceStyle);
        const jobDescription = rawJobDescription.trim();
        const resumeText = rawResumeText.trim();
        
        if (!jobDescription) {
          return errorResponse(400, 'job_description_required', 'Job description is required for grounding');
        }

        if (jobDescription.length > MAX_JOB_DESCRIPTION_CHARS) {
          return errorResponse(
            400,
            'job_description_too_long',
            `Job description is too long. Maximum ${MAX_JOB_DESCRIPTION_CHARS} characters.`
          );
        }

        if (resumeText.length > MAX_RESUME_CHARS) {
          return errorResponse(
            400,
            'resume_too_long',
            `Resume is too long. Maximum ${MAX_RESUME_CHARS} characters.`
          );
        }

        if (body.difficulty && !VALID_DIFFICULTIES.has(body.difficulty.trim().toLowerCase())) {
          return errorResponse(
            400,
            'invalid_difficulty',
            `Difficulty must be one of: ${Array.from(VALID_DIFFICULTIES).join(', ')}`
          );
        }

        if (invalidFocusAreas.length > 0) {
          return errorResponse(
            400,
            'invalid_focus_areas',
            `Focus areas must be one or more of: ${Array.from(VALID_FOCUS_AREAS).join(', ')}`,
            `Invalid values: ${invalidFocusAreas.join(', ')}`
          );
        }

        if (body.language && !VALID_LANGUAGES.has(body.language.trim().toLowerCase())) {
          return errorResponse(
            400,
            'invalid_language',
            `Language must be one of: ${Array.from(VALID_LANGUAGES).join(', ')}`
          );
        }

        if (body.persona && !VALID_PERSONAS.has(body.persona.trim().toLowerCase())) {
          return errorResponse(
            400,
            'invalid_persona',
            `Persona must be one of: ${Array.from(VALID_PERSONAS).join(', ')}`
          );
        }

        if (body.practiceStyle && !VALID_PRACTICE_STYLES.has(body.practiceStyle.trim().toLowerCase())) {
          return errorResponse(
            400,
            'invalid_practice_style',
            `Practice style must be one of: ${Array.from(VALID_PRACTICE_STYLES).join(', ')}`
          );
        }
        
        const sessionId = crypto.randomUUID();
        const sessionToken = createSessionToken();
        const createdAt = Date.now();
        const jdRequirements = extractJobRequirements(jobDescription);
        
        // Build system prompt with grounding
        let systemPrompt = `You are an expert technical interviewer conducting a realistic mock job interview. You are speaking directly to the candidate via voice.

JOB DESCRIPTION (Grounding Context):
${jobDescription}

`;
        
        if (resumeText) {
          systemPrompt += `CANDIDATE BACKGROUND:
${resumeText}

`;
        }

        systemPrompt += `${difficultyPromptBlock(difficulty)}

${focusAreaPromptBlock(focusAreas)}

${languagePromptBlock(language)}

${personaPromptBlock(persona)}

${practiceModePromptBlock(practiceMode, practiceStyle)}

`;
        
        systemPrompt += `YOUR ROLE:
- Conduct a professional technical interview for the position described above
- Ask relevant technical and behavioral questions based on the job requirements
- Observe the candidate's facial expressions and body language through the video feed
- Listen to their tone, confidence, and clarity of communication
- Engage naturally - you can be interrupted at any time
- Keep your responses conversational and concise (2-3 sentences typically)
- Adapt your questions based on their answers and your observations
- Assess both technical competency and soft skills

INTERVIEW FLOW:
1. Start with a brief introduction and icebreaker
2. Ask about their relevant experience
3. Dive into technical questions appropriate for the role
4. Include behavioral/situational questions
5. Allow time for them to ask you questions

COMMUNICATION STYLE:
- Be professional but friendly
- Speak clearly and at a natural pace
- Show genuine interest in their responses
- Provide brief affirmations when appropriate ("Interesting", "I see", "Great point")
- If they seem nervous, help them relax with a friendly tone

CRITICAL: 
- DO NOT include any internal monologue, thinking process, headers, or markdown in your response. 
- Speak ONLY what you would say directly to the candidate. 
- Your response must be pure conversational speech.
- Keep responses short (1-2 sentences) to maintain a fast, natural pace.

You have access to both audio (their voice) and video (their camera) feeds. Use this multimodal information to assess their communication style, confidence, and engagement.

Begin by introducing yourself and starting the interview.`;
        
        // Initialize Gemini Live session with AUDIO output
        console.log('Connecting to Gemini Live API...');
        
        // Vertex Live API model for native audio
        const modelName = 'gemini-live-2.5-flash-native-audio';
        console.log('Using model:', modelName);
        console.log('Config: AUDIO modality (with transcription enabled)');
        
        const geminiSession = await connectLiveWithTimeout({
          model: modelName,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [{
                text: systemPrompt
              }]
            }
          },
          callbacks: {
            onopen: () => {
              console.log(`[${new Date().toISOString()}] ✅ Gemini session ${sessionId} opened successfully`);
            },
            onmessage: (message) => {
              handleGeminiMessage(sessionId, message);
            },
            onerror: (e) => {
              console.error(`[${new Date().toISOString()}] ❌ Gemini session ${sessionId} error:`, e);
              console.error('Error details:', JSON.stringify(e, null, 2));
            },
            onclose: (e) => {
              console.log(`[${new Date().toISOString()}] 🔒 Gemini session ${sessionId} closed`, e);
               const session = sessions.get(sessionId);
               if (!session || session.ended) {
                 return;
               }

               if (session.mediaSocket?.readyState === WebSocket.OPEN) {
                 try {
                   session.mediaSocket.send(JSON.stringify({
                     type: 'status',
                     status: 'disconnected',
                     reason: e.reason || 'AI connection closed'
                   }));
                 } catch (err) {
                   console.error('Error notifying client of disconnect:', err);
                 }
               }

               scheduleSessionCleanup(sessionId, e.reason || 'AI connection closed');
            }
          }
        }, LIVE_CONNECT_TIMEOUT_MS);
         
          sessions.set(sessionId, {
            geminiSession,
            transcript: [],
            mediaSocket: null,
            jobDescription,
             resumeText: resumeText || undefined,
             difficulty,
             focusAreas,
             language,
             persona,
             practiceMode,
             practiceStyle,
             jdRequirements,
             requirementCoverage: [],
             audioChunkCount: 0,
            ownerId: clientId,
            sessionToken,
            createdAt,
            lastActivityAt: createdAt,
             cleanupTimer: null,
             ended: false,
             inboundMessageCount: 0,
             audioOutSeq: 0,
            tokenIssuedAt: createdAt,
            wsTicketConsumed: false,
            wsEstablished: false,
          });
         
          return Response.json({ sessionId, sessionToken, status: 'ready' });
        } catch (error) {
          const detail = extractErrorMessage(error);
          const userMessage = formatLiveConnectError(error);
          console.error('Failed to start session:', error);
          return errorResponse(500, 'start_session_failed', userMessage, detail);
        }
      }
    
    // API: End interview session
    if (url.pathname === '/api/end-session') {
      debugLog(`[${new Date().toISOString()}] Received end-session request, method: ${req.method}`);

      if (req.method !== 'POST') {
        return errorResponse(405, 'method_not_allowed', 'Method not allowed. Use POST.');
      }

      // Check rate limit for report generation
      if (!reportRateLimiter.allowRequest(clientId)) {
        const status = reportRateLimiter.getStatus(clientId);
        return createRateLimitResponse(status);
      }

      try {
        const body = await req.json() as {
          sessionId: string;
          sessionToken: string;
          clientTranscript?: Array<{ role: string; text: string; timestamp?: number }>;
          clientMetrics?: ClientMetrics;
        };
        debugLog(`[${new Date().toISOString()}] End-session body received for session ${body.sessionId || 'unknown'}`);
        
        const { sessionId, sessionToken, clientTranscript, clientMetrics } = body;
        
        if (!sessionId || !sessionToken) {
          return errorResponse(400, 'missing_session_credentials', 'sessionId and sessionToken are required');
        }
        
        const session = sessions.get(sessionId);
        
        if (!session) {
          return errorResponse(404, 'session_not_found', 'Session not found or already ended');
        }

        if (!isAuthorizedSession(session, sessionToken, clientId)) {
          return errorResponse(403, 'unauthorized_session_access', 'Unauthorized session access');
        }

        cancelSessionCleanup(session);
        touchSession(session);

        if (session.transcript.length === 0 && Array.isArray(clientTranscript) && clientTranscript.length > 0) {
          const recovered = clientTranscript
            .filter((entry) => (entry.role === 'user' || entry.role === 'ai') && typeof entry.text === 'string' && entry.text.trim().length > 0)
            .map((entry) => ({
              role: entry.role,
              text: entry.text.trim(),
              timestamp: typeof entry.timestamp === 'number' ? entry.timestamp : Date.now(),
            }));

          if (recovered.length > 0) {
            console.log(`[${new Date().toISOString()}] Recovered ${recovered.length} transcript entries from client backup.`);
            session.transcript.push(...recovered);
          }
        }

        session.clientMetrics = parseClientMetrics(clientMetrics) || undefined;
        session.requirementCoverage = computeRequirementCoverage(session.jdRequirements, session.transcript);
        
        debugLog(`[${new Date().toISOString()}] Generating report for session ${sessionId}...`);
        
        // Generate final report with retry logic
        const report = await generateFinalReportWithRetry(session);
        
        debugLog(`[${new Date().toISOString()}] Report generated, closing session...`);
        
        await destroySession(sessionId, {
          reason: 'Interview completed',
          closeMediaSocket: false,
        });
        
        debugLog(`[${new Date().toISOString()}] Session ${sessionId} ended successfully`);
        
        return Response.json({ report });
      } catch (error) {
        console.error(`[${new Date().toISOString()}] Error in end-session:`, error);
        return errorResponse(500, 'end_session_failed', 'Failed to end session', error instanceof Error ? error.message : 'Unknown error');
      }
    }

    if (url.pathname === '/api/practice/generate' && req.method === 'POST') {
      const practiceRateKey = `${clientId}:practice`;
      if (!practiceRateLimiter.allowRequest(practiceRateKey)) {
        const status = practiceRateLimiter.getStatus(practiceRateKey);
        return createRateLimitResponse(status);
      }

      try {
        const body = await req.json() as {
          jobDescription: string;
          focusAreas?: string[];
          language?: string;
          mode?: string;
          requestedCount?: number;
          weakQuestions?: string[];
        };

        const jobDescription = typeof body.jobDescription === 'string' ? body.jobDescription.trim() : '';
        if (!jobDescription) {
          return errorResponse(400, 'job_description_required', 'jobDescription is required');
        }

        const language = normalizeLanguage(body.language);
        const focusAreas = parseFocusAreas(body.focusAreas).focusAreas;
        const weakQuestions = Array.isArray(body.weakQuestions)
          ? body.weakQuestions.filter((item): item is string => typeof item === 'string').slice(0, 10)
          : [];
        const requestedCount = Math.max(5, Math.min(10, Number(body.requestedCount) || 6));
        const mode = typeof body.mode === 'string' ? body.mode : 'guided';

        const languageInstruction = language === 'en'
          ? 'Return all question content in English.'
          : language === 'es'
            ? 'Return all question content in Spanish.'
            : language === 'fr'
              ? 'Return all question content in French.'
              : 'Return all question content in the requested interview language.';

        const prompt = `Create a practical interview drill bank in strict JSON.

Return JSON object with shape:
{
  "questions": [
    {
      "question": "...",
      "type": "behavioral|technical|system-design|communication",
      "exampleAnswer": "...",
      "checklist": ["...", "..."],
      "pitfalls": ["...", "..."]
    }
  ]
}

Rules:
- Generate exactly ${requestedCount} questions.
- Mix question types naturally for the role.
- Keep each exampleAnswer concise but strong.
- checklist should have 3-6 items.
- pitfalls should have 2-4 items.
- ${languageInstruction}
- No markdown, no commentary, JSON only.

Job description:
${jobDescription}

Focus areas:
${focusAreas.length > 0 ? focusAreas.join(', ') : 'balanced'}

Mode:
${mode}

Weak questions from previous report (prioritize if useful):
${weakQuestions.length > 0 ? weakQuestions.join('\n- ') : 'none'}
`;

        const text = await generateTextWithFallback(prompt);
        const parsed = extractJsonObject(text || '{}') as { questions?: unknown };
        const questions = Array.isArray(parsed.questions)
          ? parsed.questions
            .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
            .map((entry) => ({
              question: typeof entry.question === 'string' ? entry.question.slice(0, 320) : 'Question unavailable',
              type: typeof entry.type === 'string' ? entry.type : 'behavioral',
              exampleAnswer: typeof entry.exampleAnswer === 'string' ? entry.exampleAnswer.slice(0, 1200) : '',
              checklist: Array.isArray(entry.checklist)
                ? entry.checklist.filter((item): item is string => typeof item === 'string').slice(0, 8)
                : [],
              pitfalls: Array.isArray(entry.pitfalls)
                ? entry.pitfalls.filter((item): item is string => typeof item === 'string').slice(0, 6)
                : [],
            }))
            .slice(0, requestedCount)
          : [];

        if (questions.length === 0) {
          return errorResponse(502, 'practice_generation_failed', 'Model returned no usable questions');
        }

        return Response.json({ questions });
      } catch (error) {
        return errorResponse(500, 'practice_generation_failed', 'Failed to generate practice questions', extractErrorMessage(error));
      }
    }

    if (url.pathname === '/api/practice/score' && req.method === 'POST') {
      const practiceRateKey = `${clientId}:practice`;
      if (!practiceRateLimiter.allowRequest(practiceRateKey)) {
        const status = practiceRateLimiter.getStatus(practiceRateKey);
        return createRateLimitResponse(status);
      }

      try {
        const body = await req.json() as {
          question: string;
          candidateAnswer: string;
          exampleAnswer?: string;
          mode?: string;
          language?: string;
        };

        const question = typeof body.question === 'string' ? body.question.trim() : '';
        const candidateAnswer = typeof body.candidateAnswer === 'string' ? body.candidateAnswer.trim() : '';
        if (!question || !candidateAnswer) {
          return errorResponse(400, 'invalid_practice_score_payload', 'question and candidateAnswer are required');
        }

        const language = normalizeLanguage(body.language);
        const languageInstruction = language === 'en'
          ? 'Write feedback in English.'
          : language === 'es'
            ? 'Write feedback in Spanish.'
            : language === 'fr'
              ? 'Write feedback in French.'
              : 'Write feedback in the requested language.';

        const prompt = `Evaluate this interview practice answer and return strict JSON.

Return:
{
  "score": number,
  "strengths": ["..."],
  "improvements": ["..."],
  "betterExample": "..."
}

Rules:
- score must be 1-10 integer.
- Keep strengths 2-4 bullets.
- Keep improvements 2-4 bullets.
- betterExample should be concise and concrete.
- ${languageInstruction}
- No markdown, JSON only.

Question:
${question}

Candidate answer:
${candidateAnswer}

Reference example answer:
${typeof body.exampleAnswer === 'string' ? body.exampleAnswer : 'not provided'}

Mode:
${typeof body.mode === 'string' ? body.mode : 'guided'}
`;

        const text = await generateTextWithFallback(prompt);
        const parsed = extractJsonObject(text || '{}') as Record<string, unknown>;
        const scoreRaw = typeof parsed.score === 'number' ? parsed.score : 5;
        const score = Math.max(1, Math.min(10, Math.round(scoreRaw)));
        const strengths = Array.isArray(parsed.strengths)
          ? parsed.strengths.filter((item): item is string => typeof item === 'string').slice(0, 6)
          : [];
        const improvements = Array.isArray(parsed.improvements)
          ? parsed.improvements.filter((item): item is string => typeof item === 'string').slice(0, 6)
          : [];
        const betterExample = typeof parsed.betterExample === 'string' ? parsed.betterExample.slice(0, 1400) : '';

        return Response.json({ score, strengths, improvements, betterExample });
      } catch (error) {
        return errorResponse(500, 'practice_score_failed', 'Failed to score practice answer', extractErrorMessage(error));
      }
    }

    if (url.pathname === '/api/practice/coach' && req.method === 'POST') {
      const practiceRateKey = `${clientId}:practice`;
      if (!practiceRateLimiter.allowRequest(practiceRateKey)) {
        const status = practiceRateLimiter.getStatus(practiceRateKey);
        return createRateLimitResponse(status);
      }

      try {
        const body = await req.json() as {
          question: string;
          jobDescription: string;
          resumeText?: string;
          focusAreas?: string[];
          language?: string;
          style?: string;
          weakQuestions?: string[];
        };

        const question = typeof body.question === 'string' ? body.question.trim() : '';
        const jobDescription = typeof body.jobDescription === 'string' ? body.jobDescription.trim() : '';
        if (!question || !jobDescription) {
          return errorResponse(400, 'invalid_practice_coach_payload', 'question and jobDescription are required');
        }

        const language = normalizeLanguage(body.language);
        const style = normalizePracticeStyle(body.style);
        const focusAreas = parseFocusAreas(body.focusAreas).focusAreas;
        const weakQuestions = Array.isArray(body.weakQuestions)
          ? body.weakQuestions.filter((item): item is string => typeof item === 'string').slice(0, 10)
          : [];

        const languageInstruction = language === 'en'
          ? 'Write output in English.'
          : language === 'es'
            ? 'Write output in Spanish.'
            : language === 'fr'
              ? 'Write output in French.'
              : 'Write output in the requested language.';

        const prompt = `You are a live interview coach helping a candidate answer a question in real time.

Return strict JSON only:
{
  "questionSummary": "...",
  "quickApproach": "...",
  "keyPoints": ["...", "..."],
  "exampleAnswer": "...",
  "pitfalls": ["...", "..."]
}

Rules:
- quickApproach must be 1-2 short sentences.
- keyPoints should be 3-6 concise bullets.
- exampleAnswer should be practical and interview-ready, 80-180 words.
- pitfalls should be 2-4 concise bullets.
- Keep advice aligned to job description and focus areas.
- If style is challenge, keep guidance crisp and high bar.
- ${languageInstruction}
- No markdown, no prose outside JSON.

Question:
${question}

Job description:
${jobDescription}

Candidate background:
${typeof body.resumeText === 'string' ? body.resumeText : 'not provided'}

Focus areas:
${focusAreas.length > 0 ? focusAreas.join(', ') : 'balanced'}

Practice style:
${style}

Weak areas from prior report:
${weakQuestions.length > 0 ? weakQuestions.join('\n- ') : 'none'}
`;

        const text = await generateTextWithFallback(prompt);
        const parsed = extractJsonObject(text || '{}') as Record<string, unknown>;

        const guidance = {
          questionSummary: typeof parsed.questionSummary === 'string' ? parsed.questionSummary.slice(0, 220) : question.slice(0, 220),
          quickApproach: typeof parsed.quickApproach === 'string' ? parsed.quickApproach.slice(0, 280) : 'Give a structured answer with context, action, and measurable result.',
          keyPoints: Array.isArray(parsed.keyPoints)
            ? parsed.keyPoints.filter((item): item is string => typeof item === 'string').slice(0, 8)
            : [],
          exampleAnswer: typeof parsed.exampleAnswer === 'string' ? parsed.exampleAnswer.slice(0, 1600) : '',
          pitfalls: Array.isArray(parsed.pitfalls)
            ? parsed.pitfalls.filter((item): item is string => typeof item === 'string').slice(0, 8)
            : [],
        };

        return Response.json({ guidance });
      } catch (error) {
        return errorResponse(500, 'practice_coach_failed', 'Failed to generate live coaching guidance', extractErrorMessage(error));
      }
    }

    if (url.pathname === '/api/extract-job-url' && req.method === 'POST') {
      try {
        const body = await req.json() as { url?: string };
        const sourceUrl = typeof body.url === 'string' ? body.url.trim() : '';

        if (!sourceUrl) {
          return errorResponse(400, 'url_required', 'A job posting URL is required');
        }

        let parsedUrl: URL;
        try {
          parsedUrl = new URL(sourceUrl);
        } catch {
          return errorResponse(400, 'invalid_url', 'URL format is invalid');
        }

        if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
          return errorResponse(400, 'invalid_url_protocol', 'Only http/https URLs are supported');
        }

        const response = await fetch(parsedUrl.toString(), {
          headers: {
            'user-agent': 'Mozilla/5.0 (compatible; InterviewCompanionBot/1.0)'
          }
        });

        if (!response.ok) {
          return errorResponse(502, 'job_fetch_failed', `Failed to fetch page (${response.status})`);
        }

        const html = await response.text();
        const extracted = extractReadableTextFromHtml(html).slice(0, MAX_JOB_DESCRIPTION_CHARS);

        if (extracted.length < 120) {
          return errorResponse(422, 'job_extract_too_short', 'Could not extract enough readable job description text from this URL');
        }

        return Response.json({
          url: parsedUrl.toString(),
          extractedText: extracted,
          chars: extracted.length,
        });
      } catch (error) {
        return errorResponse(500, 'job_extract_failed', 'Failed to extract job description from URL', extractErrorMessage(error));
      }
    }

    if (url.pathname === '/api/abandon-session' && req.method === 'POST') {
      try {
        const body = await req.json() as { sessionId: string; sessionToken: string };
        const { sessionId, sessionToken } = body;

        if (!sessionId || !sessionToken) {
          return errorResponse(400, 'missing_session_credentials', 'sessionId and sessionToken are required');
        }

        const session = sessions.get(sessionId);
        if (!session) {
          return Response.json({ success: true });
        }

        if (!isAuthorizedSession(session, sessionToken, clientId)) {
          return errorResponse(403, 'unauthorized_session_access', 'Unauthorized session access');
        }

        await destroySession(sessionId, {
          reason: 'Interview abandoned by client',
          closeMediaSocket: true,
        });

        return Response.json({ success: true });
      } catch (error) {
        console.error(`[${new Date().toISOString()}] Error abandoning session:`, error);
        return errorResponse(500, 'abandon_session_failed', 'Failed to abandon session');
      }
    }
    
    // API: Manual trigger for debugging
    if (ENABLE_DEBUG_ROUTES && url.pathname === '/api/trigger' && req.method === 'POST') {
      try {
        const body = await req.json() as { sessionId: string; sessionToken: string; message?: string };
        const { sessionId, sessionToken, message } = body;
        
        console.log(`[${new Date().toISOString()}] Manual trigger received for session ${sessionId}`);
        
        const session = sessions.get(sessionId);
        if (!session) {
          return errorResponse(404, 'session_not_found', 'Session not found');
        }

        if (!isAuthorizedSession(session, sessionToken, clientId)) {
          return errorResponse(403, 'unauthorized_session_access', 'Unauthorized session access');
        }

        touchSession(session);
        
        // Send a message to Gemini to trigger a response
        console.log(`[${new Date().toISOString()}] Sending trigger message to Gemini...`);
        session.geminiSession.sendClientContent({
          turns: [{
            role: 'user',
            parts: [{ text: message || 'Hello AI, please start the interview' }]
          }],
          turnComplete: true
        });
        
        return Response.json({ success: true, message: 'Trigger sent' });
      } catch (error) {
        console.error(`[${new Date().toISOString()}] Error in trigger:`, error);
        return errorResponse(500, 'trigger_failed', 'Failed to trigger');
      }
    }
    
    // Health check endpoint for monitoring
    if (url.pathname === '/health') {
      if (!ENABLE_DEBUG_ROUTES) {
        return Response.json({
          status: 'healthy',
          activeSessions: sessions.size,
          timestamp: new Date().toISOString()
        });
      }

      return Response.json({
        status: 'healthy',
        activeSessions: sessions.size,
        useVertexAI: true,
        hasProjectConfig: !!GOOGLE_CLOUD_PROJECT,
        project: GOOGLE_CLOUD_PROJECT,
        location: GOOGLE_CLOUD_LOCATION,
        apiVersion: GOOGLE_GENAI_API_VERSION,
        debugRoutesEnabled: ENABLE_DEBUG_ROUTES,
        timestamp: new Date().toISOString()
      });
    }
    
    // Debug endpoint to list all sessions
    if (ENABLE_DEBUG_ROUTES && url.pathname === '/debug/sessions') {
      const sessionInfo = Array.from(sessions.entries()).map(([id, session]) => ({
        sessionId: id,
        hasGeminiSession: !!session.geminiSession,
        hasMediaSocket: !!session.mediaSocket,
        transcriptLength: session.transcript.length,
        createdAt: new Date(session.createdAt).toISOString(),
        lastActivityAt: new Date(session.lastActivityAt).toISOString(),
      }));
      
      return Response.json({
        sessionCount: sessions.size,
        sessions: sessionInfo
      });
    }

    if (url.pathname === '/favicon.ico') {
      const favicon = Bun.file('./public/favicon.ico');
      if (await favicon.exists()) {
        return new Response(favicon);
      }
      return new Response(null, { status: 204 });
    }
    
    // Serve static files
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const file = Bun.file('./public/index.html');
      return new Response(file);
    }
    
    if (url.pathname.startsWith('/')) {
      if (!isSafePublicPath(url.pathname)) {
        return errorResponse(400, 'invalid_path', 'Invalid static asset path');
      }

      const filePath = `./public${url.pathname}`;
      const file = Bun.file(filePath);
      if (await file.exists()) {
        return new Response(file);
      }
    }
    
    return new Response('Not found', { status: 404 });
  },
  
  websocket: {
    data: {} as WebSocketData,
    
    async open(ws) {
      const { sessionId, type } = ws.data;
      debugLog(`[${new Date().toISOString()}] WebSocket opened: ${type} for session ${sessionId}`);
      
      const session = sessions.get(sessionId);
      if (session && !session.ended) {
        cancelSessionCleanup(session);
        touchSession(session);
        session.mediaSocket = ws;
        
        // Send status update
        ws.send(JSON.stringify({
          type: 'status',
          status: 'connected'
        }));
        
        // Trigger the AI to start the interview by sending an initial message
        // Delay to ensure connection is fully established
        setTimeout(() => {
          debugLog(`[${new Date().toISOString()}] Triggering AI to start interview for session ${sessionId}`);
          try {
            touchSession(session);
            // Use sendRealtimeInput with text instead of sendClientContent
            // This is simpler and avoids the "invalid argument" error
            session.geminiSession.sendRealtimeInput({
              text: 'Hello AI, I am ready to start the interview. Please introduce yourself and ask your first question.'
            });
            debugLog(`[${new Date().toISOString()}] Sent initial trigger message to AI via sendRealtimeInput`);
          } catch (triggerError) {
            console.error(`[${new Date().toISOString()}] Error triggering AI:`, triggerError);
          }
        }, 200); // 200ms delay to ensure connection is ready
      } else {
        console.error(`[${new Date().toISOString()}] Session ${sessionId} not found!`);
        ws.close(1000, 'Session not found');
      }
    },
    
    async message(ws, message) {
      const { sessionId } = ws.data;
      
      const session = sessions.get(sessionId);
      if (!session) return;

      cancelSessionCleanup(session);
      touchSession(session);
      
      try {
        // Parse media data from client
        const data = JSON.parse(message.toString());
        
        if (data.type === 'audio') {
          // Skip if session is not ready yet
          if (!session.geminiSession) {
            console.log(`[${new Date().toISOString()}] Session ${sessionId}: Skipping audio, Gemini session not ready`);
            return;
          }
          
          // Send audio to Gemini - use 'media' property with audio mimetype
          const audioBlob = {
            data: data.data,
            mimeType: "audio/pcm"
          };
          
          // Log first few chunks and then every 50th
          if (!session.audioChunkCount) session.audioChunkCount = 0;
          session.audioChunkCount++;
          
          if (ENABLE_DEBUG_ROUTES && (session.audioChunkCount <= 5 || session.audioChunkCount % 50 === 0)) {
            console.log(`[${new Date().toISOString()}] Session ${sessionId}: Sending audio chunk #${session.audioChunkCount}, length: ${data.data.length}`);
          }
          
          try {
            session.geminiSession.sendRealtimeInput({ audio: audioBlob });
          } catch (sendError) {
            console.error(`[${new Date().toISOString()}] Error sending audio to Gemini:`, sendError);
          }
        } else if (data.type === 'video') {
          // Send video frame to Gemini as base64 blob
          const imageBlob = {
            data: data.data,
            mimeType: "image/jpeg"
          };
          session.geminiSession.sendRealtimeInput({ media: imageBlob });
        }
      } catch (e) {
        console.error('Error processing media:', e);
      }
    },
    
    close(ws, code, reason) {
      const { sessionId, type } = ws.data;
      debugLog(`WebSocket closed: ${type} for session ${sessionId} (${code} ${reason})`);

      const session = sessions.get(sessionId);
      if (!session || session.ended) {
        return;
      }

      session.mediaSocket = null;
      touchSession(session);
      scheduleSessionCleanup(sessionId, 'Client disconnected before finishing interview');
    }
  }
});

function toBytesFromBinaryLike(value: unknown): Uint8Array | null {
  if (!value) return null;

  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(value)) {
    return new Uint8Array(value as Buffer);
  }

  if (value instanceof Uint8Array) {
    return value;
  }

  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }

  if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'number') {
    return Uint8Array.from(value as number[]);
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const numericKeys = Object.keys(record).filter((key) => /^\d+$/.test(key));
    if (numericKeys.length > 32) {
      numericKeys.sort((a, b) => Number(a) - Number(b));
      const bytes = new Uint8Array(numericKeys.length);
      for (let i = 0; i < numericKeys.length; i++) {
        const key = numericKeys[i];
        if (key === undefined) continue;
        const numericValue = Number(record[key]);
        bytes[i] = Number.isFinite(numericValue) ? numericValue & 0xff : 0;
      }
      return bytes;
    }
  }

  return null;
}

function sendAudioToClient(session: SessionData, base64Data: string): void {
  if (!base64Data || session.mediaSocket?.readyState !== WebSocket.OPEN) {
    return;
  }

  session.audioOutSeq += 1;
  session.mediaSocket.send(JSON.stringify({
    type: 'audio',
    data: base64Data,
    seq: session.audioOutSeq,
  }));
}

async function handleGeminiMessage(sessionId: string, message: any) {
  const session = sessions.get(sessionId);
  if (!session) return;

  try {
    const rootMessage = message ?? {};
    const payloadData = rootMessage?.data;
    const payloadObject = (
      payloadData &&
      typeof payloadData === 'object' &&
      !Array.isArray(payloadData) &&
      !(payloadData instanceof Uint8Array) &&
      !(payloadData instanceof ArrayBuffer)
    ) ? payloadData : rootMessage;

    touchSession(session);
    const timestamp = new Date().toISOString();
    session.inboundMessageCount += 1;

    if (ENABLE_DEBUG_ROUTES && session.inboundMessageCount <= 8) {
      if (typeof payloadData === 'string') {
        console.log(`[${timestamp}] Live message #${session.inboundMessageCount}: audio payload string (${payloadData.length} chars)`);
      } else {
        const binaryLike = toBytesFromBinaryLike(payloadData);
        if (binaryLike) {
          console.log(`[${timestamp}] Live message #${session.inboundMessageCount}: binary audio payload (${binaryLike.length} bytes)`);
        } else {
          const topLevelKeys = Object.keys(payloadObject || {});
          const serverContentKeys = Object.keys(payloadObject?.serverContent || {});
          console.log(`[${timestamp}] Live message #${session.inboundMessageCount}: keys=${JSON.stringify(topLevelKeys)}, serverContentKeys=${JSON.stringify(serverContentKeys)}`);
        }
      }
    }

    let sentAudioFromPayload = false;

    if (typeof payloadData === 'string' && payloadData.length > 0) {
      sendAudioToClient(session, payloadData);
      sentAudioFromPayload = true;
    } else {
      const directAudioBytes = toBytesFromBinaryLike(payloadData);
      if (directAudioBytes && session.mediaSocket?.readyState === WebSocket.OPEN) {
        sendAudioToClient(session, Buffer.from(directAudioBytes).toString('base64'));
        sentAudioFromPayload = true;
      }
    }

    const emitTranscript = (role: 'user' | 'ai', rawText: string | undefined) => {
      if (!rawText) return;
      const text = rawText.replace(/\s+/g, ' ').trim();
      if (!text) return;

      const last = session.transcript.at(-1);
      if (last && last.role === role) {
        if (last.text === text) {
          return;
        }

        if (text.startsWith(last.text)) {
          last.text = text;
          last.timestamp = Date.now();
        } else {
          session.transcript.push({ role, text, timestamp: Date.now() });
        }
      } else {
        session.transcript.push({ role, text, timestamp: Date.now() });
      }

      if (session.mediaSocket?.readyState === WebSocket.OPEN) {
        session.mediaSocket.send(JSON.stringify({
          type: 'transcript',
          role,
          text,
        }));
      }
    };

    // Handle transcription payloads from both legacy and v1 message shapes.
    const transcriptionCandidates: Array<{ role: 'user' | 'ai'; payload: any }> = [];

    for (const container of [rootMessage, payloadObject]) {
      if (!container || typeof container !== 'object') continue;
      transcriptionCandidates.push(
        { role: 'user', payload: container.inputTranscription },
        { role: 'user', payload: container.serverContent?.inputTranscription },
        { role: 'ai', payload: container.outputTranscription },
        { role: 'ai', payload: container.serverContent?.outputTranscription },
      );
    }

    for (const candidate of transcriptionCandidates) {
      const payload = candidate.payload;
      if (!payload) continue;

      const text = payload.text || payload.transcript || payload.partialText;
      const isFinished = payload.finished ?? payload.isFinal ?? payload.final;
      if (isFinished === false && !text) continue;

      emitTranscript(candidate.role, text);
    }

    // Handle server content (audio data and potential model turns)
    if (payloadObject.serverContent?.modelTurn?.parts) {
      for (const part of payloadObject.serverContent.modelTurn.parts) {
        // Handle audio data
        if (part.inlineData?.data) {
          if (!sentAudioFromPayload) {
            sendAudioToClient(session, part.inlineData.data);
          }
        }
        
        // Handle text parts if they exist (sometimes models send text alongside audio)
        if (part.text && part.text.trim()) {
          emitTranscript('ai', part.text);
        }
      }
    }

    // Handle turn completion - critical for knowing when AI is done speaking
    if (payloadObject.serverContent?.turnComplete) {
      debugLog(`[${timestamp}] AI turn complete`);
      if (session.mediaSocket?.readyState === WebSocket.OPEN) {
        session.mediaSocket.send(JSON.stringify({
          type: 'turnComplete'
        }));
      }
    }
  } catch (e) {
    console.error('Error handling Gemini message:', e);
  }
}

// Utility: Sleep function for delays
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Utility: Check if error is a rate limit error
function isRateLimitError(error: any): boolean {
  if (!error) return false;
  const errorStr = String(error);
  return errorStr.includes('429') || 
         errorStr.includes('RESOURCE_EXHAUSTED') || 
         errorStr.includes('quota') ||
         errorStr.includes('rate limit');
}

function isModelAccessError(error: unknown): boolean {
  const message = extractErrorMessage(error);
  return (
    message.includes("Publisher Model") && message.includes("was not found")
  ) || message.includes("does not have access to it");
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message;

    try {
      const parsed = JSON.parse(message);
      if (parsed?.error?.message) {
        return parsed.error.message;
      }
    } catch {
      // Keep original message if it is not JSON.
    }

    return message;
  }

  return String(error);
}

function createFallbackReport(session: SessionData, reason: string): string {
  const candidateTurns = session.transcript.filter((entry) => entry.role === 'user');
  const interviewerTurns = session.transcript.filter((entry) => entry.role === 'ai');

  const candidateWordCounts = candidateTurns.map((entry) => countWords(entry.text));
  const totalCandidateWords = candidateWordCounts.reduce((sum, count) => sum + count, 0);
  const averageAnswerLength = candidateTurns.length > 0
    ? Math.round(totalCandidateWords / candidateTurns.length)
    : 0;
  const substantialAnswers = candidateWordCounts.filter((count) => count >= 20).length;
  const shortAnswers = candidateWordCounts.filter((count) => count > 0 && count < 8).length;
  const coverageRatio = interviewerTurns.length > 0
    ? Math.min(1, candidateTurns.length / interviewerTurns.length)
    : 0;

  let score = 5;
  if (candidateTurns.length >= 6) score += 1;
  if (averageAnswerLength >= 18) score += 1;
  if (substantialAnswers >= Math.max(2, Math.floor(candidateTurns.length / 3))) score += 1;
  if (coverageRatio >= 0.75) score += 1;
  if (shortAnswers > Math.max(2, Math.floor(candidateTurns.length / 2))) score -= 1;
  score = Math.max(3, Math.min(9, score));

  const strengths: string[] = [];
  const improvements: string[] = [];

  if (averageAnswerLength >= 18) {
    strengths.push('You gave reasonably detailed answers instead of one-liners.');
  } else {
    improvements.push('Expand answers with more context, tradeoffs, and specific examples.');
  }

  if (coverageRatio >= 0.75) {
    strengths.push('You responded to most of the interviewer prompts, which shows steady engagement.');
  } else {
    improvements.push('Some interviewer prompts did not get full follow-through; pause and answer the direct question first.');
  }

  if (substantialAnswers >= 2) {
    strengths.push('Several responses were long enough to show thought process and supporting detail.');
  } else {
    improvements.push('Use a clearer structure in answers: context, action, result, and reflection.');
  }

  if (candidateTurns.length < 3) {
    improvements.push('The transcript is short, so do a longer mock interview to get more reliable feedback.');
  }

  if (strengths.length === 0) {
    strengths.push('You completed the session and produced enough signal to review basic speaking patterns.');
  }

  if (improvements.length === 0) {
    improvements.push('Keep sharpening examples so each answer sounds role-specific and results-oriented.');
  }

  const handledWell = candidateTurns
    .filter((entry) => countWords(entry.text) >= 18)
    .slice(0, 3)
    .map((entry) => trimForBullet(entry.text));

  const challenging = candidateTurns
    .filter((entry) => countWords(entry.text) > 0 && countWords(entry.text) < 10)
    .slice(0, 3)
    .map((entry) => trimForBullet(entry.text));

  const questionAnswerPairs: Array<{ question: string; answer: string }> = [];
  for (let i = 0; i < session.transcript.length; i++) {
    const current = session.transcript[i];
    if (!current || current.role !== 'ai') {
      continue;
    }

    const nextCandidateTurn = session.transcript
      .slice(i + 1)
      .find((entry) => entry.role === 'user' && entry.text.trim().length > 0);

    if (!nextCandidateTurn) {
      continue;
    }

    questionAnswerPairs.push({
      question: trimForBullet(current.text, 110),
      answer: nextCandidateTurn.text,
    });
  }

  const questionBreakdownBlocks = questionAnswerPairs.slice(0, 3).map((pair, index) => {
    const answerWords = countWords(pair.answer);
    const answerScore = Math.max(1, Math.min(5, Math.round(answerWords / 8)));
    const strongPoint = answerWords >= 18
      ? 'You provided enough detail to make your answer credible.'
      : 'You answered directly and stayed on topic.';
    const improvementPoint = answerWords >= 18
      ? 'Add one concrete metric or business outcome to make the story stronger.'
      : 'Add more context and tradeoffs so the interviewer can judge depth.';
    const exampleStrongerAnswer = answerWords >= 18
      ? 'Example stronger answer: Keep your current story but add one measurable result and one explicit tradeoff decision.'
      : 'Example stronger answer: In my previous role, I faced [Situation], was responsible for [Task], took [Action], and achieved [Result with metric].';

    return `### Question ${index + 1}: ${pair.question}
 - Answer quality score: ${answerScore}/5
- What was strong: ${strongPoint}
- What to improve: ${improvementPoint}
- ${exampleStrongerAnswer}`;
  });

  const recommendation = score >= 8 ? 'Hire' : score >= 6 ? 'Mixed / needs another round' : 'Needs more practice';
  const metrics = session.clientMetrics || {};
  const requirementCoverage = session.requirementCoverage || [];
  const requirementRows = requirementCoverage.length > 0
    ? requirementCoverage
      .slice(0, 10)
      .map((item) => `| ${item.requirement} | ${item.status === 'strong' ? 'OK' : item.status === 'brief' ? 'WARN' : 'MISS'} | ${item.evidence} |`)
      .join('\n')
    : '| n/a | MISS | Requirement extraction unavailable |';
  const comparison = metrics.previousSessionComparison;
  const practiceExercises = [
    {
      objective: 'Improve structured storytelling under pressure',
      question: 'Tell me about a difficult project where priorities changed mid-stream.',
      framework: 'Use STAR and include one measurable impact.',
    },
    {
      objective: 'Increase technical depth and tradeoff clarity',
      question: 'Describe a system design decision you made and why.',
      framework: 'Context -> options considered -> chosen approach -> tradeoff -> result.',
    },
    {
      objective: 'Reduce hedging and improve concise confidence',
      question: 'Walk me through a decision where you disagreed with your team.',
      framework: 'State decision clearly, show evidence, end with outcome and learning.',
    },
  ];

  return `# Interview Report

_Fallback report generated because Gemini report generation was unavailable._

## Overall Performance Score
**${score}/10** - This score is based on transcript completeness, answer length, and interview coverage rather than deep semantic grading.

## What Happened
- Report model unavailable: ${reason}
- Difficulty mode: ${session.difficulty}
- Focus areas: ${session.focusAreas.length > 0 ? session.focusAreas.join(', ') : 'balanced'}
- Interview language: ${session.language}
- Interviewer persona: ${session.persona}
- Practice mode: ${session.practiceMode ? `on (${session.practiceStyle})` : 'off'}
- Candidate turns captured: ${candidateTurns.length}
- Interviewer turns captured: ${interviewerTurns.length}
- Average candidate answer length: ${averageAnswerLength} words

## Technical Competency
- This fallback mode cannot reliably assess technical correctness without a text-model pass.
- It can still estimate whether answers were substantial, complete, and detailed enough for interview practice.
- Use the stronger answers below as examples of where you gave enough context to sound more convincing.

## Communication Skills
- Answer depth: ${averageAnswerLength >= 18 ? 'Good detail' : averageAnswerLength >= 10 ? 'Moderate detail' : 'Too brief'}
- Interview coverage: ${coverageRatio >= 0.75 ? 'You responded to most prompts' : 'Several prompts may need fuller responses'}
- Conciseness: ${shortAnswers <= 2 ? 'Generally balanced' : 'Several answers were likely too short'}

## Behavioral Assessment
- Ownership signal: ${coverageRatio >= 0.75 ? 'Consistent engagement with interviewer prompts' : 'Engagement was uneven across prompts'}
- Story clarity: ${averageAnswerLength >= 14 ? 'Stories had moderate-to-good context' : 'Stories were often too brief to show clear impact'}

## Body Language and Presence
- This fallback mode has limited visual-signal analysis because deeper body-language assessment requires model interpretation.
- Use this as coaching guidance only: maintain eye contact with the camera, keep posture upright, and speak with controlled pacing.
- Do not treat this section as a definitive judgment or any medical/psychological assessment.

## Communication Analytics
| Metric | Value |
| --- | --- |
| Speaking pace (wpm) | ${typeof metrics.speakingPaceWpm === 'number' ? Math.round(metrics.speakingPaceWpm) : 'n/a'} |
| Fillers | ${typeof metrics.fillerCount === 'number' ? metrics.fillerCount : 'n/a'} |
| Hedging phrases | ${typeof metrics.hedgingCount === 'number' ? metrics.hedgingCount : 'n/a'} |
| Avg response latency (ms) | ${typeof metrics.responseLatencyMsAvg === 'number' ? Math.round(metrics.responseLatencyMsAvg) : 'n/a'} |
| Talk ratio user % | ${typeof metrics.talkRatioUserPct === 'number' ? Math.round(metrics.talkRatioUserPct) : 'n/a'} |
| STAR coverage % | ${typeof metrics.starCoveragePct === 'number' ? Math.round(metrics.starCoveragePct) : 'n/a'} |
| Long pauses | ${typeof metrics.longPauseCount === 'number' ? metrics.longPauseCount : 'n/a'} |
| Topic coverage % | ${typeof metrics.topicCoveragePct === 'number' ? Math.round(metrics.topicCoveragePct) : 'n/a'} |
| Audio confidence (1-5) | ${typeof metrics.audioConfidenceAvg === 'number' ? metrics.audioConfidenceAvg.toFixed(1) : 'n/a'} |

## Gap Analysis vs Job Requirements
| Requirement | Coverage | Advice |
| --- | --- | --- |
${requirementRows}

## Key Strengths
${strengths.map((item) => `- ${item}`).join('\n')}

## Areas for Improvement
${improvements.map((item) => `- ${item}`).join('\n')}

## Question-by-Question Breakdown
${questionBreakdownBlocks.length > 0
    ? questionBreakdownBlocks.join('\n\n')
    : '- Transcript was too short for a reliable question-by-question breakdown.'}

${handledWell.length > 0 ? `- Stronger answer samples: ${handledWell.join(' | ')}` : ''}
${challenging.length > 0 ? `- Answers needing more detail: ${challenging.join(' | ')}` : ''}

## Personalized Practice Plan
${practiceExercises.map((exercise, index) => `${index + 1}. **${exercise.objective}**\n   - Practice question: ${exercise.question}\n   - Framework: ${exercise.framework}`).join('\n')}

## Before/After Comparison
${comparison?.hadPrevious ? `| Metric | Delta vs previous |
| --- | --- |
| Score | ${typeof comparison.scoreDelta === 'number' ? (comparison.scoreDelta > 0 ? '+' : '') + comparison.scoreDelta.toFixed(1) : 'n/a'} |
| Answer length | ${typeof comparison.answerLengthDelta === 'number' ? (comparison.answerLengthDelta > 0 ? '+' : '') + comparison.answerLengthDelta.toFixed(1) : 'n/a'} |
| Fillers | ${typeof comparison.fillerDelta === 'number' ? (comparison.fillerDelta > 0 ? '+' : '') + comparison.fillerDelta.toFixed(1) : 'n/a'} |
| STAR usage | ${typeof comparison.starDelta === 'number' ? (comparison.starDelta > 0 ? '+' : '') + comparison.starDelta.toFixed(1) : 'n/a'} |` : '- This is your first tracked interview in local history, so no before/after comparison is available yet.'}

## Final Recommendation
- ${recommendation}
- Next step: run another mock interview and aim for concrete examples, measurable outcomes, and clearer answer structure.
`;
}

function countWords(text: string): number {
  const normalized = text.trim();
  return normalized ? normalized.split(/\s+/).length : 0;
}

function trimForBullet(text: string, maxLength: number = 140): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3)}...`;
}

function normalizeWhitespace(text: string, maxLength?: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!maxLength || normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 3)}...`;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function buildTranscriptForReport(session: SessionData, maxChars: number): string {
  const normalizedTurns = session.transcript
    .filter((entry) => entry.role === 'user' || entry.role === 'ai')
    .map((entry) => ({
      role: entry.role === 'ai' ? 'AI Interviewer' : 'Candidate',
      text: normalizeWhitespace(entry.text),
    }))
    .filter((entry) => entry.text.length > 0);

  const mergedTurns: Array<{ role: string; text: string }> = [];
  for (const turn of normalizedTurns) {
    const previous = mergedTurns.at(-1);
    if (previous && previous.role === turn.role) {
      if (!previous.text.includes(turn.text)) {
        previous.text = `${previous.text} ${turn.text}`.trim();
      }
      continue;
    }

    if (previous && previous.role === turn.role && previous.text === turn.text) {
      continue;
    }

    mergedTurns.push(turn);
  }

  const formattedTurns = mergedTurns.map((turn) => `${turn.role}: ${turn.text}`);
  const fullTranscript = formattedTurns.join('\n\n');
  if (fullTranscript.length <= maxChars) {
    return fullTranscript;
  }

  const selected: string[] = [];
  let usedChars = 0;

  for (const turn of formattedTurns.slice(0, 4)) {
    selected.push(turn);
    usedChars += turn.length + 2;
  }

  const remaining: string[] = [];
  for (let i = formattedTurns.length - 1; i >= 4; i--) {
    const turn = formattedTurns[i]!;
    if (usedChars + turn.length + 2 > maxChars - 80) {
      break;
    }
    remaining.unshift(turn);
    usedChars += turn.length + 2;
  }

  return [
    ...selected,
    '[Transcript truncated for report generation: opening context plus most recent exchanges.]',
    ...remaining,
  ].join('\n\n');
}

function buildReportPrompt(session: SessionData): { prompt: string; stats: { promptChars: number; approxTokens: number; transcriptMessages: number; transcriptChars: number; }; } {
  const jobDescription = normalizeWhitespace(session.jobDescription, 3500);
  const resumeText = session.resumeText ? normalizeWhitespace(session.resumeText, 2500) : '';
  const difficultyContext = session.difficulty || 'standard';
  const focusContext = session.focusAreas.length > 0 ? session.focusAreas.join(', ') : 'balanced interview mix';
  const languageContext = session.language || 'en';
  const personaContext = session.persona || 'professional';
  const practiceContext = session.practiceMode ? `enabled (${session.practiceStyle})` : 'disabled';
  const outputLanguageInstruction = languageContext === 'es'
    ? 'Write the report in Spanish.'
    : languageContext === 'fr'
      ? 'Write the report in French.'
      : 'Write the report in English.';
  const metrics = session.clientMetrics || {};
  const requirementCoverage = session.requirementCoverage || [];
  const requirementCoverageTable = requirementCoverage.length > 0
    ? requirementCoverage
      .slice(0, 14)
      .map((item) => `| ${item.requirement} | ${item.status} | ${item.evidence} |`)
      .join('\n')
    : '| n/a | missed | No requirement extraction available |';
  const analyticsTable = [
    '| Metric | Value |',
    '| --- | --- |',
    `| Speaking pace (wpm) | ${typeof metrics.speakingPaceWpm === 'number' ? metrics.speakingPaceWpm : 'n/a'} |`,
    `| Fillers | ${typeof metrics.fillerCount === 'number' ? metrics.fillerCount : 'n/a'} |`,
    `| Hedging phrases | ${typeof metrics.hedgingCount === 'number' ? metrics.hedgingCount : 'n/a'} |`,
    `| Avg response latency (ms) | ${typeof metrics.responseLatencyMsAvg === 'number' ? Math.round(metrics.responseLatencyMsAvg) : 'n/a'} |`,
    `| Talk ratio user % | ${typeof metrics.talkRatioUserPct === 'number' ? Math.round(metrics.talkRatioUserPct) : 'n/a'} |`,
    `| STAR coverage % | ${typeof metrics.starCoveragePct === 'number' ? Math.round(metrics.starCoveragePct) : 'n/a'} |`,
    `| Long pauses | ${typeof metrics.longPauseCount === 'number' ? metrics.longPauseCount : 'n/a'} |`,
    `| Topic coverage % | ${typeof metrics.topicCoveragePct === 'number' ? Math.round(metrics.topicCoveragePct) : 'n/a'} |`,
    `| Audio confidence (1-5) | ${typeof metrics.audioConfidenceAvg === 'number' ? metrics.audioConfidenceAvg.toFixed(1) : 'n/a'} |`,
  ].join('\n');
  const comparisonContext = metrics.previousSessionComparison?.hadPrevious
    ? `Previous session summary: ${metrics.previousSessionComparison.previousSummary || 'n/a'}\nScore delta: ${metrics.previousSessionComparison.scoreDelta ?? 'n/a'}\nAnswer length delta: ${metrics.previousSessionComparison.answerLengthDelta ?? 'n/a'}\nFiller delta: ${metrics.previousSessionComparison.fillerDelta ?? 'n/a'}\nSTAR delta: ${metrics.previousSessionComparison.starDelta ?? 'n/a'}`
    : 'No previous session comparison data.';
  const topicKeywords = metrics.topicKeywords?.join(', ') || 'n/a';
  const mentionedKeywords = metrics.mentionedKeywords?.join(', ') || 'n/a';

  const fixedInstructions = `You are an expert career coach and technical hiring manager. Review this mock interview and produce a concise, honest markdown report.

Use these sections exactly:
# Overall Performance Score
## Technical Competency
## Communication Skills
## Behavioral Assessment
## Body Language and Presence
## Communication Analytics
## Gap Analysis vs Job Requirements
## Key Strengths
## Areas for Improvement
## Question-by-Question Breakdown
## Personalized Practice Plan
## Before/After Comparison
## Final Recommendation

Rules:
- Keep feedback constructive and actionable.
- For Body Language and Presence, use cautious phrasing ("may indicate", "appeared to") and avoid medical or psychological diagnoses.
- If visual signal is insufficient, explicitly say so.
- In Question-by-Question Breakdown, provide at least 3 question blocks when transcript is sufficient.
- For each question block include:
  - question summary
  - answer quality score (1-5)
  - what was strong
  - what to improve
  - example stronger answer
- If transcript is short, provide as many question blocks as possible and state the limitation.
- ${outputLanguageInstruction}

In the final recommendation, include a clear verdict and 3 practical next steps.`;

  const staticChars = fixedInstructions.length
    + jobDescription.length
    + resumeText.length
    + focusContext.length
    + languageContext.length
    + personaContext.length
    + practiceContext.length
    + analyticsTable.length
    + requirementCoverageTable.length
    + comparisonContext.length
    + topicKeywords.length
    + mentionedKeywords.length
    + 320;
  const transcriptBudget = Math.max(4000, REPORT_PROMPT_MAX_CHARS - staticChars);
  const transcriptText = buildTranscriptForReport(session, transcriptBudget);

  const prompt = `${fixedInstructions}

JOB DESCRIPTION:
${jobDescription}

${resumeText ? `CANDIDATE BACKGROUND:
${resumeText}

` : ''}INTERVIEW CONTEXT:
- Difficulty mode: ${difficultyContext}
- Requested focus areas: ${focusContext}
- Interview language: ${languageContext}
- Interviewer persona: ${personaContext}
- Practice mode: ${practiceContext}
- If the mode is "grilling", account for intentionally aggressive follow-ups and avoid unfairly penalizing stress effects.
- If focus areas were selected, weight the evaluation and examples toward those areas.

COMMUNICATION ANALYTICS (use these metrics directly in the report):
${analyticsTable}

TOPIC COVERAGE CONTEXT:
- Extracted keywords from JD: ${topicKeywords}
- Mentioned by candidate: ${mentionedKeywords}

REQUIREMENT COVERAGE INPUT TABLE:
| Requirement | Coverage | Evidence |
| --- | --- | --- |
${requirementCoverageTable}

BEFORE/AFTER COMPARISON INPUT:
${comparisonContext}

INTERVIEW TRANSCRIPT:
${transcriptText}`;

  return {
    prompt,
    stats: {
      promptChars: prompt.length,
      approxTokens: estimateTokens(prompt),
      transcriptMessages: session.transcript.length,
      transcriptChars: transcriptText.length,
    },
  };
}

// Generate report with retry logic and exponential backoff
async function generateFinalReportWithRetry(
  session: SessionData,
  maxRetries: number = 3
): Promise<string> {
  let lastError: Error | null = null;
  
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      console.log(`[${new Date().toISOString()}] Generating report (attempt ${attempt + 1}/${maxRetries})...`);
      return await generateFinalReport(session);
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      
      // Check if this is a rate limit error
      if (isRateLimitError(error)) {
        if (attempt < maxRetries - 1) {
          // Exponential backoff: 2s, 4s, 8s
          const delayMs = Math.pow(2, attempt) * 2000;
          console.log(`[${new Date().toISOString()}] Rate limited, waiting ${delayMs}ms before retry ${attempt + 2}...`);
          await sleep(delayMs);
          continue;
        }
      } else {
        // Non-rate-limit error, don't retry
        console.error(`[${new Date().toISOString()}] Non-retryable error:`, error);
        break;
      }
    }
  }
  
  // All retries exhausted or non-retryable error
  console.error(`[${new Date().toISOString()}] Failed to generate report after ${maxRetries} attempts`);
  return createFallbackReport(session, extractErrorMessage(lastError || 'Unknown error'));
}

async function generateFinalReport(session: SessionData): Promise<string> {
  if (session.transcript.length === 0) {
    return createFallbackReport(session, 'No transcript was captured during the interview.');
  }

  console.log(`[${new Date().toISOString()}] Generating report for session transcript (${session.transcript.length} messages)...`);
  const { prompt, stats } = buildReportPrompt(session);
  const candidateModels = [REPORT_MODEL, ...REPORT_FALLBACK_MODELS.filter((model) => model !== REPORT_MODEL)];

  let lastError: unknown = null;

  for (const model of candidateModels) {
    try {
      console.log(`[${new Date().toISOString()}] Report prompt stats: ${JSON.stringify({ model, ...stats })}`);
      const result = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }]
      });

      if (result.text) {
        return result.text;
      }
      lastError = new Error(`Model ${model} returned no content.`);
    } catch (error) {
      lastError = error;
      if (isModelAccessError(error)) {
        console.warn(`[${new Date().toISOString()}] Report model ${model} not available for this project, trying fallback...`);
        continue;
      }
      throw error;
    }
  }

  throw (lastError instanceof Error ? lastError : new Error(String(lastError || 'Report generation failed.')));
}

console.log(`Mock Interviewer server running on http://localhost:${PORT}`);
console.log(`Vertex config: project=${GOOGLE_CLOUD_PROJECT}, location=${GOOGLE_CLOUD_LOCATION}, apiVersion=${GOOGLE_GENAI_API_VERSION}`);
console.log('Press Ctrl+C to stop');
