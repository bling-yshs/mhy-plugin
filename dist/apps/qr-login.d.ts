export declare class MhyQrLogin extends plugin {
    /** 注册扫码命令。
     * @returns 命令实例
     */
    constructor();
    /** 发送登录二维码，流程结束后撤回二维码，绑定成功后列出角色 UID。
     * @returns 是否处理
     */
    qrLogin(): Promise<boolean>;
}
