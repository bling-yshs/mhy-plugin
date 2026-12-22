import type { LoginDevice } from '../types/api.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { MysUserDB, UserDB, writeTransaction } from '../db/index.js'
import { accountUsers, getAccounts, resolveAccount } from './accounts.js'
import { notifyAccountChange } from './account-events.js'
import { getServer } from './request.js'
import { PASSPORT_SALT, createDs, createSignDs } from './sign.js'
import fetch from './fetch.js'

type TokenData = { cookie_token?: string; authkey?: string }
type ExchangeData = {
  token?: { token?: string; token_type?: number | string }
  user_info?: { aid?: string | number }
}
type STokenLogin = { accountId: string; stoken: string; mid?: string | null; ltoken?: string }

const EXCHANGE_URL = 'https://passport-api.mihoyo.com/account/ma-cn-session/app/exchange'
const COOKIE_BY_STOKEN_URL = 'https://api-takumi.mihoyo.com/auth/api/getCookieAccountInfoBySToken'
const PASSPORT_APP_ID = 'bll8iq97cem8'
const PASSPORT_APP_VERSION = '2.119.2'
const PASSPORT_SDK_VERSION = '2.44.0'
const DEVICE_FP = '38d7ee0e96649'
/** exchange 的 dst_token_type：2 为 ltoken_v2，4 为 cookie_token_v2。 */
const TOKEN_TYPE = { ltoken: 2, cookieToken: 4 } as const
/** 通行证 SDK 序列化时转义的字符。U+2028/U+2029 和反斜杠用码点构造，源码中不出现转义序列。 */
const PASSPORT_ESCAPE = new RegExp(`[<>&='${String.fromCharCode(0x2028, 0x2029)}]`, 'gu')
const BACKSLASH = String.fromCharCode(92)
/** 正在进行的 CK 刷新，同一账号并发请求共用一次兑换。 */
const refreshing = new Map<string, Promise<void>>()
/** 自动刷新失败后的冷却截止时间，避免 stoken 失效时反复请求通行证接口。 */
const autoRefreshCooldown = new Map<string, number>()
const AUTO_REFRESH_COOLDOWN_MS = 10 * 60 * 1000

/** 凭据确定无法兑换新 CK：缺少 SToken 等必要凭据，或通行证接口返回业务错误码。
 * 网络、HTTP 状态和响应格式异常不属于此类。
 */
export class CredentialExpiredError extends Error {}

/** 请求凭据接口并校验 HTTP、业务状态及响应数据。
 * @param url 米游社接口地址
 * @param init 请求参数
 * @param label 面向用户的操作名称
 * @returns 接口返回的数据
 */
async function requestToken<T = TokenData>(
  url: string,
  init: RequestInit,
  label: string,
): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`${label}失败：HTTP ${response.status}`)
  const payload = (await response.json()) as {
    retcode: number
    data?: T | null
  }
  if (payload.retcode !== 0)
    throw new CredentialExpiredError(`${label}失败：返回码 ${payload.retcode}，请尝试重新扫码登录`)
  if (!payload.data) throw new Error(`${label}失败：响应缺少数据`)
  return payload.data
}

/** 生成与扫码登录相同规则的 Android 设备信息。
 * @returns 设备信息
 */
function createDevice(): LoginDevice {
  const deviceId = randomBytes(16).toString('hex').toUpperCase()
  return {
    device_id: deviceId,
    device_name: `Android-${deviceId.slice(0, 8)}`,
    device_model: deviceId.slice(0, 16),
  }
}

/** 读取账号保存的扫码设备，缺失或损坏时返回 undefined。
 * @param raw login_device 字段
 * @returns 设备信息
 */
function parseDevice(raw: string | null): LoginDevice | undefined {
  if (!raw) return undefined
  try {
    const device = JSON.parse(raw) as Partial<LoginDevice>
    if (device.device_id && device.device_name && device.device_model) return device as LoginDevice
  } catch {}
  return undefined
}

/** 从 Cookie 字符串中读取指定字段。
 * @param cookie Cookie 字符串
 * @param key 字段名
 * @returns 字段值，不存在时为 undefined
 */
function cookieValue(cookie: string, key: string): string | undefined {
  for (const part of cookie.split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0 && part.slice(0, separator).trim() === key)
      return part.slice(separator + 1).trim() || undefined
  }
  return undefined
}

