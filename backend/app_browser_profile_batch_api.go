package backend

import (
	"ant-chrome/backend/internal/browser"
	"fmt"
	"strconv"
	"strings"
)

const (
	// browserBatchCreateMaxCount 单次批量创建上限，避免误填数量把磁盘写满
	browserBatchCreateMaxCount = 200

	browserBatchProxyAssignRoundRobin = "round_robin"
	browserBatchProxyAssignSequential = "sequential"
)

// BrowserProfileBatchCreateOptions 批量创建实例的入参。
type BrowserProfileBatchCreateOptions struct {
	Count              int      `json:"count"`      // 要创建的实例数量
	NamePrefix         string   `json:"namePrefix"` // 名称前缀，默认「实例」
	NameStart          int      `json:"nameStart"`  // 起始序号，默认 1（序号会补零对齐）
	Names              []string `json:"names"`      // 粘贴的账号列表，一行一个名称；非空时优先于 Count/NamePrefix/NameStart
	CoreId             string   `json:"coreId"`
	GroupId            string   `json:"groupId"`
	Tags               []string `json:"tags"`
	Keywords           []string `json:"keywords"`
	LaunchArgs         []string `json:"launchArgs"`
	MemoryLimitMB      int      `json:"memoryLimitMb"`
	RestoreLastSession string   `json:"restoreLastSession"`

	// ProxyMode：fixed = 使用 ProxyIds 里的代理池逐个分配；dynamic = 绑定动态代理分组；direct = 直连
	ProxyMode       string   `json:"proxyMode"`
	ProxyIds        []string `json:"proxyIds"`
	ProxyGroupName  string   `json:"proxyGroupName"`
	ProxyAssignMode string   `json:"proxyAssignMode"` // round_robin（交替）/ sequential（连续分块）

	// MatchProxyLocale=true 时，按每个实例分配的代理出口国家自动改写指纹的 --lang / --timezone
	MatchProxyLocale bool `json:"matchProxyLocale"`

	// Fingerprints 每个实例一套完整指纹参数，通常由前端随机生成（persona + 随机种子）
	Fingerprints    [][]string `json:"fingerprints"`
	FingerprintArgs []string   `json:"fingerprintArgs"` // 未提供 Fingerprints 时使用的基准参数
	RandomizeSeed   bool       `json:"randomizeSeed"`   // 未提供 Fingerprints 时，是否为每个实例换随机种子
}

// BrowserProfileBatchCreateItem 批量创建结果中的单个实例。
type BrowserProfileBatchCreateItem struct {
	Index          int    `json:"index"`
	ProfileId      string `json:"profileId"`
	ProfileName    string `json:"profileName"`
	ProxyId        string `json:"proxyId"`
	ProxyMode      string `json:"proxyMode"`
	ProxyGroupName string `json:"proxyGroupName"`
	Country        string `json:"country"`     // 代理出口国家（按需匹配地区时有值）
	Lang           string `json:"lang"`        // 实际写入指纹的语言
	Timezone       string `json:"timezone"`    // 实际写入指纹的时区
	LocaleError    string `json:"localeError"` // 地区自动匹配失败原因
}

// BrowserProfileBatchCreateResult 批量创建结果。
type BrowserProfileBatchCreateResult struct {
	Total   int                             `json:"total"`
	Created []BrowserProfileBatchCreateItem `json:"created"`
	Message string                          `json:"message"`
}

// BrowserProfileBatchDeleteItem 批量删除结果中的单个实例。
type BrowserProfileBatchDeleteItem struct {
	ProfileId   string `json:"profileId"`
	ProfileName string `json:"profileName"`
	Ok          bool   `json:"ok"`
	Skipped     bool   `json:"skipped"`
	Reason      string `json:"reason"`
}

// BrowserProfileBatchDeleteResult 批量删除结果。
type BrowserProfileBatchDeleteResult struct {
	Total   int                             `json:"total"`
	Deleted int                             `json:"deleted"`
	Skipped int                             `json:"skipped"`
	Failed  int                             `json:"failed"`
	Items   []BrowserProfileBatchDeleteItem `json:"items"`
}

