import { describe, expect, it } from "vitest";
import { wordDocumentSource } from "./wordDocument";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("Word export of signed documents", () => {
  it("leaves documents without signatures exactly as before", () => {
    expect(wordDocumentSource("<html><body>确认单</body></html>")).toBe("\ufeff<html><body>确认单</body></html>");
  });
  it("packs each signature as its own image part so Word can show it", () => {
    const html = `<html><body>张委员<img src="data:image/png;base64,${PNG}"><img src="data:image/png;base64,${PNG}"></body></html>`;
    const source = wordDocumentSource(html);
    expect(source.startsWith("MIME-Version: 1.0")).toBe(true);
    expect(source).not.toContain("data:image/png");
    // The same signature used twice is stored once.
    expect(source.match(/Content-Type: image\/png/g)).toHaveLength(1);
    expect(source).toContain(PNG.slice(0, 76));
    const body = source.split("\r\n\r\n")[2]?.split("\r\n--")[0]?.replace(/\r\n/g, "") ?? "";
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0)));
    expect(decoded).toBe('<html><body>张委员<img src="signature1.png"><img src="signature1.png"></body></html>');
  });
});
