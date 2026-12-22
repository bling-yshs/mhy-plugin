export declare class MhyQrLogin extends plugin {
    /** 注册扫码命令。
     * @returns 命令实例
     */
    constructor();
    /** 取消当前用户扫码。
     * @returns 是否处理
     */
    cancel(): Promise<boolean>;
    /** 发送带触发者 QQ 头像的二维码，绑定成功后按游戏列出角色 UID。
     * @returns 是否处理
     */
    qrLogin(): Promise<boolean>;
}
