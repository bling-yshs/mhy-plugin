export declare class MhyCheckIn extends plugin {
    /** 注册签到命令及北京时间每日任务。
     * @returns 插件实例
     */
    constructor();
    /** 切换发送者关联账号的游戏自动签到设置，未指定游戏时作用于三个游戏。
     * 开启时提示缺少绑定设备，并立即为当天尚未签到的角色签到。
     * @returns 是否已处理
     */
    toggle(): Promise<boolean>;
    /** 为消息发送者手动签到，允许重试当天失败记录。
     * @returns 是否已处理
     */
    sign(): Promise<boolean>;
    /** 按账号展示本人三游戏的自动签到开关。
     * @returns 是否已处理
     */
    status(): Promise<boolean>;
}
