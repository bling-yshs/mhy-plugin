import dayjs from 'dayjs';
import { AutoSignSettingDB, MysUserDB, SignRecordDB, UserDB, writeTransaction } from '../db/index.js';
import { getAccounts } from './accounts.js';
import { getServer, request } from './request.js';
import { Op } from 'sequelize';
const running = new Set();
export const gameNames = { gs: '原神', sr: '星铁', zzz: '绝区零' };
/** 设置发送者关联账号的对应游戏签到开关，已处于目标状态的账号不写库。
 * @param userId 发送者 ID
 * @param game 游戏
 * @param enabled 是否开启
 * @returns 本次变更的和原本已是目标状态的米游社账号 ID，没有该游戏账号时都为空
 */
export async function setAutoSign(userId, game, enabled) {
    const accounts = (await getAccounts(userId)).filter(account => account.uids[game]?.length);
    if (!accounts.length)
        return { changed: [], unchanged: [] };
    return writeTransaction(async (transaction) => {
        const changed = [];
        const unchanged = [];
        for (const account of accounts) {
            const ltuid = String(account.ltuid);
            const setting = await AutoSignSettingDB.findOne({ where: { ltuid, game }, transaction });
            if ((setting?.enabled ?? false) === enabled) {
                unchanged.push(ltuid);
                continue;
            }
            await AutoSignSettingDB.upsert({ ltuid, game, enabled }, { transaction });
            changed.push(ltuid);
        }
        return { changed, unchanged };
    });
}
/** 为一个角色执行签到；自动任务遇到当天任意记录即跳过，手动触发可重试当天记录。
 * @param ltuid 米游社账号 ID
 * @param game 游戏
 * @param uid 游戏角色 UID
 * @param manual 是否用户手动触发
 * @returns 面向用户的签到结果
 */
export async function signRole(ltuid, game, uid, manual) {
    const region = getServer(uid, game);
    const where = { game, region, uid, sign_date: dayjs().format('YYYY-MM-DD') };
    const key = JSON.stringify(where);
    const label = `${gameNames[game]} ${uid}`;
    if (running.has(key))
        return `${label}：签到正在执行`;
    running.add(key);
    try {
        const record = await writeTransaction(async (transaction) => {
            const existing = await SignRecordDB.findOne({ where, transaction });
            if (existing && !manual)
                return null;
            if (existing) {
                await existing.update({ ltuid, status: 'running', result: null }, { transaction });
                return existing;
            }
            return SignRecordDB.create({ ...where, ltuid, status: 'running' }, { transaction });
        });
        if (!record)
            return `${label}：今天已执行自动签到`;
        const result = {};
        let message = '';
        try {
            const account = await MysUserDB.findByPk(ltuid);
            if (!account?.ck || !account.uids[game]?.includes(uid))
                throw new Error('账号或角色绑定已变更，请重新绑定');
            const context = { game, uid, accountId: ltuid, server: region };
            const info = await request('bbs_sign_info', context, {});
            result.info = info;
            if (info.retcode !== 0)
                throw new Error(info.message || `签到状态查询失败：${info.retcode}`);
            if (typeof info.data?.is_sign !== 'boolean' || typeof info.data.total_sign_day !== 'number')
                throw new Error('签到状态响应缺少 is_sign 或 total_sign_day');
            let days = info.data.total_sign_day;
            if (info.data.is_sign) {
                record.status = 'already_signed';
                message = '今天已签到';
            }
            else {
                const sign = await request('bbs_sign', context, {});
                result.sign = sign;
                if (sign.retcode === -5003) {
                    record.status = 'already_signed';
                    message = '今天已签到';
                    days += 1;
                }
                else {
                    if (sign.retcode !== 0)
                        throw new Error(sign.message || `米游社返回 ${sign.retcode}`);
                    const data = sign.data;
                    const risk = data?.gt_result;
                    if (risk && typeof risk === 'object' && !Array.isArray(risk) && (risk.challenge || risk.gt || Number(risk.risk_code || 0) !== 0))
                        throw new Error('签到需要验证，请完成米游社验证后手动发送签到命令');
                    if (!data || data.challenge || data.gt || Number(data.success || 0) !== 0 || Number(data.risk_code || 0) !== 0)
                        throw new Error('签到需要验证，请完成米游社验证后手动发送签到命令');
                    record.status = 'success';
                    message = '签到成功';
                    days += 1;
                }
            }
            message += `，本月累计 ${days} 天`;
            try {
                const home = await request('bbs_sign_home', context, {});
                result.home = home;
                const awards = home.data?.awards;
                const award = Array.isArray(awards) ? awards[days - 1] : undefined;
                if (home.retcode === 0 && award && typeof award === 'object' && !Array.isArray(award))
                    message += `，奖励：${award.name} × ${award.cnt}`;
                else
                    message += `（奖励信息获取失败：${home.message}）`;
            }
            catch (error) {
                result.reward_error = error instanceof Error ? error.message : String(error);
                message += `（奖励信息获取失败：${result.reward_error}）`;
            }
        }
        catch (error) {
            record.status = 'failed';
            result.error = error instanceof Error ? error.message : String(error);
            message = `签到失败：${result.error}`;
        }
        record.result = JSON.stringify(result);
        await writeTransaction(async (transaction) => { await record.save({ transaction }); });
        return `${label}：${message}`;
    }
    finally {
        running.delete(key);
    }
}
/** 未绑定设备时的签到提示。
 * @param ltuid 米游社账号 ID
 * @returns 提示文本
 */
