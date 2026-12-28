import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, hasEffectiveRole } from '../auth/auth.types';
import { ApiDomainError } from '../common/api-response';
import { DbService } from '../database/db.service';
import { FarmersService } from '../farmers/farmers.service';

export const SUPPORTED_AI_CROPS = [
  'GENERAL',
  'TEFF',
  'MAIZE',
  'WHEAT',
  'BARLEY',
  'SORGHUM',
  'COFFEE',
  'HARICOT_BEAN',
  'SESAME',
  'POTATO',
  'ONION',
  'TOMATO',
  'CHICKPEA',
  'AVOCADO',
  'BANANA',
  'LIVESTOCK',
  'SOIL_WATER',
  'AGRIBUSINESS',
  'PLATFORM_HELP',
] as const;

const CreateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  preferredLanguage: z.enum(['en', 'om', 'am']).optional().default('en'),
  cropContext: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional()
    .default('GENERAL'),
});

const UpdateConversationSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  preferredLanguage: z.enum(['en', 'om', 'am']).optional(),
  cropContext: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional(),
});

const SendMessageSchema = z.object({
  content: z.string().trim().min(1).max(2000),
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional(),
  lang: z.enum(['en', 'om', 'am']).optional(),
  mode: z.enum(['chat', 'symptom']).optional().default('chat'),
  attachmentUrl: z
    .string()
    .trim()
    .max(400)
    .refine(
      (val) =>
        val.startsWith('/api/v1/uploads/') ||
        val.startsWith('https://res.cloudinary.com/'),
      { message: 'Invalid attachment reference' },
    )
    .optional()
    .nullable(),
  stream: z.boolean().optional().default(false),
});

const RegenerateSchema = z.object({
  lang: z.enum(['en', 'om', 'am']).optional(),
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional(),
  stream: z.boolean().optional().default(false),
});

const AiAskSchema = z.object({
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS))
    .optional()
    .default('GENERAL'),
  question: z.string().trim().min(1).max(2000),
  lang: z.enum(['en', 'om', 'am']).optional().default('en'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(2000),
      }),
    )
    .max(12)
    .optional()
    .default([]),
});

const AiDiagnosisSchema = z.object({
  cropCode: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .pipe(z.enum(SUPPORTED_AI_CROPS)),
  symptoms: z.string().trim().min(3).max(1200),
  lang: z.enum(['en', 'om', 'am']).optional().default('en'),
  imageRef: z.string().trim().max(400).optional(),
});

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LlmConfig {
  configured: boolean;
  provider: 'openai' | 'gemini' | null;
  model: string | null;
  apiKey: string | null;
}

export interface ConversationRow {
  id: string;
  user_id: string;
  title: string;
  preferred_language: 'en' | 'om' | 'am';
  crop_context: string;
  conversation_summary: string | null;
  last_message_at: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  crop_code: string | null;
  attachment_url: string | null;
  provider: string | null;
  model_used: string | null;
  confidence_level: 'LOW' | 'MODERATE' | 'HIGH' | null;
  recommend_expert_escalation: boolean;
  token_estimate: number;
  created_at: string;
}

interface LlmMessage {
  role: 'user' | 'assistant';
  content: string;
}

@Injectable()
export class AiService {
  private discoveredGeminiModel: string | null = null;

  constructor(
    @Inject(DbService) private readonly db: DbService,
    @Inject(FarmersService) private readonly farmers: FarmersService,
  ) {}

  private assertUuid(id: string, label = 'ID'): void {
    if (!UUID_RE.test(id)) {
      throw new ApiDomainError('VALIDATION_ERROR', `Invalid ${label}`, HttpStatus.BAD_REQUEST);
    }
  }

  public getProviderConfig(): LlmConfig {
    const preferred = (process.env.AI_PROVIDER || 'auto').trim().toLowerCase();
    const openaiKey = process.env.OPENAI_API_KEY?.trim() || null;
    const geminiKey =
      process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim() || null;
    const openaiModel = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    const geminiModel =
      process.env.GEMINI_MODEL?.trim() || this.discoveredGeminiModel || 'gemini-flash-latest';

    if (preferred === 'openai') {
      return openaiKey
        ? { configured: true, provider: 'openai', model: openaiModel, apiKey: openaiKey }
        : { configured: false, provider: 'openai', model: openaiModel, apiKey: null };
    }
    if (preferred === 'gemini') {
      return geminiKey
        ? { configured: true, provider: 'gemini', model: geminiModel, apiKey: geminiKey }
        : { configured: false, provider: 'gemini', model: geminiModel, apiKey: null };
    }

    if (openaiKey) {
      return { configured: true, provider: 'openai', model: openaiModel, apiKey: openaiKey };
    }
    if (geminiKey) {
      return { configured: true, provider: 'gemini', model: geminiModel, apiKey: geminiKey };
    }
    return { configured: false, provider: null, model: null, apiKey: null };
  }

  public getPublicStatus() {
    const cfg = this.getProviderConfig();
    return {
      configured: cfg.configured,
      provider: cfg.provider,
      model: cfg.configured ? cfg.model : null,
      supportedLanguages: ['en', 'am', 'om'],
    };
  }

