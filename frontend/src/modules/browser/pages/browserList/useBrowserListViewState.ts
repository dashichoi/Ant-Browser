import { useEffect, useMemo, useState } from 'react'
import type { BrowserCore, BrowserGroupWithCount, BrowserProfile, BrowserProxy } from '../../types'
import { EMPTY_FILTERS, type InstanceFilters } from '../../components/InstanceFilterBar'
import type { BrowserViewMode } from '../../components/BrowserListLayout'

/**
 * 清掉指向「已不存在实体」的筛选值。
 * 典型场景：代理被重新导入后 proxyId 变了，localStorage 里残留旧 id，
 * 原生 select 找不到对应 option 时会显示「全部代理」，于是表现为
 * 「筛选栏看起来是空的，但列表永远是 0 条」。
 */
export function resolveActiveFilters(
  filters: InstanceFilters,
  proxies: BrowserProxy[],
  groups: BrowserGroupWithCount[],
  cores: BrowserCore[],
  allTags: string[],
): InstanceFilters {
  const proxyId = filters.proxyId && filters.proxyId !== '__none__'
    && !proxies.some((proxy) => proxy.proxyId === filters.proxyId)
    ? ''
    : filters.proxyId
  const groupId = filters.groupId && filters.groupId !== '__ungrouped__'
    && !groups.some((group) => group.groupId === filters.groupId)
    ? ''
    : filters.groupId
  const coreId = filters.coreId && !cores.some((core) => core.coreId === filters.coreId)
    ? ''
    : filters.coreId
  const tagSet = new Set(allTags)
  const tags = filters.tags.size > 0 && Array.from(filters.tags).some((tag) => !tagSet.has(tag))
    ? new Set(Array.from(filters.tags).filter((tag) => tagSet.has(tag)))
    : filters.tags

  if (proxyId === filters.proxyId && groupId === filters.groupId && coreId === filters.coreId && tags === filters.tags) {
    return filters
  }
  return { ...filters, proxyId, groupId, coreId, tags }
}

export const resolveProfileStatus = (running: boolean, debugReady: boolean, starting: boolean, stopping: boolean, lastError = '') => {
  if (starting) {
    return { variant: 'default' as const, label: '启动中' }
  }
  if (stopping) {
    return { variant: 'default' as const, label: '停止中' }
  }
  if (!running && lastError.trim()) {
    return { variant: 'error' as const, label: '异常' }
  }
  if (running && !debugReady) {
    return { variant: 'info' as const, label: '运行中（待就绪）' }
  }
  if (running) {
    return { variant: 'success' as const, label: '运行中' }
  }
  return { variant: 'default' as const, label: '已停止' }
}

export function useBrowserListViewState() {
  const [viewMode, setViewMode] = useState<BrowserViewMode>(() => {
    return (localStorage.getItem('browser:viewMode') as BrowserViewMode) || 'table'
  })
  const [filters, setFilters] = useState<InstanceFilters>(() => {
    try {
      const saved = localStorage.getItem('browser:filters')
      if (saved) {
        const parsed = JSON.parse(saved)
        return { ...EMPTY_FILTERS, ...parsed, tags: new Set(parsed.tags || []) }
      }
    } catch { /* ignore */ }
    return EMPTY_FILTERS
  })
  const [headerCollapsed, setHeaderCollapsed] = useState(() => {
    return localStorage.getItem('browser:headerCollapsed') === 'true'
  })

  useEffect(() => {
    const serializable = { ...filters, tags: Array.from(filters.tags) }
    localStorage.setItem('browser:filters', JSON.stringify(serializable))
  }, [filters])

  useEffect(() => {
    localStorage.setItem('browser:viewMode', viewMode)
  }, [viewMode])

  useEffect(() => {
    localStorage.setItem('browser:headerCollapsed', String(headerCollapsed))
  }, [headerCollapsed])

  return {
    viewMode,
    setViewMode,
    filters,
    setFilters,
    headerCollapsed,
    setHeaderCollapsed,
  }
}