// BrowserProfileBatchCreate 批量创建实例：按账号数量 + 代理池自动分配代理，每个实例使用独立指纹参数。
func (a *App) BrowserProfileBatchCreate(options BrowserProfileBatchCreateOptions) (BrowserProfileBatchCreateResult, error) {
	result := BrowserProfileBatchCreateResult{Created: []BrowserProfileBatchCreateItem{}}
	if a == nil || a.browserMgr == nil {
		return result, fmt.Errorf("批量创建上下文不可用")
	}

	names := normalizeBatchProfileNames(options.Names)
	count := options.Count
	if len(names) > 0 {
		// 粘贴账号列表时，行数即为实例数量
		count = len(names)
	}
	if count <= 0 {
		return result, fmt.Errorf("创建数量必须大于 0")
	}
	if count > browserBatchCreateMaxCount {
		return result, fmt.Errorf("单次最多创建 %d 个实例", browserBatchCreateMaxCount)
	}

	start := options.NameStart
	if start <= 0 {
		start = 1
	}
	prefix := strings.TrimSpace(options.NamePrefix)
	if prefix == "" {
		prefix = "实例"
	}
	width := batchProfileNameWidth(start, count)

	proxyIDs := normalizeBatchProxyIDs(options.ProxyIds)
	mode := strings.ToLower(strings.TrimSpace(options.ProxyMode))
	switch mode {
	case "":
		if len(proxyIDs) > 0 {
			mode = "fixed"
		} else {
			mode = "direct"
		}
	case "fixed":
		if len(proxyIDs) == 0 {
			return result, fmt.Errorf("固定代理模式至少需要选择 1 个代理")
		}
	case "dynamic":
		if strings.TrimSpace(options.ProxyGroupName) == "" {
			return result, fmt.Errorf("动态代理模式需要选择代理分组")
		}
	case "direct":
	default:
		return result, fmt.Errorf("不支持的代理模式：%s", options.ProxyMode)
	}

	assignMode := strings.ToLower(strings.TrimSpace(options.ProxyAssignMode))
	if assignMode != browserBatchProxyAssignSequential {
		assignMode = browserBatchProxyAssignRoundRobin
	}

	baseFingerprint := options.FingerprintArgs
	if len(baseFingerprint) == 0 && a.config != nil {
		baseFingerprint = a.config.Browser.DefaultFingerprintArgs
	}

	// 出口地区匹配：只有固定代理池模式才有「每个实例一个确定的出口」，
	// 先按去重后的代理并发解析一次，避免每个实例都探一次网络。
	var locales map[string]ProxyLocationResolveResult
	if options.MatchProxyLocale && mode == "fixed" && len(proxyIDs) > 0 {
		locales = a.resolveBatchProxyLocales(proxyIDs)
	}

	inputs := make([]BrowserProfileInput, 0, count)
	assignedProxyIDs := make([]string, count)
	for i := 0; i < count; i++ {
		profileName := ""
		if i < len(names) {
			profileName = names[i]
		} else {
			profileName = fmt.Sprintf("%s%0*d", prefix, width, start+i)
		}

		proxyID := ""
		proxyGroupName := ""
		proxyMode := "fixed"
		switch mode {
		case "fixed":
			proxyID = assignBatchProxyID(proxyIDs, i, count, assignMode)
		case "dynamic":
			proxyMode = "dynamic"
			proxyGroupName = strings.TrimSpace(options.ProxyGroupName)
		default:
			// 直连：不传 proxyId / proxyConfig，由 Manager 绑定内置直连节点
		}
		assignedProxyIDs[i] = proxyID

		fingerprintArgs := resolveBatchFingerprintArgs(options, baseFingerprint, i)
		if locale, ok := locales[proxyID]; ok && locale.Ok {
			fingerprintArgs = applyFingerprintLocale(fingerprintArgs, locale.Lang, locale.Timezone)
		}

		inputs = append(inputs, BrowserProfileInput{
			ProfileName:        profileName,
			CoreId:             options.CoreId,
			GroupId:            options.GroupId,
			Tags:               append([]string{}, options.Tags...),
			Keywords:           append([]string{}, options.Keywords...),
			LaunchArgs:         append([]string{}, options.LaunchArgs...),
			MemoryLimitMB:      options.MemoryLimitMB,
			RestoreLastSession: options.RestoreLastSession,
			FingerprintArgs:    fingerprintArgs,
			ProxyMode:          proxyMode,
			ProxyId:            proxyID,
			ProxyGroupName:     proxyGroupName,
		})
	}

	created, err := a.browserMgr.BatchCreate(inputs)
	if err != nil {
		return result, err
	}
	for i, profile := range created {
		item := BrowserProfileBatchCreateItem{
			Index:          i + 1,
			ProfileId:      profile.ProfileId,
			ProfileName:    profile.ProfileName,
			ProxyId:        profile.ProxyId,
			ProxyMode:      profile.ProxyMode,
			ProxyGroupName: profile.ProxyGroupName,
		}
		if locale, ok := locales[assignedProxyIDs[i]]; ok {
			item.Country = locale.Country
			if locale.Ok {
				item.Lang = locale.Lang
				item.Timezone = locale.Timezone
			} else {
				item.LocaleError = locale.Error
			}
		}
		result.Created = append(result.Created, item)
	}
	result.Total = len(result.Created)
	result.Message = fmt.Sprintf("已创建 %d 个实例", result.Total)
	return result, nil
}

