export declare class MhyCommissionReminder extends plugin {
    /** 注册群内日常提醒开关及北京时间每日检查任务。
     * @returns 插件实例
     */
    constructor();
    /** 设置单款或全部游戏的提醒，图片生成或发送失败时用文字回复设置结果。
     * @returns 是否已处理
     */
    toggle(): Promise<boolean>;
}
