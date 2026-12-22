import { QrLoginCancelledError, startLogin, waitForLogin } from '../lib/mihoyo-qr-login.js';
const AVATAR_BORDER = 2;
// 100 像素包含两侧白边。
const AVATAR_SIZE = 100 - 2 * AVATAR_BORDER;
export class MhyQrLogin extends plugin {
    /** 注册扫码命令。
     * @returns 命令实例
     */
    constructor() {
        super({
            name: '[mhy-plugin]扫码登录',
            dsc: '扫码绑定米游社账号',
            event: 'message',
            priority: 100,
            rule: [{ reg: '^#扫码登录$', fnc: 'qrLogin' }],
        });
    }
    /** 发送登录二维码，流程结束后撤回二维码，绑定成功后列出角色 UID。
     * @returns 是否处理
     */
    async qrLogin() {
        const userId = String(this.e.mainUserId || this.e.originalUserId || this.e.user_id);
        const qq = String(this.e.originalUserId || this.e.user_id);
        let session;
        try {
            session = await startLogin(userId);
            const { signal } = session.state;
            let image = session.image;
            if (/^\d+$/.test(qq)) {
                try {
                    const avatar = await fetch(`https://q.qlogo.cn/g?b=qq&s=0&nk=${qq}`, {
                        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
                    });
                    const contentType = avatar.headers.get('content-type')?.split(';', 1)[0]?.trim();
                    if (avatar.ok && contentType && /^image\/(jpeg|png|webp|gif)$/.test(contentType)) {
                        const avatarData = Buffer.from(await avatar.arrayBuffer());
                        const { default: sharp } = await import('sharp');
                        signal.throwIfAborted();
                        const resizedAvatar = await sharp(avatarData)
                            .autoOrient()
                            .resize(AVATAR_SIZE, AVATAR_SIZE, { fit: 'inside' })
                            .extend({
                            top: AVATAR_BORDER,
                            bottom: AVATAR_BORDER,
                            left: AVATAR_BORDER,
                            right: AVATAR_BORDER,
                            background: '#fff',
                        })
                            .png()
                            .toBuffer();
                        image = await sharp(image)
                            .composite([{ input: resizedAvatar, gravity: 'centre' }])
                            .toBuffer();
                    }
                }
                catch {
                    signal.throwIfAborted();
                }
            }
            signal.throwIfAborted();
            const qrMessage = await this.reply([
                segment.image(image),
                '请使用米游社 App 扫码并确认，两分钟内有效。',
            ]);
            const reaction = { message_id: qrMessage?.message_id, emoji_id: '289' };
            let reactionAdded = false;
            /** 仅在等待手机确认时给二维码消息添加表情。
             * @param status 当前扫码状态，省略时清除表情
             * @returns 表情更新完成后结束
             */
            const updateReaction = async (status) => {
                const set = status === 'Scanned';
                if (set === reactionAdded || reaction.message_id == null || !this.e.bot?.sendApi)
                    return;
                try {
                    const response = await this.e.bot.sendApi('set_msg_emoji_like', { ...reaction, set });
                    if (response.result !== false)
                        reactionAdded = set;
                }
                catch (error) {
                    logger.warn('[mhy-plugin] 更新扫码消息表情回应失败', error);
                }
            };
            let result;
            try {
                result = await waitForLogin(session, updateReaction);
            }
            finally {
                await updateReaction();
                if (qrMessage?.message_id != null) {
                    try {
                        const chat = this.e.isGroup ? this.e.group : this.e.friend;
                        await chat?.recallMsg(qrMessage.message_id);
                    }
                    catch (error) {
                        logger.warn('[mhy-plugin] 撤回登录二维码失败', error);
                    }
                }
            }
            const gameNames = {
                hk4e_cn: '原神',
                hkrpg_cn: '星铁',
                nap_cn: '绝区零',
            };
            const lines = ['绑定成功'];
            for (const role of result.roles) {
                lines.push(`${gameNames[role.game_biz] ?? role.game_biz} ${role.game_uid}`);
            }
            await this.reply(lines.join('\n'));
        }
        catch (error) {
            if (error instanceof QrLoginCancelledError ||
                session?.controller.signal.reason instanceof QrLoginCancelledError ||
                session?.state.signal.reason?.name === 'TimeoutError') {
                return true;
            }
            session?.controller.abort();
            await this.reply(error instanceof Error ? error.message : '扫码登录失败，请重试');
        }
        return true;
    }
}