// BrowserProfileBatchDelete 批量删除实例（移入回收站）。stopRunning=true 时先停止运行中的实例再删除。
func (a *App) BrowserProfileBatchDelete(profileIds []string, stopRunning bool) (BrowserProfileBatchDeleteResult, error) {
	result := BrowserProfileBatchDeleteResult{Items: []BrowserProfileBatchDeleteItem{}}
	if a == nil || a.browserMgr == nil {
		return result, fmt.Errorf("批量删除上下文不可用")
	}

	seen := make(map[string]struct{}, len(profileIds))
	for _, raw := range profileIds {
		profileID := strings.TrimSpace(raw)
		if profileID == "" {
			continue
		}
		if _, duplicated := seen[profileID]; duplicated {
			continue
		}
		seen[profileID] = struct{}{}
		result.Total++

		item := BrowserProfileBatchDeleteItem{ProfileId: profileID}
		profile, exists := a.browserMgr.GetProfileSnapshot(profileID)
		if !exists {
			item.Skipped = true
			item.Reason = "实例不存在"
			result.Skipped++
			result.Items = append(result.Items, item)
			continue
		}
		item.ProfileName = profile.ProfileName

		if profile.Running {
			if !stopRunning {
				item.Skipped = true
				item.Reason = "实例运行中，已跳过"
				result.Skipped++
				result.Items = append(result.Items, item)
				continue
			}
			if _, err := a.BrowserInstanceStop(profileID); err != nil {
				item.Reason = "停止实例失败：" + err.Error()
				result.Failed++
				result.Items = append(result.Items, item)
				continue
			}
		}

		if err := a.browserMgr.Delete(profileID); err != nil {
			item.Reason = err.Error()
			result.Failed++
			result.Items = append(result.Items, item)
			continue
		}
		item.Ok = true
		result.Deleted++
		result.Items = append(result.Items, item)
	}
	return result, nil
}

// resolveBatchFingerprintArgs 取第 index 个实例的指纹参数。
func resolveBatchFingerprintArgs(options BrowserProfileBatchCreateOptions, base []string, index int) []string {
	if index >= 0 && index < len(options.Fingerprints) {
		if args := options.Fingerprints[index]; len(args) > 0 {
			return append([]string{}, args...)
		}
	}
	if options.RandomizeSeed {
		return browser.WithRandomFingerprintSeed(base, 0)
	}
	return append([]string{}, base...)
}

// assignBatchProxyID 按策略给第 index 个实例挑一个代理。
// round_robin：交替分配（0,1,2,0,1,2…）；sequential：把实例均分成连续块（0,0,1,1…）。
func assignBatchProxyID(proxyIDs []string, index, count int, assignMode string) string {
	if len(proxyIDs) == 0 {
		return ""
	}
	if index < 0 {
		index = 0
	}
	if assignMode == browserBatchProxyAssignSequential {
		if count <= 0 {
			return proxyIDs[0]
		}
		slot := (index * len(proxyIDs)) / count
		if slot >= len(proxyIDs) {
			slot = len(proxyIDs) - 1
		}
		return proxyIDs[slot]
	}
	return proxyIDs[index%len(proxyIDs)]
}

// normalizeBatchProxyIDs 去空、去重并保持原顺序。
func normalizeBatchProxyIDs(proxyIds []string) []string {
	if len(proxyIds) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(proxyIds))
	normalized := make([]string, 0, len(proxyIds))
	for _, raw := range proxyIds {
		proxyID := strings.TrimSpace(raw)
		if proxyID == "" {
			continue
		}
		if _, exists := seen[proxyID]; exists {
			continue
		}
		seen[proxyID] = struct{}{}
		normalized = append(normalized, proxyID)
	}
	return normalized
}

// normalizeBatchProfileNames 清洗粘贴的账号列表：一行一个，去掉空行、BOM 与首尾空白。
func normalizeBatchProfileNames(names []string) []string {
	if len(names) == 0 {
		return nil
	}
	normalized := make([]string, 0, len(names))
	for _, raw := range names {
		name := strings.TrimSpace(strings.TrimPrefix(raw, "\ufeff"))
		if name == "" {
			continue
		}
		normalized = append(normalized, truncateBatchProfileName(name))
	}
	return normalized
}

// truncateBatchProfileName 限制实例名长度，避免粘贴整行文本把名称撑爆。
func truncateBatchProfileName(name string) string {
	const maxRunes = 64
	runes := []rune(name)
	if len(runes) <= maxRunes {
		return name
	}
	return string(runes[:maxRunes])
}

// batchProfileNameWidth 计算序号补零宽度（最少两位，保证 账号01 / 账号10 对齐）。
func batchProfileNameWidth(start, count int) int {
	width := len(strconv.Itoa(start + count - 1))
	if width < 2 {
		width = 2
	}
	return width
}
