var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import { getGachaImportUrl, refreshUserCookies } from '../lib/stoken.js';
const running = new Set();
export class MhyStoken extends plugin {
    /** 注册 CK 刷新、原神抽卡链接获取和抽卡记录更新命令。
     * @returns 命令实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]SToken',
            dsc: '刷新米游社登录状态、获取原神抽卡链接、更新抽卡记录',
            event: 'message',
            priority: 90,
            rule: [
                { reg: /^#刷新ck$/i, fnc: 'refreshCookie' },
                { reg: /^#获取抽卡(链接|记录)$/, fnc: 'updateGacha' },
                { reg: /^#更新抽卡记录$/, fnc: 'updateGacha' },
            ],
        });
    }
    /** 刷新发送者全部绑定账号的 CK，并逐个报告结果。
     * @returns 是否处理命令
     */
    async refreshCookie() {
        const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
        const key = `mhy:refresh-ck:${userId}`;
        if (running.has(key)) {
            await this.reply('正在刷新登录状态，请稍候');
            return true;
        }
        running.add(key);
        try {
            if (!(await redis.set(key, '1', { NX: true, EX: 60 }))) {
                await this.reply('正在刷新登录状态或请求过快，请一分钟后再试');
                return true;
            }
            await this.reply((await refreshUserCookies(userId)).join('\n'));
        }
        catch {
            await this.reply('刷新登录状态失败，请稍后重试');
        }
        finally {
            running.delete(key);
        }
        return true;
    }
    /** 私聊返回抽卡链接，或在原消息上标记处理进度并发送更新后的全部卡池统计图。
     * @returns 是否处理命令
     */
    async updateGacha() {
        const isGet = /^#获取抽卡(链接|记录)$/.test(this.e.msg);
        if (isGet && (!this.e.isPrivate || this.e.isGroup)) {
            await this.reply('请私聊发送 #获取抽卡链接 或 #获取抽卡记录');
            return true;
        }
        const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
        const key = `mhy:update-gacha:${userId}`;
        if (running.has(key)) {
            await this.reply('抽卡请求正在处理中，请稍候');
            return true;
        }
        running.add(key);
        let acquired = false;
        const reaction = { message_id: this.e.message_id, emoji_id: '289' };
        let reactionAdded = false;
        try {
            acquired = !!(await redis.set(key, '1', { NX: true, EX: 300 }));
            if (!acquired) {
                await this.reply('请求过快，请五分钟后再试');
                return true;
            }
            if (!isGet && reaction.message_id && this.e.bot?.sendApi) {
                try {
                    const result = await this.e.bot.sendApi('set_msg_emoji_like', { ...reaction, set: true });
                    reactionAdded = result.result !== false;
                }
                catch (error) {
                    logger.warn('[mhy-plugin] 添加抽卡消息表情回应失败', error);
                }
            }
            const { uid, url } = await getGachaImportUrl(userId);
            if (isGet) {
                await this.reply(`原神 UID：${uid}\n${url}`);
                return true;
            }
            const modelUrl = new URL('../../../genshin/model/gachaLog.js', import.meta.url);
            const { default: GachaLog } = await import(__rewriteRelativeImportExtension(modelUrl.href));
            const event = { ...this.e, user_id: userId, uid, msg: url, game: 'gs', isSr: false, isAll: true };
            let data;
            try {
                data = await new GachaLog(event).logUrl({ quiet: true });
            }
            catch {
                throw new Error('抽卡记录导入失败，请稍后重试');
            }
            if (data && typeof data === 'object') {
                await this.renderImg('genshin', 'html/gacha/gacha-all-log', data, {});
            }
        }
        catch (error) {
            if (acquired)
                await redis.del(key).catch(() => { });
            await this.reply(error instanceof Error
                ? error.message
                : isGet
                    ? '获取抽卡链接失败，请稍后重试'
                    : '抽卡记录更新失败，请稍后重试');
        }
        finally {
            running.delete(key);
            if (reactionAdded) {
                try {
                    await this.e.bot.sendApi('set_msg_emoji_like', { ...reaction, set: false });
                }
                catch (error) {
                    logger.warn('[mhy-plugin] 移除抽卡消息表情回应失败', error);
                }
            }
        }
        return true;
    }
}
