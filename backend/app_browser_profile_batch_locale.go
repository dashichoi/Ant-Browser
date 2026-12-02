package backend

import (
	"strings"
	"time"
)

// batchProxyLocaleConcurrency 批量解析代理出口地区时的并发探测数
const batchProxyLocaleConcurrency = 8

// resolveBatchProxyLocales 解析一组代理的出口地区，返回 proxyId → 定位结果。
// 优先命中已缓存的 IP 健康结果；未命中的代理并发探测一次，避免逐个串行等待。
// 探测失败不会中断批量创建，调用方按「未解析」处理（保留原指纹里的语言/时区）。
func (a *App) resolveBatchProxyLocales(proxyIDs []string) map[string]ProxyLocationResolveResult {
	results := make(map[string]ProxyLocationResolveResult, len(proxyIDs))
	if a == nil || len(proxyIDs) == 0 {
		return results
	}
	resolvedAt := time.Now().Format(time.RFC3339)

	pending := make([]string, 0, len(proxyIDs))
	for _, raw := range proxyIDs {
		proxyID := strings.TrimSpace(raw)
		if proxyID == "" || strings.EqualFold(proxyID, "__direct__") {
			continue
		}
		if _, exists := results[proxyID]; exists {
			continue
		}
		if cached, ok := a.cachedProxyIPHealthResult(proxyID); ok && cached.Ok {
			results[proxyID] = buildProxyLocationResolveResult(proxyID, cached, "cache", resolvedAt)
			continue
		}
		// 先占位，避免同一代理重复入队
		results[proxyID] = ProxyLocationResolveResult{ProxyId: proxyID, ResolvedAt: resolvedAt}
		pending = append(pending, proxyID)
	}
	if len(pending) == 0 {
		return results
	}

	healths := a.BrowserProxyBatchCheckIPHealth(pending, batchProxyLocaleConcurrency)
	for _, health := range healths {
		proxyID := strings.TrimSpace(health.ProxyId)
		if proxyID == "" {
			continue
		}
		if !health.Ok {
			healthCopy := health
			results[proxyID] = ProxyLocationResolveResult{
				ProxyId:    proxyID,
				Ok:         false,
				Source:     health.Source,
				Error:      health.Error,
				Health:     &healthCopy,
				ResolvedAt: resolvedAt,
			}
			continue
		}
		results[proxyID] = buildProxyLocationResolveResult(proxyID, health, "ip_health", resolvedAt)
	}
	return results
}

// applyFingerprintLocale 把指纹参数里的语言/时区替换成代理出口地区对应的值。
// lang 为空时不动语言；timezone 为空时不动时区。
func applyFingerprintLocale(args []string, lang, timezone string) []string {
	lang = strings.TrimSpace(lang)
	timezone = strings.TrimSpace(timezone)
	if lang == "" && timezone == "" {
		return args
	}

	next := make([]string, 0, len(args)+3)
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		if trimmed == "" {
			continue
		}
		if matchesArgKey(trimmed, "--lang") || matchesArgKey(trimmed, "--accept-lang") || matchesArgKey(trimmed, "--timezone") {
			continue
		}
		next = append(next, arg)
	}
	if lang != "" {
		next = append(next, "--lang="+lang, "--accept-lang="+buildAcceptLanguageArg(lang))
	}
	if timezone != "" {
		next = append(next, "--timezone="+timezone)
	}
	return next
}

// matchesArgKey 判断参数是否为指定 key（支持 --key=value 与 --key value 两种写法里的前者）。
func matchesArgKey(arg, key string) bool {
	if arg == key {
		return true
	}
	return strings.HasPrefix(arg, key+"=")
}

// buildAcceptLanguageArg 由 lang 推导 Accept-Language，如 en-US → "en-US,en"。
func buildAcceptLanguageArg(lang string) string {
	normalized := strings.TrimSpace(lang)
	if normalized == "" {
		return ""
	}
	base := normalized
	if idx := strings.IndexAny(normalized, "-_"); idx > 0 {
		base = normalized[:idx]
	}
	if strings.EqualFold(base, normalized) {
		return normalized
	}
	return normalized + "," + base
}