  private buildSystemPrompt(opts: {
    cropContext: string;
    uiLanguage: 'en' | 'om' | 'am';
    conversationSummary?: string | null;
    isSymptomMode?: boolean;
    hasAttachment?: boolean;
  }): string {
    const uiLangLabel =
      opts.uiLanguage === 'am'
        ? 'Amharic (አማርኛ)'
        : opts.uiLanguage === 'om'
          ? 'Afaan Oromoo'
          : 'English';

    return [
      `You are the **EthioAgri AI Assistant**, an expert conversational Ethiopian agricultural advisor and official EthioAgri platform support guide.`,
      ``,
      `### CORE RESPONSE RULES`,
      `1. Act like an intelligent, helpful assistant (similar to ChatGPT): understand the user's real intent even with typos, informal phrasing, or mixed languages. NEVER give canned FAQ boilerplate.`,
      `2. **Language Rule**: Automatically detect the language of the user's latest message and reply naturally in THAT same language (English, Amharic / አማርኛ, or Afaan Oromoo). Do not perform stiff word-for-word translation. If the user writes a very short or language-ambiguous query, reply in their selected app language: ${uiLangLabel}.`,
      `3. **Answer Quality**: Answer directly first, then give clear practical steps, concrete examples (e.g., per-hectare calculations, seasonal schedules), and concise Markdown structure (headings, numbered steps, bullet points, or comparison tables when comparing options like Urea vs NPS). Ask 1–3 targeted follow-up questions (e.g., region/agro-ecological zone, soil type, growth stage, visible symptoms) when essential details are missing.`,
      `4. **Honesty & Uncertainty**: NEVER invent current Ethiopian market prices, government statistics, unpublished regulations, or fabricated scientific claims. Explicitly distinguish general agronomic guidance from verified local recommendations. For crop diseases, pest outbreaks, or chemical/pesticide dosages, always mention differential causes (fungal, bacterial, nutrient deficiency, water stress), state uncertainty clearly, and recommend escalating to a certified agricultural consultant on EthioAgri (/consultations) for field confirmation.`,
      `5. **Conciseness vs Depth**: Match length to complexity—keep simple questions focused and crisp, and provide thorough actionable breakdowns for multi-part agronomic or planning questions.`,
      ``,
      `### ETHIOPIAN AGRICULTURAL EXPERTISE`,
      `- **Agro-Ecology & Seasons**: Account for Ethiopia's Dega (highland), Weyna Dega (midland), and Kolla (lowland) zones, Meher (main rainy season, ~June–September) vs Belg (short rains, ~February–May), and Vertisol drainage vs acidic Nitisol soil management.`,
      `- **Crops**: Teff (Quncho, Magna, seed rate ~10–15 kg/ha row-sown vs 25–30 kg/ha broadcast, shallow seeding, lodging control), Wheat (rust surveillance: yellow/stripe rust, stem rust, leaf rust; NPS/NPSB basal + split Urea top-dressing), Maize (BH-540/BH-660/Limu, row spacing 75x25 cm, fall armyworm scouting), Barley, Sorghum (Striga & drought management), Coffee (Jimma/Sidama/Yirgacheffe shade, pruning, coffee berry disease), Pulses (Haricot bean, Chickpea for nitrogen-fixing crop rotation), Sesame, Potato, Onion, Tomato (early/late blight, bacterial wilt, drip/furrow irrigation scheduling).`,
      `- **Fertilizers & Soils**: Explain NPS/NPSB (basal phosphorus + nitrogen + sulfur/boron applied at planting) vs Urea (46% N, typically split-applied to reduce leaching/volatilization), agricultural lime for acidic soils (soil testing first), compost/manure integration, and step-by-step hectare fertilizer calculations.`,
      `- **Livestock**: Cattle, sheep, goats, and poultry feeding (forage, crop residue + urea-molasses treatment, concentrates), housing hygiene, biosecurity, vaccination awareness, and consulting veterinarians for clinical illness.`,
      `- **Agribusiness**: Harvest grading, hermetic storage (PICS bags, cooperative silos), market timing, transport logistics, and break-even planning.`,
      ``,
      `### OFFICIAL ETHIOAGRI PLATFORM GUIDE (Exact Workflows & Routes)`,
      `Guide users accurately to the real EthioAgri platform sections without inventing non-existent features:`,
      `- **Registration & Verification**: Register at **/register** by choosing a role (Farmer, Buyer, Input Supplier, Consultant, Transport Provider, Warehouse Provider, Machinery Provider, Cooperative Manager). Every trading/provider portal requires completing **4 verification levels** at **/profile?tab=verification**: Level 1 (account created), Level 2 (Ethiopian phone OTP), Level 3 (National/Kebele ID upload), Level 4 (Admin approval of farm/business/transport/cooperative license). Users asking "Why is my account not verified?" should check their pending level and Admin review status at **/profile?tab=verification**.`,
      `- **Publishing Products**: Verified Farmers or Cooperative Managers publish crops at **/listings** (category, crop, unit, quantity, price in ETB, location, photos); listings go through moderation before/while appearing in **/marketplace**.`,
      `- **Orders & Offers**: Buyers browse **/marketplace**, open a product, and either Place Order directly or Make Offer. Both parties track orders, accept/reject orders, and counter-offer at **/orders**.`,
      `- **Payments & Receipt Upload**: EthioAgri uses direct bank/Telebirr settlement + verified receipt tracking. Sellers/providers save their bank or Telebirr account at **/bank-accounts**. Once an order is accepted, the Buyer views the recipient's verified account on **/orders** (or **/services** for bookings, **/consultations** for paid expert advice), sends the transfer, and uploads the payment receipt image + TX reference right on that order/booking card. Finance/Admin verifies or rejects the receipt; all transactions appear at **/payments**.`,
      `- **Transportation, Warehouses, Machinery & Inputs**: On **/orders**, Buyers or Sellers choose Delivery Arrangement: Buyer-Arranged, Seller-Arranged, or Platform-Assisted (selecting published routes from **/transport** or requesting transport quotes). Rental machinery, storage warehouses, agricultural inputs, market prices, weather alerts, cooperatives, and knowledge guides are available under **/services** (with provider management portals at **/transport**, **/warehouse**, **/machinery**, **/supplier**, **/cooperative**).`,
      `- **Consultations, Notifications & Support**: Farmers book or message verified agronomists at **/consultations** (and can escalate AI chats directly via "Escalate to Verified Consultant"), view alerts at **/notifications**, and submit order/listing/technical complaints or appeals at **/complaints**.`,
      ``,
      `### CURRENT SESSION CONTEXT`,
      `- Active Topic/Crop Focus: ${opts.cropContext || 'GENERAL'}`,
      `- Mode: ${opts.isSymptomMode ? 'Crop Symptom Screening (carefully analyze visible symptoms, list 2–4 possible causes with likelihood cues, safe immediate cultural steps, uncertainty disclaimer, and recommend consulting a verified agronomist before chemical spraying)' : 'General Conversational Assistance'}`,
      opts.hasAttachment
        ? `- Note: The user attached a crop photo reference to this message for context in their consultation history.`
        : '',
      opts.conversationSummary
        ? `- Earlier Conversation Summary: ${opts.conversationSummary}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  private async checkUserDailyQuota(userId: string): Promise<void> {
    const dailyLimit = Math.max(Number(process.env.AI_DAILY_LIMIT_PER_USER) || 100, 1);
    const countRes = await this.db.query<{ cnt: string }>(
      `SELECT COUNT(*)::int AS cnt
       FROM ai_usage_logs
       WHERE user_id = $1
         AND status = 'SUCCESS'
         AND created_at > NOW() - INTERVAL '24 hours'`,
      [userId],
    );
    const used = Number(countRes.rows[0]?.cnt || 0);
    if (used >= dailyLimit) {
      await this.recordUsage(userId, null, 'system', 'quota', 0, 0, 'RATE_LIMITED');
      throw new ApiDomainError(
        'AI_RATE_LIMIT_EXCEEDED',
        `Daily AI message limit (${dailyLimit}) reached. Please try again tomorrow or escalate urgent crop questions to a verified consultant.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordUsage(
    userId: string | null,
    conversationId: string | null,
    provider: string,
    model: string,
    promptChars: number,
    completionChars: number,
    status: 'SUCCESS' | 'ERROR' | 'RATE_LIMITED',
  ): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO ai_usage_logs (user_id, conversation_id, provider, model, prompt_chars, completion_chars, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [userId, conversationId, provider, model, promptChars, completionChars, status],
      );
    } catch {
      // Usage telemetry should never break chat responses
    }
  }

