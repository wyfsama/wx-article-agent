import { test } from "node:test";
import assert from "node:assert/strict";
import { coverDownloadFilename, coverExtension } from "../lib/cover.js";

test("从 wx_fmt 查询参数识别封面格式", () => {
  assert.equal(coverExtension("https://mmbiz.qpic.cn/mmbiz_png/abc/640?wx_fmt=png"), "png");
  assert.equal(coverExtension("https://mmbiz.qpic.cn/sz_mmbiz_jpg/abc/0?wx_fmt=jpeg&wxfrom=5"), "jpg");
  assert.equal(coverExtension("https://mmbiz.qpic.cn/mmbiz_gif/abc/640?wx_fmt=gif"), "gif");
});

test("没有 wx_fmt 时从路径片段识别格式", () => {
  assert.equal(coverExtension("https://mmbiz.qpic.cn/mmbiz_webp/abc/640"), "webp");
  assert.equal(coverExtension("https://example.com/images/cover.png"), "png");
});

test("识别不出来时默认 jpg", () => {
  assert.equal(coverExtension("https://mmbiz.qpic.cn/example/cover"), "jpg");
  assert.equal(coverExtension(""), "jpg");
});

test("下载文件名会去掉非法字符并带上正确扩展名", () => {
  assert.equal(
    coverDownloadFilename('标题:封面/图', "https://mmbiz.qpic.cn/x/640?wx_fmt=png"),
    "标题_封面_图.png"
  );
  assert.equal(coverDownloadFilename("", "https://example.com/a"), "cover.jpg");
});
