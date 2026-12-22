export declare class MhyQrLogin extends plugin {
    /** 注册扫码命令。
     * @returns 命令实例
     */
    constructor();
    /** 发送登录二维码，用表情标记等待确认的状态，绑定成功后按游戏列出角色 UID。
     * @returns 是否处理
     */
    qrLogin(): Promise<boolean>;
}
