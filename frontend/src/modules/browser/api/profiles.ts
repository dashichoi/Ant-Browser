import { applyBrowserProfileCopyOptionsToArgs, createBrowserProfileCopyOptions } from '../copyOptions'
import { buildBrowserProfileCopyName } from '../copyName'
import type {
  BrowserProfile,
  BrowserFingerprintCapabilityReport,
  BrowserFingerprintCheckResult,
  BrowserProfileBatchCreateItem,
  BrowserProfileBatchCreateOptions,
  BrowserProfileBatchCreateResult,
  BrowserProfileBatchDeleteItem,
  BrowserProfileBatchDeleteResult,
  BrowserProfileCopyOptions,
  BrowserProfileInput,
  BrowserProfilePackageExportResult,
  BrowserProfilePackageImportPreview,
  BrowserProfilePackageImportAction,
  BrowserProfilePackageImportResult,
} from '../types'
import { getBindings, getMockProfiles, nowISOString, setMockProfiles } from './runtime'

export async function fetchBrowserProfiles(): Promise<BrowserProfile[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileList) {
    return (await bindings.BrowserProfileList()) || []
  }
  return getMockProfiles().filter((profile) => !profile.deletedAt)
}

export async function fetchBrowserProfileFingerprintMatrix(
  profileId: string,
  coreId: string,
  fingerprintArgs: string[],
): Promise<BrowserFingerprintCapabilityReport> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileFingerprintMatrix) {
    return await bindings.BrowserProfileFingerprintMatrix(profileId, coreId, fingerprintArgs || [])
  }
  return {
    profileId,
    coreId,
    coreName: '',
    chromeVersion: '',
    chromeMajor: 0,
    versionStatus: 'unknown',
    rawArgs: fingerprintArgs || [],
    launchArgs: fingerprintArgs || [],
    rows: (fingerprintArgs || []).map(arg => ({
      capability: arg.split('=')[0] || arg,
      status: 'kept_unknown',
      inputArg: arg,
      runtimeArg: arg,
      action: '保留',
      note: '当前环境未连接后端，无法读取内核版本矩阵',
    })),
    warnings: ['当前环境未连接后端，矩阵仅展示原始参数'],
  }
}

export async function checkBrowserProfileFingerprint(profileId: string): Promise<BrowserFingerprintCheckResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileFingerprintCheck) {
    return await bindings.BrowserProfileFingerprintCheck(profileId)
  }
  const profile = getMockProfiles().find(item => item.profileId === profileId)
  if (!profile?.running || !profile?.debugReady) {
    throw new Error('实例未处于可自测状态，请先启动实例并等待调试端口就绪')
  }
  return {
    profileId,
    expected: {
      language: '',
      acceptLanguage: '',
      timezone: '',
      hardwareConcurrency: '',
      deviceMemory: '',
      colorDepth: '',
      touchPoints: '',
      windowSize: '',
      brand: '',
      brandVersion: '',
      platform: '',
      platformVersion: '',
      seed: '',
      disableSpoofing: '',
      webrtcPolicy: '',
      doNotTrack: '',
      mediaDevices: '',
      canvasNoise: '',
      audioNoise: '',
      clientRectsNoise: '',
      fontList: '',
      webglVendor: '',
      webglRenderer: '',
    },
    runtime: {
      language: navigator.language || '',
      languages: Array.from(navigator.languages || []),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      hardwareConcurrency: navigator.hardwareConcurrency || 0,
      deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory || 0,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      doNotTrack: navigator.doNotTrack || '',
      mediaDeviceCount: 0,
      platform: navigator.platform || '',
      userAgent: navigator.userAgent || '',
      userAgentData: '',
      webdriver: navigator.webdriver === true,
      screenWidth: window.screen.width || 0,
      screenHeight: window.screen.height || 0,
      colorDepth: window.screen.colorDepth || 0,
      innerWidth: window.innerWidth || 0,
      innerHeight: window.innerHeight || 0,
      outerWidth: window.outerWidth || 0,
      outerHeight: window.outerHeight || 0,
      devicePixelRatio: window.devicePixelRatio || 0,
      webglVendor: '',
      webglRenderer: '',
      canvasHash: '',
      audioHash: '',
      clientRectsHash: '',
      plugins: Array.from(navigator.plugins || []).map(plugin => plugin.name || ''),
    },
  }
}

export async function fetchBrowserProfileTrash(): Promise<BrowserProfile[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileTrashList) {
    return (await bindings.BrowserProfileTrashList()) || []
  }
  return getMockProfiles().filter((profile) => !!profile.deletedAt)
}