export function useBrowserListDerived(
  profiles: BrowserProfile[],
  cores: BrowserCore[],
  filters: InstanceFilters,
  startingIds: Set<string>,
  stoppingIds: Set<string>,
  proxies: BrowserProxy[] = [],
  groups: BrowserGroupWithCount[] = [],
) {
  const runningCount = useMemo(() => profiles.filter(profile => profile.running).length, [profiles])
  const allTags = useMemo(() => {
    const set = new Set<string>()
    profiles.forEach(profile => profile.tags?.forEach(tag => set.add(tag)))
    return Array.from(set).sort()
  }, [profiles])

  const defaultCore = useMemo(() => {
    return cores.find(core => core.isDefault) || cores[0] || null
  }, [cores])

  const resolveProfileCore = (profile: BrowserProfile) => {
    const coreId = (profile.coreId || '').trim()
    if (coreId && !/^default$/i.test(coreId)) {
      return cores.find(core => core.coreId === coreId) || null
    }
    return defaultCore
  }

  const getProfileCoreLabel = (profile: BrowserProfile) => {
    const resolvedCore = resolveProfileCore(profile)
    if (resolvedCore) {
      return resolvedCore.coreName
    }

    const coreId = (profile.coreId || '').trim()
    if (!coreId || /^default$/i.test(coreId)) {
      return '使用默认内核'
    }
    return coreId
  }

  const isProfileStarting = (profileId: string) => startingIds.has(profileId)
  const isProfileStopping = (profileId: string) => stoppingIds.has(profileId)
  const isProfileBusy = (profileId: string) => isProfileStarting(profileId) || isProfileStopping(profileId)

  const getProfileStatus = (profile: BrowserProfile) => (
    resolveProfileStatus(profile.running, profile.debugReady, isProfileStarting(profile.profileId), isProfileStopping(profile.profileId), profile.lastError)
  )

  const filteredProfiles = useMemo(() => {
    const active = resolveActiveFilters(filters, proxies, groups, cores, allTags)
    const unifiedKeyword = active.keyword || active.kwSearch
    return profiles.filter(profile => {
      if (active.groupId === '__ungrouped__' && profile.groupId) return false
      if (active.groupId && active.groupId !== '__ungrouped__' && profile.groupId !== active.groupId) return false
      if (unifiedKeyword && !matchesProfileKeyword(profile, unifiedKeyword)) return false
      if (active.status === 'running' && !profile.running) return false
      if (active.status === 'stopped' && profile.running) return false
      if (active.proxyId === '__none__' && (profile.proxyId || profile.proxyConfig)) return false
      if (active.proxyId && active.proxyId !== '__none__' && profile.proxyId !== active.proxyId) return false
      if (active.coreId) {
        const effectiveCore = resolveProfileCore(profile)
        if (!effectiveCore || effectiveCore.coreId !== active.coreId) return false
      }
      if (active.tags.size > 0 && !profile.tags?.some(tag => active.tags.has(tag))) return false
      return true
    }).sort((a, b) => naturalCompare(a.profileName, b.profileName))
  }, [profiles, filters, defaultCore, cores, proxies, groups, allTags])

  return {
    runningCount,
    allTags,
    filteredProfiles,
    resolveProfileCore,
    getProfileCoreLabel,
    isProfileStarting,
    isProfileStopping,
    isProfileBusy,
    getProfileStatus,
  }
}

function normalizeSearchText(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeCompactSearchText(value: string): string {
  return normalizeSearchText(value).replace(/[\s_-]+/g, '')
}

function matchesProfileKeyword(profile: BrowserProfile, keyword: string): boolean {
  const query = normalizeSearchText(keyword)
  if (!query) return true

  const compactQuery = normalizeCompactSearchText(query)
  const values = [
    profile.profileName,
    profile.launchCode,
    profile.profileId,
    profile.userDataDir,
    profile.proxyId,
    profile.proxyBindName,
    profile.proxyBindSourceUrl,
    profile.groupId,
    ...(profile.tags || []),
    ...(profile.keywords || []),
  ]

  return values.some(value => {
    const text = normalizeSearchText(String(value || ''))
    if (!text) return false
    return text.includes(query) || normalizeCompactSearchText(text).includes(compactQuery)
  })
}

function naturalCompare(a: string, b: string): number {
  const re = /(\d+)|(\D+)/g
  const partsA = a.match(re) || []
  const partsB = b.match(re) || []
  for (let index = 0; index < Math.max(partsA.length, partsB.length); index++) {
    if (index >= partsA.length) return -1
    if (index >= partsB.length) return 1
    const partA = partsA[index]
    const partB = partsB[index]
    const numberA = Number(partA)
    const numberB = Number(partB)
    if (!Number.isNaN(numberA) && !Number.isNaN(numberB)) {
      if (numberA !== numberB) return numberA - numberB
    } else {
      const compared = partA.localeCompare(partB, 'zh-CN')
      if (compared !== 0) return compared
    }
  }
  return 0
}
