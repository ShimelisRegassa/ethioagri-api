import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { INestApplication, Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { AuditService } from '../audit/audit.service';
import { AuthController } from '../auth/auth.controller';
import { JwtAuthGuard, RolesGuard } from '../auth/auth.guard';
import { AuthService } from '../auth/auth.service';
import { AllExceptionsFilter } from '../common/all-exceptions.filter';
import { DbService } from '../database/db.service';
import { FarmersService } from '../farmers/farmers.service';

@Module({
  controllers: [AuthController, AiController],
  providers: [
    { provide: DbService, useFactory: () => new DbService('memory://') },
    AuditService,
    AuthService,
    FarmersService,
    AiService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
class AiTestModule {}

describe('EthioAgri Conversational AI Assistant — API, Persistence, Security & LLM Tests', () => {
  let app: INestApplication;
  let baseUrl = '';
  let farmerToken = '';
  let otherUserToken = '';

  const originalFetch = globalThis.fetch;
  const savedEnv = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
    AI_DAILY_LIMIT_PER_USER: process.env.AI_DAILY_LIMIT_PER_USER,
  };

  function clearAiEnv() {
    delete process.env.AI_PROVIDER;
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    delete process.env.AI_DAILY_LIMIT_PER_USER;
  }

  beforeAll(async () => {
    process.env.JWT_SECRET = 'ai-test-jwt-secret-key-2026-min-32-chars';
    process.env.JWT_REFRESH_SECRET = 'ai-test-refresh-secret-key-2026-min-32';
    clearAiEnv();

    app = await NestFactory.create(AiTestModule, { logger: false });
    app.setGlobalPrefix('api/v1');
    app.useGlobalFilters(new AllExceptionsFilter());
    app.use(cookieParser());
    await app.listen(0);
    const addr = app.getHttpServer().address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}/api/v1`;

    // Register Farmer A and Buyer B
    const regA = await originalFetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Abebe Farmer',
        phoneNumber: '+251911111101',
        email: 'abebe.ai.test@example.com',
        password: 'StrongPassword#2026',
        role: 'FARMER',
        region: 'Oromia',
      }),
    });
    const jsonA = (await regA.json()) as { data?: { accessToken?: string } };
    farmerToken = jsonA.data?.accessToken || '';

    const regB = await originalFetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Kebede Buyer',
        phoneNumber: '+251911111102',
        email: 'kebede.ai.test@example.com',
        password: 'StrongPassword#2026',
        role: 'BUYER',
        region: 'Addis Ababa',
      }),
    });
    const jsonB = (await regB.json()) as { data?: { accessToken?: string } };
    otherUserToken = jsonB.data?.accessToken || '';
  }, 30000);

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAiEnv();
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    if (savedEnv.AI_PROVIDER !== undefined) process.env.AI_PROVIDER = savedEnv.AI_PROVIDER;
    if (savedEnv.OPENAI_API_KEY !== undefined) process.env.OPENAI_API_KEY = savedEnv.OPENAI_API_KEY;
    if (savedEnv.GEMINI_API_KEY !== undefined) process.env.GEMINI_API_KEY = savedEnv.GEMINI_API_KEY;
    if (savedEnv.GOOGLE_API_KEY !== undefined) process.env.GOOGLE_API_KEY = savedEnv.GOOGLE_API_KEY;
    if (savedEnv.AI_DAILY_LIMIT_PER_USER !== undefined) {
      process.env.AI_DAILY_LIMIT_PER_USER = savedEnv.AI_DAILY_LIMIT_PER_USER;
    }
    if (app) await app.close();
  });

  it('reports unconfigured AI honestly via GET /ai/status and never returns fake responses when keys are missing', async () => {
    const statusRes = await originalFetch(`${baseUrl}/ai/status`);
    const statusJson = (await statusRes.json()) as {
      success: boolean;
      data: { configured: boolean; provider: string | null; model: string | null };
    };
    expect(statusRes.status).toBe(200);
    expect(statusJson.data.configured).toBe(false);
    expect(statusJson.data.provider).toBeNull();

    const askRes = await originalFetch(`${baseUrl}/ai/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cropCode: 'TEFF', question: 'How can I improve teff yield?', lang: 'en' }),
    });
    const askJson = (await askRes.json()) as { success: boolean; error: { code: string } };
    expect(askRes.status).toBe(503);
    expect(askJson.success).toBe(false);
    expect(askJson.error.code).toBe('AI_SERVICE_UNAVAILABLE');
  });

  it('blocks unauthenticated access to conversation management endpoints', async () => {
    const res = await originalFetch(`${baseUrl}/ai/conversations`);
    expect(res.status).toBe(401);
  });

  it('validates conversation inputs and rejects invalid UUIDs or unsafe attachment references', async () => {
    const badId = await originalFetch(`${baseUrl}/ai/conversations/not-a-uuid`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    expect(badId.status).toBe(400);

    const createRes = await originalFetch(`${baseUrl}/ai/conversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ cropContext: 'MAIZE', preferredLanguage: 'en' }),
    });
    const created = (await createRes.json()) as { data: { id: string } };
    expect(createRes.status).toBe(201);

    const emptyMsg = await originalFetch(`${baseUrl}/ai/conversations/${created.data.id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ content: '   ' }),
    });
    expect(emptyMsg.status).toBe(400);

    const badAttachment = await originalFetch(`${baseUrl}/ai/conversations/${created.data.id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        content: 'What is wrong with my leaf?',
        attachmentUrl: 'https://evil.example.com/payload.png',
      }),
    });
    expect(badAttachment.status).toBe(400);
  });

  it('integrates OpenAI multi-turn persistence, auto-title, rename, regenerate, streaming SSE, Amharic/platform prompts, and strict per-user isolation', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-fake-only-for-mock-fetch';
    process.env.AI_PROVIDER = 'openai';

    const capturedBodies: Array<{ model: string; stream: boolean; messages: Array<{ role: string; content: string }> }> = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.startsWith('https://api.openai.com/v1/chat/completions')) {
        const parsedBody = JSON.parse(String(init?.body || '{}')) as {
          model: string;
          stream: boolean;
          messages: Array<{ role: string; content: string }>;
        };
        capturedBodies.push(parsedBody);

        // Verify no sensitive credentials/user fields leaked into prompt
        const serialized = JSON.stringify(parsedBody);
        expect(serialized).not.toContain('StrongPassword#2026');
        expect(serialized).not.toContain('+251911111101');
        expect(serialized).not.toContain('abebe.ai.test@example.com');

        const lastUserText = parsedBody.messages[parsedBody.messages.length - 1]?.content || '';
        const replyText = lastUserText.includes('አማርኛ') || /[\u1200-\u137F]/.test(lastUserText)
          ? '### የሰብል ማፈራረቅ (Crop Rotation)\n\nሰብልን ማፈራረቅ የአፈር ለምነትን ያሻሽላል፣ ተባዮችን ይቀንሳል።'
          : lastUserText.includes('follow-up')
            ? 'For **maize** at 1 hectare, apply **100 kg NPS** at planting and split **100 kg Urea**.'
            : 'Use **NPS at planting** (basal phosphorus/nitrogen/sulfur) and **Urea top-dressing** at knee-high stage.';

        if (parsedBody.stream) {
          const encoder = new TextEncoder();
          const parts = [replyText.slice(0, Math.ceil(replyText.length / 2)), replyText.slice(Math.ceil(replyText.length / 2))];
          const sseStream = new ReadableStream<Uint8Array>({
            start(controller) {
              for (const chunk of parts) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`),
                );
              }
              controller.enqueue(encoder.encode('data: [DONE]\n\n'));
              controller.close();
            },
          });
          return new Response(sseStream, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }

        return new Response(
          JSON.stringify({
            choices: [{ message: { content: replyText } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    // 1. Check /ai/status reports configured OpenAI model without exposing key
    const statusRes = await originalFetch(`${baseUrl}/ai/status`);
    const statusJson = (await statusRes.json()) as {
      data: { configured: boolean; provider: string; model: string };
    };
    expect(statusJson.data).toMatchObject({
      configured: true,
      provider: 'openai',
      model: 'gpt-4o-mini',
    });

    // 2. Create conversation & send first streaming turn (maize improvement)
    const convRes = await originalFetch(`${baseUrl}/ai/conversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ cropContext: 'MAIZE', preferredLanguage: 'en' }),
    });
    const conv = ((await convRes.json()) as { data: { id: string } }).data;

    const streamRes = await originalFetch(`${baseUrl}/ai/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        content: 'How can I improve maize production in Ethiopia?',
        cropCode: 'MAIZE',
        stream: true,
      }),
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await streamRes.text();
    expect(sseText).toContain('"type":"delta"');
    expect(sseText).toContain('"type":"done"');
    expect(sseText).toContain('NPS at planting');

    // 3. Send follow-up turn (non-streaming JSON) and verify prior history was sent to LLM
    const followRes = await originalFetch(`${baseUrl}/ai/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        content: 'Can you give a follow-up calculation for 1 hectare?',
        stream: false,
      }),
    });
    const followJson = (await followRes.json()) as {
      data: { conversation: { title: string }; assistantMessage: { content: string } };
    };
    expect(followRes.status).toBe(200);
    expect(followJson.data.conversation.title).toContain('How can I improve maize production');
    expect(followJson.data.assistantMessage.content).toContain('100 kg NPS');
    // System prompt + user1 + assistant1 + user2 = 4 messages sent to LLM
    expect(capturedBodies[1].messages.length).toBe(4);
    expect(capturedBodies[1].messages[0].content).toContain('/profile?tab=verification');
    expect(capturedBodies[1].messages[0].content).toContain('/orders');

    // 4. Regenerate last assistant response & verify DB message count didn't grow unexpectedly
    const regenRes = await originalFetch(`${baseUrl}/ai/conversations/${conv.id}/regenerate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ stream: false }),
    });
    expect(regenRes.status).toBe(200);

    const threadRes = await originalFetch(`${baseUrl}/ai/conversations/${conv.id}`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const threadJson = (await threadRes.json()) as {
      data: { messages: Array<{ role: string; content: string }> };
    };
    expect(threadJson.data.messages.length).toBe(4);

    // 5. Rename conversation
    const renameRes = await originalFetch(`${baseUrl}/ai/conversations/${conv.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ title: 'Oromia Maize Plan' }),
    });
    expect(renameRes.status).toBe(200);

    // 6. Strict cross-user isolation: Buyer B cannot read, rename, post, or delete Farmer A's conversation
    for (const check of [
      { method: 'GET', path: `/ai/conversations/${conv.id}` },
      { method: 'PATCH', path: `/ai/conversations/${conv.id}`, body: { title: 'Hacked' } },
      { method: 'POST', path: `/ai/conversations/${conv.id}/messages`, body: { content: 'Inject' } },
      { method: 'DELETE', path: `/ai/conversations/${conv.id}` },
    ]) {
      const r = await originalFetch(`${baseUrl}${check.path}`, {
        method: check.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${otherUserToken}`,
        },
        ...(check.body ? { body: JSON.stringify(check.body) } : {}),
      });
      expect(r.status).toBe(404);
    }

    // 7. Create a second independent conversation in Amharic & verify contexts stay isolated
    const amConvRes = await originalFetch(`${baseUrl}/ai/conversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({ preferredLanguage: 'am', cropContext: 'TEFF' }),
    });
    const amConv = ((await amConvRes.json()) as { data: { id: string } }).data;

    const amMsgRes = await originalFetch(`${baseUrl}/ai/conversations/${amConv.id}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${farmerToken}`,
      },
      body: JSON.stringify({
        content: 'ሰብልን ማፈራረቅን በአማርኛ አብራራልኝ።',
        lang: 'am',
        stream: false,
      }),
    });
    const amJson = (await amMsgRes.json()) as {
      data: { assistantMessage: { content: string } };
    };
    expect(amMsgRes.status).toBe(200);
    expect(amJson.data.assistantMessage.content).toContain('የሰብል ማፈራረቅ');
    // Only system + 1 user message in the new conversation (no leakage from maize chat!)
    expect(capturedBodies[capturedBodies.length - 1].messages.length).toBe(2);

    // 8. Delete conversation works cleanly
    const delRes = await originalFetch(`${baseUrl}/ai/conversations/${amConv.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    expect(delRes.status).toBe(200);

    const listAfterDel = await originalFetch(`${baseUrl}/ai/conversations`, {
      headers: { Authorization: `Bearer ${farmerToken}` },
    });
    const listJson = (await listAfterDel.json()) as { data: Array<{ id: string }> };
    expect(listJson.data.some((c) => c.id === amConv.id)).toBe(false);
    expect(listJson.data.some((c) => c.id === conv.id)).toBe(true);
  });

  it('integrates Gemini provider via x-goog-api-key header and enforces daily quota limits cleanly', async () => {
    process.env.GEMINI_API_KEY = 'AIza-test-fake-gemini-key';
    process.env.AI_PROVIDER = 'gemini';
    process.env.AI_DAILY_LIMIT_PER_USER = '1';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.startsWith('https://generativelanguage.googleapis.com/')) {
        // Key must go via header, never query param
        expect(urlStr).not.toContain('AIza-test-fake-gemini-key');
        const headers = init?.headers as Record<string, string>;
        expect(headers['x-goog-api-key']).toBe('AIza-test-fake-gemini-key');
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [{ text: 'Check yellow stripe rust on wheat and escalate to an agronomist.' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const firstAsk = await originalFetch(`${baseUrl}/ai/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherUserToken}`,
      },
      body: JSON.stringify({
        cropCode: 'WHEAT',
        question: 'What causes yellow leaves in wheat?',
        lang: 'en',
      }),
    });
    const firstJson = (await firstAsk.json()) as {
      data: { provider: string; answerText: string; recommendExpertEscalation: boolean };
    };
    expect(firstAsk.status).toBe(200);
    expect(firstJson.data.provider).toBe('gemini');
    expect(firstJson.data.recommendExpertEscalation).toBe(true);

    // 2nd call by same user hits AI_DAILY_LIMIT_PER_USER=1 (429 AI_RATE_LIMIT_EXCEEDED)
    const quotaHit = await originalFetch(`${baseUrl}/ai/ask`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherUserToken}`,
      },
      body: JSON.stringify({
        cropCode: 'MAIZE',
        question: 'Follow up question exceeding quota',
        lang: 'en',
      }),
    });
    expect(quotaHit.status).toBe(429);
  });
});
