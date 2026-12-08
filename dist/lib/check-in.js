var __rewriteRelativeImportExtension = (this && this.__rewriteRelativeImportExtension) || function (path, preserveJsx) {
    if (typeof path === "string" && /^\.\.?\//.test(path)) {
        return path.replace(/\.(tsx)$|((?:\.d)?)((?:\.[^./]+?)?)\.([cm]?)ts$/i, function (m, tsx, d, ext, cm) {
            return tsx ? preserveJsx ? ".jsx" : ".js" : d && (!ext || !cm) ? m : (d + ext + "." + cm.toLowerCase() + "js");
        });
    }
    return path;
};
import dayjs from 'dayjs';
import { fileURLToPath } from 'node:url';
import { AutoSignSettingDB, MysUserDB, SignRecordDB, UserDB, writeTransaction } from '../db/index.js';
import { getAccounts } from './accounts.js';
import { getServer, request } from './request.js';
const running = new Set();
/** 签到游戏及图片中的展示顺序。 */
export const signGames = ['gs', 'sr', 'zzz', 'bh3'];
export const gameNames = {
    gs: '原神',
    sr: '崩坏：星穹铁道',
    zzz: '绝区零',
    bh3: '崩坏3',
};
const rendererUrl = new URL('../../../../lib/renderer/loader.js', import.meta.url);
const templateFile = fileURLToPath(new URL('../../resources/check-in/index.html', import.meta.url));
/** 游戏图标目录，模板生成在 temp/html 下，用绝对 file 地址引用。 */
const iconDir = new URL('../../resources/check-in/icons/', import.meta.url).href;
/** 将异常转为文本。
 * @param error 异常
 * @returns 错误信息
 */
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
/** 查询账号在指定游戏下的签到角色；崩坏3 的 UID 无法推出服务器，每次实时查询米游社角色列表。
 * @param account 米游社账号
 * @param game 游戏
 * @returns 角色及服务器
 */
async function accountRoles(account, game) {
    const ltuid = String(account.ltuid);
    if (game !== 'bh3')
        return (account.uids[game] || []).map(uid => ({ ltuid, uid, region: getServer(uid, game) }));
    const result = await request('bh3Roles', { game, uid: '', accountId: ltuid }, {});
    if (result.retcode !== 0)
        throw new Error(result.message || `崩坏3角色查询失败：${result.retcode}`);
    return (result.data?.list || [])
        .filter(role => role.game_biz === 'bh3_cn')
        .map(role => ({ ltuid, uid: String(role.game_uid), region: role.region }));
}
/** 设置账号的对应游戏签到开关，已处于目标状态的账号不写库。
 * @param ltuids 拥有该游戏角色的米游社账号 ID
 * @param game 游戏
 * @param enabled 是否开启
 * @returns 设置完成
 */
async function setAutoSign(ltuids, game, enabled) {
    await writeTransaction(async (transaction) => {
        for (const ltuid of ltuids) {
            const setting = await AutoSignSettingDB.findOne({ where: { ltuid, game }, transaction });
            if ((setting?.enabled ?? false) !== enabled)
                await AutoSignSettingDB.upsert({ ltuid, game, enabled }, { transaction });
        }
    });
}
/** 为一个角色执行签到；自动任务遇到当天任意记录即跳过，手动触发可重试当天记录。
 * @param ltuid 米游社账号 ID
 * @param game 游戏
 * @param uid 游戏角色 UID
 * @param region 角色服务器
 * @param manual 是否用户手动触发
 * @returns 签到结果日志文本
 */