export async function fetchBrowserProfilesByTag(tag: string): Promise<BrowserProfile[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileListByTag) {
    return (await bindings.BrowserProfileListByTag(tag)) || []
  }
  return getMockProfiles().filter((profile) => profile.tags?.includes(tag))
}

export async function fetchAllTags(): Promise<string[]> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserGetAllTags) {
    return (await bindings.BrowserGetAllTags()) || []
  }

  const tags = new Set<string>()
  getMockProfiles().forEach((profile) => profile.tags?.forEach((tag) => tags.add(tag)))
  return Array.from(tags).sort()
}

export async function exportBrowserProfilePackage(profileIds: string[], portableSessionPassword = ''): Promise<BrowserProfilePackageExportResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackageExportWithOptions) {
    return await bindings.BrowserProfilePackageExportWithOptions(profileIds, { portableSessionPassword })
  }
  if (bindings?.BrowserProfilePackageExport) {
    if (portableSessionPassword) {
      throw new Error('当前版本不支持跨电脑登录态迁移，请更新应用后重试')
    }
    return await bindings.BrowserProfilePackageExport(profileIds)
  }
  return {
    cancelled: true,
    zipPath: '',
    profileCount: 0,
    fileCount: 0,
    message: '当前环境不支持导出实例',
  }
}

export async function importBrowserProfilePackage(): Promise<BrowserProfilePackageImportResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackageImport) {
    return await bindings.BrowserProfilePackageImport()
  }
  return {
    cancelled: true,
    importedCount: 0,
    profileMappings: {},
    message: '当前环境不支持导入实例',
  }
}

export async function prepareBrowserProfilePackageImport(): Promise<BrowserProfilePackageImportPreview> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackagePrepareImport) {
    return await bindings.BrowserProfilePackagePrepareImport()
  }
  return {
    cancelled: true,
    zipPath: '',
    profileCount: 0,
    conflictCount: 0,
    canOverwrite: false,
    profiles: [],
    conflicts: [],
    message: '当前环境不支持导入实例冲突检查',
  }
}

export async function importBrowserProfilePackageWithOptions(
  zipPath: string,
  conflictMode: 'new' | 'overwrite' | 'rename',
  confirmConflict = false,
  actions: BrowserProfilePackageImportAction[] = [],
  portableSessionPassword = '',
): Promise<BrowserProfilePackageImportResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePackageImportWithOptions) {
    return await bindings.BrowserProfilePackageImportWithOptions(zipPath, { conflictMode, confirmConflict, actions, portableSessionPassword })
  }
  return {
    cancelled: true,
    importedCount: 0,
    profileMappings: {},
    message: '当前环境不支持按冲突方式导入实例',
  }
}

export async function createBrowserProfile(input: BrowserProfileInput): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileCreate) {
    return (await bindings.BrowserProfileCreate(input)) || null
  }

  const profile: BrowserProfile = {
    profileId: `mock-${Date.now()}`,
    ...input,
    keywords: input.keywords || [],
    running: false,
    debugPort: 0,
    debugReady: false,
    pid: 0,
    runtimeWarning: '',
    lastError: '',
    createdAt: nowISOString(),
    updatedAt: nowISOString(),
  }
  setMockProfiles([profile, ...getMockProfiles()])
  return profile
}

function batchProfileNameWidth(start: number, count: number): number {
  const width = String(start + count - 1).length
  return width < 2 ? 2 : width
}

function assignMockBatchProxyId(proxyIds: string[], index: number, count: number, assignMode: string): string {
  if (proxyIds.length === 0) return ''
  if (assignMode === 'sequential' && count > 0) {
    const slot = Math.min(proxyIds.length - 1, Math.floor((index * proxyIds.length) / count))
    return proxyIds[slot]
  }
  return proxyIds[index % proxyIds.length]
}

/**
 * 批量创建实例：按账号数 + 代理池自动分配代理，每个实例一套独立指纹参数。
 * 后端不可用时（浏览器预览环境）退化成逐条创建。
 */
