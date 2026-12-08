import { type CheckInMode } from '../lib/check-in.js';
export declare class MhyCheckIn extends plugin {
    /** 注册签到命令及北京时间每日任务。
     * @returns 插件实例
     */
    constructor();
    /** 为消息发送者的全部游戏角色手动签到，允许重试当天失败记录，结果以图片回复。
     * @returns 是否已处理
     */
    sign(): Promise<boolean>;
    /** 切换发送者关联账号全部游戏的自动签到。开启时立即为当天尚未签到的角色签到，结果以图片回复。
     * @returns 是否已处理
     */
    toggle(): Promise<boolean>;
    /** 执行签到或开关设置并回复结果图片。
     * @param mode 签到模式
     * @param title 图片标题
     * @param autoSign 要设置的自动签到开关，不传时不修改
     * @returns 回复完成
     */
    respond(mode: CheckInMode, title: string, autoSign?: boolean): Promise<void>;
}