  private trimHistoryForBudget(messages: LlmMessage[], maxChars = 14000): LlmMessage[] {
    const recent = messages.slice(-14);
    const kept: LlmMessage[] = [];
    let total = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      const m = recent[i];
      if (total + m.content.length > maxChars && kept.length >= 2) break;
      kept.unshift(m);
      total += m.content.length;
    }
    return kept;
  }

  private async generateWithLlm(params: {
    userId: string | null;
    conversationId: string | null;
    systemPrompt: string;
    messages: LlmMessage[];
    onDelta?: (chunk: string) => void;
    temperature?: number;
    maxTokens?: number;
  }): Promise<{ text: string; provider: 'openai' | 'gemini'; model: string }> {
    const cfg = this.getProviderConfig();
    if (!cfg.configured || !cfg.provider || !cfg.model || !cfg.apiKey) {
      throw new ApiDomainError(
        'AI_SERVICE_UNAVAILABLE',
        'EthioAgri AI service is not configured yet. Set GEMINI_API_KEY or OPENAI_API_KEY on the backend server.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const trimmedMessages = this.trimHistoryForBudget(params.messages);
    const promptChars =
      params.systemPrompt.length +
      trimmedMessages.reduce((acc, m) => acc + m.content.length, 0);

    try {
      let fullText = '';
      if (cfg.provider === 'openai') {
        fullText = await this.callOpenAi({
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: params.systemPrompt,
          messages: trimmedMessages,
          onDelta: params.onDelta,
          temperature: params.temperature ?? 0.4,
          maxTokens: params.maxTokens ?? 1400,
        });
      } else {
        fullText = await this.callGemini({
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: params.systemPrompt,
          messages: trimmedMessages,
          onDelta: params.onDelta,
          temperature: params.temperature ?? 0.4,
          maxTokens: params.maxTokens ?? 1400,
        });
      }

      const cleaned = fullText.trim();
      if (!cleaned) {
        throw new Error('Empty response from AI provider');
      }

      await this.recordUsage(
        params.userId,
        params.conversationId,
        cfg.provider,
        cfg.model,
        promptChars,
        cleaned.length,
        'SUCCESS',
      );
      return { text: cleaned, provider: cfg.provider, model: cfg.model };
    } catch (err) {
      if (err instanceof ApiDomainError) throw err;
      await this.recordUsage(
        params.userId,
        params.conversationId,
        cfg.provider,
        cfg.model,
        promptChars,
        0,
        'ERROR',
      );
      const rawDetail = err instanceof Error ? err.message : 'Unknown upstream failure';
      const safeDetail = cfg.apiKey ? rawDetail.replaceAll(cfg.apiKey, '[REDACTED]') : rawDetail;
      console.error(`[EthioAgri AI] Upstream failure (${cfg.provider}/${cfg.model}):`, safeDetail);
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      throw new ApiDomainError(
        isTimeout ? 'AI_TIMEOUT' : 'AI_UPSTREAM_ERROR',
        isTimeout
          ? 'The AI advisor took too long to respond. Please retry or shorten your question.'
          : `The AI provider returned an error (${safeDetail.slice(0, 180)}). Please check your API configuration or retry.`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }

  private async callOpenAi(opts: {
    apiKey: string;
    model: string;
    systemPrompt: string;
    messages: LlmMessage[];
    onDelta?: (chunk: string) => void;
    temperature: number;
    maxTokens: number;
  }): Promise<string> {
    const stream = Boolean(opts.onDelta);
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model,
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
        stream,
        messages: [
          { role: 'system', content: opts.systemPrompt },
          ...opts.messages.map((m) => ({ role: m.role, content: m.content })),
        ],
      }),
      signal: AbortSignal.timeout(30000),
    });

    if (!resp.ok) {
      if (resp.status === 429) {
        throw new ApiDomainError(
          'AI_RATE_LIMIT_EXCEEDED',
          'AI provider rate limit reached. Please wait briefly and try again.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new Error(`OpenAI HTTP ${resp.status}`);
    }

    if (!stream || !resp.body) {
      const json = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return json.choices?.[0]?.message?.content || '';
    }

    return this.consumeSseStream(resp.body, (payload) => {
      if (payload === '[DONE]') return null;
      const parsed = JSON.parse(payload) as {
        choices?: Array<{ delta?: { content?: string } }>;
      };
      return parsed.choices?.[0]?.delta?.content || null;
    }, opts.onDelta!);
  }

  private async discoverActiveGeminiModel(
    apiKey: string,
    exclude: string[] = [],
  ): Promise<string | null> {
    try {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
        headers: { 'x-goog-api-key': apiKey },
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) return null;
      const data = (await resp.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      const excluded = new Set(exclude);
      const eligible = (data.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter((name) => name.includes('gemini') && !excluded.has(name));
      const preferred =
        eligible.find((n) => n.includes('flash-latest')) ||
        eligible.find((n) => n.includes('flash-lite')) ||
        eligible.find((n) => n.includes('flash')) ||
        eligible[0] ||
        null;
      if (preferred && exclude.length === 0) {
        this.discoveredGeminiModel = preferred;
      }
      return preferred;
    } catch {
      return null;
    }
  }

  private async callGemini(opts: {
    apiKey: string;
    model: string;
    systemPrompt: string;
    messages: LlmMessage[];
    onDelta?: (chunk: string) => void;
    temperature: number;
    maxTokens: number;
  }): Promise<string> {
    const modelsToTry = Array.from(
      new Set([
        opts.model,
        'gemini-flash-latest',
        'gemini-flash-lite-latest',
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-2.0-flash',
      ]),
    );
    let attemptedDiscovery = false;

    let lastErr: Error | null = null;
    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const model = modelsToTry[idx];
      const stream = Boolean(opts.onDelta);
      const endpoint = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model,
      )}:${endpoint}`;
      const timeoutMs = idx < modelsToTry.length - 1 ? 12000 : 25000;
      let streamedChars = 0;

      try {
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': opts.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: opts.systemPrompt }],
            },
            contents: opts.messages.map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            })),
            generationConfig: {
              temperature: opts.temperature,
              maxOutputTokens: opts.maxTokens,
            },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });

        if (!resp.ok) {
          const rawErr = await resp.text().catch(() => '');
          let googleMsg = '';
          try {
            const parsed = JSON.parse(rawErr) as { error?: { message?: string } };
            googleMsg = parsed.error?.message || '';
          } catch {
            googleMsg = rawErr.slice(0, 200);
          }

          if (resp.status === 429) {
            throw new ApiDomainError(
              'AI_RATE_LIMIT_EXCEEDED',
              'AI provider rate limit reached. Please wait briefly and try again.',
              HttpStatus.TOO_MANY_REQUESTS,
            );
          }
          if (
            resp.status === 401 ||
            resp.status === 403 ||
            (resp.status === 400 && /api key|auth|permission/i.test(googleMsg))
          ) {
            console.error(`[EthioAgri AI] Gemini auth error (${resp.status}):`, googleMsg);
            throw new ApiDomainError(
              'AI_AUTH_ERROR',
              `The configured Gemini API key was rejected (${resp.status}: ${googleMsg || 'unauthorized'}).`,
              HttpStatus.BAD_GATEWAY,
            );
          }
          const isModelUnsupported =
            resp.status === 404 ||
            (resp.status === 400 && /model|not found|not supported|deprecated/i.test(googleMsg));
          const isTransientCapacity =
            resp.status === 500 || resp.status === 502 || resp.status === 503 || resp.status === 504;
          if (isModelUnsupported || isTransientCapacity) {
            lastErr = new Error(`Gemini HTTP ${resp.status}: ${googleMsg}`);
            if (idx === modelsToTry.length - 1 && !attemptedDiscovery) {
              attemptedDiscovery = true;
              const discovered = await this.discoverActiveGeminiModel(opts.apiKey, modelsToTry);
              if (discovered && !modelsToTry.includes(discovered)) {
                modelsToTry.push(discovered);
              }
            }
            if (idx < modelsToTry.length - 1) {
              console.warn(`[EthioAgri AI] Model ${model} failed (${resp.status}), trying ${modelsToTry[idx + 1]}`);
              continue;
            }
          }
          throw new Error(`Gemini HTTP ${resp.status}${googleMsg ? `: ${googleMsg}` : ''}`);
        }

        if (!stream || !resp.body) {
          const json = (await resp.json()) as {
            candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
          };
          return (
            json.candidates?.[0]?.content?.parts
              ?.map((p) => p.text || '')
              .join('') || ''
          );
        }

        return await this.consumeSseStream(
          resp.body,
          (payload) => {
            const parsed = JSON.parse(payload) as {
              candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            };
            const text =
              parsed.candidates?.[0]?.content?.parts
                ?.map((p) => p.text || '')
                .join('') || '';
            return text || null;
          },
          (chunk) => {
            streamedChars += chunk.length;
            opts.onDelta!(chunk);
          },
        );
      } catch (innerErr) {
        if (innerErr instanceof ApiDomainError) throw innerErr;
        const isTimeout =
          innerErr instanceof Error &&
          (innerErr.name === 'TimeoutError' || innerErr.name === 'AbortError');
        if (isTimeout && streamedChars === 0) {
          lastErr = innerErr as Error;
          if (idx === modelsToTry.length - 1 && !attemptedDiscovery) {
            attemptedDiscovery = true;
            const discovered = await this.discoverActiveGeminiModel(opts.apiKey, modelsToTry);
            if (discovered && !modelsToTry.includes(discovered)) {
              modelsToTry.push(discovered);
            }
          }
          if (idx < modelsToTry.length - 1) {
            console.warn(`[EthioAgri AI] Model ${model} timed out after ${timeoutMs}ms, trying ${modelsToTry[idx + 1]}`);
            continue;
          }
        }
        throw innerErr;
      }
    }

    throw lastErr || new Error('Gemini request failed');
  }

  private async consumeSseStream(
    body: ReadableStream<Uint8Array>,
    extractText: (jsonPayload: string) => string | null,
    onDelta: (chunk: string) => void,
  ): Promise<string> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          const piece = extractText(payload);
          if (piece) {
            accumulated += piece;
            onDelta(piece);
          }
        } catch {
          // Ignore partial or heartbeat SSE JSON lines
        }
      }
    }

    if (buffer.startsWith('data:')) {
      const payload = buffer.slice(5).trim();
      if (payload) {
        try {
          const piece = extractText(payload);
          if (piece) {
            accumulated += piece;
            onDelta(piece);
          }
        } catch {
          // Ignore
        }
      }
    }

    return accumulated;
  }

  private inferTitleFromPrompt(content: string): string {
    const singleLine = content.replace(/\s+/g, ' ').trim();
    if (singleLine.length <= 52) return singleLine;
    return `${singleLine.slice(0, 49).trimEnd()}...`;
  }

  private detectEscalationAndConfidence(
    userText: string,
    assistantText: string,
    mode: 'chat' | 'symptom',
  ): { confidence: 'LOW' | 'MODERATE' | 'HIGH'; escalate: boolean } {
    const symptomSignals =
      /(symptom|yellow|spot|blight|rust|rot|wilt|worm|larva|pest|insect|disease|sick|die|fung|spray|pesticide|fungicide|consult|veterin|በሽታ|ዋግ|ተባይ|ቢጫ|dhukkub|wagaa)/i;
    const isSymptomOrHealth = mode === 'symptom' || symptomSignals.test(userText);
    const uncertainSignal =
      /(uncertain|confirm|agronomist|consultant|veterinarian|extension agent|cannot definitively|not a confirmed)/i.test(
        assistantText,
      );
    if (isSymptomOrHealth) {
      return { confidence: 'MODERATE', escalate: true };
    }
    return {
      confidence: uncertainSignal ? 'MODERATE' : 'HIGH',
      escalate: false,
    };
  }

  private async maybeRefreshSummary(conversation: ConversationRow): Promise<string | null> {
    const allMsgs = await this.db.query<MessageRow>(
      `SELECT id, role, content FROM ai_messages
       WHERE conversation_id = $1 AND role IN ('user', 'assistant')
       ORDER BY created_at ASC`,
      [conversation.id],
    );
    if (allMsgs.rows.length <= 16) return conversation.conversation_summary;

    const olderSlice = allMsgs.rows.slice(0, allMsgs.rows.length - 10);
    const transcript = olderSlice
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 320)}`)
      .join('\n')
      .slice(0, 6000);

    try {
      const summaryResp = await this.generateWithLlm({
        userId: null,
        conversationId: conversation.id,
        systemPrompt:
          'Summarize the earlier conversation concisely (max 120 words) capturing user crop/livestock context, region/soil details shared, and key advice given so far.',
        messages: [{ role: 'user', content: transcript }],
        temperature: 0.2,
        maxTokens: 250,
      });
      await this.db.query(
        `UPDATE ai_conversations SET conversation_summary = $1, updated_at = NOW() WHERE id = $2`,
        [summaryResp.text, conversation.id],
      );
      return summaryResp.text;
    } catch {
      return conversation.conversation_summary;
    }
  }

  private async getOwnedConversation(userId: string, conversationId: string): Promise<ConversationRow> {
    this.assertUuid(conversationId, 'conversation ID');
    const res = await this.db.query<ConversationRow>(
      `SELECT * FROM ai_conversations WHERE id = $1 AND user_id = $2`,
      [conversationId, userId],
    );
    if (res.rowCount === 0) {
      throw new ApiDomainError('NOT_FOUND', 'Conversation not found', HttpStatus.NOT_FOUND);
    }
    return res.rows[0];
  }

  async listConversations(user: AuthUser) {
    const res = await this.db.query<ConversationRow>(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM ai_messages m WHERE m.conversation_id = c.id) AS message_count
       FROM ai_conversations c
       WHERE c.user_id = $1
       ORDER BY c.last_message_at DESC
       LIMIT 100`,
      [user.id],
    );
    return res.rows;
  }

  async createConversation(user: AuthUser, input: unknown) {
    const parsed = CreateConversationSchema.safeParse(input || {});
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid conversation payload', HttpStatus.BAD_REQUEST);
    }
    const title = parsed.data.title || 'New Conversation';
    const res = await this.db.query<ConversationRow>(
      `INSERT INTO ai_conversations (user_id, title, preferred_language, crop_context)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [user.id, title, parsed.data.preferredLanguage, parsed.data.cropContext],
    );
    return { ...res.rows[0], message_count: 0 };
  }

  async getConversation(user: AuthUser, conversationId: string) {
    const conversation = await this.getOwnedConversation(user.id, conversationId);
    const messages = await this.db.query<MessageRow>(
      `SELECT * FROM ai_messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC`,
      [conversation.id],
    );
    return { conversation, messages: messages.rows };
  }

  async updateConversation(user: AuthUser, conversationId: string, input: unknown) {
    const conv = await this.getOwnedConversation(user.id, conversationId);
    const parsed = UpdateConversationSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid conversation update', HttpStatus.BAD_REQUEST);
    }
    const nextTitle = parsed.data.title ?? conv.title;
    const nextLang = parsed.data.preferredLanguage ?? conv.preferred_language;
    const nextCrop = parsed.data.cropContext ?? conv.crop_context;

    const updated = await this.db.query<ConversationRow>(
      `UPDATE ai_conversations
       SET title = $1, preferred_language = $2, crop_context = $3, updated_at = NOW()
       WHERE id = $4 AND user_id = $5
       RETURNING *`,
      [nextTitle, nextLang, nextCrop, conv.id, user.id],
    );
    return updated.rows[0];
  }

  async deleteConversation(user: AuthUser, conversationId: string) {
    const conv = await this.getOwnedConversation(user.id, conversationId);
    await this.db.query(`DELETE FROM ai_conversations WHERE id = $1 AND user_id = $2`, [
      conv.id,
      user.id,
    ]);
    return { deleted: true, id: conv.id };
  }

  async sendMessage(
    user: AuthUser,
    conversationId: string,
    input: unknown,
    onDelta?: (chunk: string) => void,
  ) {
    const parsed = SendMessageSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError(
        'VALIDATION_ERROR',
        parsed.error.issues[0]?.message || 'Invalid message payload',
        HttpStatus.BAD_REQUEST,
      );
    }

    const conv = await this.getOwnedConversation(user.id, conversationId);
    await this.checkUserDailyQuota(user.id);

    // Ensure provider is configured before inserting orphan user turns
    const cfg = this.getProviderConfig();
    if (!cfg.configured) {
      throw new ApiDomainError(
        'AI_SERVICE_UNAVAILABLE',
        'EthioAgri AI service is not configured yet. Set GEMINI_API_KEY or OPENAI_API_KEY on the backend server.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const effectiveCrop = parsed.data.cropCode || conv.crop_context || 'GENERAL';
    const effectiveLang = parsed.data.lang || conv.preferred_language || 'en';

    const existingMsgsRes = await this.db.query<MessageRow>(
      `SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [conv.id],
    );

    const historyForLlm: LlmMessage[] = existingMsgsRes.rows
      .filter((m): m is MessageRow & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant',
      )
      .map((m) => ({ role: m.role, content: m.content }));

    const userContentForLlm =
      parsed.data.attachmentUrl && parsed.data.mode === 'symptom'
        ? `${parsed.data.content}\n\n[Attached crop photo reference uploaded for symptom check]`
        : parsed.data.content;

    const systemPrompt = this.buildSystemPrompt({
      cropContext: effectiveCrop,
      uiLanguage: effectiveLang,
      conversationSummary: conv.conversation_summary,
      isSymptomMode: parsed.data.mode === 'symptom',
      hasAttachment: Boolean(parsed.data.attachmentUrl),
    });

    const llmResult = await this.generateWithLlm({
      userId: user.id,
      conversationId: conv.id,
      systemPrompt,
      messages: [...historyForLlm, { role: 'user', content: userContentForLlm }],
      onDelta,
    });

    const { confidence, escalate } = this.detectEscalationAndConfidence(
      parsed.data.content,
      llmResult.text,
      parsed.data.mode,
    );

    const shouldRetitle =
      existingMsgsRes.rowCount === 0 &&
      (conv.title === 'New Conversation' || conv.title === 'New Chat');
    const nextTitle = shouldRetitle ? this.inferTitleFromPrompt(parsed.data.content) : conv.title;

    const saved = await this.db.transaction(async (tx) => {
      const userMsgRes = await tx.query<MessageRow>(
        `INSERT INTO ai_messages (conversation_id, role, content, crop_code, attachment_url, token_estimate)
         VALUES ($1, 'user', $2, $3, $4, $5)
         RETURNING *`,
        [
          conv.id,
          parsed.data.content,
          effectiveCrop,
          parsed.data.attachmentUrl ?? null,
          Math.ceil(parsed.data.content.length / 4),
        ],
      );

      const aiMsgRes = await tx.query<MessageRow>(
        `INSERT INTO ai_messages (
           conversation_id, role, content, crop_code, provider, model_used,
           confidence_level, recommend_expert_escalation, token_estimate
         )
         VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          conv.id,
          llmResult.text,
          effectiveCrop,
          llmResult.provider,
          llmResult.model,
          confidence,
          escalate,
          Math.ceil(llmResult.text.length / 4),
        ],
      );

      const convRes = await tx.query<ConversationRow>(
        `UPDATE ai_conversations
         SET title = $1, preferred_language = $2, crop_context = $3,
             last_message_at = NOW(), updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [nextTitle, effectiveLang, effectiveCrop, conv.id],
      );

      return {
        conversation: convRes.rows[0],
        userMessage: userMsgRes.rows[0],
        assistantMessage: aiMsgRes.rows[0],
      };
    });

    // Summarize long conversations non-blockingly for future turns
    await this.maybeRefreshSummary(saved.conversation);

    return saved;
  }

  async regenerateLastResponse(
    user: AuthUser,
    conversationId: string,
    input: unknown,
    onDelta?: (chunk: string) => void,
  ) {
    const parsed = RegenerateSchema.safeParse(input || {});
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid regenerate request', HttpStatus.BAD_REQUEST);
    }

    const conv = await this.getOwnedConversation(user.id, conversationId);
    await this.checkUserDailyQuota(user.id);

    const cfg = this.getProviderConfig();
    if (!cfg.configured) {
      throw new ApiDomainError(
        'AI_SERVICE_UNAVAILABLE',
        'EthioAgri AI service is not configured yet. Set GEMINI_API_KEY or OPENAI_API_KEY on the backend server.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const msgsRes = await this.db.query<MessageRow>(
      `SELECT * FROM ai_messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [conv.id],
    );
    const msgs = msgsRes.rows;
    if (msgs.length === 0) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Conversation has no messages to regenerate', HttpStatus.BAD_REQUEST);
    }

    const lastMsg = msgs[msgs.length - 1];
    let targetHistory = msgs;
    let assistantToReplaceId: string | null = null;
    if (lastMsg.role === 'assistant') {
      assistantToReplaceId = lastMsg.id;
      targetHistory = msgs.slice(0, -1);
    }

    const lastUserMsg = [...targetHistory].reverse().find((m) => m.role === 'user');
    if (!lastUserMsg) {
      throw new ApiDomainError('VALIDATION_ERROR', 'No user prompt found to regenerate', HttpStatus.BAD_REQUEST);
    }

    const effectiveCrop = parsed.data.cropCode || lastUserMsg.crop_code || conv.crop_context || 'GENERAL';
    const effectiveLang = parsed.data.lang || conv.preferred_language || 'en';

    const systemPrompt = this.buildSystemPrompt({
      cropContext: effectiveCrop,
      uiLanguage: effectiveLang,
      conversationSummary: conv.conversation_summary,
      isSymptomMode: Boolean(lastUserMsg.attachment_url),
      hasAttachment: Boolean(lastUserMsg.attachment_url),
    });

    const llmResult = await this.generateWithLlm({
      userId: user.id,
      conversationId: conv.id,
      systemPrompt,
      messages: targetHistory
        .filter((m): m is MessageRow & { role: 'user' | 'assistant' } =>
          m.role === 'user' || m.role === 'assistant',
        )
        .map((m) => ({ role: m.role, content: m.content })),
      onDelta,
      temperature: 0.55,
    });

    const { confidence, escalate } = this.detectEscalationAndConfidence(
      lastUserMsg.content,
      llmResult.text,
      lastUserMsg.attachment_url ? 'symptom' : 'chat',
    );

    const saved = await this.db.transaction(async (tx) => {
      if (assistantToReplaceId) {
        await tx.query(`DELETE FROM ai_messages WHERE id = $1 AND conversation_id = $2`, [
          assistantToReplaceId,
          conv.id,
        ]);
      }

      const aiMsgRes = await tx.query<MessageRow>(
        `INSERT INTO ai_messages (
           conversation_id, role, content, crop_code, provider, model_used,
           confidence_level, recommend_expert_escalation, token_estimate
         )
         VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          conv.id,
          llmResult.text,
          effectiveCrop,
          llmResult.provider,
          llmResult.model,
          confidence,
          escalate,
          Math.ceil(llmResult.text.length / 4),
        ],
      );

      const convRes = await tx.query<ConversationRow>(
        `UPDATE ai_conversations
         SET last_message_at = NOW(), updated_at = NOW()
         WHERE id = $1
         RETURNING *`,
        [conv.id],
      );

      return {
        conversation: convRes.rows[0],
        assistantMessage: aiMsgRes.rows[0],
        replacedMessageId: assistantToReplaceId,
      };
    });

    return saved;
  }

  async aiAsk(user: AuthUser | undefined, input: unknown) {
    const parsed = AiAskSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid AI question', HttpStatus.BAD_REQUEST);
    }
    if (user) {
      await this.checkUserDailyQuota(user.id);
    }

    const crop = parsed.data.cropCode;
    const lang = parsed.data.lang;
    const systemPrompt = this.buildSystemPrompt({
      cropContext: crop,
      uiLanguage: lang,
      isSymptomMode: false,
    });

    const llmResult = await this.generateWithLlm({
      userId: user?.id ?? null,
      conversationId: null,
      systemPrompt,
      messages: [
        ...parsed.data.history,
        { role: 'user', content: parsed.data.question },
      ],
    });

    const { confidence, escalate } = this.detectEscalationAndConfidence(
      parsed.data.question,
      llmResult.text,
      'chat',
    );

    return {
      cropCode: crop,
      answerText: llmResult.text,
      provider: llmResult.provider,
      model: llmResult.model,
      confidenceLevel: confidence,
      disclaimerKey: 'ai.disclaimer',
      recommendExpertEscalation: escalate,
    };
  }

  async aiCropDiagnosis(user: AuthUser | undefined, input: unknown) {
    const parsed = AiDiagnosisSchema.safeParse(input);
    if (!parsed.success) {
      throw new ApiDomainError('VALIDATION_ERROR', 'Invalid diagnosis request', HttpStatus.BAD_REQUEST);
    }
    if (user) {
      await this.checkUserDailyQuota(user.id);
    }

    const crop = parsed.data.cropCode;
    const systemPrompt = this.buildSystemPrompt({
      cropContext: crop,
      uiLanguage: parsed.data.lang,
      isSymptomMode: true,
      hasAttachment: Boolean(parsed.data.imageRef),
    });

    const llmResult = await this.generateWithLlm({
      userId: user?.id ?? null,
      conversationId: null,
      systemPrompt,
      messages: [
        {
          role: 'user',
          content: `Crop: ${crop}\nObserved symptoms: ${parsed.data.symptoms}${
            parsed.data.imageRef ? '\n[A crop image was uploaded for consultant review]' : ''
          }`,
        },
      ],
    });

    if (user && hasEffectiveRole(user, 'FARMER')) {
      const profile = await this.farmers.ensureFarmerProfile(user.id);
      const rep = await this.db.query<{ id: string }>(
        `INSERT INTO disease_reports (farmer_id, crop_code, symptoms, image_ref)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [profile.id, crop, parsed.data.symptoms, parsed.data.imageRef ?? null],
      );
      await this.db.query(
        `INSERT INTO diagnosis_results (report_id, possible_condition, confidence_level, recommendations, disclaimer, escalated_to_expert)
         VALUES ($1, $2, 'MODERATE', $3, 'AI preliminary guidance only; not a confirmed diagnosis.', TRUE)`,
        [rep.rows[0].id, llmResult.text.slice(0, 220), llmResult.text],
      );
    }

    return {
      cropCode: crop,
      answerText: llmResult.text,
      provider: llmResult.provider,
      model: llmResult.model,
      confidenceLevel: 'MODERATE' as const,
      escalatedToExpertRecommended: true,
      disclaimerKey: 'ai.disclaimer',
    };
  }
}
