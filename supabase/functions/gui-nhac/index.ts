// Gửi nhắc họp cho app Lịch họp TNG.
//
// Ba kiểu gọi, truyền trong thân yêu cầu dạng JSON:
//   { "loai": "sang"    }  — bản tin 6:00 sáng: hôm nay có mấy cuộc, còn mấy cuộc chưa xếp giờ
//   { "loai": "sap_toi" }  — nhắc trước giờ họp 30 phút (gọi 5 phút một lần)
//   { "loai": "thu"     }  — gửi thử một thông báo tới mọi thiết bị đã đăng ký
//
// Mã hoá Web Push viết thẳng theo RFC 8291 (aes128gcm) và RFC 8292 (VAPID),
// vì thư viện web-push của Node không chạy được trên Deno.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUB    = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIV   = Deno.env.get("VAPID_PRIVATE_KEY")!;
const VAPID_SUB    = Deno.env.get("VAPID_SUBJECT") || "mailto:lichhop@tng.vn";
// Cổng kiểm JWT của Supabase đã tắt (vì pg_cron không có JWT để trình),
// nên hàm tự gác cửa: mọi lời gọi phải mang đúng mật mã ở header x-ma-nhac.
const MA_NHAC      = Deno.env.get("MA_NHAC") || "";

const MUI_GIO = 7; // Việt Nam, UTC+7

/* ---------- tiện ích base64url ---------- */

function b64uToU8(s: string): Uint8Array {
  const p = "=".repeat((4 - (s.length % 4)) % 4);
  const b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/"));
  const a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
}
function u8ToB64u(a: Uint8Array): string {
  let s = "";
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function noi(...phan: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of phan) n += p.length;
  const r = new Uint8Array(n);
  let i = 0;
  for (const p of phan) { r.set(p, i); i += p.length; }
  return r;
}

/* ---------- đọc dữ liệu qua PostgREST bằng quyền service_role ---------- */

async function doc(path: string): Promise<any[]> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
  if (!r.ok) throw new Error(`Đọc ${path} hỏng: ${r.status} ${await r.text()}`);
  return await r.json();
}
async function xoaThietBi(endpoint: string) {
  await fetch(`${SUPABASE_URL}/rest/v1/push_dang_ky?endpoint=eq.${encodeURIComponent(endpoint)}`, {
    method: "DELETE",
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
  });
}

/* ---------- chữ ký VAPID (RFC 8292) ---------- */

async function khoaKy(): Promise<CryptoKey> {
  const pub = b64uToU8(VAPID_PUB);           // 65 byte, dạng điểm không nén
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY không đúng dạng");
  const jwk = {
    kty: "EC", crv: "P-256", ext: true,
    x: u8ToB64u(pub.slice(1, 33)),
    y: u8ToB64u(pub.slice(33, 65)),
    d: VAPID_PRIV.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"),
  };
  return await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function headerVapid(endpoint: string, key: CryptoKey): Promise<string> {
  const aud = new URL(endpoint).origin;
  const head = u8ToB64u(new TextEncoder().encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const than = u8ToB64u(new TextEncoder().encode(JSON.stringify({
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUB,
  })));
  const noiDung = new TextEncoder().encode(`${head}.${than}`);
  const ky = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, noiDung));
  return `vapid t=${head}.${than}.${u8ToB64u(ky)}, k=${VAPID_PUB}`;
}

/* ---------- mã hoá nội dung (RFC 8291, aes128gcm) ---------- */

async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, dai: number): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const b = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, dai * 8);
  return new Uint8Array(b);
}

