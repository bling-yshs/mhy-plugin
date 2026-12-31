import dayjs from 'dayjs';
import { Op } from 'sequelize';
import { CommissionReminderSettingDB, MysUserDB, UserDB, writeTransaction } from '../db/index.js';
import { request } from './request.js';
/** 逐游戏匹配当前 UID 和本人登录账号，关闭设置时只读取 UID。
 * @param userId 发送者 ID
 * @param games 需要处理的游戏
 * @param checkLogin 是否检查账号归属和登录状态
 * @returns 各游戏的当前角色、米游社账号或无法开启的原因
 */
async function getReminderRoles(userId, games, checkLogin = true) {
    const user = await UserDB.findByPk(userId);
    const accounts = checkLogin && user?.ltuids
        ? await MysUserDB.findAll({ where: { ltuid: { [Op.in]: user.ltuids.split(',') } } })
        : [];
    const selected = user?.games;
    return games.map(game => {
        const uid = selected?.[game]?.uid || '';
        const account = accounts.find(item => item.ck && item.ck_valid && item.uids[game]?.includes(uid));
        let error = '';
        if (checkLogin && !uid)
            error = '未绑定角色';
        else if (checkLogin && !account)
            error = '需要扫码登录';
        return { game, uid, accountId: account ? String(account.ltuid) : '', error };
    });
}
/** 为选中的游戏设置接收群，批量开启时跳过无法查询的角色。
 * @param userId 发送者 ID
 * @param botId 接收指令的机器人 ID
 * @param groupId 接收提醒的群号
 * @param games 本次要设置的游戏
 * @param enabled 是否开启
 * @returns 供图片和文字回执使用的逐游戏设置结果
 */
export async function setReminders(userId, botId, groupId, games, enabled) {
    const roles = await getReminderRoles(userId, games, enabled);
    await writeTransaction(async (transaction) => {
        if (!enabled) {
            await CommissionReminderSettingDB.destroy({
                where: { user_id: userId, game: { [Op.in]: games } },
                transaction,
            });
            return;
        }
        for (const { game, error } of roles) {
            if (error)
                continue;
            await CommissionReminderSettingDB.upsert({ user_id: userId, game, bot_id: botId, group_id: groupId }, { fields: ['user_id', 'game', 'bot_id', 'group_id'], transaction });
        }
    });
    return roles.map(({ game, uid, error }) => ({
        game,
        uid,
        empty: enabled && !uid,
        auto: error ? '' : enabled ? 'on' : 'off',
        autoText: error || (enabled ? '已开启' : '已关闭'),
    }));
}
/** 查询实时便笺，严格区分已完成、需要提醒和接口异常。
 * @param game 游戏标识
 * @param uid 当前角色 UID
 * @param accountId 角色所属的米游社账号
 * @returns 待提醒的事项，已完成时返回空字符串
 */
async function getPendingReminder(game, uid, accountId) {
    const { retcode, data } = await request('dailyNote', { game, uid, accountId }, {});
    if (retcode !== 0)
        throw new Error(`日常查询失败：${retcode}`);
    if (game === 'gs') {
        const received = data?.is_extra_task_reward_received;
        if (typeof received !== 'boolean')
            throw new Error('委托奖励领取状态缺失或类型异常');
        return received ? '' : '原神每日委托奖励尚未领取';
    }
    const score = game === 'sr'
        ? { current: data?.current_train_score, max: data?.max_train_score }
        : data?.vitality;
    if (!score || typeof score !== 'object' || Array.isArray(score))
        throw new Error('活跃度数据缺失');
    const { current, max } = score;
    if (typeof current !== 'number' || typeof max !== 'number' || current < 0 || max <= 0)
        throw new Error('活跃度数据异常');
    if (current >= max)
        return '';
    return `${game === 'sr' ? '星铁每日实训' : '绝区零今日活跃度'} ${current}/${max}`;
}
/** 每天北京时间 22:00 检查订阅，每群汇总一条消息，同一用户只提及一次。
 * @returns 本轮处理完成，单个游戏或群失败时记录日志并继续
 */
export async function runCommissionReminders() {
    const settings = await CommissionReminderSettingDB.findAll({ order: [['game', 'ASC']] });
    const groups = new Map();
    for (const setting of settings) {
        const { user_id: userId, game, bot_id: botId, group_id: groupId } = setting;
        try {
            const [role] = await getReminderRoles(userId, [game]);
            if (role.error)
                throw new Error(role.error);
            const pending = await getPendingReminder(game, role.uid, role.accountId);
            if (!pending) {
                await setting.update({ last_success_at: dayjs().format('YYYY-MM-DD HH:mm:ss') });
                continue;
            }
            const key = `${botId}:${groupId}`;
            let group = groups.get(key);
            if (!group) {
                group = { botId, groupId, users: new Map(), pending: [] };
                groups.set(key, group);
            }
            const lines = group.users.get(userId) || [];
            lines.push(`${pending}（UID ${role.uid}）`);
            group.users.set(userId, lines);
            group.pending.push({ user_id: userId, game });
        }
        catch (error) {
            logger.warn(`[mhy-plugin] 日常提醒 ${botId}:${groupId}:${userId}:${game} 失败`, error);
        }
    }
    for (const group of groups.values()) {
        try {
            const message = [
                '日常提醒',
                ...Array.from(group.users).flatMap(([userId, lines]) => [
                    '\n',
                    segment.at(userId),
                    `\n${lines.join('\n')}`,
                ]),
            ];
            const sent = await Bot.sendGroupMsg(group.botId, group.groupId, message);
            if (!sent)
                throw new Error('日常提醒群消息发送失败');
            await CommissionReminderSettingDB.update({ last_success_at: dayjs().format('YYYY-MM-DD HH:mm:ss') }, { where: { bot_id: group.botId, group_id: group.groupId, [Op.or]: group.pending } });
        }
        catch (error) {
            logger.warn(`[mhy-plugin] 日常提醒群 ${group.botId}:${group.groupId} 发送失败`, error);
        }
    }
}
