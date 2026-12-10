// 根据封面地址推断下载文件的扩展名。
// 微信图片地址常见两种写法：
// - 查询参数 wx_fmt=png / jpeg / gif / webp
// - 路径里带 mmbiz_png、mmbiz_jpg 这类片段
// 识别不出来时沿用原来的 .jpg，避免下载没有扩展名。

const KNOWN = new Set(["jpg", "jpeg", "png", "gif", "webp", "bmp"]);

function normalizeExt(value) {
  const ext = String(value || "").trim().toLowerCase();
  if (!KNOWN.has(ext)) return "";
  return ext === "jpeg" ? "jpg" : ext;
}

export function coverExtension(url) {
  const raw = String(url || "");
  try {
    const u = new URL(raw);
    const fromQuery = normalizeExt(u.searchParams.get("wx_fmt"));
    if (fromQuery) return fromQuery;
    const pathMatch = u.pathname.toLowerCase().match(/(?:^|[/_-])(jpe?g|png|gif|webp|bmp)(?:$|[/_-])/);
    if (pathMatch) return normalizeExt(pathMatch[1]);
    const fileMatch = u.pathname.toLowerCase().match(/\.(jpe?g|png|gif|webp|bmp)$/);
    if (fileMatch) return normalizeExt(fileMatch[1]);
  } catch {
    const loose = raw.toLowerCase().match(/wx_fmt=(jpe?g|png|gif|webp|bmp)/);
    if (loose) return normalizeExt(loose[1]);
  }
  return "jpg";
}

export function coverDownloadFilename(title, url) {
  const safeTitle = String(title || "cover")
    .replace(/[\\/:*?"<>|]/g, "_")
    .slice(0, 60);
  return safeTitle + "." + coverExtension(url);
}
