import { useEffect, useMemo, useState } from 'react'
import { Globe, Shuffle, Users } from 'lucide-react'

import { Button, FormItem, Input, Modal, Select, Switch, Textarea } from '../../../shared/components'
import { GroupSelector } from './GroupSelector'
import { TagInput } from './TagInput'
import type {
  BrowserBatchProxyMode,
  BrowserCore,
  BrowserGroupWithCount,
  BrowserProfileBatchCreateOptions,
  BrowserProxy,
  BrowserProxyAssignMode,
} from '../types'
import { FINGERPRINT_PERSONAS } from '../utils/fingerprintCapabilities'
import { buildFingerprintConfigFromPersona, serialize } from '../utils/fingerprintSerializer'

const MAX_BATCH_COUNT = 200

interface BatchCreateProfilesModalProps {
  open: boolean
  groups: BrowserGroupWithCount[]
  cores: BrowserCore[]
  proxies: BrowserProxy[]
  allTags: string[]
  onClose: () => void
  onSubmit: (
    options: BrowserProfileBatchCreateOptions,
    autoStart: boolean,
  ) => Promise<{ createdIds: string[]; total: number } | null>
}

interface SegmentedOption<T extends string> {
  value: T
  label: string
  hint?: string
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  disabled = false,
}: {
  value: T
  options: SegmentedOption<T>[]
  onChange: (next: T) => void
  disabled?: boolean
}) {
  return (
    <div
      className={`inline-flex h-8 items-center rounded-[6px] border border-[var(--color-border-default)] bg-[var(--color-bg-secondary)] p-0.5 ${disabled ? 'opacity-60' : ''}`}
      role="group"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          title={option.hint}
          disabled={disabled}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`h-full rounded-[4px] px-3 text-xs transition-colors ${
            value === option.value
              ? 'bg-[var(--color-bg-surface)] font-medium text-[var(--color-accent)] shadow-sm'
              : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'
          } ${disabled ? 'cursor-not-allowed' : ''}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** 从代理配置串里取协议标签（socks5:// → SOCKS5） */
function proxyProtocolLabel(config: string): string {
  const scheme = (String(config || '').split('://')[0] || '').trim().toLowerCase()
  if (!scheme) return '代理'
  if (scheme === 'ss') return 'SS'
  if (scheme === 'ssr') return 'SSR'
  return scheme.toUpperCase()
}

/** 每个实例一套随机指纹：随机 persona + 独立随机种子 */
function buildRandomFingerprintArgs(count: number): string[][] {
  const list: string[][] = []
  for (let i = 0; i < count; i += 1) {
    const persona = FINGERPRINT_PERSONAS[Math.floor(Math.random() * FINGERPRINT_PERSONAS.length)]
    list.push(serialize(buildFingerprintConfigFromPersona(persona)))
  }
  return list
}

/** 与后端一致的代理分配：交替取余 / 连续分块 */
function assignProxyId(proxyIds: string[], index: number, count: number, mode: BrowserProxyAssignMode): string {
  if (proxyIds.length === 0) return ''
  if (mode === 'sequential' && count > 0) {
    return proxyIds[Math.min(proxyIds.length - 1, Math.floor((index * proxyIds.length) / count))]
  }
  return proxyIds[index % proxyIds.length]
}

/** 统计每个代理会被分配多少个实例（用于列表里的 ×N 提示） */
function proxyAssignedCounts(
  proxyIds: string[],
  count: number,
  mode: BrowserProxyAssignMode,
): Record<string, number> {
  const counts: Record<string, number> = {}
  if (proxyIds.length === 0 || count <= 0) return counts
  for (let i = 0; i < count; i += 1) {
    const proxyId = assignProxyId(proxyIds, i, count, mode)
    counts[proxyId] = (counts[proxyId] || 0) + 1
  }
  return counts
}

function batchNameWidth(start: number, count: number): number {
  const width = String(start + count - 1).length
  return width < 2 ? 2 : width
}

type BatchCreateMode = 'count' | 'paste'

const MAX_NAME_LENGTH = 64

/**
 * 解析粘贴的账号列表：一行一个账号。
 * 若某行含 Tab / 逗号 / 连续空格（形如「账号,密码」或从表格粘贴的「账号\t密码」），只取第一列作为实例名。
 */
function parseAccountLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.replace(/^\ufeff/, '').trim()
      if (!trimmed) return ''
      const firstCell = trimmed.split(/\t|,|\s{2,}/)[0] || ''
      return firstCell.trim().slice(0, MAX_NAME_LENGTH)
    })
    .filter(Boolean)
}

export function BatchCreateProfilesModal({
  open,
  groups,
  cores,
  proxies,
  allTags,
  onClose,
  onSubmit,
}: BatchCreateProfilesModalProps) {
  const [createMode, setCreateMode] = useState<BatchCreateMode>('count')
  const [countText, setCountText] = useState('10')
  const [namePrefix, setNamePrefix] = useState('账号')
  const [nameStartText, setNameStartText] = useState('1')
  const [accountText, setAccountText] = useState('')
  const [coreId, setCoreId] = useState('')
  const [groupId, setGroupId] = useState('')
  const [tags, setTags] = useState<string[]>([])

  const [proxyMode, setProxyMode] = useState<BrowserBatchProxyMode>('direct')
  const [selectedProxyIds, setSelectedProxyIds] = useState<string[]>([])
  const [proxyGroupName, setProxyGroupName] = useState('')
  const [assignMode, setAssignMode] = useState<BrowserProxyAssignMode>('round_robin')
  const [proxyKeyword, setProxyKeyword] = useState('')
  const [proxyProtocolFilter, setProxyProtocolFilter] = useState('all')

  const [randomFingerprint, setRandomFingerprint] = useState(true)
  // 默认关闭：不主动请求代理出口 IP。需要自动匹配时才由用户手动打开，
  // 避免覆盖已手动配置好的指纹语言 / 时区。
  const [matchProxyLocale, setMatchProxyLocale] = useState(false)
  const [autoStart, setAutoStart] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) setError('')
  }, [open])

  const pastedNames = useMemo(() => parseAccountLines(accountText), [accountText])
  const duplicateNameCount = useMemo(() => {
    const seen = new Set<string>()
    let duplicated = 0
    pastedNames.forEach((name) => {
      if (seen.has(name)) duplicated += 1
      seen.add(name)
    })
    return duplicated
  }, [pastedNames])

  const count = createMode === 'paste'
    ? Math.min(MAX_BATCH_COUNT, pastedNames.length)
    : Math.max(0, Math.min(MAX_BATCH_COUNT, Math.floor(Number(countText) || 0)))
  const nameStart = Math.max(1, Math.floor(Number(nameStartText) || 1))
  const width = batchNameWidth(nameStart, Math.max(1, count))
  const localeMatchAvailable = proxyMode === 'fixed' && matchProxyLocale

  const proxyGroups = useMemo(() => {
    const names = new Set<string>()
    proxies.forEach((proxy) => {
      const name = String(proxy.groupName || '').trim()
      if (name) names.add(name)
    })
    return Array.from(names).sort()
  }, [proxies])

  const filteredProxies = useMemo(() => {
    const keyword = proxyKeyword.trim().toLowerCase()
    return proxies.filter((proxy) => {
      const protocol = proxyProtocolLabel(proxy.proxyConfig).toLowerCase()
      if (proxyProtocolFilter === 'socks5' && protocol !== 'socks5') return false
      if (proxyProtocolFilter === 'http' && protocol !== 'http' && protocol !== 'https') return false
      if (!keyword) return true
      return (
        String(proxy.proxyName || '').toLowerCase().includes(keyword) ||
        String(proxy.groupName || '').toLowerCase().includes(keyword) ||
        String(proxy.proxyConfig || '').toLowerCase().includes(keyword)
      )
    })
  }, [proxies, proxyKeyword, proxyProtocolFilter])

  const orderedSelectedProxyIds = useMemo(
    () => selectedProxyIds.filter((id) => proxies.some((proxy) => proxy.proxyId === id)),
    [selectedProxyIds, proxies],
  )

  const assignedCounts = useMemo<Record<string, number>>(
    () => (proxyMode === 'fixed' ? proxyAssignedCounts(orderedSelectedProxyIds, count, assignMode) : {}),
    [proxyMode, orderedSelectedProxyIds, count, assignMode],
  )

  const previewRows = useMemo(() => {
    const rows: { seq: number; name: string; proxyLabel: string }[] = []
    const limit = Math.min(count, 50)
    for (let i = 0; i < limit; i += 1) {
      let proxyLabel = '直连'
      if (proxyMode === 'fixed') {
        const proxyId = assignProxyId(orderedSelectedProxyIds, i, count, assignMode)
        const proxy = proxies.find((item) => item.proxyId === proxyId)
        proxyLabel = proxy ? proxy.proxyName : '未分配'
      } else if (proxyMode === 'dynamic') {
        proxyLabel = proxyGroupName ? `动态：${proxyGroupName}` : '未选择分组'
      }
      rows.push({
        seq: i + 1,
        name: pastedNames[i] || `${namePrefix || '实例'}${String(nameStart + i).padStart(width, '0')}`,
        proxyLabel,
      })
    }
    return rows
  }, [count, nameStart, namePrefix, width, proxyMode, assignMode, orderedSelectedProxyIds, proxies, proxyGroupName, pastedNames])

  const toggleProxy = (proxyId: string) => {
    setSelectedProxyIds((prev) => (prev.includes(proxyId) ? prev.filter((id) => id !== proxyId) : [...prev, proxyId]))
  }

  const selectAllFiltered = () => {
    setSelectedProxyIds((prev) => {
      const next = new Set(prev)
      filteredProxies.forEach((proxy) => next.add(proxy.proxyId))
      return Array.from(next)
    })
  }

  const clearProxySelection = () => setSelectedProxyIds([])

  const validate = (): string => {
    const rawCount = createMode === 'paste'
      ? parseAccountLines(accountText).length
      : Math.floor(Number(countText) || 0)
    if (rawCount <= 0) {
      return createMode === 'paste' ? '请先粘贴账号列表，一行一个' : '创建数量必须大于 0'
    }
    if (rawCount > MAX_BATCH_COUNT) return `单次最多创建 ${MAX_BATCH_COUNT} 个实例`
    if (proxyMode === 'fixed' && orderedSelectedProxyIds.length === 0) return '固定代理模式至少需要勾选 1 个代理'
    if (proxyMode === 'dynamic' && !proxyGroupName.trim()) return '动态代理模式需要选择代理分组'
    if (createMode === 'count' && !namePrefix.trim()) return '请填写名称前缀'
    return ''
  }

  const handleSubmit = async () => {
    const message = validate()
    if (message) {
      setError(message)
      return
    }
    setError('')
    setSubmitting(true)
    try {
      await onSubmit(
        {
          count,
          namePrefix: namePrefix.trim(),
          nameStart,
          names: createMode === 'paste' ? pastedNames : undefined,
          coreId,
          groupId,
          tags,
          keywords: [],
          proxyMode,
          proxyIds: proxyMode === 'fixed' ? orderedSelectedProxyIds : [],
          proxyGroupName: proxyMode === 'dynamic' ? proxyGroupName.trim() : '',
          proxyAssignMode: assignMode,
          matchProxyLocale: matchProxyLocale && proxyMode === 'fixed',
          fingerprints: randomFingerprint ? buildRandomFingerprintArgs(count) : undefined,
          randomizeSeed: randomFingerprint,
        },
        autoStart,
      )
      onClose()
    } catch (err: any) {
      setError(err?.message || '批量创建失败')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      title="批量创建实例"
      width="860px"
      footer={
        <>
          {error && <span className="mr-auto text-sm text-[var(--color-error)]">{error}</span>}
          <Button variant="secondary" onClick={onClose} disabled={submitting}>取消</Button>
          <Button onClick={() => void handleSubmit()} loading={submitting}>
            创建 {count > 0 ? count : ''} 个实例
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-[var(--color-text-primary)]">创建方式</span>
            <Segmented<BatchCreateMode>
              value={createMode}
              onChange={setCreateMode}
              options={[
                { value: 'count', label: '按数量', hint: '实例名 = 前缀 + 补零序号' },
                { value: 'paste', label: '粘贴账号', hint: '一行一个账号，直接用该行作为实例名' },
              ]}
            />
          </div>
          {createMode === 'paste' && (
            <div className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
              <span>已识别 {pastedNames.length} 行</span>
              {pastedNames.length > MAX_BATCH_COUNT && (
                <span className="text-[var(--color-error)]">超出单次上限 {MAX_BATCH_COUNT}</span>
              )}
              {duplicateNameCount > 0 && (
                <span className="text-[var(--color-warning)]">其中 {duplicateNameCount} 个重名</span>
              )}
            </div>
          )}
        </div>

        {createMode === 'count' ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <FormItem label="创建数量" required>
              <Input
                type="number"
                min={1}
                max={MAX_BATCH_COUNT}
                value={countText}
                onChange={(event) => setCountText(event.target.value)}
                placeholder="10"
              />
            </FormItem>
            <FormItem label="名称前缀" required>
              <Input value={namePrefix} onChange={(event) => setNamePrefix(event.target.value)} placeholder="账号" />
            </FormItem>
            <FormItem label="起始序号">
              <Input
                type="number"
                min={1}
                value={nameStartText}
                onChange={(event) => setNameStartText(event.target.value)}
                placeholder="1"
              />
            </FormItem>
          </div>
        ) : (
          <FormItem
            label="账号列表"
            hint="一行一个账号。若粘贴「账号,密码」或表格的多列文本，只取第一列作为实例名；空行自动忽略。"
          >
            <Textarea
              value={accountText}
              onChange={(event) => setAccountText(event.target.value)}
              rows={5}
              placeholder={'账号A\n账号B\n账号C'}
            />
          </FormItem>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <FormItem label="内核" hint="留空使用默认内核">
            <Select
              value={coreId}
              onChange={(event) => setCoreId(event.target.value)}
              options={[{ value: '', label: '默认内核' }, ...cores.map((core) => ({ value: core.coreId, label: core.coreName }))]}
            />
          </FormItem>
          <FormItem label="分组">
            <GroupSelector groups={groups} value={groupId} onChange={setGroupId} placeholder="不分组" />
          </FormItem>
          <FormItem label="标签">
            <TagInput value={tags} onChange={setTags} suggestions={allTags} />
          </FormItem>
        </div>

        <div className="rounded-lg border border-[var(--color-border-default)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border-muted)] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-[var(--color-text-primary)]">代理分配</span>
              <Segmented<BrowserBatchProxyMode>
                value={proxyMode}
                onChange={setProxyMode}
                options={[
                  { value: 'fixed', label: '代理池' },
                  { value: 'dynamic', label: '动态分组' },
                  { value: 'direct', label: '直连' },
                ]}
              />
            </div>
            {proxyMode === 'fixed' && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-[var(--color-text-muted)]">分配方式</span>
                <Segmented<BrowserProxyAssignMode>
                  value={assignMode}
                  onChange={setAssignMode}
                  options={[
                    { value: 'round_robin', label: '交替', hint: '0,1,2,0,1,2… 轮流使用代理' },
                    { value: 'sequential', label: '连续', hint: '每个代理连续分配给一段实例' },
                  ]}
                />
              </div>
            )}
          </div>

          {proxyMode === 'direct' && (
            <p className="px-3 py-3 text-sm text-[var(--color-text-muted)]">
              所有实例走本机网络直连，不绑定代理。批量创建后可在实例列表里逐个切换代理。
            </p>
          )}

          {proxyMode === 'dynamic' && (
            <div className="space-y-2 px-3 py-3">
              <Select
                value={proxyGroupName}
                onChange={(event) => setProxyGroupName(event.target.value)}
                options={[
                  { value: '', label: '选择代理分组' },
                  ...proxyGroups.map((name) => ({ value: name, label: name })),
                ]}
              />
              <p className="text-xs text-[var(--color-text-muted)]">
                动态分组模式下，实例启动时从分组内挑选可用节点；启动前需要该分组节点有测速结果。
              </p>
            </div>
          )}

          {proxyMode === 'fixed' && (
            <div className="space-y-2 px-3 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={proxyKeyword}
                  onChange={(event) => setProxyKeyword(event.target.value)}
                  placeholder="搜索代理名称 / 分组 / 地址"
                  className="w-56"
                />
                <Select
                  value={proxyProtocolFilter}
                  onChange={(event) => setProxyProtocolFilter(event.target.value)}
                  options={[
                    { value: 'all', label: '全部协议' },
                    { value: 'socks5', label: 'SOCKS5' },
                    { value: 'http', label: 'HTTP / HTTPS' },
                  ]}
                  className="w-32"
                />
                <Button size="sm" variant="ghost" onClick={selectAllFiltered}>全选当前</Button>
                <Button size="sm" variant="ghost" onClick={clearProxySelection}>清空</Button>
                <span className="ml-auto text-xs text-[var(--color-text-muted)]">
                  已选 {orderedSelectedProxyIds.length} 个 / 当前列表 {filteredProxies.length} 个
                </span>
              </div>
              <div className="max-h-52 overflow-y-auto rounded-md border border-[var(--color-border-muted)] bg-[var(--color-bg-secondary)]">
                {filteredProxies.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-[var(--color-text-muted)]">没有匹配的代理</p>
                ) : (
                  filteredProxies.map((proxy) => {
                    const checked = orderedSelectedProxyIds.includes(proxy.proxyId)
                    const assignedCount = assignedCounts[proxy.proxyId] || 0
                    return (
                      <label
                        key={proxy.proxyId}
                        className="flex cursor-pointer items-center gap-2 border-b border-[var(--color-border-muted)] px-3 py-1.5 last:border-b-0 hover:bg-[var(--color-bg-muted)]"
                      >
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded accent-[var(--color-accent)]"
                          checked={checked}
                          onChange={() => toggleProxy(proxy.proxyId)}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-[var(--color-text-primary)]">
                          {proxy.proxyName || proxy.proxyId}
                        </span>
                        {proxy.groupName && (
                          <span className="shrink-0 text-xs text-[var(--color-text-muted)]">{proxy.groupName}</span>
                        )}
                        <span className="shrink-0 rounded bg-[var(--color-bg-muted)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--color-text-muted)]">
                          {proxyProtocolLabel(proxy.proxyConfig)}
                        </span>
                        {checked && assignedCount > 0 && (
                          <span className="shrink-0 text-xs text-[var(--color-accent)]">×{assignedCount}</span>
                        )}
                      </label>
                    )
                  })
                )}
              </div>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-primary)]">
                <Shuffle className="h-4 w-4" />随机指纹
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                每个实例随机一套 persona + 独立种子，互不重复
              </p>
            </div>
            <Switch checked={randomFingerprint} onChange={setRandomFingerprint} />
          </div>
          <div className={`flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2 ${proxyMode === 'fixed' ? '' : 'opacity-60'}`}>
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-primary)]">
                <Globe className="h-4 w-4" />语言时区跟随代理
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                {proxyMode !== 'fixed'
                  ? '仅代理池模式可用'
                  : matchProxyLocale
                    ? '会请求各代理出口 IP，并改写 --lang / --timezone'
                    : '不请求网络，保留指纹里已配置的语言 / 时区'}
              </p>
            </div>
            <Switch
              checked={proxyMode === 'fixed' && matchProxyLocale}
              onChange={setMatchProxyLocale}
              disabled={proxyMode !== 'fixed'}
            />
          </div>
          <div className="flex items-center justify-between rounded-lg border border-[var(--color-border-default)] px-3 py-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm text-[var(--color-text-primary)]">
                <Users className="h-4 w-4" />创建后立即启动
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">按顺序拉起浏览器，同时开太多会吃内存</p>
            </div>
            <Switch checked={autoStart} onChange={setAutoStart} />
          </div>
        </div>

        <div className="rounded-lg border border-[var(--color-border-default)]">
          <div className="flex items-center justify-between border-b border-[var(--color-border-muted)] px-3 py-2">
            <span className="text-sm font-medium text-[var(--color-text-primary)]">创建预览</span>
            <span className="text-xs text-[var(--color-text-muted)]">
              {count > previewRows.length ? `前 ${previewRows.length} 条 / 共 ${count} 个` : `共 ${count} 个`}
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-[var(--color-bg-secondary)] text-xs text-[var(--color-text-muted)]">
                <tr>
                  <th className="w-14 px-3 py-1.5 text-left font-normal">#</th>
                  <th className="px-3 py-1.5 text-left font-normal">实例名称</th>
                  <th className="px-3 py-1.5 text-left font-normal">出口代理</th>
                  <th className="w-28 px-3 py-1.5 text-left font-normal">语言 / 时区</th>
                </tr>
              </thead>
              <tbody>
                {previewRows.map((row) => (
                  <tr key={`${row.seq}-${row.name}`} className="border-t border-[var(--color-border-muted)]">
                    <td className="px-3 py-1.5 text-[var(--color-text-muted)]">{row.seq}</td>
                    <td className="px-3 py-1.5 text-[var(--color-text-primary)]">{row.name}</td>
                    <td className="px-3 py-1.5 text-[var(--color-text-secondary)]">{row.proxyLabel}</td>
                    <td className="px-3 py-1.5 text-xs text-[var(--color-text-muted)]">
                      {localeMatchAvailable
                        ? (orderedSelectedProxyIds.length > 0 ? '跟随代理' : '待选代理')
                        : '指纹自带'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Modal>
  )
}
