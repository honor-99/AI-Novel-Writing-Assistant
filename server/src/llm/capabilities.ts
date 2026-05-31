import {
  isBuiltinLLMProvider,
  type BuiltinLLMProvider,
  type LLMProvider,
} from "@ai-novel/shared/types/llm";
import {
  canUseForcedJsonOutput,
  resolveStructuredOutputProfile,
} from "./structuredOutput";

function normalizeModel(model: string | undefined): string {
  return (model ?? "").trim().toLowerCase();
}

export interface JsonCapability {
  supportsJsonObject: boolean;
  supportsJsonSchema: boolean;
}

export interface ModelParameterCompatibility {
  fixedTemperature?: number;
  minimumTemperature?: number;
  maximumTemperature?: number;
}

export function supportsForcedJsonOutput(provider: LLMProvider, model?: string, baseURL?: string): boolean {
  return canUseForcedJsonOutput(resolveStructuredOutputProfile({
    provider,
    model,
    baseURL,
    executionMode: "structured",
  }));
}

export function getModelParameterCompatibility(_provider: LLMProvider, _model?: string): ModelParameterCompatibility {
  return {};
}

export function resolveModelTemperature(
  provider: LLMProvider,
  model: string | undefined,
  requestedTemperature: number | undefined,
  fallbackTemperature = 0.7,
): number {
  const compatibility = getModelParameterCompatibility(provider, model);
  if (typeof compatibility.fixedTemperature === "number") {
    return compatibility.fixedTemperature;
  }
  let resolvedTemperature = requestedTemperature ?? fallbackTemperature;
  if (typeof compatibility.minimumTemperature === "number") {
    resolvedTemperature = Math.max(compatibility.minimumTemperature, resolvedTemperature);
  }
  if (typeof compatibility.maximumTemperature === "number") {
    resolvedTemperature = Math.min(compatibility.maximumTemperature, resolvedTemperature);
  }
  return resolvedTemperature;
}

export function getJsonCapability(provider: LLMProvider, model?: string, baseURL?: string): JsonCapability {
  const profile = resolveStructuredOutputProfile({
    provider,
    model,
    baseURL,
    executionMode: "structured",
  });
  if (profile.family !== "default" || !isBuiltinLLMProvider(provider)) {
    return {
      supportsJsonObject: profile.nativeJsonObject,
      supportsJsonSchema: profile.nativeJsonSchema,
    };
  }

  const normalizedModel = normalizeModel(model);

  // 注意：这里的“能力”只用于选择 response_format / prompt 约束强度；
  // 最终仍以 Zod 校验作为强约束。
  const jsonCapabilities: Record<
    BuiltinLLMProvider,
    {
      supportsJsonObject: boolean;
      supportsJsonSchema: boolean;
      modelCondition?: (normalizedModel: string) => boolean;
    }
  > = {
    openai: {
      supportsJsonObject: true,
      supportsJsonSchema: true,
      // 按你的要求：OpenAI 仅支持 GPT-5.x
      modelCondition: (m) => !m || /^gpt-5([^\w]|$)/.test(m) || m === "gpt-5",
    },
    deepseek: {
      supportsJsonObject: true,
      supportsJsonSchema: false,
      // deepseek 模型名通常不需要额外条件
    },
    anthropic: {
      supportsJsonObject: false,
      supportsJsonSchema: false,
    },
    siliconflow: {
      supportsJsonObject: false,
      supportsJsonSchema: false,
    },
    qwen: {
      supportsJsonObject: true,
      supportsJsonSchema: false,
    },
    ollama: {
      supportsJsonObject: false,
      supportsJsonSchema: false,
    },
  };

  const cap = isBuiltinLLMProvider(provider) ? jsonCapabilities[provider] : undefined;
  if (!cap) {
    return { supportsJsonObject: false, supportsJsonSchema: false };
  }

  if (cap.modelCondition) {
    const ok = cap.modelCondition(normalizedModel);
    return { supportsJsonObject: cap.supportsJsonObject && ok, supportsJsonSchema: cap.supportsJsonSchema && ok };
  }

  return { supportsJsonObject: cap.supportsJsonObject, supportsJsonSchema: cap.supportsJsonSchema };
}
