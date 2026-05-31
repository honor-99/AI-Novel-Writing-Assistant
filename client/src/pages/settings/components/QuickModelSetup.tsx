import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  saveAPIKeySetting,
  saveModelRoute,
  refreshProviderModelList,
  testLLMConnection,
  type APIKeyStatus,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getModelOptions, getProviderDisplayName } from "../modelRoutes.utils";

const ALL_TASK_TYPES: ModelRouteTaskType[] = [
  "planner", "writer", "review", "light_review", "critical_review",
  "repair", "replan", "state_resolution", "summary", "fact_extraction", "chat",
];

type SetupStep = "idle" | "saving" | "refreshing" | "routing" | "testing" | "done";

interface QuickModelSetupProps {
  providerConfigs: APIKeyStatus[];
  onCompleted: () => void;
}

const RECOMMENDED_PROVIDERS = ["deepseek", "siliconflow", "openai"];

export default function QuickModelSetup({ providerConfigs, onCompleted }: QuickModelSetupProps) {
  const queryClient = useQueryClient();
  const [provider, setProvider] = useState(() => {
    const configured = providerConfigs.find((c) => c.isConfigured);
    if (configured) return configured.provider;
    const firstRecommended = providerConfigs.find((c) => RECOMMENDED_PROVIDERS.includes(c.provider));
    return firstRecommended?.provider ?? providerConfigs[0]?.provider ?? "deepseek";
  });
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(() => {
    const config = providerConfigs.find((c) => c.provider === provider);
    return config?.currentModel || config?.models?.[0] || "";
  });
  const [step, setStep] = useState<SetupStep>("idle");
  const [resultMessage, setResultMessage] = useState("");
  const [testStatus, setTestStatus] = useState<"success" | "failed" | "">("");

  const currentConfig = useMemo(
    () => providerConfigs.find((c) => c.provider === provider),
    [provider, providerConfigs],
  );
  const modelOptions = useMemo(
    () => getModelOptions(providerConfigs, provider, model),
    [providerConfigs, provider, model],
  );
  const isConfigured = currentConfig?.isConfigured ?? false;
  const baseURL = currentConfig?.currentBaseURL ?? "";

  const handleProviderChange = (nextProvider: string) => {
    setProvider(nextProvider);
    setTestStatus("");
    setResultMessage("");
    const config = providerConfigs.find((c) => c.provider === nextProvider);
    if (config?.isConfigured) {
      setApiKey("");
      setModel(config.currentModel || config.models?.[0] || "");
    } else {
      setApiKey("");
      setModel(config?.models?.[0] || config?.currentModel || "");
    }
  };

  const testMutation = useMutation({
    mutationFn: () =>
      testLLMConnection({
        provider,
        apiKey: apiKey.trim() || undefined,
        model: model.trim() || undefined,
        baseURL: baseURL || undefined,
        probeMode: "both",
      }),
    onSuccess: (response) => {
      const latency = response.data?.latency ?? 0;
      const plain = response.data?.plain;
      const structured = response.data?.structured;
      const ok = (plain?.ok ?? true) && (structured?.ok ?? true);
      setTestStatus(ok ? "success" : "failed");
      setResultMessage(ok
        ? `连接成功（${latency}ms），模型可用`
        : `连接异常：${plain?.error ?? structured?.error ?? "未知错误"}`);
    },
    onError: (error) => {
      setTestStatus("failed");
      setResultMessage(error instanceof Error ? error.message : "连接测试失败");
    },
  });

  const setupMutation = useMutation({
    mutationFn: async () => {
      setStep("saving");
      const saveResult = await saveAPIKeySetting(provider, {
        key: apiKey.trim() || undefined,
        model: model.trim() || undefined,
        baseURL: baseURL || undefined,
      });
      const savedProvider = saveResult.data?.provider ?? provider;
      const savedModel = model.trim() || saveResult.data?.model || "";

      setStep("refreshing");
      await refreshProviderModelList(savedProvider);

      setStep("routing");
      if (savedModel) {
        await Promise.all(ALL_TASK_TYPES.map((taskType) =>
          saveModelRoute({
            taskType,
            provider: savedProvider,
            model: savedModel,
            temperature: 0.7,
          }),
        ));
      }

      setStep("testing");
      await testLLMConnection({
        provider: savedProvider,
        model: savedModel || undefined,
        baseURL: baseURL || undefined,
        probeMode: "both",
      });

      setStep("done");
      return { provider: savedProvider, model: savedModel };
    },
    onSuccess: (result) => {
      setTestStatus("success");
      setResultMessage(`配置完成！${result.provider} / ${result.model} 已应用到全部 ${ALL_TASK_TYPES.length} 个创作环节。`);
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.apiKeys });
      queryClient.invalidateQueries({ queryKey: queryKeys.settings.modelRoutes });
      queryClient.invalidateQueries({ queryKey: queryKeys.llm.providers });
      onCompleted();
    },
    onError: (error, _variables, context) => {
      const failedStep = context ?? step;
      setTestStatus("failed");
      setResultMessage(
        error instanceof Error
          ? `"${failedStep}" 阶段失败：${error.message}`
          : "一键配置失败，请重试或切换到高级模式手动配置。",
      );
      setStep("idle");
    },
  });

  const isRunning = setupMutation.isPending || step !== "idle" && step !== "done";
  const canSubmit = provider && model.trim() && !isRunning && testStatus !== "failed" || testStatus === "";
  const canTest = model.trim() && !isRunning && !testMutation.isPending;

  const stepLabels: Record<SetupStep, string> = {
    idle: "一键完成配置",
    saving: "正在保存厂商配置...",
    refreshing: "正在刷新模型列表...",
    routing: `正在应用到全部 ${ALL_TASK_TYPES.length} 个创作环节...`,
    testing: "正在测试连接...",
    done: "配置完成",
  };

  return (
    <Card className="border-primary/30 bg-primary/5">
      <CardHeader>
        <div className="flex items-center gap-2">
          <CardTitle>快速配置模型</CardTitle>
          <Badge>推荐</Badge>
        </div>
        <CardDescription>
          选择一个 AI 服务商，输入 API Key，我们会自动把模型应用到所有创作环节（大纲策划、主笔写作、审校、修复等 {ALL_TASK_TYPES.length} 个场景），不需要逐项手动设置。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">服务商</div>
            <Select value={provider} onValueChange={handleProviderChange}>
              <SelectTrigger>
                <SelectValue placeholder="选择服务商" />
              </SelectTrigger>
              <SelectContent>
                {providerConfigs.map((c) => (
                  <SelectItem key={c.provider} value={c.provider}>
                    <span className="flex items-center gap-2">
                      {getProviderDisplayName(providerConfigs, c.provider)}
                      {RECOMMENDED_PROVIDERS.includes(c.provider) ? (
                        <Badge variant="outline" className="text-xs">推荐</Badge>
                      ) : null}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">模型</div>
            <SearchableSelect
              value={model || undefined}
              onValueChange={setModel}
              options={modelOptions.map((m) => ({ value: m }))}
              placeholder="选择模型"
              searchPlaceholder="搜索模型"
              emptyText="暂无模型列表"
            />
            <Input
              value={model}
              placeholder="也可以手动输入模型名"
              onChange={(e) => { setModel(e.target.value); setTestStatus(""); }}
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-xs font-medium text-muted-foreground">
            API Key
            {isConfigured ? <span className="ml-1 text-emerald-600">（已配置）</span> : null}
          </div>
          <Input
            type="password"
            value={apiKey}
            placeholder={isConfigured ? "留空则使用已保存的 Key" : "输入 API Key"}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>

        {testStatus ? (
          <div className={`rounded-md border p-3 text-sm ${
            testStatus === "success" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-red-300 bg-red-50 text-red-800"
          }`}>
            {resultMessage}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            size="lg"
            onClick={() => setupMutation.mutate()}
            disabled={!canSubmit}
          >
            {stepLabels[step]}
          </Button>
          <Button
            size="lg"
            variant="outline"
            onClick={() => testMutation.mutate()}
            disabled={!canTest}
          >
            {testMutation.isPending ? "测试中..." : "测试连接"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