export function unboundDeviceHint(ltuid) {
    return `米游社账号 ${ltuid} 尚未绑定设备，签到可能不稳定，建议发送 #绑定设备帮助 完成绑定。`;
}
/** 为发送者全部绑定账号的指定游戏角色手动签到，未绑定设备的账号附带一次提示。
 * @param userId 发送者 ID
 * @param game 游戏
 * @returns 每个角色的签到结果
 */
export async function signUser(userId, game) {
    const messages = [];
    const hints = [];
    const seen = new Set();
    for (const account of await getAccounts(userId)) {
        const uids = (account.uids[game] || []).filter(uid => !seen.has(uid));
        for (const uid of uids) {
            seen.add(uid);
            messages.push(await signRole(String(account.ltuid), game, uid, true));
        }
        if (uids.length && !account.bound_device)
            hints.push(unboundDeviceHint(String(account.ltuid)));
    }
    return messages.length
        ? [...messages, ...hints]
        : [`没有绑定${gameNames[game]}角色的米游社账号，请先发送 #扫码登录`];
}
/** 为指定账号中当天尚未签到成功的游戏角色签到，当天已有成功或已签到记录的角色不再请求。
 * @param ltuids 米游社账号 ID
 * @param game 游戏
 * @returns 实际执行签到的角色结果
 */
export async function signUnsigned(ltuids, game) {
    const messages = [];
    const seen = new Set();
    const date = dayjs().format('YYYY-MM-DD');
    for (const ltuid of ltuids) {
        const account = await MysUserDB.findByPk(ltuid);
        for (const uid of account?.uids[game] || []) {
            if (seen.has(uid))
                continue;
            seen.add(uid);
            const record = await SignRecordDB.findOne({
                where: { game, region: getServer(uid, game), uid, sign_date: date },
            });
            if (record && ['success', 'already_signed'].includes(record.status))
                continue;
            messages.push(await signRole(ltuid, game, uid, true));
        }
    }
    return messages;
}
/** 连续三个自然日的记录全部失败时关闭账号对应游戏的自动签到。
 * @param setting 自动签到设置
 * @returns 是否已关闭
 */
async function stopFailedAutoSign(setting) {
    return writeTransaction(async (transaction) => {
        await setting.reload({ transaction });
        if (!setting.enabled)
            return true;
        const records = await SignRecordDB.findAll({
            attributes: ['sign_date', 'status'],
            where: {
                ltuid: setting.ltuid,
                game: setting.game,
                updated_at: { [Op.gte]: setting.getDataValue('updated_at') },
            },
            order: [['sign_date', 'DESC']],
            transaction,
        });
        const dates = [...new Set(records.map(record => record.sign_date))].slice(0, 3);
        if (dates.length < 3)
            return false;
        for (let index = 0; index < dates.length; index++) {
            if (Date.parse(dates[0]) - Date.parse(dates[index]) !== index * 86400000)
                return false;
            if (records.some(record => record.sign_date === dates[index] && record.status !== 'failed'))
                return false;
        }
        await setting.update({ enabled: false }, { transaction });
        logger.mark(`[mhy-plugin] 米游社账号 ${setting.ltuid} ${gameNames[setting.game]}连续三天签到失败，已关闭自动签到`);
        return true;
    });
}
/** 执行每日自动签到，连续三天失败关闭开关，逐角色隔离错误且不重试。
 * @returns 执行完成
 */
export async function runAutoSign() {
    const linked = new Set((await UserDB.findAll()).flatMap(user => (user.ltuids || '').split(',')));
    for (const setting of await AutoSignSettingDB.findAll({ where: { enabled: true } })) {
        if (!linked.has(String(setting.ltuid)))
            continue;
        if (!['gs', 'sr', 'zzz'].includes(setting.game))
            continue;
        if (await stopFailedAutoSign(setting))
            continue;
        const account = await MysUserDB.findByPk(setting.ltuid);
        for (const uid of account?.uids[setting.game] || []) {
            try {
                // 执行前重新检查开关，允许排队期间关闭。
                await setting.reload();
                if (!setting.enabled)
                    break;
                logger.mark(await signRole(String(setting.ltuid), setting.game, uid, false));
            }
            catch (error) {
                logger.error(`[mhy-plugin] 自动签到 ${setting.game}/${uid} 执行失败`, error);
            }
        }
        await stopFailedAutoSign(setting);
    }
}
/** 查询发送者关联账号的三游戏自动签到开关。
 * @param userId 发送者 ID
 * @returns 状态文本
 */
export async function getSignStatus(userId) {
    const lines = [];
    for (const account of await getAccounts(userId)) {
        const settings = await AutoSignSettingDB.findAll({ where: { ltuid: String(account.ltuid) } });
        const switches = [];
        for (const game of ['gs', 'sr', 'zzz']) {
            const setting = settings.find(item => item.game === game);
            switches.push(`${gameNames[game]}: ${setting?.enabled ? '开' : '关'}`);
        }
        lines.push(`米游社账号 ${account.ltuid} 自动签到状态\n${switches.join(' | ')}`);
    }
    return lines.join('\n\n') || '请先发送 #扫码登录';
}
