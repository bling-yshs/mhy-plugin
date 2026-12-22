import type { LoginDevice } from '../types/api.js';
type STokenLogin = {
    accountId: string;
    stoken: string;
    mid?: string | null;
    ltoken?: string;
};
/** 凭据确定无法兑换新 CK：缺少 SToken 等必要凭据，或通行证接口返回业务错误码。
 * 网络、HTTP 状态和响应格式异常不属于此类。
 */
export declare class CredentialExpiredError extends Error {
}
/** 用 SToken 兑换登录 CK。有 MID 时换 V2 的 LToken 和 Cookie Token；
 * 缺 MID 的旧账号只能用 V1 接口换 Cookie Token，LToken 沿用原 CK 中的值。
 * @param login 账号 ID、SToken、MID，旧账号另需原 LToken
 * @param device 请求使用的设备信息，缺省时临时生成
 * @param signal 取消信号
 * @returns 可直接保存的 CK
 */
export declare function exchangeCookieBySToken(login: STokenLogin, device?: LoginDevice, signal?: AbortSignal): Promise<string>;
/** 用发送者已绑定账号的 SToken 兑换 LToken 和 Cookie Token，并刷新兼容缓存。
 * @param userId 发送者的主用户 ID
 * @returns 每个米游社账号一行，包含刷新结果和对应的游戏角色 UID
 */
export declare function refreshUserCookies(userId: string): Promise<string[]>;
/** 用账号保存的 SToken 兑换新 CK 并写回数据库；同一账号并发调用共用一次兑换。
 * 成功时恢复凭据有效标识；凭据确定失效时，若账号凭据在此期间未变更则标记为失效。
 * @param accountId 米游社账号 ID
 * @param userId 发起刷新的主用户 ID，传入时校验该用户仍绑定此账号
 * @returns 刷新完成
 */
export declare function refreshAccountCookie(accountId: string, userId?: string): Promise<void>;
/** 接口返回登录失效时自动刷新 CK，失败后进入冷却期；已标记凭据失效的账号不再尝试。
 * @param accountId 米游社账号 ID
 * @returns 是否刷新成功
 */
export declare function autoRefreshAccountCookie(accountId: string): Promise<boolean>;
/** 用当前原神角色所属账号的 SToken 生成抽卡记录导入链接。
 * @param userId 发送者的主用户 ID
 * @returns 角色 UID 和供 genshin 导入的链接
 */
export declare function getGachaImportUrl(userId: string): Promise<{
    uid: string;
    url: string;
}>;
export {};
