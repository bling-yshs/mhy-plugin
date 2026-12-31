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
export const gameNames = {
    gs: '原神',
    sr: '崩坏：星穹铁道',
    zzz: '绝区零',
    bh3: '崩坏3',
    hyg: '星布谷地',
};
const rendererUrl = new URL('../../../../lib/renderer/loader.js', import.meta.url);
const templateFile = fileURLToPath(new URL('../../resources/check-in/index.html', import.meta.url));
const iconDir = new URL('../../resources/check-in/icons/', import.meta.url).href;
/** 用同一套游戏卡片渲染签到结果和日常提醒设置。
 * @param report 标题、说明、可选签到统计和各游戏卡片内容
 * @returns 可直接回复的图片消息段
 */
export async function renderGameReport(report) {
    const { default: loader } = await import(__rewriteRelativeImportExtension(rendererUrl.href));
    const shotium = loader.renderers.get('shotium');
    if (!shotium)
        throw new Error('未加载 shotium 渲染后端');
    const now = dayjs();
    const image = await shotium.screenshot('mhy-plugin/check-in', {
        tplFile: templateFile,
        viewport: { width: 540, height: 960 },
        scale: 2,
        ...report,
        date: `${now.month() + 1}月${now.date()}日 星期${'日一二三四五六'[now.day()]}`,
        groups: report.groups.map(group => ({
            ...group,
            name: gameNames[group.game],
            icon: `${iconDir}${group.game}.png`,
        })),
    });
    if (!image)
        throw new Error('结果图片生成失败');
    return segment.image(image);
}