export async function batchCreateBrowserProfiles(
  options: BrowserProfileBatchCreateOptions,
): Promise<BrowserProfileBatchCreateResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchCreate) {
    return (await bindings.BrowserProfileBatchCreate(options)) || { total: 0, created: [], message: '' }
  }

  const pastedNames = (options.names || []).map((name) => String(name || '').trim()).filter(Boolean)
  const count = Math.max(1, pastedNames.length > 0 ? pastedNames.length : Math.floor(options.count || 0))
  const start = options.nameStart > 0 ? Math.floor(options.nameStart) : 1
  const width = batchProfileNameWidth(start, count)
  const proxyIds = (options.proxyIds || []).filter(Boolean)
  const proxyMode = options.proxyMode || (proxyIds.length > 0 ? 'fixed' : 'direct')
  const assignMode = String(options.proxyAssignMode || 'round_robin')
  const created: BrowserProfileBatchCreateItem[] = []

  for (let i = 0; i < count; i += 1) {
    const proxyId = proxyMode === 'fixed' ? assignMockBatchProxyId(proxyIds, i, count, assignMode) : ''
    const fingerprintArgs = options.fingerprints?.[i] ?? options.fingerprintArgs ?? []
    const profileName = pastedNames[i]
      || `${options.namePrefix || '实例'}${String(start + i).padStart(width, '0')}`
    const profile = await createBrowserProfile({
      profileName,
      userDataDir: '',
      coreId: options.coreId || '',
      restoreLastSession: options.restoreLastSession,
      fingerprintArgs,
      proxyMode: proxyMode === 'dynamic' ? 'dynamic' : 'fixed',
      proxyId,
      proxyConfig: '',
      proxyGroupName: proxyMode === 'dynamic' ? options.proxyGroupName || '' : undefined,
      memoryLimitMb: options.memoryLimitMb || 0,
      launchArgs: options.launchArgs || [],
      tags: options.tags || [],
      keywords: options.keywords || [],
      groupId: options.groupId || '',
    })
    if (!profile) continue
    created.push({
      index: i + 1,
      profileId: profile.profileId,
      profileName: profile.profileName,
      proxyId: profile.proxyId || '',
      proxyMode: profile.proxyMode || '',
      proxyGroupName: profile.proxyGroupName || '',
    })
  }
  return { total: created.length, created, message: `已创建 ${created.length} 个实例` }
}

export async function updateBrowserProfile(profileId: string, input: BrowserProfileInput): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileUpdate) {
    return (await bindings.BrowserProfileUpdate(profileId, input)) || null
  }

  const profiles = getMockProfiles()
  const index = profiles.findIndex((item) => item.profileId === profileId)
  if (index === -1) {
    return null
  }

  const nextProfiles = [...profiles]
  nextProfiles[index] = { ...nextProfiles[index], ...input, updatedAt: nowISOString() }
  setMockProfiles(nextProfiles)
  return nextProfiles[index]
}

export async function deleteBrowserProfile(profileId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileDelete) {
    await bindings.BrowserProfileDelete(profileId)
    return true
  }

  const deletedAt = nowISOString()
  setMockProfiles(getMockProfiles().map((item) => (
    item.profileId === profileId ? { ...item, deletedAt, updatedAt: deletedAt, running: false } : item
  )))
  return true
}

/**
 * 批量删除实例（移入回收站）。
 * stopRunning=true 时后端会先停止运行中的实例再删除，避免"库里没了、进程还在"。
 */
export async function batchDeleteBrowserProfiles(
  profileIds: string[],
  stopRunning = false,
): Promise<BrowserProfileBatchDeleteResult> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchDelete) {
    return (await bindings.BrowserProfileBatchDelete(profileIds, stopRunning)) || {
      total: 0,
      deleted: 0,
      skipped: 0,
      failed: 0,
      items: [],
    }
  }

  const items: BrowserProfileBatchDeleteItem[] = []
  for (const profileId of Array.from(new Set(profileIds.filter(Boolean)))) {
    const profile = getMockProfiles().find((item) => item.profileId === profileId)
    if (!profile) {
      items.push({ profileId, profileName: '', ok: false, skipped: true, reason: '实例不存在' })
      continue
    }
    if (profile.running && !stopRunning) {
      items.push({ profileId, profileName: profile.profileName, ok: false, skipped: true, reason: '实例运行中，已跳过' })
      continue
    }
    await deleteBrowserProfile(profileId)
    items.push({ profileId, profileName: profile.profileName, ok: true, skipped: false, reason: '' })
  }
  return {
    total: items.length,
    deleted: items.filter((item) => item.ok).length,
    skipped: items.filter((item) => item.skipped).length,
    failed: items.filter((item) => !item.ok && !item.skipped).length,
    items,
  }
}

