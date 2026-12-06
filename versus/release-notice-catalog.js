import {readFileSync, statSync} from "node:fs";

// IDs are publication dates in Shanghai time. Include THH:mm:ss for multiple releases on a day.
export function createReleaseNoticeReader(file = new URL("./release-notices.json", import.meta.url)) {
  let version;
  let notices = [];
  return function read() {
    const stat = statSync(file, {bigint:true, throwIfNoEntry:false});
    if (!stat) return notices;
    const {mtimeNs, size, ino} = stat;
    const stamp = `${ino}:${mtimeNs}:${size}`;
    if (version === stamp) return notices;
    try {
      const entries = JSON.parse(readFileSync(file, "utf8"));
      const ids = new Set();
      for (const notice of entries) {
        if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2})?$/.test(notice.id) || ids.has(notice.id) ||
            !notice.title || !Array.isArray(notice.items) || !notice.items.length || notice.items.some(item => !item.text)) {
          throw new Error("更新公告的发布日期或内容无效");
        }
        ids.add(notice.id);
      }
      notices = entries.sort((a,b) => b.id.localeCompare(a.id));
    } catch (error) {
      console.error("无法载入更新公告，保留上次成功载入的列表", error.message);
    }
    version = stamp;
    return notices;
  };
}

export const readReleaseNotices = createReleaseNoticeReader();
