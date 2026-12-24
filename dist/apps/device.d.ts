export declare class MhyDevice extends plugin {
    /** 注册原神和星铁的设备绑定、解绑与帮助命令。
     * @returns 命令实例
     */
    constructor();
    /**
     * 为发送者当前游戏的米游社账号开始绑定或解除设备绑定。
     * @returns 是否已处理命令
     */
    bind(): Promise<boolean>;
    /**
     * 校验设备信息，格式错误时结束本次绑定，校验通过后保存到选定账号。
     * @param context 开始绑定时保存的账号和游戏信息
     * @returns 是否已处理消息
     */
    input(context: {
        deviceAccount: string;
        deviceGame: 'gs' | 'sr';
    }): Promise<boolean>;
    /**
     * 通过转发消息说明安卓设备信息获取方式及绑定步骤。
     * @returns 是否已处理命令
     */
    help(): Promise<boolean>;
}