/** 按通行证 SDK 的方式转义正文，签名和发送共用同一份字符串。
 * @param data 请求对象
 * @returns JSON 正文
 */
function passportBody(data: object): string {
  return JSON.stringify(data).replace(
    PASSPORT_ESCAPE,
    (char) => `${BACKSLASH}u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )
}

/** 用 SToken V2 通过通行证 exchange 兑换指定类型的 V2 凭据。
 * @param login 账号 ID、SToken 和 MID
 * @param target 目标凭据类型
 * @param device 请求使用的设备信息
 * @param lifecycleId 同一轮兑换共用的生命周期 ID
 * @param signal 取消信号
 * @returns 兑换得到的凭据
 */
async function exchangeToken(
  login: STokenLogin & { mid: string },
  target: (typeof TOKEN_TYPE)[keyof typeof TOKEN_TYPE],
  device: LoginDevice,
  lifecycleId: string,
  signal?: AbortSignal,
): Promise<string> {
  const label = target === TOKEN_TYPE.ltoken ? '兑换 LToken' : '兑换 Cookie Token'
  const body = passportBody({
    dst_token_type: target,
    src_token: { token: login.stoken, token_type: 1 },
    mid: login.mid,
  })
  const data = await requestToken<ExchangeData>(
    EXCHANGE_URL,
    {
      method: 'POST',
      body,
      signal,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': `Mozilla/5.0 (Linux; Android 11; ${device.device_model}) miHoYoBBS/${PASSPORT_APP_VERSION}`,
        'x-rpc-app_version': PASSPORT_APP_VERSION,
        'x-rpc-client_type': '2',
        'x-rpc-app_id': PASSPORT_APP_ID,
        'x-rpc-device_id': device.device_id,
        'x-rpc-device_fp': DEVICE_FP,
        'x-rpc-device_name': encodeURIComponent(device.device_name),
        'x-rpc-device_model': device.device_model,
        'x-rpc-game_biz': 'bbs_cn',
        'x-rpc-sys_version': '11',
        'x-rpc-sdk_version': PASSPORT_SDK_VERSION,
        'x-rpc-account_version': PASSPORT_SDK_VERSION,
        'x-rpc-lifecycle_id': lifecycleId,
        DS: createDs('', body, PASSPORT_SALT),
      },
    },
    label,
  )
  const token = data.token
  if (!token?.token || (token.token_type != null && Number(token.token_type) !== target))
    throw new Error(`${label}失败：响应缺少 V2 凭据，请重新扫码登录`)
  if (data.user_info?.aid != null && String(data.user_info.aid) !== login.accountId)
    throw new Error(`${label}失败：返回的账号与绑定账号不一致`)
  return token.token
}

/** 用 SToken 兑换登录 CK。有 MID 时换 V2 的 LToken 和 Cookie Token；
 * 缺 MID 的旧账号只能用 V1 接口换 Cookie Token，LToken 沿用原 CK 中的值。
 * @param login 账号 ID、SToken、MID，旧账号另需原 LToken
 * @param device 请求使用的设备信息，缺省时临时生成
 * @param signal 取消信号
 * @returns 可直接保存的 CK
 */
export async function exchangeCookieBySToken(
  login: STokenLogin,
  device: LoginDevice = createDevice(),
  signal?: AbortSignal,
): Promise<string> {
  const { accountId, mid } = login
  if (mid) {
    const lifecycleId = randomUUID()
    const v2 = { ...login, mid }
    const ltoken = await exchangeToken(v2, TOKEN_TYPE.ltoken, device, lifecycleId, signal)
    const cookieToken = await exchangeToken(v2, TOKEN_TYPE.cookieToken, device, lifecycleId, signal)
    return [
      `ltoken_v2=${ltoken}`,
      `ltuid_v2=${accountId}`,
      `ltmid_v2=${mid}`,
      `cookie_token_v2=${cookieToken}`,
      `account_id_v2=${accountId}`,
      `account_mid_v2=${mid}`,
      `account_id=${accountId}`,
      `ltuid=${accountId}`,
    ].join('; ')
  }
  if (!login.ltoken) throw new CredentialExpiredError('账号缺少 MID 和 LToken，请重新扫码登录')
  const query = new URLSearchParams({ game_biz: 'hk4e_cn', uid: accountId, stoken: login.stoken })
  const data = await requestToken(
    `${COOKIE_BY_STOKEN_URL}?${query}`,
    {
      headers: {
        Cookie: `stuid=${accountId};stoken=${login.stoken};`,
        'User-Agent': 'Mozilla/5.0 miHoYoBBS/2.71.1',
      },
      signal,
    },
    '获取 cookie_token',
  )
  if (!data.cookie_token) throw new Error('响应缺少 cookie_token，请重新扫码登录')
  return `ltoken=${login.ltoken}; ltuid=${accountId}; cookie_token=${data.cookie_token}; account_id=${accountId}`
}

/** 用发送者已绑定账号的 SToken 兑换 LToken 和 Cookie Token，并刷新兼容缓存。
 * @param userId 发送者的主用户 ID
 * @returns 每个米游社账号一行，包含刷新结果和对应的游戏角色 UID
 */
export async function refreshUserCookies(userId: string): Promise<string[]> {
  const accounts = await getAccounts(userId)
  if (!accounts.length) return ['请先发送 #扫码登录']
  const results: string[] = []
  const gameNames = { gs: '原神', sr: '星铁', zzz: '绝区零' }
  for (const account of accounts) {
    const accountId = String(account.ltuid)
    let message: string
    if (!account.stoken) {
      message = '缺少 stoken，请重新扫码登录'
    } else {
      try {
        await refreshAccountCookie(accountId, userId)
        autoRefreshCooldown.delete(accountId)
        message = 'CK 刷新成功'
      } catch (error) {
        message = error instanceof Error ? error.message : '刷新失败，请稍后重试'
      }
    }
    const parts = [message]
    const uids = account.uids
    for (const game of ['gs', 'sr', 'zzz'] as const) {
      for (const uid of uids[game] || []) parts.push(`${gameNames[game]} ${uid}`)
    }
    results.push(parts.join('，'))
  }
  return results
}

/** 用账号保存的 SToken 兑换新 CK 并写回数据库；同一账号并发调用共用一次兑换。
 * 成功时恢复凭据有效标识；凭据确定失效时，若账号凭据在此期间未变更则标记为失效。
 * @param accountId 米游社账号 ID
 * @param userId 发起刷新的主用户 ID，传入时校验该用户仍绑定此账号
 * @returns 刷新完成
 */
export async function refreshAccountCookie(accountId: string, userId?: string): Promise<void> {
  const pending = refreshing.get(accountId)
  if (pending) return pending
  const task = (async () => {
    const account = await MysUserDB.findByPk(accountId)
    if (!account) throw new Error('账号不存在，请重新扫码登录')
    let ck: string
    try {
      if (!account.stoken) throw new CredentialExpiredError('缺少 stoken，请重新扫码登录')
      ck = await exchangeCookieBySToken(
        {
          accountId,
          stoken: account.stoken,
          mid: account.mid,
          ltoken: cookieValue(account.ck || '', 'ltoken'),
        },
        parseDevice(account.login_device),
      )
    } catch (error) {
      if (error instanceof CredentialExpiredError) await markCookieInvalid(account, error.message)
      throw error
    }
    await writeTransaction(async (transaction) => {
      const current = await MysUserDB.findByPk(accountId, { transaction })
      const user = userId ? await UserDB.findByPk(userId, { transaction }) : undefined
      if (
        (userId && !user?.ltuids.split(',').includes(accountId)) ||
        !current ||
        current.stoken !== account.stoken ||
        current.mid !== account.mid ||
        current.ck !== account.ck
      )
        throw new Error('账号绑定或凭据已变更，请重新执行刷新')
      await current.update({ ck, ck_valid: true }, { transaction, fields: ['ck', 'ck_valid'] })
    })
    await notifyAccountChange({ accountId, userIds: await accountUsers(accountId) })
  })()
  refreshing.set(accountId, task)
  try {
    await task
  } finally {
    refreshing.delete(accountId)
  }
}

/** 将账号标记为凭据失效；账号的 SToken 或 CK 在刷新期间已变更（如重新扫码）时不写入。
 * @param account 发起刷新时读取的账号
 * @param reason 失效原因
 * @returns 写入完成
 */
async function markCookieInvalid(account: MysUserDB, reason: string): Promise<void> {
  const [count] = await writeTransaction((transaction) =>
    MysUserDB.update(
      { ck_valid: false },
      {
        where: { ltuid: account.ltuid, stoken: account.stoken, ck: account.ck, ck_valid: true },
        transaction,
      },
    ),
  )
  if (count)
    (globalThis.logger || console).mark?.(
      `[mhy-plugin] 账号 ${account.ltuid} 凭据已失效，等待重新扫码登录：${reason}`,
    )
}

/** 接口返回登录失效时自动刷新 CK，失败后进入冷却期；已标记凭据失效的账号不再尝试。
 * @param accountId 米游社账号 ID
 * @returns 是否刷新成功
 */
export async function autoRefreshAccountCookie(accountId: string): Promise<boolean> {
  if ((autoRefreshCooldown.get(accountId) || 0) > Date.now()) return false
  const account = await MysUserDB.findByPk(accountId, { attributes: ['ck_valid'] })
  if (account && !account.ck_valid) return false
  try {
    await refreshAccountCookie(accountId)
    autoRefreshCooldown.delete(accountId)
    ;(globalThis.logger || console).mark?.(`[mhy-plugin] 账号 ${accountId} CK 已失效，已自动刷新`)
    return true
  } catch (error) {
    autoRefreshCooldown.set(accountId, Date.now() + AUTO_REFRESH_COOLDOWN_MS)
    ;(globalThis.logger || console).error(
      `[mhy-plugin] 账号 ${accountId} CK 自动刷新失败：${error instanceof Error ? error.message : '未知错误'}`,
    )
    return false
  }
}

/** 用当前原神角色所属账号的 SToken 生成抽卡记录导入链接。
 * @param userId 发送者的主用户 ID
 * @returns 角色 UID 和供 genshin 导入的链接
 */
export async function getGachaImportUrl(userId: string): Promise<{ uid: string; url: string }> {
  const user = await UserDB.findByPk(userId)
  const account = await resolveAccount(userId, 'gs')
  if (!account?.stoken) throw new Error('当前原神账号缺少 stoken，请先发送 #扫码登录')
  const selectedUid = user?.games.gs?.uid
  const uid =
    (selectedUid && account.uids.gs?.includes(selectedUid) ? selectedUid : account.uids.gs?.[0]) ||
    ''
  if (!uid) throw new Error('该账号没有绑定原神角色')
  const region = getServer(uid, 'gs')
  if (!['cn_gf01', 'cn_qd01'].includes(region))
    throw new Error('当前扫码账号仅支持国服原神抽卡记录更新')
  const body = JSON.stringify({
    auth_appid: 'webview_gacha',
    game_biz: 'hk4e_cn',
    game_uid: Number(uid),
    region,
  })
  const data = await requestToken(
    'https://api-takumi.mihoyo.com/binding/api/genAuthKey',
    {
      method: 'POST',
      body,
      headers: {
        Cookie: `stuid=${account.ltuid};stoken=${account.stoken};${account.mid ? `mid=${account.mid};` : ''}`,
        'Content-Type': 'application/json',
        'User-Agent': 'okhttp/4.8.0',
        'x-rpc-app_version': '2.70.1',
        'x-rpc-client_type': '5',
        'x-rpc-device_id': account.device || randomBytes(16).toString('hex'),
        'x-rpc-sys_version': '12',
        'x-rpc-channel': 'mihoyo',
        Referer: 'https://app.mihoyo.com',
        Origin: 'https://webstatic.mihoyo.com',
        DS: createSignDs('sjdNFJB7XxyDWGIAk0eTV8AOCfMJmyEo'),
      },
    },
    '获取抽卡记录授权',
  )
  if (!data.authkey) throw new Error('响应缺少 authkey，请重新扫码登录')
  const params = new URLSearchParams({
    authkey: data.authkey,
    authkey_ver: '1',
    sign_type: '2',
    auth_appid: 'webview_gacha',
    game_biz: 'hk4e_cn',
    region,
    lang: 'zh-cn',
  })
  return {
    uid,
    url: `https://public-operation-hk4e.mihoyo.com/gacha_info/api/getGachaLog?${params}`,
  }
}