async function maHoa(noiDungText: string, p256dh: string, authSecret: string): Promise<Uint8Array> {
  const uaPub = b64uToU8(p256dh);
  const auth  = b64uToU8(authSecret);

  const cap = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", cap.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const chung = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, cap.privateKey, 256));

  const te = new TextEncoder();
  const prk = await hkdf(chung, auth, noi(te.encode("WebPush: info\0"), uaPub, asPub), 32);

  const salt  = crypto.getRandomValues(new Uint8Array(16));
  const cek   = await hkdf(prk, salt, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(prk, salt, te.encode("Content-Encoding: nonce\0"), 12);

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ro  = noi(te.encode(noiDungText), new Uint8Array([2])); // 0x02: dấu kết thúc bản rõ
  const ma  = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, ro));

  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return noi(salt, rs, new Uint8Array([asPub.length]), asPub, ma);
}

/* ---------- gửi một thông báo ---------- */

async function gui(sub: any, tin: any, key: CryptoKey): Promise<string> {
  try {
    const than = await maHoa(JSON.stringify(tin), sub.p256dh, sub.auth);
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": "86400",
        "Authorization": await headerVapid(sub.endpoint, key),
      },
      body: than,
    });
    if (r.status === 404 || r.status === 410) { await xoaThietBi(sub.endpoint); return "da_go"; }
    if (!r.ok) return `loi_${r.status}`;
    return "ok";
  } catch (e) {
    return `loi_${(e as Error).message}`.slice(0, 80);
  }
}

/* ---------- soạn nội dung nhắc ---------- */

function homNay() {
  const t = new Date(Date.now() + MUI_GIO * 3600 * 1000);
  return {
    ngay: t.toISOString().slice(0, 10),
    phut: t.getUTCHours() * 60 + t.getUTCMinutes(),
  };
}

