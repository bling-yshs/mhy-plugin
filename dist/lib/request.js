import { createHash } from 'node:crypto';
import fetch from './fetch.js';
import { createDs, createSignDs } from './sign.js';
import { accountIdFromCookie, resolveAccount } from './accounts.js';
import { MysUserDB } from '../db/index.js';
import { ensureDevice, refreshDevice, registerDeviceSession } from './devices.js';
const aliases = {
    zzzNote: 'dailyNote',
    zzzIndex: 'index',
    zzzAvatarList: 'character',
    zzzBuddyList: 'buddy',
};
const core = new Set([
    'bbs_sign_info',
    'bbs_sign_home',
    'bbs_sign',
    'index',
    'dailyNote',
    'character',
    'characterDetail',
    'avatarInfo',
    'basicInfo',
    'ys_ledger',
    'detail',
    'avatarSkill',
    'spiralAbyss',
    'role_combat',
    'hard_challenge',
    'hard_challenge_popularity',
    'zzzAvatarInfo',
    'zzzExplorationDetail',
    'buddy',
    'getFp',
    'zzzUser',
    'bh3Roles',
    'hygRoles',
]);
const fingerprints = new Map();
/** 判断旧操作是否属于当前迁移范围。
 * @param operation 原有操作名
 * @returns 是否接管
 */
export function handlesOperation(operation) {
    return core.has(aliases[operation] || operation);
}
/** 判断游戏是否仅接入国服签到，角色和区服由米游社实时提供。
 * @param game 游戏标识
 * @returns 是否仅接入签到
 */
export function isSignOnlyGame(game) {
    return game === 'bh3' || game === 'hyg';
}
/** 根据旧 UID 规则确定区服。
 * @param uid 游戏 UID
 * @param game 游戏标识
 * @returns 区服
 */
export function getServer(uid, game) {
    if (game === 'zzz')
        return uid.length < 10
            ? 'prod_gf_cn'
            : { '10': 'prod_gf_us', '15': 'prod_gf_eu', '13': 'prod_gf_jp', '17': 'prod_gf_sg' }[uid.slice(0, -8)] || 'prod_gf_cn';
    const index = { '5': 1, '6': 2, '7': 3, '8': 4, '18': 4, '9': 5 }[uid.slice(0, -8)] || 0;
    return (game === 'gs'
        ? ['cn_gf01', 'cn_qd01', 'os_usa', 'os_euro', 'os_asia', 'os_cht']
        : [
            'prod_gf_cn',
            'prod_qd_cn',
            'prod_official_usa',
            'prod_official_euro',
            'prod_official_asia',
            'prod_official_cht',
        ])[index];
}
/** 构造类型明确的游戏查询，响应数据原样交还调用方。
 * @param operation 游戏操作名
 * @param context 账号和角色上下文
 * @param params 接口参数
 * @returns 完整米哈游响应
 */
export async function request(operation, context, params) {
    return execute(operation, context, params);
}
/** 判断响应是否为登录失效，判定规则与 genshin checkCode 一致。
 * @param result 米哈游响应
 * @returns 是否登录失效
 */
function isLoginExpired(result) {
    return ([-1, -100, 1001, 10001, 10103].includes(Number(result.retcode)) &&
        /(登录|login)/i.test(result.message || ''));
}
/** 发送兼容端点；国服账号返回登录失效时用 SToken 自动刷新 CK 并重试一次。
 * @param operation 原插件接口名
 * @param context 角色与账号上下文
 * @param params 原接口参数
 * @param probe 测试请求覆盖项
 * @returns 未转换的原始响应
 */
