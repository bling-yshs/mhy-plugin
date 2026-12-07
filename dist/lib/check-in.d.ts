import type { Game } from '../types/api.js';
export declare const gameNames: {
    gs: string;
    sr: string;
    zzz: string;
};
/** 设置发送者关联账号的对应游戏签到开关，已处于目标状态的账号不写库。
 * @param userId 发送者 ID
 * @param game 游戏
 * @param enabled 是否开启
 * @returns 本次变更的和原本已是目标状态的米游社账号 ID，没有该游戏账号时都为空
 */
export declare function setAutoSign(userId: string, game: Game, enabled: boolean): Promise<{
    changed: string[];
    unchanged: string[];
}>;
/** 为一个角色执行签到；自动任务遇到当天任意记录即跳过，手动触发可重试当天记录。
 * @param ltuid 米游社账号 ID
 * @param game 游戏
 * @param uid 游戏角色 UID
 * @param manual 是否用户手动触发
 * @returns 面向用户的签到结果
 */
export declare function signRole(ltuid: string, game: Game, uid: string, manual: boolean): Promise<string>;
/** 未绑定设备时的签到提示。
 * @param ltuid 米游社账号 ID
 * @returns 提示文本
 */
export declare function unboundDeviceHint(ltuid: string): string;
/** 为发送者全部绑定账号的指定游戏角色手动签到，未绑定设备的账号附带一次提示。
 * @param userId 发送者 ID
 * @param game 游戏
 * @returns 每个角色的签到结果
 */
export declare function signUser(userId: string, game: Game): Promise<string[]>;
/** 为指定账号中当天尚未签到成功的游戏角色签到，当天已有成功或已签到记录的角色不再请求。
 * @param ltuids 米游社账号 ID
 * @param game 游戏
 * @returns 实际执行签到的角色结果
 */
export declare function signUnsigned(ltuids: string[], game: Game): Promise<string[]>;
/** 执行每日自动签到，连续三天失败关闭开关，逐角色隔离错误且不重试。
 * @returns 执行完成
 */
export declare function runAutoSign(): Promise<void>;
/** 查询发送者关联账号的三游戏自动签到开关。
 * @param userId 发送者 ID
 * @returns 状态文本
 */
export declare function getSignStatus(userId: string): Promise<string>;
