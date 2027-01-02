import type { Game } from '../types/api.js';
/** 为选中的游戏设置接收群，批量开启时跳过无法查询的角色。
 * @param userId 发送者 ID
 * @param botId 接收指令的机器人 ID
 * @param groupId 接收提醒的群号
 * @param games 本次要设置的游戏
 * @param enabled 是否开启
 * @returns 供图片和文字回执使用的逐游戏设置结果
 */
export declare function setReminders(userId: string, botId: string, groupId: string, games: Game[], enabled: boolean): Promise<{
    game: Game;
    uid: string;
    empty: boolean;
    auto: string;
    autoText: string;
}[]>;
/** 每天北京时间 22:00 检查订阅，每群汇总一条消息，每人一行，按游戏合并 UID。
 * @returns 本轮处理完成，单个游戏或群失败时记录日志并继续
 */
export declare function runCommissionReminders(): Promise<void>;
