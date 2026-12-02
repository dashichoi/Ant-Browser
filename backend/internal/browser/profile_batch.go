package browser

import (
	"ant-chrome/backend/internal/logger"
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// BatchCreate 批量创建实例。
// 与逐条 Create 的区别：整个过程只加一次锁、只持久化新增的记录，
// 且所有实例先在内存里构造完成，任一失败则整体放弃（不落库、不写内存表）。
func (m *Manager) BatchCreate(inputs []ProfileInput) ([]*Profile, error) {
	log := logger.New("Browser")
	m.InitData()
	if len(inputs) == 0 {
		return nil, fmt.Errorf("批量创建至少需要 1 个实例")
	}
	m.Mutex.Lock()
	defer m.Mutex.Unlock()

	created := make([]*Profile, 0, len(inputs))
	for index := range inputs {
		profile, err := m.buildProfileLocked(inputs[index])
		if err != nil {
			return nil, fmt.Errorf("第 %d 个实例创建失败：%w", index+1, err)
		}
		created = append(created, profile)
	}
	for _, profile := range created {
		m.Profiles[profile.ProfileId] = profile
	}
	if err := m.SaveProfilesSubset(created); err != nil {
		for _, profile := range created {
			delete(m.Profiles, profile.ProfileId)
		}
		return nil, err
	}
	for _, profile := range created {
		m.ensureProfileLaunchCode(profile)
	}
	log.Info("批量创建实例完成", logger.F("count", len(created)))
	return created, nil
}

// WithRandomFingerprintSeed 返回一份新的指纹参数：剔除原有 --fingerprint 种子后追加本次种子。
// 内核以种子为源头派生 canvas / clientRects 等噪声基线，因此换种子即换指纹。
func WithRandomFingerprintSeed(args []string, seed int64) []string {
	if seed <= 0 {
		seed = randomFingerprintSeedValue()
	}
	next := make([]string, 0, len(args)+1)
	for _, arg := range args {
		trimmed := strings.TrimSpace(arg)
		if trimmed == "" {
			continue
		}
		if trimmed == "--fingerprint" || strings.HasPrefix(trimmed, "--fingerprint=") {
			continue
		}
		next = append(next, arg)
	}
	return append(next, "--fingerprint="+strconv.FormatInt(seed, 10))
}

// RandomFingerprintSeed 生成一个 1 ~ 2^31-1 的随机指纹种子。
func RandomFingerprintSeed() int64 { return randomFingerprintSeedValue() }

func randomFingerprintSeedValue() int64 {
	var buf [8]byte
	if _, err := rand.Read(buf[:]); err == nil {
		value := int64(binary.BigEndian.Uint64(buf[:]) & 0x7FFFFFFF)
		if value > 0 {
			return value
		}
	}
	value := time.Now().UnixNano() & 0x7FFFFFFF
	if value <= 0 {
		value = 1
	}
	return value
}
