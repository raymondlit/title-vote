/**
 * Word 打不开 HTML 里内嵌的 data: 图片。文档含签名图片时改用“单个文件网页”
 * (MHTML) 打包：正文和每张图片各占一段，Word 可直接显示并编辑。
 * 不含图片的文档保持原有格式不变。
 */
const DATA_IMAGE = /data:image\/png;base64,([A-Za-z0-9+/]+=*)/g;
const BOUNDARY = "----=_TitleVote_Word_Part";

function wrap76(base64: string) {
  return base64.replace(/(.{76})/g, "$1\r\n");
}

function utf8Base64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function wordDocumentSource(html: string): string {
  const names = new Map<string, string>();
  const body = html.replace(DATA_IMAGE, (_, base64: string) => {
    let name = names.get(base64);
    if (!name) {
      name = `signature${names.size + 1}.png`;
      names.set(base64, name);
    }
    return name;
  });
  if (names.size === 0) return `\ufeff${html}`;
  const parts = [
    `--${BOUNDARY}\r\nContent-Type: text/html; charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\nContent-Location: file:///C:/document.htm\r\n\r\n${wrap76(utf8Base64(body))}\r\n`,
    ...[...names].map(([base64, name]) =>
      `--${BOUNDARY}\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-Location: file:///C:/${name}\r\n\r\n${wrap76(base64)}\r\n`),
  ];
  return `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${BOUNDARY}"; type="text/html"\r\n\r\n${parts.join("")}--${BOUNDARY}--\r\n`;
}

export function wordDocumentBlob(html: string) {
  return new Blob([wordDocumentSource(html)], { type: "application/msword;charset=utf-8" });
}
