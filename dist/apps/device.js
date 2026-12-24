var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { bindDevice, unbindDevice } from '../lib/devices.js';
const deviceGuide = '请下载安装设备信息工具：\nhttps://cnb.cool/bling-team/release/-/releases/download/device-info-app/copy_device_info.apk\n然后复制并发送设备信息。发送「取消」结束绑定。';
export class MhyDevice extends plugin {
    /** 注册原神和星铁的设备绑定、解绑与帮助命令。
     * @returns 命令实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]设备绑定',
            dsc: '管理米游社账号的绑定设备',
            event: 'message',
            priority: 90,
            rule: [
                { reg: /^#(星铁|原神)?(绑定设备|解绑设备)$/, fnc: 'bind' },
                { reg: /^#(星铁|原神)?绑定设备帮助$/, fnc: 'help' },
            ],
        });
    }
    /**
     * 为发送者当前游戏的米游社账号开始绑定或解除设备绑定。
     * @returns 是否已处理命令
     */
    async bind() {
        const e = this.e;
        const game = e.isSr || /星铁/.test(e.msg) ? 'sr' : 'gs';
        const user = e.runtime?.user;
        const mysUser = user?.getMysUser(game);
        if (!mysUser?.ck || !mysUser.ltuid) {
            await e.reply('请先绑定当前游戏账号的米游社Cookie');
            return true;
        }
        const userId = String(e.mainUserId || e.originalUserId || e.user_id);
        if (/解绑设备/.test(e.msg)) {
            this.finish('input');
            await unbindDevice(userId, String(mysUser.ltuid));
            await e.reply('解绑设备成功');
            return true;
        }
        e.deviceAccount = String(mysUser.ltuid);
        e.deviceGame = game;
        this.setContext('input');
        await e.reply(deviceGuide);
        return true;
    }
    /**
     * 校验设备信息，格式错误时结束本次绑定，校验通过后保存到选定账号。
     * @param context 开始绑定时保存的账号和游戏信息
     * @returns 是否已处理消息
     */
    async input(context) {
        const e = this.e;
        const msg = e.msg?.trim() || '';
        if (/^#?取消$/.test(msg)) {
            this.finish('input');
            await e.reply('已取消绑定设备');
            return true;
        }
        const account = context.deviceAccount;
        const accounts = e.runtime?.user?.getCkUidList(context.deviceGame) || [];
        if (!accounts.some((ds) => String(ds.ltuid) === account)) {
            this.finish('input');
            await e.reply('账号绑定已变更，请重新发送 #绑定设备');
            return true;
        }
        let info;
        try {
            info = JSON.parse(msg);
        }
        catch { }
        try {
            await bindDevice(String(e.mainUserId || e.originalUserId || e.user_id), String(account), info);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : undefined;
            if (message === '设备信息格式错误') {
                if (this.getContext('input') !== context)
                    return true;
                this.finish('input');
                await e.reply('设备信息格式错误，请重新 #绑定设备');
                return true;
            }
            await e.reply(message || '绑定设备失败，请重试');
            return true;
        }
        if (this.getContext('input') !== context)
            return true;
        this.finish('input');
        await e.reply(`绑定设备成功${e.isGroup ? '\n请撤回设备信息' : ''}`);
        return true;
    }
    /**
     * 通过转发消息说明安卓设备信息获取方式及绑定步骤。
     * @returns 是否已处理命令
     */
    async help() {
        const e = this.e;
        const prefix = e.isSr || /星铁/.test(e.msg) ? '#星铁' : '#';
        const msgs = [
            '[绑定设备]',
            '方法一（仅适用于安卓设备）：',
            '1. 使用常用米游社手机下载下面链接的APK文件，并安装',
            'https://cnb.cool/bling-team/release/-/releases/download/device-info-app/copy_device_info.apk',
            '2. 打开后点击按钮复制',
            `3. 给机器人发送「${prefix}绑定设备」指令`,
            '4. 机器人会提示发送设备信息',
            '5. 粘贴设备信息发送',
            '6. 提示绑定成功',
        ];
        const commonUrl = new URL('../../../../lib/common/common.js', import.meta.url);
        const { default: common } = await import(__rewriteRelativeImportExtension(commonUrl.href));
        await e.reply(await common.makeForwardMsg(e, [msgs.join('\n')], '绑定设备帮助'));
        return true;
    }
}