export async function execute(operation, context, params = {}, probe = {}) {
    const result = await executeOnce(operation, context, params, probe);
    if (!isLoginExpired(result))
        return result;
    if (!isSignOnlyGame(context.game)) {
        const server = context.server || getServer(String(context.uid), context.game);
        if (!/cn_|_cn/.test(server))
            return result;
    }
    let accountId = String(context.accountId || accountIdFromCookie(context.cookie) || '');
    if (!accountId && context.userId && !context.cookie && !isSignOnlyGame(context.game))
        accountId = String((await resolveAccount(context.userId, context.game))?.ltuid || '');
    if (!accountId)
        return result;
    const { autoRefreshAccountCookie } = await import('./stoken.js');
    if (!(await autoRefreshAccountCookie(accountId)))
        return result;
    return executeOnce(operation, context, params, probe);
}
/** 发送兼容端点，统一签名、凭据及设备管理。
 * @param operation 原插件接口名
 * @param context 角色与账号上下文
 * @param params 原接口参数
 * @param probe 测试请求覆盖项
 * @returns 未转换的原始响应
 */
async function executeOnce(operation, context, params = {}, probe = {}) {
    const op = aliases[operation] || operation;
    if (!core.has(op))
        throw new Error(`尚未接管接口：${operation}`);
    const game = context.game;
    const uid = String(context.uid);
    const signOnly = isSignOnlyGame(game);
    const server = context.server || (signOnly ? '' : getServer(uid, game));
    const cn = signOnly || /cn_|_cn/.test(server);
    const isSign = ['bbs_sign_info', 'bbs_sign_home', 'bbs_sign'].includes(op);
    if (isSign && !cn)
        throw new Error('当前签到仅支持国服');
    const suppliedId = accountIdFromCookie(context.cookie);
    if (context.accountId && suppliedId && String(context.accountId) !== suppliedId)
        throw new Error('请求的账号与登录账号不一致');
    let account = context.accountId || suppliedId
        ? await MysUserDB.findByPk(context.accountId || suppliedId)
        : undefined;
    if (!account && context.userId && !context.cookie && !signOnly)
        account = await resolveAccount(context.userId, game);
    const cookie = account?.ck || context.cookie;
    if (!cookie)
        throw new Error('请先发送 #扫码登录');
    const accountId = account ? String(account.ltuid) : suppliedId;
    let device = accountId ? await ensureDevice(accountId) : undefined;
    if (!device) {
        const deviceId = account?.device ||
            context.device ||
            `Yz-${createHash('md5')
                .update(accountId || uid)
                .digest('hex')
                .slice(0, 16)}`;
        const key = `${cn}:${deviceId}`;
        const cached = fingerprints.get(key);
        if (cached && cached.expires > Date.now())
            device = cached.device;
        else {
            device = await refreshDevice({
                device_id: deviceId,
                android: {
                    deviceName: 'J9110',
                    deviceBoard: 'msmnile',
                    deviceModel: 'J9110',
                    oaid: deviceId,
                    androidVersion: '11',
                    deviceFingerprint: 'Sony/J9110/J9110:11/55.2.A.4.332/055002A004033203408384484:user/release-keys',
                    deviceProduct: 'J9110',
                },
            }, !cn);
            fingerprints.set(key, { device, expires: Date.now() + 7 * 86400000 });
        }
    }
    if (op === 'getFp') {
        if (context.profile === 'zzz' && cn)
            await registerDeviceSession(cookie, device);
        return { retcode: 0, message: 'OK', data: { device_fp: device.device_fp } };
    }
    const zzzProfile = context.profile === 'zzz' || operation.startsWith('zzz');
    const host = cn
        ? 'https://api-takumi-record.mihoyo.com'
        : game === 'zzz'
            ? zzzProfile
                ? 'https://sg-act-public-api.hoyolab.com'
                : 'https://sg-act-nap-api.hoyolab.com'
            : 'https://bbs-api-os.hoyolab.com';
    let prefix = game === 'zzz'
        ? '/event/game_record_zzz/api/zzz'
        : `/game_record/app/${game === 'gs' ? 'genshin' : 'hkrpg'}/api`;
    const paths = {
        index: 'index',
        dailyNote: game === 'gs' ? 'dailyNote' : 'note',
        character: game === 'gs' ? 'character/list' : 'avatar/basic',
        characterDetail: 'character/detail',
        avatarInfo: 'avatar/info',
        basicInfo: game === 'gs' ? 'gcg/basicInfo' : 'role/basicInfo',
        spiralAbyss: game === 'gs' ? 'spiralAbyss' : 'challenge',
        role_combat: 'role_combat',
        hard_challenge: 'hard_challenge',
        hard_challenge_popularity: 'hard_challenge/popularity',
        zzzAvatarInfo: 'avatar/info',
        zzzExplorationDetail: 'exploration_detail',
        buddy: 'buddy/info',
    };
    const query = new URLSearchParams();
    if ((zzzProfile && op !== 'dailyNote' && op !== 'zzzExplorationDetail') ||
        (!cn && game === 'zzz' && op !== 'dailyNote'))
        query.set('lang', 'zh-cn');
    if (op === 'avatarInfo')
        query.set('need_wiki', String(params.need_wiki ?? true));
    if (op === 'zzzExplorationDetail') {
        query.set('uid', uid);
        query.set('region', server);
    }
    else {
        query.set('role_id', uid);
        query.set('server', server);
    }
    if (op === 'zzzAvatarInfo')
        query.set('need_wiki', String(params.need_wiki ?? false));
    if (op === 'spiralAbyss' || op === 'role_combat' || op === 'hard_challenge') {
        if (op === 'spiralAbyss')
            query.set('schedule_type', String(params.schedule_type || 1));
        if (op === 'role_combat' || op === 'hard_challenge')
            query.set('need_detail', String(params.need_detail ?? true));
        for (const key of ['schedule_type', 'need_detail', 'need_all']) {
            if (params[key] !== undefined)
                query.set(key, String(params[key]));
        }
        if (op === 'role_combat' && params.active !== undefined)
            query.set('active', String(params.active));
    }
    if (params.avatar_list_type !== undefined)
        query.set('avatar_list_type', String(params.avatar_list_type));
    if (params.id_list)
        for (const id of params.id_list)
            query.append('id_list[]', String(id));
    let url = `${host}${prefix}/${paths[op]}`;
    if (op === 'ys_ledger' || op === 'detail' || op === 'avatarSkill') {
        if (game === 'zzz' || (op === 'avatarSkill' && game !== 'gs'))
            throw new Error(`游戏 ${game} 不支持接口：${operation}`);
        for (const key of [...query.keys()])
            query.delete(key);
        const eventHost = cn ? 'https://api-takumi.mihoyo.com' : 'https://sg-public-api.hoyolab.com';
        if (op === 'ys_ledger') {
            if (params.month === undefined)
                throw new Error('缺少 month');
            query.set('month', String(params.month));
            if (game === 'gs' && cn) {
                url = 'https://hk4e-api.mihoyo.com/event/ys_ledger/monthInfo';
                query.set('bind_uid', uid);
                query.set('bind_region', server);
            }
            else {
                url =
                    game === 'gs'
                        ? 'https://sg-hk4e-api.hoyolab.com/event/ysledgeros/month_info'
                        : `${eventHost}/event/srledger/month_info`;
                query.set('lang', 'zh-cn');
                query.set('role_id', uid);
                query.set('server', server);
            }
        }
        else {
            if (params.avatar_id === undefined)
                throw new Error('缺少 avatar_id');
            if (game === 'sr') {
                url = `${eventHost}/event/rpgcalc/avatar/detail`;
                query.set('game', 'hkrpg');
                query.set('lang', 'zh-cn');
                query.set('item_id', String(params.avatar_id));
                query.set('tab_from', String(params.tab_from ?? 'TabOwned'));
                query.set('change_target_level', '0');
            }
            else {
                const calculator = cn ? 'e20200928calculate/v1' : 'calculateos';
                const path = op === 'detail' ? 'sync/avatar/detail' : cn ? 'avatarSkill/list' : 'avatar/skill_list';
                url = `${eventHost}/event/${calculator}/${path}`;
                if (!cn)
                    query.set('lang', 'zh-cn');
                query.set('avatar_id', String(params.avatar_id));
            }
            if (op === 'detail') {
                query.set('uid', uid);
                query.set('region', server);
            }
        }
    }
    if (params.query) {
        const entries = typeof params.query === 'string'
            ? new URLSearchParams(params.query)
            : Object.entries(params.query);
        for (const [key, value] of entries) {
            if (value === undefined)
                continue;
            if (Array.isArray(value)) {
                query.delete(key);
                query.delete(`${key}[]`);
                for (const item of value)
                    query.append(`${key}[]`, String(item));
            }
            else
                query.set(key, value === null ? '' : String(value));
        }
    }
    let body = '';
    if (game === 'gs' && (op === 'character' || op === 'characterDetail')) {
        if (op === 'characterDetail' && !Array.isArray(params.character_ids))
            throw new Error('缺少 character_ids');
        body = JSON.stringify({
            role_id: uid,
            server,
            ...(op === 'characterDetail' ? { character_ids: params.character_ids } : {}),
        });
        for (const key of [...query.keys()])
            query.delete(key);
    }
    if (op === 'zzzUser') {
        prefix = cn ? 'https://api-takumi.mihoyo.com' : 'https://sg-public-api.hoyolab.com';
        url = `${prefix}/binding/api/getUserGameRolesByCookie`;
        for (const key of [...query.keys()])
            query.delete(key);
        query.set('game_biz', cn ? 'nap_cn' : 'nap_global');
        query.set('region', server);
        query.set('game_uid', uid);
    }
    if (op === 'bh3Roles' || op === 'hygRoles') {
        url = 'https://api-takumi.mihoyo.com/binding/api/getUserGameRolesByCookie';
        for (const key of [...query.keys()])
            query.delete(key);
        query.set('game_biz', op === 'hygRoles' ? 'hyg_cn' : 'bh3_cn');
    }
    if (isSign) {
        const actId = {
            gs: 'e202311201442471',
            sr: 'e202304121516551',
            zzz: 'e202406242138391',
            bh3: 'e202306201626331',
            hyg: 'e202611241658231',
        }[game];
        const action = op === 'bbs_sign' ? 'sign' : op === 'bbs_sign_info' ? 'info' : 'home';
        const path = game === 'hyg' ? 'luna/hyg' : 'luna';
        url = `https://api-takumi.mihoyo.com/event/${path}/${action}`;
        for (const key of [...query.keys()])
            query.delete(key);
        const fields = { act_id: actId, region: server, uid, lang: 'zh-cn' };
        if (op === 'bbs_sign')
            body = JSON.stringify(fields);
        else
            for (const [key, value] of Object.entries(fields))
                query.set(key, value);
    }
    if (probe.body !== undefined) {
        const fields = body ? JSON.parse(body) : null;
        body = JSON.stringify(fields && typeof fields === 'object' && !Array.isArray(fields) &&
            probe.body && typeof probe.body === 'object' && !Array.isArray(probe.body)
            ? { ...fields, ...probe.body }
            : probe.body);
    }
    const method = probe.method || (body ? 'POST' : 'GET');
    if (method === 'GET' && body)
        throw new Error('GET 请求不能携带 body');
    const q = query.toString();
    const version = zzzProfile ? (cn ? '2.73.1' : '2.57.1') : cn ? '2.40.1' : '2.55.0';
    const headers = new Headers(params.headers);
    headers.set('Cookie', cookie);
    headers.set('x-rpc-app_version', version);
    headers.set('x-rpc-client_type', zzzProfile || !cn ? '2' : '5');
    headers.set('x-rpc-device_id', device.device_id);
    if (device.device_fp)
        headers.set('x-rpc-device_fp', device.device_fp);
    if (!headers.has('User-Agent'))
        headers.set('User-Agent', `Mozilla/5.0 (Linux; Android ${device.android?.androidVersion || '12'}; ${device.android?.deviceModel || device.device_id}) AppleWebKit/537.36 Mobile Safari/537.36 ${cn ? 'miHoYoBBS' : 'miHoYoBBSOversea'}/${version}`);
    headers.set('Referer', cn
        ? zzzProfile
            ? 'https://act.mihoyo.com/'
            : 'https://webstatic.mihoyo.com/'
        : 'https://act.hoyolab.com/');
    if (zzzProfile) {
        headers.set('Origin', cn ? 'https://act.mihoyo.com' : 'https://act.hoyolab.com');
        headers.set('x-rpc-sys_version', device.android?.androidVersion || '12');
        headers.set('x-rpc-channel', 'mihoyo');
        if (device.android) {
            headers.set('x-rpc-device_name', `${device.android.deviceFingerprint?.split('/')[0]} ${device.android.deviceModel}`);
            headers.set('x-rpc-device_model', device.android.deviceModel);
            headers.set('x-rpc-csm_source', 'myself');
        }
    }
    headers.set('DS', createDs(q, body, cn ? undefined : 'okr4obncj8bw5a65hbnn5oo6ixjc3l9w'));
    if (isSign) {
        headers.set('DS', createSignDs());
        headers.set('Origin', 'https://act.mihoyo.com');
        headers.set('Referer', 'https://act.mihoyo.com');
        headers.set('X-Requested-With', 'com.mihoyo.hyperion');
        if (game === 'gs' || game === 'zzz' || game === 'hyg')
            headers.set('x-rpc-signgame', game === 'gs' ? 'hk4e' : game);
    }
    if (body)
        headers.set('Content-Type', 'application/json');
    const signal = context.signal
        ? AbortSignal.any([context.signal, AbortSignal.timeout(10000)])
        : AbortSignal.timeout(10000);
    const response = await fetch(q ? `${url}?${q}` : url, {
        method,
        headers,
        body: body || undefined,
        signal,
    }, probe.history);
    if (isSign) {
        const raw = await response.text();
        if (!response.ok)
            throw new Error(`HTTP ${response.status}: ${raw}`);
        try {
            return JSON.parse(raw);
        }
        catch {
            throw new Error(`签到响应非 JSON：${raw}`);
        }
    }
    if (!response.ok)
        throw new Error(`米游社请求失败：HTTP ${response.status}`);
    return (await response.json());
}
/** 兼容原神 getData 的缓存和 api 字段，保留完整响应。
 * @param api 旧请求实例
 * @param type 旧操作名
 * @param data 旧参数
 * @param cached 是否写查询缓存
 * @returns 原响应或 false
 */
