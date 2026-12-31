import { checkIn, renderCheckIn, runAutoSign } from '../lib/check-in.js';
export class MhyCheckIn extends plugin {
    /** 注册签到命令及北京时间每日任务。
     * @returns 插件实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]签到',
            dsc: '米游社游戏手动与自动签到',
            event: 'message',
            priority: -387420490,
            rule: [
                { reg: '^#签到$', fnc: 'sign' },
                { reg: '^#(开启|关闭)自动签到$', fnc: 'toggle' },
            ],
        });
        this.task = {
            name: '[mhy-plugin]每日签到',
            cron: '0 2 0 * * *',
            fnc: runAutoSign,
            log: false,
        };
    }
    /** 为消息发送者的全部游戏角色手动签到，允许重试当天失败记录，结果以图片回复。
     * @returns 是否已处理
     */
    async sign() {
        await this.respond('all', '每日签到');
        return true;
    }
    /** 切换发送者关联账号全部游戏的自动签到。开启时立即为当天尚未签到的角色签到，结果以图片回复。
     * @returns 是否已处理
     */
    async toggle() {
        const enabled = this.e.msg.includes('开启');
        await this.respond(enabled ? 'unsigned' : 'none', `自动签到已${enabled ? '开启' : '关闭'}`, enabled);
        return true;
    }
    /** 执行签到或开关设置并回复结果图片。
     * @param mode 签到模式
     * @param title 图片标题
     * @param autoSign 要设置的自动签到开关，不传时不修改
     * @returns 回复完成
     */
    async respond(mode, title, autoSign) {
        try {
            const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
            const report = await checkIn(userId, mode, autoSign);
            if (!report || !report.groups.some((group) => group.roles.length || group.error)) {
                await this.reply('没有绑定游戏角色的米游社账号，请先发送 #扫码登录');
                return;
            }
            await this.reply((await renderCheckIn(report, title)));
        }
        catch (error) {
            logger.error('[mhy-plugin] 签到执行失败', error);
            await this.reply(`签到执行失败：${error instanceof Error ? error.message : String(error)}`);
        }
    }
}
