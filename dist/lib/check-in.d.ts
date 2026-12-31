import { SignRecordDB } from '../db/index.js';
import type { SignGame } from '../types/api.js';
/** 签到游戏及图片中的展示顺序。 */
export declare const signGames: readonly ["gs", "sr", "zzz", "bh3", "hyg"];
export declare const gameNames: Record<SignGame, string>;
type Award = {
    name: string;
    cnt: number;
    icon: string;
};
type Summary = {
    days: number;
    award?: Award;
};
/** 签到模式：全部签到、只签当天未成功的角色、不签到只查看。 */
export type CheckInMode = 'all' | 'unsigned' | 'none';
export type RoleRow = {
    uid: string;
    status: SignRecordDB['status'] | 'none';
    summary?: Summary;
    error?: string;
    unbound: boolean;
    invalid: boolean;
};
export type GameGroup = {
    game: SignGame;
    roles: RoleRow[];
    auto: 'on' | 'off' | 'partial';
    error?: string;
};
export type CheckInReport = {
    accounts: number;
    groups: GameGroup[];
};
/** 处理发送者全部账号的游戏签到，可同时设置自动签到开关，按模式签到后读取当天记录。
 * @param userId 发送者 ID
 * @param mode 签到模式
 * @param autoSign 要设置的自动签到开关，不传时不修改
 * @returns 签到结果，没有绑定账号时为 undefined
 */
export declare function checkIn(userId: string, mode: CheckInMode, autoSign?: boolean): Promise<CheckInReport | undefined>;
/** 用 shotium 将签到结果渲染为图片；模板不执行脚本，数据全部由 art-template 填充。
 * @param report 签到结果
 * @param title 图片标题
 * @returns 图片消息段
 */
export declare function renderCheckIn(report: CheckInReport, title: string): Promise<unknown>;
/** 执行每日自动签到，跳过凭据已失效的账号，逐角色隔离错误且不重试。
 * @returns 执行完成
 */
export declare function runAutoSign(): Promise<void>;
export {};