async function signRole(ltuid, game, uid, region, manual) {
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
            if (!account?.ck || (game !== 'bh3' && !account.uids[game]?.includes(uid)))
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
                    if (risk &&
                        typeof risk === 'object' &&
                        !Array.isArray(risk) &&
                        (risk.challenge || risk.gt || Number(risk.risk_code || 0) !== 0))
                        throw new Error('签到需要验证，请完成米游社验证后重新发送 #签到');
                    if (!data ||
                        data.challenge ||
                        data.gt ||
                        Number(data.success || 0) !== 0 ||
                        Number(data.risk_code || 0) !== 0)
                        throw new Error('签到需要验证，请完成米游社验证后重新发送 #签到');
                    record.status = 'success';
                    message = '签到成功';
                    days += 1;
                }
            }
            const summary = { days };
            message += `，本月累计 ${days} 天`;
            try {
                const home = await request('bbs_sign_home', context, {});
                result.home = home;
                const awards = home.data?.awards;
                const award = Array.isArray(awards) ? awards[days - 1] : undefined;
                if (home.retcode === 0 && award && typeof award === 'object' && !Array.isArray(award)) {
                    summary.award = {
                        name: String(award.name ?? ''),
                        cnt: Number(award.cnt ?? 0),
                        icon: String(award.icon ?? ''),
                    };
                    message += `，奖励：${award.name} × ${award.cnt}`;
                }
                else
                    message += `（奖励信息获取失败：${home.message}）`;
            }
            catch (error) {
                result.reward_error = errorText(error);
                message += `（奖励信息获取失败：${result.reward_error}）`;
            }
            result.summary = summary;
        }
        catch (error) {
            record.status = 'failed';
            result.error = errorText(error);
            message = `签到失败：${result.error}`;
        }
        record.result = JSON.stringify(result);
        await writeTransaction(async (transaction) => {
            await record.save({ transaction });
        });
        return `${label}：${message}`;
    }
    finally {
        running.delete(key);
    }
}
/** 读取签到记录 result 中的摘要和错误，旧记录或损坏数据返回空对象。
 * @param raw result 字段
 * @returns 摘要和错误
 */
function parseResult(raw) {
    try {
        const data = JSON.parse(raw || '{}');
        return data && typeof data === 'object' ? data : {};
    }
    catch {
        return {};
    }
}
/** 处理发送者全部账号的四个游戏签到：可同时设置自动签到开关，按模式签到后读取当天记录。
 * @param userId 发送者 ID
 * @param mode 签到模式
 * @param autoSign 要设置的自动签到开关，不传时不修改
 * @returns 签到结果，没有绑定账号时为 undefined
 */
export async function checkIn(userId, mode, autoSign) {
    const accounts = await getAccounts(userId);
    if (!accounts.length)
        return undefined;
    const collected = [];
    for (const game of signGames) {
        const roles = [];
        const errors = [];
        const seen = new Set();
        for (const account of accounts) {
            try {
                for (const role of await accountRoles(account, game)) {
                    const key = `${role.region}:${role.uid}`;
                    if (seen.has(key))
                        continue;
                    seen.add(key);
                    roles.push(role);
                }
            }
            catch (error) {
                errors.push(`米游社账号 ${account.ltuid} 角色查询失败：${errorText(error)}`);
            }
        }
        const owners = [...new Set(roles.map(role => role.ltuid))];
        if (autoSign !== undefined && owners.length)
            await setAutoSign(owners, game, autoSign);
        collected.push({ game, roles, owners, error: errors.join('\n') || undefined });
    }
    const date = dayjs().format('YYYY-MM-DD');
    for (const { game, roles } of collected) {
        for (const role of roles) {
            if (mode === 'none')
                break;
            if (mode === 'unsigned') {
                const record = await SignRecordDB.findOne({
                    where: { game, region: role.region, uid: role.uid, sign_date: date },
                });
                if (record && ['success', 'already_signed'].includes(record.status))
                    continue;
            }
            try {
                logger.mark(await signRole(role.ltuid, game, role.uid, role.region, true));
            }
            catch (error) {
                logger.error(`[mhy-plugin] 签到 ${game}/${role.uid} 执行失败`, error);
            }
        }
    }
    // 签到期间凭据有效标识可能变化，重新读取账号。
    const current = new Map((await getAccounts(userId)).map(account => [String(account.ltuid), account]));
    const groups = [];
    for (const { game, roles, owners, error } of collected) {
        const rows = [];
        for (const role of roles) {
            const account = current.get(role.ltuid);
            const record = await SignRecordDB.findOne({
                where: { game, region: role.region, uid: role.uid, sign_date: date },
            });
            const result = parseResult(record?.result);
            rows.push({
                uid: role.uid,
                status: record?.status ?? 'none',
                summary: result.summary,
                error: record?.status === 'failed' ? result.error : undefined,
                unbound: !account?.bound_device,
                invalid: account ? !account.ck_valid : false,
            });
        }
        const enabled = owners.length
            ? (await AutoSignSettingDB.findAll({ where: { ltuid: owners, game } })).filter(setting => setting.enabled).length
            : 0;
        groups.push({
            game,
            roles: rows,
            auto: !enabled ? 'off' : enabled === owners.length ? 'on' : 'partial',
            error,
        });
    }
    return { accounts: accounts.length, groups };
}
const statusView = {
    success: { cls: 'ok', text: '签到成功' },
    already_signed: { cls: 'done', text: '今天已签到' },
    failed: { cls: 'fail', text: '签到失败' },
    running: { cls: 'off', text: '签到中' },
    none: { cls: 'off', text: '未签到' },
};
/** 用 shotium 将签到结果渲染为图片；模板不执行脚本，数据全部由 art-template 填充。
 * @param report 签到结果
 * @param title 图片标题
 * @returns 图片消息段
 */
