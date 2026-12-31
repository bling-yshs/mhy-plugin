import { runCommissionReminders, setReminders } from '../lib/commission-reminder.js';
import { gameNames, renderGameReport } from '../lib/game-report.js';
const games = { 原神: 'gs', 星铁: 'sr', 绝区零: 'zzz' };
const command = /^#(开启|关闭)(原神|星铁|绝区零)?(日常|委托)提醒$/;
export class MhyCommissionReminder extends plugin {
    /** 注册群内日常提醒开关及北京时间每日检查任务。
     * @returns 插件实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]日常提醒',
            dsc: '每天22点检查原神、星铁、绝区零日常',
            event: 'message',
            priority: 100,
            rule: [{ reg: command, fnc: 'toggle' }],
        });
        this.task = {
            name: '[mhy-plugin]游戏日常提醒',
            cron: '0 0 22 * * *',
            fnc: runCommissionReminders,
            log: false,
        };
    }
    /** 设置单款或全部游戏的提醒，图片生成或发送失败时用文字回复设置结果。
     * @returns 是否已处理
     */
    async toggle() {
        const match = command.exec(this.e.msg);
        if (!match)
            return false;
        if (!this.e.isGroup) {
            await this.reply('请在需要接收提醒的群内发送指令');
            return true;
        }
        const [, action, name, label] = match;
        const enabled = action === '开启';
        let groups;
        try {
            groups = await setReminders(String(this.e.user_id), String(this.e.self_id), String(this.e.group_id), name ? [games[name]] : Object.values(games), enabled);
        }
        catch (error) {
            logger.error('[mhy-plugin] 设置日常提醒失败', error);
            await this.reply('设置日常提醒失败，请稍后重试');
            return true;
        }
        const title = `${label}提醒`;
        const meta = groups.some((group) => group.auto === 'on') ? '每天 22:00' : '';
        try {
            const image = await renderGameReport({ title, meta, groups });
            const sent = await this.reply(image);
            if (!sent || (typeof sent === 'object' && 'error' in sent))
                throw new Error('图片发送失败');
        }
        catch (error) {
            logger.warn('[mhy-plugin] 日常提醒图片回复失败', error);
            await this.reply([
                meta ? `${title} · ${meta}` : title,
                ...groups.map((group) => [gameNames[group.game], group.uid, group.autoText].filter(Boolean).join(' ')),
            ].join('\n'));
        }
        return true;
    }
}
