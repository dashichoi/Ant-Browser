package backend

import (
	"os"
	"strings"
)

// browserTimezoneArgPrefixes 指纹参数里可能携带时区的开关。
// 目前只用 --timezone，保留第二个前缀便于后续兼容。
var browserTimezoneArgPrefixes = []string{"--timezone=", "--fingerprint-timezone="}

// browserProcessTimezone 从启动参数中取出目标时区（IANA 名称，如 Australia/Sydney）。
func browserProcessTimezone(args []string) string {
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		for _, prefix := range browserTimezoneArgPrefixes {
			if len(trimmed) <= len(prefix) {
				continue
			}
			if strings.EqualFold(trimmed[:len(prefix)], prefix) {
				return strings.TrimSpace(trimmed[len(prefix):])
			}
		}
	}
	return ""
}

// browserProcessEnv 给浏览器子进程准备环境变量。
//
// 背景：内置 Chromium 135 内核只注册了 --fingerprint-* 系列开关，并没有注册
// --timezone，所以那个参数会被静默忽略，页面里 Intl 拿到的仍是宿主机时区
// （澳洲代理 + Asia/Shanghai 时区这种组合会被风控直接判定为异常）。
// ICU 会读取进程环境变量 TZ，因此这里把它转成 TZ 交给子进程，
// 覆盖包括后续新开标签页在内的所有渲染进程。
//
// 注意：Windows 上 Chromium 的时区取自系统 API，TZ 不一定生效。
func browserProcessEnv(args []string) []string {
	tz := browserProcessTimezone(args)
	if tz == "" {
		return nil
	}
	base := os.Environ()
	out := make([]string, 0, len(base)+1)
	for _, kv := range base {
		if strings.HasPrefix(kv, "TZ=") {
			continue
		}
		out = append(out, kv)
	}
	return append(out, "TZ="+tz)
}
