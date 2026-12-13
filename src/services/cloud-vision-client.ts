import { getGeminiCopyModel } from "@/lib/ai-usage-pricing";

/** Cloud vision clients shared by copywriting and theme analysis. */

export type VisionImage = { mimeType: string; data: string };

export type VisionTokenUsage = {
  model: string;
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
};

export type VisionTextRequest = {
  systemPrompt?: string;
  prompt: string;
  images: VisionImage[];
  temperature: number;
  /** Optional Gemini responseSchema for structured JSON output. */
  responseSchema?: Record<string, unknown>;
  /** Optional OpenAI Structured Outputs json_schema (strict: true). */
  openAiJsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Share one deadline across fallbacks (see providerDeadline). */
  signal: AbortSignal;
};

export type VisionTextResult = { text: string; usage: VisionTokenUsage };

/** Gemini generateContent with inline images and a JSON response. */
export async function callGeminiVisionText(
  apiKey: string,
  req: VisionTextRequest
): Promise<VisionTextResult> {
  const model = getGeminiCopyModel();
  const parts = [
    { text: req.prompt },
    ...req.images.map((i) => ({ inlineData: { mimeType: i.mimeType, data: i.data } })),
  ];
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        ...(req.systemPrompt
          ? { systemInstruction: { parts: [{ text: req.systemPrompt }] } }
          : {}),
        contents: [{ parts }],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: req.temperature,
          ...(req.responseSchema ? { responseSchema: req.responseSchema } : {}),
        },
      }),
      signal: req.signal,
    }
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json = await response.json();
  const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty response.");
  const meta = json.usageMetadata ?? {};
  return {
    text,
    usage: {
      model,
      promptTokens: Number(meta.promptTokenCount ?? 0),
      outputTokens: Number(meta.candidatesTokenCount ?? 0),
      thinkingTokens: Number(meta.thoughtsTokenCount ?? 0),
    },
  };
}

/** OpenAI chat completions with image_url data URIs and a JSON response. */
export async function callOpenAiVisionText(
  apiKey: string,
  req: VisionTextRequest
): Promise<VisionTextResult> {
  const model = process.env.OPENAI_COPY_MODEL || "gpt-4.1-mini";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature: req.temperature,
      response_format: req.openAiJsonSchema
        ? {
            type: "json_schema",
            json_schema: {
              name: req.openAiJsonSchema.name,
              strict: true,
              schema: req.openAiJsonSchema.schema,
            },
          }
        : { type: "json_object" },
      messages: [
        ...(req.systemPrompt ? [{ role: "system", content: req.systemPrompt }] : []),
        {
          role: "user",
          content: [
            { type: "text", text: req.prompt },
            ...req.images.map((i) => ({
              type: "image_url",
              image_url: { url: `data:${i.mimeType};base64,${i.data}` },
            })),
          ],
        },
      ],
    }),
    signal: req.signal,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const json = await response.json();
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new Error("Empty response.");
  const usage = json.usage ?? {};
  return {
    text,
    usage: {
      model,
      promptTokens: Number(usage.prompt_tokens ?? 0),
      outputTokens: Number(usage.completion_tokens ?? 0),
      thinkingTokens: 0,
    },
  };
}