export async function restoreBrowserProfile(profileId: string): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileRestore) {
    return (await bindings.BrowserProfileRestore(profileId)) || null
  }

  const updatedAt = nowISOString()
  let restored: BrowserProfile | null = null
  const nextProfiles = getMockProfiles().map((item) => {
    if (item.profileId !== profileId) return item
    restored = { ...item, deletedAt: '', updatedAt }
    return restored
  })
  setMockProfiles(nextProfiles)
  return restored
}

export async function permanentlyDeleteBrowserProfile(profileId: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfilePermanentlyDelete) {
    await bindings.BrowserProfilePermanentlyDelete(profileId)
    return true
  }

  setMockProfiles(getMockProfiles().filter((item) => item.profileId !== profileId))
  return true
}

export async function cleanupBrowserProfileTrash(): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileTrashCleanup) {
    await bindings.BrowserProfileTrashCleanup()
    return true
  }

  const expiredBefore = Date.now() - 3 * 24 * 60 * 60 * 1000
  setMockProfiles(getMockProfiles().filter((item) => {
    if (!item.deletedAt) return true
    const deletedAt = new Date(item.deletedAt).getTime()
    return Number.isNaN(deletedAt) || deletedAt > expiredBefore
  }))
  return true
}

export async function copyBrowserProfile(
  profileId: string,
  newName: string,
  options: BrowserProfileCopyOptions = createBrowserProfileCopyOptions(),
): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileCopyWithOptions) {
    return (await bindings.BrowserProfileCopyWithOptions(profileId, newName, options)) || null
  }
  if (bindings?.BrowserProfileCopyWithMode) {
    return (await bindings.BrowserProfileCopyWithMode(profileId, newName, options.mode)) || null
  }
  if (bindings?.BrowserProfileCopy) {
    return (await bindings.BrowserProfileCopy(profileId, newName)) || null
  }

  const source = getMockProfiles().find((profile) => profile.profileId === profileId)
  if (!source) {
    return null
  }

  const timestamp = Date.now()
  const launchCode = `MOCK_${timestamp.toString(36).toUpperCase().slice(-6).padStart(6, '0')}`
  const copy: BrowserProfile = {
    ...source,
    profileId: `mock-${timestamp}`,
    profileName: newName.trim() || buildBrowserProfileCopyName(source.profileName),
    userDataDir: `mock-${timestamp}`,
    fingerprintArgs: applyBrowserProfileCopyOptionsToArgs(
      source.fingerprintArgs || [],
      [],
      options,
    ),
    launchCode,
    running: false,
    debugReady: false,
    runtimeWarning: '',
    createdAt: nowISOString(),
    updatedAt: nowISOString(),
  }
  setMockProfiles([copy, ...getMockProfiles()])
  return copy
}

export async function setProfileKeywords(profileId: string, keywords: string[]): Promise<BrowserProfile | null> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileSetKeywords) {
    return (await bindings.BrowserProfileSetKeywords(profileId, keywords)) || null
  }

  const nextProfiles = getMockProfiles().map((profile) =>
    profile.profileId === profileId ? { ...profile, keywords, updatedAt: nowISOString() } : profile,
  )
  setMockProfiles(nextProfiles)
  return nextProfiles.find((profile) => profile.profileId === profileId) || null
}

export async function getBrowserProfileCode(profileId: string): Promise<string> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileGetCode) {
    return (await bindings.BrowserProfileGetCode(profileId)) || ''
  }
  return ''
}

export async function regenerateBrowserProfileCode(profileId: string): Promise<string> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileRegenerateCode) {
    return (await bindings.BrowserProfileRegenerateCode(profileId)) || ''
  }
  return ''
}

export async function setBrowserProfileCode(profileId: string, code: string): Promise<string> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileSetCode) {
    return (await bindings.BrowserProfileSetCode(profileId, code)) || ''
  }
  return code.trim().toUpperCase()
}

export async function batchSetProfileTags(profileIds: string[], tags: string[], replace: boolean): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchSetTags) {
    await bindings.BrowserProfileBatchSetTags(profileIds, tags, replace)
    return true
  }
  return true
}

export async function batchRemoveProfileTags(profileIds: string[], tags: string[]): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserProfileBatchRemoveTags) {
    await bindings.BrowserProfileBatchRemoveTags(profileIds, tags)
    return true
  }
  return true
}

export async function renameBrowserTag(oldName: string, newName: string): Promise<boolean> {
  const bindings: any = await getBindings()
  if (bindings?.BrowserRenameTag) {
    await bindings.BrowserRenameTag(oldName, newName)
    return true
  }
  return true
}
