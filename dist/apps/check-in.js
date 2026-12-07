import { getSignStatus, runAutoSign, setAutoSign, signUser } from '../lib/check-in.js';
import { getAccounts } from '../lib/accounts.js';
export class MhyCheckIn extends plugin {
    /** 注册签到命令及北京时间每日任务。
     * @returns 插件实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]签到',
            dsc: '三游戏手动与自动签到',
            event: 'message',
            priority: -387420490,
            rule: [
                { reg: '^#(原神|星铁|绝区零)?签到$', fnc: 'sign' },
                { reg: '^#(开启|关闭)(原神|星铁|绝区零)自动签到$', fnc: 'toggle' },
                { reg: '^#自动签到状态$', fnc: 'status' },
            ],
        });
        this.task = {
            name: '[mhy-plugin]每日签到',
            cron: '0 2 0 * * *',
            fnc: runAutoSign,
            log: false,
        };
    }
    /** 切换发送者关联账号的游戏自动签到设置，开启成功时提示缺少绑定设备。
     * @returns 是否已处理
     */
    async toggle() {
        const game = /星铁/.test(this.e.msg) ? 'sr' : /绝区零/.test(this.e.msg) ? 'zzz' : 'gs';
        const enabled = this.e.msg.includes('开启');
        try {
            const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
            const { changed, unchanged } = await setAutoSign(userId, game, enabled);
            const state = enabled ? '开启' : '关闭';
            const lines = [];
            if (changed.length)
                lines.push(`自动签到已${state}，米游社账号：${changed.join('、')}。`);
            if (unchanged.length)
                lines.push(`自动签到已经${state}了，米游社账号：${unchanged.join('、')}。`);
            lines.push('每天北京时间 00:02 执行，失败后需手动签到。');
            let message = lines.join('\n');
            if (enabled) {
                for (const account of await getAccounts(userId)) {
                    if ([...changed, ...unchanged].includes(String(account.ltuid)) && !account.bound_device)
                        message += `\n米游社账号 ${account.ltuid} 尚未绑定设备，签到可能不稳定，建议发送 #绑定设备帮助 完成绑定。`;
                }
            }
            await this.reply(message);
        }
        catch (error) {
            await this.reply(error instanceof Error ? error.message : '设置失败');
        }
        return true;
    }
    /** 为消息发送者手动签到，允许重试当天失败记录。
     * @returns 是否已处理
     */
    async sign() {
        const game = /星铁/.test(this.e.msg) ? 'sr' : /绝区零/.test(this.e.msg) ? 'zzz' : 'gs';
        try {
            await this.reply((await signUser(String(this.e.mainUserId || this.e.originalUserId || this.e.user_id), game)).join('\n'));
        }
        catch (error) {
            logger.error('[mhy-plugin] 手动签到执行失败', error);
            await this.reply(`签到执行失败：${error instanceof Error ? error.message : String(error)}`);
        }
        return true;
    }
    /** 按账号展示本人三游戏的自动签到开关。
     * @returns 是否已处理
     */
    async status() {
        await this.reply(await getSignStatus(String(this.e.mainUserId || this.e.originalUserId || this.e.user_id)));
        return true;
    }
}
