import * as React from "react"
import {
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
  SaveIcon,
  Settings2Icon,
} from "lucide-react"
import { cn } from "cn"
import type {
  LlmApiType,
  LlmConfigInput,
  LlmConfigPublic,
  ThinkingLevel,
} from "../../../shared/types"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"

interface ConfigDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  config: LlmConfigPublic | null
  onSaved: (next: LlmConfigPublic) => void
}

const DEFAULT_CONTEXT_WINDOW = 1_000_000
const DEFAULT_MAX_TOKENS = 16_384

const API_TYPE_OPTIONS: Array<{
  value: LlmApiType
  label: string
  endpointPlaceholder: string
}> = [
  {
    value: "openai-completions",
    label: "OpenAI 兼容 (Chat Completions)",
    endpointPlaceholder: "https://api.openai.com/v1",
  },
  {
    value: "openai-responses",
    label: "OpenAI Responses 接口",
    endpointPlaceholder: "https://api.openai.com/v1",
  },
  {
    value: "anthropic-messages",
    label: "Anthropic Messages 接口",
    endpointPlaceholder: "https://api.anthropic.com",
  },
]

const THINKING_OPTIONS: Array<{ value: ThinkingLevel; label: string }> = [
  { value: "off", label: "关闭" },
  { value: "minimal", label: "极简" },
  { value: "low", label: "低" },
  { value: "medium", label: "中" },
  { value: "high", label: "高" },
]

