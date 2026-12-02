package backend

import (
	"os"
	"strings"
	"testing"
)

func TestBrowserProcessTimezoneFromArgs(t *testing.T) {
	cases := []struct {
		name string
		args []string
		want string
	}{
		{"无时区参数", []string{"--lang=en-AU", "--proxy-server=socks5://127.0.0.1:1"}, ""},
		{"标准时区参数", []string{"--lang=en-AU", "--timezone=Australia/Sydney"}, "Australia/Sydney"},
		{"大小写不敏感", []string{"--TIMEZONE=Asia/Tokyo"}, "Asia/Tokyo"},
		{"空值忽略", []string{"--timezone="}, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := browserProcessTimezone(tc.args); got != tc.want {
				t.Fatalf("browserProcessTimezone(%v) = %q, want %q", tc.args, got, tc.want)
			}
		})
	}
}

func TestBrowserProcessEnvInjectsTZ(t *testing.T) {
	if env := browserProcessEnv([]string{"--lang=en-AU"}); env != nil {
		t.Fatalf("无时区参数时应返回 nil，实际 %v", env)
	}

	env := browserProcessEnv([]string{"--timezone=Australia/Sydney"})
	if env == nil {
		t.Fatal("带时区参数时应返回环境变量列表")
	}
	count := 0
	for _, kv := range env {
		if strings.HasPrefix(kv, "TZ=") {
			count++
			if kv != "TZ=Australia/Sydney" {
				t.Fatalf("TZ 值错误: %q", kv)
			}
		}
	}
	if count != 1 {
		t.Fatalf("TZ 应恰好出现 1 次，实际 %d 次", count)
	}
	if len(env) < len(os.Environ())-1 {
		t.Fatalf("环境变量被截断: got %d, base %d", len(env), len(os.Environ()))
	}
}
