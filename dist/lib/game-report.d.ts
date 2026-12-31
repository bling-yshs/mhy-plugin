import type { SignGame } from '../types/api.js';
export declare const gameNames: Record<SignGame, string>;
/** 用同一套游戏卡片渲染签到结果和日常提醒设置。
 * @param report 标题、说明、可选签到统计和各游戏卡片内容
 * @returns 可直接回复的图片消息段
 */
export declare function renderGameReport(report: {
    title: string;
    eyebrow?: string;
    meta: string;
    footer?: string;
    counts?: {
        success: number;
        done: number;
        fail: number;
    };
    groups: {
        game: SignGame;
    }[];
}): Promise<any>;