export async function legacyGetData(api, type, data = {}, cached = false) {
    const game = type.startsWith('zzz') ? 'zzz' : api.game || 'gs';
    const isSign = ['bbs_sign_info', 'bbs_sign_home', 'bbs_sign'].includes(type);
    const account = await MysUserDB.findByPk(accountIdFromCookie(api.cookie) || '0');
    const hash = createHash('sha256')
        .update(JSON.stringify([game, api.uid, type, data, account?.ck || api.cookie, account?.bound_device]))
        .digest('hex');
    const cacheKey = `mhy:query:${hash}`;
    try {
        const hit = !isSign && globalThis.redis && (await redis.get(cacheKey));
        if (hit)
            return JSON.parse(hit);
        const result = await execute(type, {
            game,
            uid: String(api.uid),
            server: api.server,
            cookie: api.cookie,
            device: api._device,
            profile: type.startsWith('zzz') ? 'zzz' : 'genshin',
        }, data);
        result.api = type;
        if (!isSign && cached && result.retcode === 0 && globalThis.redis)
            await redis.setEx(cacheKey, api.cacheCd || 300, JSON.stringify(result));
        return result;
    }
    catch (error) {
        ;
        (globalThis.logger || console).error(`[mhy-plugin] ${type} 请求失败：${error instanceof Error ? error.message : '未知错误'}`);
        return false;
    }
}
/** 查询账号角色列表并保留原响应结构。
 * @param cookie 米游社 Cookie
 * @param serv 国服或国际服
 * @returns 完整角色响应或 false
 */
export async function getGameRoles(cookie, serv = 'mys') {
    const url = `${serv === 'hoyolab' ? 'https://sg-public-api.hoyolab.com' : 'https://api-takumi.mihoyo.com'}/binding/api/getUserGameRolesByCookie`;
    const response = await fetch(url, {
        headers: { Cookie: cookie },
        signal: AbortSignal.timeout(10000),
    });
    return response.ok ? (await response.json()) : false;
}