function ConfigDialogForm({
  config,
  onOpenChange,
  onSaved,
}: Omit<ConfigDialogProps, "open">) {
  const [endpoint, setEndpoint] = React.useState(config?.endpoint ?? "")
  const [apiKey, setApiKey] = React.useState("")
  const [clearExistingKey, setClearExistingKey] = React.useState(false)
  const [showApiKey, setShowApiKey] = React.useState(false)
  const [modelName, setModelName] = React.useState(config?.modelName ?? "")
  const [apiType, setApiType] = React.useState<LlmApiType>(
    config?.apiType ?? "openai-completions"
  )
  const [thinkingLevel, setThinkingLevel] = React.useState<ThinkingLevel>(
    config?.thinkingLevel ?? "high"
  )
  const [reasoning, setReasoning] = React.useState(config?.reasoning ?? true)
  const [contextWindow, setContextWindow] = React.useState(
    String(config?.contextWindow ?? DEFAULT_CONTEXT_WINDOW)
  )
  const [maxTokens, setMaxTokens] = React.useState(
    String(config?.maxTokens ?? DEFAULT_MAX_TOKENS)
  )
  const [systemPrompt, setSystemPrompt] = React.useState(
    config?.systemPrompt ?? ""
  )
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const selectedApiOption =
    API_TYPE_OPTIONS.find((opt) => opt.value === apiType) ?? API_TYPE_OPTIONS[0]

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (!endpoint.trim()) {
      setError("请填写大模型服务地址")
      return
    }
    if (!modelName.trim()) {
      setError("请填写模型名称")
      return
    }

    const payload: LlmConfigInput = {
      endpoint: endpoint.trim(),
      apiKey: clearExistingKey ? "" : apiKey.trim(),
      keepExistingApiKey: !clearExistingKey && apiKey.trim() === "",
      modelName: modelName.trim(),
      apiType,
      thinkingLevel: reasoning ? thinkingLevel : "off",
      reasoning: reasoning && thinkingLevel !== "off",
      contextWindow: Number(contextWindow) || DEFAULT_CONTEXT_WINDOW,
      maxTokens: Number(maxTokens) || DEFAULT_MAX_TOKENS,
      systemPrompt,
    }

    setSaving(true)
    try {
      const updated = await api.updateConfig(payload)
      onSaved(updated)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存配置失败")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          {error && (
            <Alert variant="destructive" className="rounded-none py-2">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {/* Protocol */}
          <div className="space-y-1.5">
            <Label htmlFor="llm-api-type">接口协议</Label>
            <Select
              value={apiType}
              onValueChange={(val) => {
                if (val) setApiType(val as LlmApiType)
              }}
            >
              <SelectTrigger id="llm-api-type" className="w-full">
                <SelectValue>{selectedApiOption.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {API_TYPE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Endpoint */}
          <div className="space-y-1.5">
            <Label htmlFor="llm-endpoint">服务地址</Label>
            <Input
              id="llm-endpoint"
              type="url"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder={selectedApiOption.endpointPlaceholder}
              required
              autoComplete="off"
              className="font-mono text-xs"
            />
          </div>

          {/* API Key */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="llm-apikey">接口密钥</Label>
              {config?.hasApiKey && !clearExistingKey && (
                <button
                  type="button"
                  onClick={() => {
                    setClearExistingKey(true)
                    setApiKey("")
                  }}
                  className="text-[11px] text-muted-foreground underline hover:text-destructive"
                >
                  清除已保存密钥
                </button>
              )}
            </div>
            <div className="relative flex items-center">
              <Input
                id="llm-apikey"
                type={showApiKey ? "text" : "password"}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value)
                  if (e.target.value) setClearExistingKey(false)
                }}
                placeholder={
                  config?.hasApiKey && !clearExistingKey
                    ? `已保存 (${config.apiKeyPreview})，留空保持不变`
                    : "无鉴权本地服务可留空"
                }
                autoComplete="new-password"
                className="pr-8 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowApiKey((v) => !v)}
                className="absolute right-2 text-muted-foreground hover:text-foreground"
                tabIndex={-1}
                title={showApiKey ? "隐藏" : "显示"}
              >
                {showApiKey ? (
                  <EyeOffIcon className="size-3.5" />
                ) : (
                  <EyeIcon className="size-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Model Name */}
          <div className="space-y-1.5">
            <Label htmlFor="llm-model">模型名称</Label>
            <Input
              id="llm-model"
              value={modelName}
              onChange={(e) => setModelName(e.target.value)}
              required
              autoComplete="off"
              className="font-mono text-xs"
            />
          </div>

          {/* Advanced collapsible */}
          <Collapsible
            open={advancedOpen}
            onOpenChange={setAdvancedOpen}
            className="border border-border bg-muted/20"
          >
            <CollapsibleTrigger className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground">
              <ChevronRightIcon
                className={cn(
                  "size-3.5 transition-transform",
                  advancedOpen && "rotate-90"
                )}
              />
              高级选项（思考等级 / 上下文窗口 / 系统提示词）
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-3 border-t border-border p-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="llm-thinking">思考等级</Label>
                  <Select
                    value={thinkingLevel}
                    onValueChange={(val) => {
                      if (val) {
                        const lvl = val as ThinkingLevel
                        setThinkingLevel(lvl)
                        setReasoning(lvl !== "off")
                      }
                    }}
                  >
                    <SelectTrigger id="llm-thinking" className="w-full">
                      <SelectValue>
                        {
                          THINKING_OPTIONS.find(
                            (o) => o.value === thinkingLevel
                          )?.label
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {THINKING_OPTIONS.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex flex-col justify-between space-y-1.5">
                  <Label htmlFor="llm-reasoning">开启推理</Label>
                  <div className="flex h-8 items-center gap-2">
                    <Switch
                      id="llm-reasoning"
                      checked={reasoning}
                      onCheckedChange={(checked) => {
                        setReasoning(checked)
                        if (!checked) {
                          setThinkingLevel("off")
                        } else if (thinkingLevel === "off") {
                          setThinkingLevel("high")
                        }
                      }}
                    />
                    <span className="text-[11px] text-muted-foreground">
                      {reasoning ? "启用思维链" : "标准对话"}
                    </span>
                  </div>
                </div>
              </div>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                默认开启推理并设为高；若所接非推理模型或私有代理不支持思考参数而报错，可关闭此项或将思考等级设为关闭。
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="llm-ctx">上下文窗口</Label>
                  <Input
                    id="llm-ctx"
                    type="number"
                    min={1024}
                    value={contextWindow}
                    onChange={(e) => setContextWindow(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="llm-maxtok">最大输出长度</Label>
                  <Input
                    id="llm-maxtok"
                    type="number"
                    min={256}
                    value={maxTokens}
                    onChange={(e) => setMaxTokens(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="llm-sysprompt">附加系统提示词（可选）</Label>
                <Textarea
                  id="llm-sysprompt"
                  rows={3}
                  value={systemPrompt}
                  onChange={(e) => setSystemPrompt(e.target.value)}
                  placeholder="例如：请用中文回答，分析 CSV 数据时优先使用 Python 脚本..."
                  className="text-xs"
                />
              </div>
            </CollapsibleContent>
          </Collapsible>

          <DialogFooter className="pt-1">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              取消
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <SaveIcon className="size-3.5" />
              )}
              保存配置
            </Button>
          </DialogFooter>
        </form>
  )
}

export function ConfigDialog({
  open,
  onOpenChange,
  config,
  onSaved,
}: ConfigDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Settings2Icon className="size-4" />
            大模型服务配置
          </DialogTitle>
          <DialogDescription>
            配置后将持久化至独立状态目录并即时热生效，无需重启容器。
          </DialogDescription>
        </DialogHeader>

        {open && (
          <ConfigDialogForm
            config={config}
            onOpenChange={onOpenChange}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
