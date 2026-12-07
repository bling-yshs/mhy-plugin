import { gameNames, getSignStatus, runAutoSign, setAutoSign, signUnsigned, signUser, unboundDeviceHint, } from '../lib/check-in.js';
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
                { reg: '^#(开启|关闭)(原神|星铁|绝区零)?自动签到$', fnc: 'toggle' },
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
    /** 切换发送者关联账号的游戏自动签到设置，未指定游戏时作用于三个游戏。
     * 开启时提示缺少绑定设备，并立即为当天尚未签到的角色签到。
     * @returns 是否已处理
     */
    async toggle() {
        const name = this.e.msg.match(/原神|星铁|绝区零/)?.[0];
        const games = name
            ? [name === '星铁' ? 'sr' : name === '绝区零' ? 'zzz' : 'gs']
            : ['gs', 'sr', 'zzz'];
        const enabled = this.e.msg.includes('开启');
        const state = enabled ? '开启' : '关闭';
        try {
            const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
            const lines = [];
            const ids = new Set();
            const gameIds = new Map();
            for (const game of games) {
                const { changed, unchanged } = await setAutoSign(userId, game, enabled);
                if (changed.length)
                    lines.push(`${gameNames[game]}自动签到${state}成功，米游社账号：${changed.join('、')}。`);
                if (unchanged.length)
                    lines.push(`${gameNames[game]}自动签到已经${state}了，米游社账号：${unchanged.join('、')}。`);
                gameIds.set(game, [...changed, ...unchanged]);
                for (const id of [...changed, ...unchanged])
                    ids.add(id);
            }
            if (!lines.length) {
                await this.reply(name ? `没有绑定${name}角色的米游社账号，请先发送 #扫码登录` : '请先发送 #扫码登录');
                return true;
            }
            if (enabled) {
                lines.push('每天北京时间 00:02 执行，失败后需手动签到。');
                for (const account of await getAccounts(userId)) {
                    if (ids.has(String(account.ltuid)) && !account.bound_device)
                        lines.push(unboundDeviceHint(String(account.ltuid)));
                }
            }
            await this.reply(lines.join('\n'));
            if (!enabled)
                return true;
            const results = [];
            for (const [game, gameLtuids] of gameIds)
                results.push(...(await signUnsigned(gameLtuids, game)));
            if (results.length)
                await this.reply(['今天的签到结果：', ...results].join('\n'));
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
