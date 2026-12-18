export declare class MhyStoken extends plugin {
    /** 注册 CK 刷新、原神抽卡链接获取和抽卡记录更新命令。
     * @returns 命令实例
     */
    constructor();
    /** 刷新发送者全部绑定账号的 CK，并逐个报告结果。
     * @returns 是否处理命令
     */
    refreshCookie(): Promise<boolean>;
    /** 私聊返回抽卡链接，或在原消息上标记处理进度并发送更新后的全部卡池统计图。
     * @returns 是否处理命令
     */
    updateGacha(): Promise<boolean>;
}