export async function renderCheckIn(report, title) {
    const roles = report.groups.flatMap(group => group.roles);
    const count = (status) => roles.filter(role => role.status === status).length;
    const now = dayjs();
    const data = {
        title,
        eyebrow: title === '每日签到' ? 'DAILY CHECK-IN' : 'AUTO CHECK-IN',
        date: `${now.month() + 1}月${now.date()}日 星期${'日一二三四五六'[now.day()]}`,
        accounts: `${report.accounts} 个米游社账号`,
        counts: { success: count('success'), done: count('already_signed'), fail: count('failed') },
        groups: report.groups.map(group => ({
            game: group.game,
            name: gameNames[group.game],
            icon: `${iconDir}${group.game}.png`,
            count: group.roles.length ? `${group.roles.length} 个角色` : '未绑定角色',
            empty: !group.roles.length && !group.error,
            auto: group.roles.length ? group.auto : '',
            autoText: group.auto === 'partial' ? '部分开启' : '自动签到',
            error: group.error,
            roles: group.roles.map(role => {
                const award = role.summary?.award;
                const days = role.summary ? `本月累计 ${role.summary.days} 天` : '';
                return {
                    uid: role.uid,
                    status: statusView[role.status],
                    failed: role.status === 'failed',
                    icon: award?.icon || '',
                    award: award ? `${award.name} × ${award.cnt}` : '',
                    days,
                    note: role.status === 'failed'
                        ? role.error || '签到失败'
                        : role.status === 'none'
                            ? '今天还没有签到'
                            : role.status === 'running'
                                ? '签到正在执行'
                                : award
                                    ? ''
                                    : days || '奖励信息获取失败',
                    unbound: role.unbound,
                    invalid: role.invalid,
                };
            }),
        })),
    };
    const { default: loader } = await import(__rewriteRelativeImportExtension(rendererUrl.href));
    const shotium = loader.renderers.get('shotium');
    if (!shotium)
        throw new Error('未加载 shotium 渲染后端');
    const image = await shotium.screenshot('mhy-plugin/check-in', {
        tplFile: templateFile,
        viewport: { width: 540, height: 960 },
        scale: 2,
        ...data,
    });
    if (!image)
        throw new Error('签到图片生成失败');
    return segment.image(image);
}
/** 执行每日自动签到，跳过凭据已失效的账号，逐角色隔离错误且不重试。
 * @returns 执行完成
 */
export async function runAutoSign() {
    const linked = new Set((await UserDB.findAll()).flatMap(user => (user.ltuids || '').split(',')));
    for (const setting of await AutoSignSettingDB.findAll({ where: { enabled: true } })) {
        if (!linked.has(String(setting.ltuid)))
            continue;
        if (!signGames.includes(setting.game))
            continue;
        const account = await MysUserDB.findByPk(setting.ltuid);
        if (!account)
            continue;
        if (!account.ck_valid) {
            logger.mark(`[mhy-plugin] 米游社账号 ${setting.ltuid} 凭据已失效，跳过${gameNames[setting.game]}自动签到`);
            continue;
        }
        let roles;
        try {
            roles = await accountRoles(account, setting.game);
        }
        catch (error) {
            logger.error(`[mhy-plugin] 自动签到 ${setting.game}/${setting.ltuid} 角色查询失败`, error);
            continue;
        }
        for (const role of roles) {
            try {
                // 执行前重新检查开关和凭据，允许排队期间关闭，前一个角色判定凭据失效后不再请求。
                await setting.reload();
                if (!setting.enabled)
                    break;
                const latest = await MysUserDB.findByPk(setting.ltuid, { attributes: ['ck_valid'] });
                if (!latest?.ck_valid) {
                    logger.mark(`[mhy-plugin] 米游社账号 ${setting.ltuid} 凭据已失效，跳过${gameNames[setting.game]}自动签到`);
                    break;
                }
                logger.mark(await signRole(role.ltuid, setting.game, role.uid, role.region, false));
            }
            catch (error) {
                logger.error(`[mhy-plugin] 自动签到 ${setting.game}/${role.uid} 执行失败`, error);
            }
        }
    }
}
