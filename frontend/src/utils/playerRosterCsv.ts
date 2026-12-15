import type { LoginAccount, User } from '../types/user'
import { parseCsv } from './csv.ts'

const columns = ['姓名', '登录账户', '登录账户 ID', '独立登录码', 'Vocal', 'Dance', 'Charm']

interface RosterEntry {
  record: number
  player: Pick<User, 'name' | 'loginCode' | 'attributes'> & Partial<Pick<User, 'role' | 'status'>>
  account?: LoginAccount
}

export function writePlayerRosterCsv(players: User[] = [], accounts: LoginAccount[] = []): string {
  const owners = new Map(accounts.flatMap(account => account.playerIds.map(id => [id, account] as const)))
  const rows = players.map(player => {
    const owner = owners.get(player.id)
    const account = owner?.standalone ? undefined : owner
    return [
      player.name, account?.name, account?.id, owner?.standalone ? owner.loginCode : '',
      player.attributes?.vocal ?? 30, player.attributes?.dance ?? 30, player.attributes?.charm ?? 30
    ].map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')
  })
  return '\uFEFF' + [columns.join(','), ...rows].join('\r\n') + '\r\n'
}

export function readPlayerRosterCsv(source: string, accounts: LoginAccount[]) {
  const [header, ...rows] = parseCsv(source)
  if (!header || !rows.length) throw new Error('CSV 没有选手数据')

  const headers = header.map(value => value.toLowerCase().replace(/\s+/g, ''))
  const column = (...names: string[]) => headers.findIndex(value => names.includes(value))
  const nameColumn = column('姓名', 'name')
  const codeColumn = column('独立登录码', '登录码', 'logincode')
  const accountColumn = column('登录账户', '登录账户名称', 'accountname')
  const accountIdColumn = column('登录账户id', 'accountid', 'loginaccountid')
  const roleColumn = column('role')
  const statusColumn = column('status')
  const vocalColumn = column('vocal')
  const danceColumn = column('dance')
  const charmColumn = column('charm')
  if (nameColumn === -1) throw new Error('CSV 缺少「姓名」列')

  const entries: RosterEntry[] = []
  const errors: string[] = []
  const usedCodes = new Set<string>()
  for (const [index, row] of rows.entries()) {
    const record = index + 1
    const value = (position: number) => row[position]?.trim() ?? ''
    const attribute = (position: number) => {
      const text = value(position)
      return text ? Number(text) : 30
    }
    const name = value(nameColumn)
    const loginCode = value(codeColumn)
    const accountId = value(accountIdColumn)
    const accountName = value(accountColumn)
    const role = value(roleColumn)
    const status = value(statusColumn)
    const matches = accountId || accountName
      ? accounts.filter(account => accountId ? account.id === accountId : account.name === accountName)
      : []
    const [account] = matches
    const attributes = {
      vocal: attribute(vocalColumn),
      dance: attribute(danceColumn),
      charm: attribute(charmColumn)
    }

    let error = ''
    if (!name) error = '缺少姓名'
    else if ((accountId || accountName) && !account) error = '登录账户不存在'
    else if (account && matches.length > 1) error = '登录账户重名，请填写登录账户 ID'
    else if (account && loginCode) error = '登录账户与独立登录码只能填写一项'
    else if (usedCodes.has(loginCode)) error = '独立登录码在文件中重复'
    else if (!Object.values(attributes).every(Number.isFinite)) error = 'Vocal、Dance、Charm 必须填写有效数字'
    else if (role && role !== 'player' && role !== 'captain') error = '选手角色无效'
    else if (status && status !== 'active' && status !== 'danger' && status !== 'eliminated') error = '选手状态无效'

    if (error) {
      errors.push(`第 ${record} 条选手记录：${error}`)
      continue
    }
    if (loginCode) usedCodes.add(loginCode)
    entries.push({
      record, account,
      player: {
        name, loginCode, attributes,
        role: role === 'captain' ? 'captain' : 'player',
        status: status === 'danger' || status === 'eliminated' ? status : 'active'
      }
    })
  }
  return { entries, errors }
}