Deno.serve(async (req) => {
  try {
    // Gác cửa. Chưa khai MA_NHAC thì chặn hết, thà không chạy còn hơn mở toang.
    if (!MA_NHAC || req.headers.get("x-ma-nhac") !== MA_NHAC) {
      return Response.json({ loi: "sai ma hoac chua khai MA_NHAC" }, { status: 403 });
    }

    let loai = "thu";
    try { loai = (await req.json())?.loai || "thu"; } catch { /* không có thân yêu cầu */ }

    const key = await khoaKy();
    const thietBi = await doc("push_dang_ky?select=email,endpoint,p256dh,auth&limit=2000");
    if (!thietBi.length) return Response.json({ loai, gui: 0, ghi_chu: "Chưa thiết bị nào đăng ký" });

    const nhanSu = await doc("nhan_su?select=email,ho_ten,don_vi,vai&limit=2000");
    const donViCua: Record<string, string> = {};
    const tenCua: Record<string, string> = {};
    const vaiCua: Record<string, string> = {};
    for (const n of nhanSu) if (n.email) {
      donViCua[n.email] = n.don_vi; tenCua[n.email] = n.ho_ten; vaiCua[n.email] = n.vai;
    }

    const { ngay, phut } = homNay();
    const ketQua: Record<string, number> = {};
    const viec: Promise<void>[] = [];

    if (loai === "sang" || loai === "thu") {
      // Lọc ngày ngay từ máy chủ. Lấy tất rồi cắt ở limit thì vài tháng nữa,
      // khi lịch đã sinh chồng nhiều tuần, bản tin sáng âm thầm thiếu cuộc.
      const hop = await doc(
        `cuoc_hop?select=don_vi,ten,gio,ngay,trang_thai&ngay=eq.${ngay}&limit=3000`);

      // Tuần này còn cuộc nào chưa xếp giờ
      const t = new Date(ngay + "T00:00:00Z");
      const lui = t.getUTCDay() === 0 ? 6 : t.getUTCDay() - 1;
      const t2 = new Date(t.getTime() - lui * 86400000).toISOString().slice(0, 10);
      const t7 = new Date(t.getTime() + (5 - lui) * 86400000).toISOString().slice(0, 10);
      const chuaTuan = await doc(
        `cuoc_hop?select=don_vi&trang_thai=eq.chua_xep&ngay=gte.${t2}&ngay=lte.${t7}&limit=3000`);

      // Họp định kỳ của THÁNG này còn treo. Chưa có bảng nối chi nhánh với khối
      // nên không biết chủ trì thật là ai — chỉ báo cho quản trị và lãnh đạo,
      // là những người có thể nhìn toàn cảnh mà đốc thúc.
      const dauThang = ngay.slice(0, 8) + "01";
      const cuoiThang = new Date(Date.UTC(+ngay.slice(0, 4), +ngay.slice(5, 7), 0))
                          .toISOString().slice(0, 10);
      const dinhKyTreo = await doc(
        `cuoc_hop?select=don_vi,phong,ten&nguon_qd=not.is.null&gio=is.null`
        + `&ngay=gte.${dauThang}&ngay=lte.${cuoiThang}&limit=1000`);
      const conLaiThang = Math.max(0, +cuoiThang.slice(8) - +ngay.slice(8));

      for (const tb of thietBi) {
        const dv = donViCua[tb.email];
        if (!dv) continue;
        const vai = vaiCua[tb.email] || "nguoi_du";
        const cuaHomNay = hop.filter((h: any) => h.don_vi === dv && h.gio)
                             .sort((a: any, b: any) => (a.gio < b.gio ? -1 : 1));
        const chuaXep = chuaTuan.filter((h: any) => h.don_vi === dv).length;
        const dau = cuaHomNay.length
          ? `Cuộc đầu lúc ${cuaHomNay[0].gio.slice(0, 5)} — ${cuaHomNay[0].ten}.`
          : "Hôm nay không có cuộc họp nào.";
        const them = chuaXep ? ` Tuần này còn ${chuaXep} cuộc chưa xếp giờ.` : "";
        let dinhKy = "";
        if ((vai === "quan_tri" || vai === "lanh_dao") && dinhKyTreo.length) {
          dinhKy = conLaiThang <= 5
            ? ` Còn ${conLaiThang} ngày nữa hết tháng mà ${dinhKyTreo.length} cuộc định kỳ chưa xếp giờ.`
            : ` Tháng này còn ${dinhKyTreo.length} cuộc định kỳ chưa xếp giờ.`;
        }
        const tin = {
          title: loai === "thu" ? "Thử nhắc — Lịch họp TNG" : `Hôm nay ${dv} có ${cuaHomNay.length} cuộc họp`,
          body: dau + them + dinhKy, tag: "sang", url: "/",
        };
        viec.push(gui(tb, tin, key).then((r) => { ketQua[r] = (ketQua[r] || 0) + 1; }));
      }
    }

    if (loai === "sap_toi") {
      const hop = await doc(`cuoc_hop?select=don_vi,phong,ten,gio,ngay&ngay=eq.${ngay}&gio=not.is.null&limit=3000`);
      const sapToi = hop.filter((h: any) => {
        const p = h.gio.split(":");
        const m = (+p[0]) * 60 + (+p[1]);
        // cửa sổ rộng đúng 5 phút, khớp nhịp chạy của pg_cron,
        // nên mỗi cuộc họp chỉ lọt đúng một lần → chỉ một thông báo
        return m - phut >= 30 && m - phut < 35;
      });
      for (const h of sapToi) {
        for (const tb of thietBi) {
          if (donViCua[tb.email] !== h.don_vi) continue;
          const tin = {
            title: `${h.gio.slice(0, 5)} — ${h.ten}`,
            body: "Bắt đầu sau khoảng 30 phút.", tag: `sap-${h.ten}-${h.gio}`, url: "/",
          };
          viec.push(gui(tb, tin, key).then((r) => { ketQua[r] = (ketQua[r] || 0) + 1; }));
        }
      }
    }

    await Promise.all(viec);
    return Response.json({ loai, ngay, phut, so_thiet_bi: thietBi.length, ket_qua: ketQua });
  } catch (e) {
    return Response.json({ loi: (e as Error).message }, { status: 500 });
  }
});
